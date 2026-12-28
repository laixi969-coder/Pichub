'use strict'

const api = globalThis.browser || chrome
const $ = (id) => document.getElementById(id)
let token = '',
  tab,
  intent,
  mode,
  pageUrl,
  candidates = [],
  selected = new Set()
let busy = false,
  bitmap,
  region,
  origin,
  nextShot = 0
let library, paths, memory
// Retry an interrupted action without turning it into a second explicit “save a copy”.
const attempts = new WeakMap()

function say(message, error = false) {
  $('status').textContent = message
  $('status').classList.toggle('error', error)
}
function lock(value) {
  busy = value
  document.querySelectorAll('button,select,input').forEach((el) => {
    el.disabled = value
  })
  refresh()
}
async function run(task) {
  if (busy) return
  lock(true)
  try {
    await task()
  } catch (error) {
    say(error.message, true)
  } finally {
    lock(false)
  }
}
function pairing(visible) {
  $('pair').hidden = !visible
  $('panel').hidden = $('save').hidden = visible
  $('quick').hidden = visible || mode !== 'batch'
  $('refreshFolders').hidden = visible
  $('settings').textContent = visible && token ? '返回' : '设置'
  $('forget').hidden = $('clearRecent').hidden = !token
}

function selectFolder(id) {
  $('folder').value = id
  $('folder').title = paths.get(id)
  $('inbox').setAttribute('aria-pressed', !id)
  for (const button of $('recentFolders').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button.value === id)
  }
}
function tagList() {
  return [
    ...new Set(
      $('tags')
        .value.split(/[，,、\n]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
    )
  ]
}
function markTags() {
  const tags = new Set(tagList())
  for (const button of $('recentTags').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', tags.has(button.value))
  }
}
function shortcut(parent, label, value, action) {
  const button = document.createElement('button')
  button.title = button.textContent = label
  button.value = value
  button.disabled = busy
  button.onclick = () => action(value)
  parent.append(button)
  return button
}
function showChoices(selectedId) {
  const recent = $('recentFolders'),
    tags = $('recentTags')
  const frequent = [...memory.folders]
    .sort((a, b) => b.count - a.count)
    .filter((f) => f.count > 1)
    .slice(0, 2)
  const ids = new Set([...frequent, ...memory.folders].map((f) => f.id))
  recent.replaceChildren(document.createElement('span'))
  recent.firstChild.textContent = frequent.length ? '常用' : '最近'
  recent.hidden = !ids.size
  for (const id of ids) shortcut(recent, paths.get(id), id, selectFolder)
  tags.replaceChildren(document.createElement('span'))
  tags.firstChild.textContent = '近期'
  tags.hidden = !memory.tags.length
  for (const name of memory.tags)
    shortcut(tags, name, name, (tag) => {
      const current = tagList()
      const next = current.includes(tag) ? current.filter((value) => value !== tag) : [...current, tag]
      const value = next.join('，')
      if (value.length > $('tags').maxLength || next.length > 64)
        return say('标签已达上限，请先移除部分标签。', true)
      $('tags').value = value
      markTags()
    })
  selectFolder(selectedId)
  markTags()
}

async function loadLibrary(current, preserve = false) {
  const same =
    library &&
    libraryKey(current) === libraryKey(library) &&
    (current.libraryId || !memory.anchor || current.folders.some((f) => f.id === memory.anchor))
  if (library && !same) $('tags').value = $('note').value = ''
  const previous = $('folder').value
  const folders = new Map(current.folders.map((f) => [f.id, f]))
  memory = await choices(current)
  library = current
  $('lib').title = $('lib').textContent = library.name
  paths = new Map([['', '待整理']])
  const options = document.createDocumentFragment()
  options.append(new Option('待整理', ''))
  for (const id of folders.keys()) {
    const label = folderPath(folders, id)
    if (!label) continue
    paths.set(id, label)
    options.append(new Option(label, id))
  }
  $('folder').replaceChildren(options)
  const preferred = preserve && same ? previous : memory.selected
  showChoices(paths.has(preferred) ? preferred : '')
}
async function connect(candidate = token) {
  const current = await desktop(candidate, 'library')
  const returning = !!library && !!mode && token === candidate
  token = candidate
  const saved = await api.storage.local.get('token')
  if (saved.token && saved.token !== token) {
    await api.storage.local.remove(['recent', 'lastFolder'])
    await api.storage.session.clear()
  }
  await loadLibrary(current, returning)
  await api.storage.local.set({ token })
  $('token').value = ''
  pairing(false)
  if (!returning) await openMode(intent?.action || 'batch')
  else say('已重新连接，请核对保存位置。')
  await syncQuick()
  intent = undefined
}

function searchFolders() {
  const terms = $('folderQuery')
    .value.normalize('NFKC')
    .toLowerCase()
    .split(/[\s/]+/)
    .filter(Boolean)
  const matches = $('matches')
  matches.replaceChildren()
  let count = 0
  for (const [id, path] of paths) {
    const normalized = path.normalize('NFKC').toLowerCase()
    if (!terms.every((term) => normalized.includes(term))) continue
    if (++count > 60) continue
    const button = shortcut(matches, path, id, (value) => {
      selectFolder(value)
      $('folderPicker').close()
    })
    button.setAttribute('aria-pressed', $('folder').value === id)
  }
  matches.scrollTop = 0
  $('matchCount').textContent = !count
    ? '没有匹配的分类，试试上级分类名称。'
    : count > 60
      ? '匹配 ' + count + ' 项，显示前 60 项。可增加关键词缩小范围。'
      : '匹配 ' + count + ' 项'
}
$('folder').onchange = (event) => selectFolder(event.target.value)
$('inbox').onclick = () => selectFolder('')
$('tags').oninput = markTags
$('searchFolders').onclick = () => {
  $('folderQuery').value = ''
  searchFolders()
  $('folderPicker').showModal()
  $('folderQuery').focus()
}
$('folderQuery').oninput = searchFolders
$('folderPicker').onkeydown = (event) => {
  if (event.isComposing) return
  const active = document.activeElement
  if (event.key === 'Enter' && active === $('folderQuery')) {
    event.preventDefault()
    if ($('matches').childElementCount === 1) $('matches').firstChild.click()
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  const next =
    event.key === 'ArrowDown'
      ? active.parentElement === $('matches')
        ? active.nextElementSibling
        : $('matches').firstChild
      : active.parentElement === $('matches')
        ? active.previousElementSibling || $('folderQuery')
        : $('matches').lastChild
  next?.focus()
}
$('closePicker').onclick = () => $('folderPicker').close()
$('refreshFolders').onclick = () =>
  run(async () => {
    await loadLibrary(await desktop(token, 'library'), true)
    await syncQuick()
    say('已刷新分类，请核对当前库和保存位置。')
  })

// Runs once in the browser's isolated world on explicit user invocation.
function scanImages() {
  const found = new Map()
  for (const img of document.images) {
    const url = img.currentSrc || img.src
    if (!url || url.length > 2000000 || !/^(https?:|data:image\/(png|jpeg|webp|gif|avif);base64,)/i.test(url))
      continue
    if (!img.naturalWidth || !img.naturalHeight) continue
    found.set(url, { url, w: img.naturalWidth, h: img.naturalHeight, title: img.alt.slice(0, 100) })
    if (found.size >= 500) break
  }
  return Array.from(found.values())
}
async function inTab(func, args = []) {
  const [result] = await api.scripting.executeScript({ target: { tabId: tab.id }, func, args })
  return result.result
}
function kind(url) {
  const raw = url.match(/^data:image\/(\w+)/i)?.[1] || new URL(url).pathname.match(/\.(\w{2,5})$/)?.[1]
  const kind = (raw || '其他').toUpperCase()
  return kind === 'JPEG' || kind === 'JPE' ? 'JPG' : kind
}
function filtered() {
  const minW = +$('minW').value,
    minH = +$('minH').value,
    type = $('type').value
  return candidates.filter((img) => img.w >= minW && img.h >= minH && (!type || kind(img.url) === type))
}
function refresh() {
  const isImage = mode === 'batch'
  const count = isImage ? selected.size : 1
  $('save').textContent = isImage ? '收藏 ' + count + ' 张' : mode === 'mark' ? '收藏书签' : '保存截图'
  $('save').disabled =
    busy ||
    !count ||
    !mode ||
    (mode === 'crop' && !region) ||
    (!isImage && mode !== 'mark' && !bitmap) ||
    !/^(https?:\/\/)/i.test(pageUrl || '')
  if (isImage) $('all').textContent = count && count === filtered().length ? '取消全选' : '全选'
}
function tiles() {
  const visible = filtered()
  const shown = new Set(visible)
  selected = new Set(Array.from(selected).filter((img) => shown.has(img)))
  const fragment = document.createDocumentFragment()
  for (const img of visible) {
    const btn = document.createElement('button')
    btn.className = 'tile'
    btn.title = filename(img, tab.title)
    btn.setAttribute('aria-pressed', selected.has(img))
    const pic = document.createElement('img')
    pic.loading = 'lazy'
    pic.referrerPolicy = 'no-referrer'
    pic.src = img.url
    pic.alt = filename(img, tab.title)
    const size = document.createElement('small')
    size.textContent = img.w ? img.w + '×' + img.h : kind(img.url)
    btn.append(pic, size)
    btn.onclick = () => {
      if (busy) return
      if (!selected.delete(img)) selected.add(img)
      btn.setAttribute('aria-pressed', selected.has(img))
      refresh()
    }
    fragment.append(btn)
  }
  $('grid').replaceChildren(fragment)
  refresh()
  say(
    '匹配 ' +
      visible.length +
      ' / ' +
      candidates.length +
      ' 张。' +
      (candidates.length >= 500 ? '最多列出 500 张。' : '')
  )
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function checkTab() {
  const [active] = await api.tabs.query({ active: true, windowId: tab.windowId })
  if (active?.id !== tab.id || active.url !== tab.url) throw new Error('页面已切换，请重新打开采集面板。')
}
async function screen() {
  await pause(Math.max(nextShot - Date.now(), 0))
  await checkTab()
  const data = await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
  nextShot = Date.now() + 550
  await checkTab()
  const img = new Image()
  img.src = data
  await img.decode()
  return img
}
async function fullPage() {
  await checkTab()
  const { height, view, initial } = await inTab(() => ({
    height: document.scrollingElement.scrollHeight,
    view: innerHeight,
    initial: scrollY
  }))
  if (height <= view) return screen()
  if (height > view * 20) throw new Error('页面过长，请分段截图。')
  const canvas = document.createElement('canvas')
  try {
    for (let offset = 0; offset < height; offset += view) {
      say('正在截取第 ' + (offset / view + 1) + ' 屏…')
      const top = await inTab(
        async (y, url) => {
          if (location.href !== url) return null
          scrollTo({ top: y, behavior: 'instant' })
          await new Promise((r) => setTimeout(r, 200))
          return scrollY
        },
        [offset, tab.url]
      )
      if (top === null) throw new Error('页面已切换，请重新打开采集面板。')
      const img = await screen()
      const scale = img.height / view
      if (offset === 0) {
        if (img.width * height * scale > 45000000 || height * scale > 30000)
          throw new Error('图像过大，请分段截图。')
        canvas.width = img.width
        canvas.height = Math.round(height * scale)
      }
      const skip = Math.round((offset - top) * scale)
      if (skip < -2 || skip >= img.height) throw new Error('页面使用特殊滚动布局，请改用可视区截图。')
      canvas
        .getContext('2d')
        .drawImage(
          img,
          0,
          skip,
          img.width,
          img.height - skip,
          0,
          Math.round(offset * scale),
          img.width,
          img.height - skip
        )
    }
    return canvas
  } finally {
    await inTab(
      (y, url) => {
        if (location.href === url) scrollTo({ top: y, behavior: 'instant' })
      },
      [initial, tab.url]
    ).catch(() => {})
  }
}
function paint() {
  const canvas = $('canvas')
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0)
  if (region) {
    const { x, y, w, h } = region
    ctx.fillStyle = '#07152d88'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, x, y, w, h, x, y, w, h)
    ctx.strokeStyle = '#6854e9'
    ctx.lineWidth = Math.max(canvas.width / 190, 1)
    ctx.strokeRect(x, y, w, h)
    say(w + ' × ' + h + ' 像素')
  }
  refresh()
}
function point(event) {
  const box = $('canvas').getBoundingClientRect()
  return [
    Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * bitmap.width),
    Math.round(Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) * bitmap.height)
  ]
}
$('canvas').onpointerdown = (e) => {
  if (mode !== 'crop' || !bitmap || busy) return
  $('canvas').setPointerCapture(e.pointerId)
  origin = point(e)
  region = null
  paint()
}
$('canvas').onpointermove = (e) => {
  if (!origin) return
  const [x, y] = point(e)
  const w = Math.abs(x - origin[0]),
    h = Math.abs(y - origin[1])
  region = w && h ? { x: Math.min(origin[0], x), y: Math.min(origin[1], y), w, h } : null
  paint()
}
$('canvas').onpointerup = $('canvas').onpointercancel = () => {
  origin = null
}

async function openMode(next) {
  mode = next === 'pick' ? 'batch' : next
  selected.clear()
  candidates = []
  $('grid').replaceChildren()
  bitmap = region = origin = null
  pageUrl = intent?.action === 'mark' ? intent.url : tab.url
  if (!/^https?:\/\//i.test(pageUrl || '')) {
    pageUrl = ''
    throw new Error('请在普通 HTTP 或 HTTPS 网页中打开。')
  }
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('current', b.dataset.mode === mode))
  $('images').hidden = mode !== 'batch'
  $('quick').hidden = mode !== 'batch'
  $('preview').hidden = mode === 'batch' || mode === 'mark'
  $('titleRow').hidden = mode === 'batch'
  $('title').value =
    (tab.title || new URL(pageUrl).hostname).slice(0, 160) + ($('preview').hidden ? '' : ' 截图')
  if (mode === 'batch') {
    say('正在读取页面图片…')
    $('minW').value = $('minH').value = ''
    await checkTab()
    candidates = await inTab(scanImages)
    await checkTab()
    if (next === 'pick' && intent && /^(https?:|data:image\/)/i.test(intent.url)) {
      const picked = candidates.find((img) => img.url === intent.url) || { url: intent.url, w: 0, h: 0 }
      candidates = [picked, ...candidates.filter((img) => img !== picked)]
      selected.add(picked)
    }
    $('type').replaceChildren(new Option('所有格式', ''))
    for (const type of new Set(candidates.map((img) => kind(img.url)))) $('type').add(new Option(type, type))
    tiles()
  } else if (mode === 'mark') {
    say(new URL(pageUrl).hostname)
  } else {
    say('正在获取截图…')
    $('canvas').width = $('canvas').height = 0
    $('cropHint').hidden = mode !== 'crop'
    $('canvas').style.cursor = mode === 'crop' ? 'crosshair' : ''
    const quick = $('quick').getAttribute('aria-pressed') === 'true'
    if (quick) await inTab(() => globalThis.__pichubQuick?.hideForShot(true))
    try {
      bitmap = mode === 'full' ? await fullPage() : await screen()
    } finally {
      if (quick) await inTab(() => globalThis.__pichubQuick?.hideForShot(false)).catch(() => {})
    }
    $('canvas').width = bitmap.width
    $('canvas').height = bitmap.height
    paint()
    say(bitmap.width + ' × ' + bitmap.height + ' 像素')
  }
  refresh()
}

function screenshotData() {
  const { x, y, w, h } = region || { x: 0, y: 0, w: bitmap.width, h: bitmap.height }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').drawImage(bitmap, x, y, w, h, 0, 0, w, h)
  const png = canvas.toDataURL('image/png')
  if (png.length > (limit * 4) / 3 + 24) throw new Error('截图超过 12 MB，请缩小框选范围。')
  return png
}
function captureFields() {
  return {
    url: pageUrl,
    libraryId: library.libraryId,
    folderId: $('folder').value,
    folderPath: $('folder').value ? paths.get($('folder').value) : undefined,
    note: $('note').value,
    tags: tagList()
  }
}

async function verifyDestination(fields) {
  const current = await desktop(token, 'library')
  if (!isDestination(current, memory.key, memory.anchor, fields, paths.get(fields.folderId))) {
    await loadLibrary(current, true)
    await syncQuick()
    throw Object.assign(new Error('库或分类已变化，请确认新的保存位置后重试。'), { status: 409 })
  }
}
async function saveCapture(key, data) {
  const signature = JSON.stringify({ ...data, dataUrl: undefined })
  let attempt = attempts.get(key)
  if (attempt?.signature !== signature) {
    attempt = { captureId: crypto.randomUUID(), signature }
    attempts.set(key, attempt)
  }
  try {
    const result = await desktop(token, 'capture', { ...data, captureId: attempt.captureId })
    attempts.delete(key)
    return result
  } catch (error) {
    if (error.status === 422) attempts.delete(key)
    if (error.status === 409) {
      await loadLibrary(await desktop(token, 'library'), true)
      await syncQuick()
      error.message = '库或分类已变化，请确认新的保存位置后重试。'
    }
    throw error
  }
}
async function remember(fields) {
  try {
    memory = await choices(library, fields)
    showChoices(fields.folderId)
  } catch {
    say('已收藏，浏览器未能保存分类和标签偏好。')
  }
}

async function syncQuick() {
  const key = 'quick-' + tab.id
  const session = (await api.storage.session.get(key))[key]
  let active =
    session &&
    session.fields.url === tab.url &&
    (await inTab(() => globalThis.__pichubQuick?.id)) === session.id
  if (active && !isDestination(library, session.key, session.anchor, session.fields, session.path)) {
    await api.storage.session.remove(key)
    await inTab(() => globalThis.__pichubQuick?.close())
    active = false
  }
  $('quick').textContent = active ? '停止快速采集' : '在本页快速采集'
  $('quick').setAttribute('aria-pressed', active ? 'true' : 'false')
}

$('quick').onclick = () =>
  run(async () => {
    const key = 'quick-' + tab.id
    if ($('quick').getAttribute('aria-pressed') === 'true') {
      await api.storage.session.remove(key)
      await inTab(() => globalThis.__pichubQuick?.close())
      await syncQuick()
      return say('已关闭本页快速采集。')
    }
    if (!/^https?:\/\//i.test(tab.url)) throw new Error('请在普通网页启用快速采集。')
    const id = crypto.randomUUID()
    const fields = { ...captureFields(), url: tab.url }
    await verifyDestination(fields)
    const path = paths.get(fields.folderId)
    const target = library.name + ' / ' + path
    const [result] = await api.scripting.executeScript({
      target: { tabId: tab.id },
      func: enableQuick,
      args: [id, tab.url, target]
    })
    if (!result.result) throw new Error('页面已切换，请重新打开采集面板。')
    await api.storage.session.set({
      [key]: { id, fields, key: memory.key, anchor: memory.anchor, path, documentId: result.documentId || null }
    })
    await syncQuick()
    say('已启用。Alt / Option 点图，或拖入右下角。')
  })

$('save').onclick = () =>
  run(async () => {
    const fields = captureFields()
    if (mode === 'batch') {
      const queue = [...selected]
      const origins = [
        ...new Set(
          queue
            .filter((img) => /^https?:/.test(img.url))
            .map((img) => {
              const target = new URL(img.url)
              return target.origin === new URL(tab.url).origin
                ? null
                : target.protocol + '//' + target.hostname + '/*'
            })
            .filter(Boolean)
        )
      ]
      // Permission requests happen only in response to the user's save click, for selected image hosts.
      if (origins.length) {
        const ok = await api.permissions.request({ origins })
        if (!ok) throw new Error('未授权读取所选图片域名，可改用截图。')
      }
      if (fields.libraryId) await verifyDestination(fields)
      let last = '',
        skipped = 0,
        success = 0
      for (const [idx, img] of queue.entries()) {
        say('正在保存 ' + (idx + 1) + ' / ' + queue.length + '，请保持面板打开。')
        try {
          const dataUrl = await imageData(img.url)
          if (!fields.libraryId) await verifyDestination(fields)
          const result = await saveCapture(img, { ...fields, name: filename(img, tab.title), dataUrl })
          selected.delete(img)
          if (result.skipped) {
            skipped++
            continue
          }
          success++
          if (success === 1) await remember(fields)
        } catch (error) {
          last = error.message === 'Failed to fetch' ? '图片加载失败，可改用截图。' : error.message
          if ([401, 403, 409, 429, 503].includes(error.status) || error.disconnected) break
        }
      }
      tiles()
      say(
        '已收藏 ' +
          success +
          ' 张。' +
          (skipped ? '重复已跳过 ' + skipped + ' 张。' : '') +
          (selected.size ? '未完成 ' + selected.size + ' 张。' + last : ''),
        !!selected.size
      )
    } else {
      const bookmark = mode === 'mark'
      await verifyDestination(fields)
      const result = await saveCapture(bookmark ? $('title') : region || bitmap, {
        ...fields,
        name: $('title').value,
        bookmark,
        dataUrl: bookmark ? undefined : screenshotData()
      })
      if (result.skipped) return say('已按桌面端设置跳过重复素材。')
      say(bookmark ? '书签已保存。' : '截图已保存。')
      await remember(fields)
    }
  })

for (const name of ['minW', 'minH', 'type']) $(name).oninput = tiles
$('all').onclick = () => {
  const shown = filtered()
  selected = new Set(shown.length === selected.size ? [] : shown)
  tiles()
}
document.querySelectorAll('nav button').forEach((btn) => {
  btn.onclick = () => run(() => openMode(btn.dataset.mode))
})
$('settings').onclick = () => {
  if (!$('pair').hidden && token) return run(connect)
  pairing(true)
  say('')
}
$('clearRecent').onclick = () =>
  run(async () => {
    await api.storage.local.remove(['recent', 'lastFolder'])
    if (library) {
      memory = await choices(library)
      showChoices('')
    }
    say('已清除所有库的分类和标签偏好，配对仍有效。')
  })
$('pairForm').onsubmit = (e) => {
  e.preventDefault()
  run(async () => {
    const candidate = $('token').value.trim()
    if (!/^[\w-]{32,256}$/.test(candidate)) throw new Error('请粘贴完整配对码。')
    await connect(candidate)
  })
}
$('forget').onclick = () =>
  run(async () => {
    await api.storage.local.remove(['token', 'lastFolder', 'recent'])
    await api.storage.session.clear()
    await inTab(() => globalThis.__pichubQuick?.close()).catch(() => {})
    token = $('token').value = ''
    $('tags').value = $('note').value = ''
    $('lib').textContent = '未配对'
    pairing(true)
    say('已清除配对。')
  })
run(async () => {
  ;[tab] = await api.tabs.query({ active: true, currentWindow: true })
  const saved = await api.storage.local.get('token')
  token = saved.token || ''
  const temp = await api.storage.session.get('intent')
  if (
    temp.intent?.tabId === tab?.id &&
    temp.intent.pageUrl === tab.url &&
    Date.now() - temp.intent.time < 120000
  )
    intent = temp.intent
  await api.storage.session.remove('intent')
  await api.action.setBadgeText({ text: '', tabId: tab.id })
  pairing(true)
  if (token) await connect()
  else $('lib').textContent = '未配对'
})
