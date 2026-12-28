const {
  app,
  protocol,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  shell,
  net,
  clipboard,
  nativeImage,
  session,
  globalShortcut,
  screen,
  desktopCapturer,
  systemPreferences
} = require('electron')
const path = require('node:path'),
  fs = require('node:fs'),
  fsp = fs.promises,
  os = require('node:os')
const { pathToFileURL } = require('node:url')
const { Readable } = require('node:stream')
const { randomUUID, randomBytes } = require('node:crypto')
const { Library } = require('./library.cjs')
const { startBridge } = require('./bridge.cjs')
const ROOT = path.resolve(__dirname, '..'),
  icon = path.join(ROOT, 'assets', 'icon.png')
app.setName('PICHUB')
if (process.env.PICHUB_TEST_HOME) app.setPath('userData', path.resolve(process.env.PICHUB_TEST_HOME))
const user = app.getPath('userData'),
  configPath = path.join(user, 'settings.json')
const defaults = {
  recent: [],
  theme: 'light',
  dup: 'reuse',
  bridge: false,
  token: randomBytes(32).toString('hex'),
  hotkey: false,
  root: '',
  screenshots: true
}
const { loadSettings, saveSettings, checkOptions } = require('./settings.cjs')
let cfg
function persist(changes) {
  const updated = { ...cfg, ...changes }
  saveSettings(configPath, updated)
  cfg = updated
}
const publicConfig = () => ({
  ...cfg,
  libraryIds: undefined,
  catalogs: undefined,
  token: undefined,
  pass: undefined,
  hasLock: !!cfg.pass
})
const tell = (type, value) => {
  for (const w of BrowserWindow.getAllWindows())
    if (!w.isDestroyed()) w.webContents.send('pichub-event', type, value)
}
let main,
  library,
  root,
  ref,
  bridge,
  watchTimer,
  busy = false,
  locked = false,
  cancel = false,
  transfer,
  exiting = false,
  rev = randomUUID(),
  bridgeError = '',
  running = null
const windows = new Set(),
  presenting = new WeakSet(),
  isMac = process.platform === 'darwin'
const inside = (a, b) => {
  let r = path.relative(a, b)
  return !r || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r))
}
function pathGuard(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw Error('请使用绝对路径')
  return fs.realpathSync(p)
}
const fileFor = (id, thumb = false) => {
  if (!library || locked || typeof id !== 'string') throw Error('无法打开文件')
  const f = library.file(id, thumb)
  if (!f || !inside(root, fs.realpathSync(f))) throw Error('文件位置异常')
  return f
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pichub-media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  }
])
const mime = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  apng: 'image/apng',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
  pdf: 'application/pdf',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  txt: 'text/plain',
  md: 'text/plain'
}
async function media(req) {
  try {
    const u = new URL(req.url)
    if (locked || u.hostname !== rev) return new Response(null, { status: 403 })
    const [, type, id] = u.pathname.split('/')
    const file = fileFor(id, type === 'thumb')
    const stat = await fsp.stat(file),
      size = stat.size,
      ext = path.extname(file).slice(1).toLowerCase()
    const h = {
      'Content-Type': mime[ext] || 'application/octet-stream',
      ...(['null', 'file://'].includes(req.headers.get('origin'))
        ? { 'Access-Control-Allow-Origin': req.headers.get('origin') }
        : {}),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
    }
    if (locked || u.hostname !== rev) return new Response(null, { status: 403 })
    if (ext === 'pdf') delete h['Content-Security-Policy']
    let start = 0,
      end = size - 1,
      status = 200
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '')
    if (m) {
      start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
      end = m[1] && m[2] ? Math.min(end, Number(m[2])) : end
      if (start > end)
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
      status = 206
      h['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
    }
    h['Content-Length'] = String(end - start + 1)
    return new Response(
      !size || req.method === 'HEAD' ? null : Readable.toWeb(fs.createReadStream(file, { start, end })),
      { status, headers: h }
    )
  } catch {
    return new Response(null, { status: 404 })
  }
}
function windowFor(reference = false, itemId = '') {
  const w = new BrowserWindow({
    width: reference ? 850 : 1410,
    height: reference ? 680 : 915,
    minWidth: reference ? 460 : 850,
    minHeight: reference ? 310 : 545,
    title: 'PICHUB',
    show: false,
    icon,
    ...(isMac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 } } : { frame: false }),
    backgroundColor: cfg.theme === 'dark' ? '#1b1c21' : '#f8f9fb',
    alwaysOnTop: reference,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      webSecurity: true
    }
  })
  const contents = w.webContents
  windows.add(contents)
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  w.on('closed', () => windows.delete(contents))
  w.once('ready-to-show', () => {
    if (!process.env.PICHUB_HIDDEN) w.show()
  })
  w.loadFile(path.join(ROOT, 'ui', 'index.html'), { query: reference ? { reference: itemId } : {} })
  return w
}
let pendingLink = ''
function receiveLink(value) {
  if (!/^pichub:\/\/(item|folder|smart)\/[0-9a-z-]{1,80}\/?$/i.test(value)) return
  pendingLink = value
  if (main && !main.isDestroyed()) {
    if (main.isMinimized()) main.restore()
    if (!process.env.PICHUB_HIDDEN) main.show()
    main.webContents.send('pichub-event', 'link')
  }
}
app.on('open-url', (event, value) => {
  event.preventDefault()
  receiveLink(value)
})
for (const arg of process.argv) receiveLink(arg)
function notify(cmd) {
  if (main && !main.isDestroyed()) {
    main.show()
    main.webContents.send('pichub-event', 'command', cmd)
  }
}
function menu() {
  const action = (label, accelerator, cmd) => ({ label, accelerator, click: () => notify(cmd) })
  const m = [
    ...(isMac
      ? [
          {
            label: 'PICHUB',
            submenu: [
              { role: 'about', label: '关于 PICHUB' },
              action('偏好设置…', 'CmdOrCtrl+,', 'settings'),
              { type: 'separator' },
              { role: 'hide', label: '隐藏 PICHUB' },
              { role: 'quit', label: '退出 PICHUB' }
            ]
          }
        ]
      : []),
    {
      label: '文件',
      submenu: [
        action('导入文件…', 'CmdOrCtrl+I', 'import'),
        action('导入文件夹…', 'CmdOrCtrl+Shift+I', 'importDir'),
        action('收藏链接…', 'CmdOrCtrl+L', 'link'),
        action('新建笔记…', 'CmdOrCtrl+N', 'note'),
        action('新建文件夹', 'CmdOrCtrl+Shift+N', 'folder'),
        { type: 'separator' },
        action('导出…', 'CmdOrCtrl+E', 'export'),
        action('管理资源库…', null, 'library'),
        { role: 'close', label: '关闭窗口' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '视图',
      submenu: [
        action('搜索素材', 'CmdOrCtrl+F', 'search'),
        action('快速跳转', 'CmdOrCtrl+J', 'jump'),
        action('检查器', 'CmdOrCtrl+Alt+I', 'inspector'),
        action('扫描重复项', null, 'dups'),
        { role: 'togglefullscreen', label: '切换全屏' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' }
      ]
    },
    {
      label: '帮助',
      submenu: [action('使用说明与快捷键', null, 'help'), action('浏览器采集扩展', null, 'extension')]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(m))
}
function dismissPreview() {
  if (isMac && main && !main.isDestroyed()) main.closeFilePreview()
  if (ref && !ref.isDestroyed()) ref.close()
}
function switchLibrary(dir) {
  const target = pathGuard(dir)
  if (busy || (locked && library)) throw Error('请结束当前任务并解锁后再切换资源库')
  if (root && root !== target && inside(root, target)) throw Error('请勿将新库放在当前资源库内')
  const next = new Library(target)
  try {
    next.state()
    // A replacement at the same path must not inherit a different catalog's capture settings.
    const previousCatalog = cfg.catalogs?.[target]
    const replaced = previousCatalog && previousCatalog !== next.catalogId
    const identifier = (!replaced && cfg.libraryIds?.[target]) || randomUUID()
    persist({
      catalogs: { ...cfg.catalogs, [target]: next.catalogId },
      ...(replaced ? { watchers: { ...cfg.watchers, [target]: null } } : {}),
      root: target,
      libraryIds: { ...cfg.libraryIds, [target]: identifier },
      recent: [target, ...cfg.recent.filter((x) => x !== target)].slice(0, 12)
    })
  } catch (e) {
    next.close()
    throw e
  }
  dismissPreview()
  library?.close()
  library = next
  root = target
  rev = randomUUID()
  watch()
  tell('switch', rev)
}
async function getState() {
  if (locked) return { locked: true, cfg: { theme: cfg.theme }, items: [], folders: [], prefs: {} }
  return {
    ...library.state(),
    root,
    rev,
    cfg: publicConfig(),
    bridgeReady: !!bridge,
    bridgeError,
    busy
  }
}
async function job(title, fn, refresh = true) {
  const version = rev
  while (busy && running) {
    try {
      await running
    } catch {}
    if (version !== rev || exiting) throw Error('资源库已切换或正在退出，已取消排队任务')
  }
  if (busy || exiting) throw Error('请等待当前任务完成')
  if (locked) throw Error('资源库已锁定')
  busy = true
  cancel = false
  tell('progress', { title, done: 0, total: 0 })
  try {
    running = Promise.resolve().then(fn)
    return await running
  } finally {
    busy = false
    running = null
    tell('progress', null)
    if (refresh) tell('changed')
  }
}
function opts(extra = {}) {
  return {
    preserveTree: true,
    duplicate: cfg.dup,
    ...extra,
    onProgress: (p) => tell('progress', { title: '导入素材', ...p }),
    cancelled: () => cancel
  }
}
function clean(n) {
  return (
    path
      .basename(String(n || '素材'))
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .slice(0, 160) || '素材'
  )
}
function safeURL(s) {
  let u = new URL(s)
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password)
    throw Error('仅支持 HTTP 或 HTTPS 地址')
  return u.href
}
async function saveBytes({
  bytes,
  name,
  bookmark = false,
  url = '',
  tags = [],
  folderId = '',
  note = '',
  duplicate,
  folders
}) {
  if (bookmark) {
    url = safeURL(url)
    name = clean(name || new URL(url).hostname).replace(/\.url$/i, '') + '.url'
    bytes = Buffer.from('[InternetShortcut]\r\nURL=' + url + '\r\n')
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pichub-'))
  try {
    const target = path.join(dir, clean(name))
    await fsp.writeFile(target, Buffer.from(bytes), { flag: 'wx' })
    const result = await library.importPaths(
      [target],
      opts({
        tags,
        folderId,
        folders: folders || [],
        note,
        url,
        preserveTree: false,
        duplicate: duplicate || cfg.dup
      })
    )
    if (!result.ids.length) {
      if (result.skipped) throw Object.assign(Error('重复素材已跳过'), { code: 'DUPLICATE_SKIPPED' })
      throw Error(String(result.errors[0]?.message || '导入失败'))
    }
    return { id: result.ids[0] }
  } finally {
    await fsp.rm(dir, { force: true, recursive: true })
  }
}
let bridgeQueue = Promise.resolve()
function enableBridge() {
  // Finish closing the previous listener before binding the same port again.
  bridgeQueue = bridgeQueue.then(restartBridge, restartBridge)
  return bridgeQueue
}
async function restartBridge() {
  await bridge?.close()
  bridge = null
  bridgeError = ''
  if (!cfg.bridge) return
  try {
    bridge = await startBridge({
      port: 47831,
      token: cfg.token,
      state: async (kind) => {
        if (locked) throw Error('资源库已锁定')
        const folders = [...library.folderMap().values()]
        return {
          items: kind === 'items' ? library.state().items : undefined,
          folders,
          name: library.name,
          libraryId: cfg.libraryIds[root]
        }
      },
      save: async (input, expectedLibrary, active, sameFolder) => {
        const r = await job('浏览器采集', async () => {
          if (!active()) return { closed: true }
          if (cfg.libraryIds[root] !== expectedLibrary || !sameFolder(library.folderMap()))
            return { changed: true }
          try {
            return await saveBytes(input)
          } catch (e) {
            if (e.code === 'DUPLICATE_SKIPPED') return { skipped: true }
            throw e
          }
        })
        if (r.id) tell('toast', '浏览器采集完成')
        return r
      }
    })
  } catch (e) {
    bridgeError = '浏览器连接未开启：' + e.message
  }
}
async function chooseFolder(w, title) {
  const r = await dialog.showOpenDialog(w, { title, properties: ['openDirectory', 'createDirectory'] })
  return r.canceled ? null : r.filePaths[0]
}
async function importFiles(paths, options = {}) {
  if (!paths?.length) return
  if (paths.some((p) => typeof p !== 'string' || !path.isAbsolute(p))) throw Error('文件路径无效')
  const safe = paths.map((p) => {
    try {
      return pathGuard(p)
    } catch {
      return p
    }
  })
  for (const p of safe)
    if (inside(root, p) || inside(p, root) || fs.existsSync(path.join(p, 'catalog.sqlite')))
      throw Error('请勿导入资源库自身或它的上层目录，合并库请使用库管理')
  return job('导入素材', async () => ({
    ...(await library.importPaths(safe, opts(options))),
    cancelled: cancel
  }))
}
let scanBusy = false
function watch() {
  clearInterval(watchTimer)
  const dir = cfg.watchers?.[root]
  if (!dir) return
  const seen = new Map(),
    myRoot = root,
    failures = new Map()
  // Existing files form a baseline. A later change must remain stable for two polls.
  try {
    for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!file.isFile()) continue
      const p = path.join(dir, file.name)
      try {
        const st = fs.statSync(p)
        seen.set(p, 'ok' + st.size + '-' + st.mtimeMs)
      } catch {}
    }
  } catch {
    tell('toast', '自动导入目录不可用，请在偏好设置中重新选择')
    return
  }
  const tick = setInterval(async () => {
    if (busy || locked || scanBusy || root !== myRoot || tick !== watchTimer) return
    scanBusy = true
    try {
      const files = await fsp.readdir(dir, { withFileTypes: true }),
        batch = []
      for (const f of files) {
        if (!f.isFile() || /^\./.test(f.name) || /\.(tmp|download|part|crdownload)$/i.test(f.name)) continue
        const name = path.join(dir, f.name)
        let st
        try {
          st = await fsp.lstat(name)
        } catch (error) {
          // Downloads can be renamed between the directory listing and this poll.
          if (error.code === 'ENOENT') continue
          throw error
        }
        if (!st.isFile()) continue
        const key = st.size + '-' + st.mtimeMs
        if (!st.size) continue
        if (seen.get(name) === key && (failures.get(name)?.time || 0) <= Date.now()) batch.push(name)
        else if (seen.get(name) !== 'ok' + key) seen.set(name, key)
      }
      const stillThere = new Set(files.map((f) => path.join(dir, f.name)))
      for (const p of seen.keys())
        if (!stillThere.has(p)) {
          seen.delete(p)
          failures.delete(p)
        }
      if (
        tick === watchTimer &&
        !busy &&
        !locked &&
        batch.length &&
        root === myRoot &&
        dir === cfg.watchers?.[root]
      ) {
        const result = await importFiles(batch, { preserveTree: false, duplicate: 'reuse' })
        const errors = new Set(result.errors.map((e) => e.path))
        for (const name of batch) {
          // A user cancellation consumes this version of the file. Only genuine failures retry.
          if (!errors.has(name) || result.cancelled) {
            seen.set(name, 'ok' + seen.get(name))
            failures.delete(name)
          } else {
            const count = (failures.get(name)?.count || 0) + 1
            failures.set(name, { count, time: Date.now() + Math.min(3600000, 2 ** count * 5000) })
          }
        }
        if (result.errors.length) tell('toast', '有文件未导入，将自动重试。请检查收件目录。')
      }
    } catch (e) {
      if (tick !== watchTimer) return
      clearInterval(tick)
      tell('toast', '自动导入已暂停：' + e.message)
    } finally {
      scanBusy = false
    }
  }, 3500)
  watchTimer = tick
}
const change = async (fn) => {
  if (busy) throw Error('当前任务尚未结束')
  let value = await fn()
  tell('changed')
  return value
}
async function capture() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()),
    size = display.size
  if (isMac && systemPreferences.getMediaAccessStatus('screen') === 'denied')
    throw Error('请在系统设置中允许 PICHUB 录屏后重试')
  const wasVisible = main.isVisible()
  try {
    if (wasVisible) main.hide()
    await new Promise((r) => setTimeout(r, 300))
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(size.width * display.scaleFactor),
        height: Math.round(size.height * display.scaleFactor)
      }
    })
    const target = sources.find((s) => s.display_id === String(display.id)) || sources[0]
    if (!target || target.thumbnail.isEmpty()) throw Error('未获得屏幕截图权限')
    const src = target.thumbnail.toDataURL()
    const choices = await desktopCapturer
      .getSources({ types: ['window'], thumbnailSize: { width: 1920, height: 1200 } })
      .catch(() => [])
    const windows = choices
      .filter((c) => !c.thumbnail.isEmpty() && c.name && c.name !== 'PICHUB')
      .slice(0, 16)
      .map((c) => ({ name: c.name, src: c.thumbnail.toDataURL() }))
    return { src, windows }
  } finally {
    if (wasVisible) main.show()
  }
}

const fingerprint = (p, s) => require('node:crypto').scryptSync(p, s, 32).toString('hex')
const verify = (p) => !cfg.pass || fingerprint(String(p), cfg.pass.salt) === cfg.pass.hash
function lock() {
  if (!cfg.pass) throw Error('请先在偏好设置中设置应用密码')
  if (busy) throw Error('请等待当前任务完成')
  locked = true
  rev = randomUUID()
  dismissPreview()
  tell('switch')
}
function toggleHotkey() {
  globalShortcut.unregisterAll()
  if (cfg.hotkey && !globalShortcut.register('CommandOrControl+Shift+Y', () => notify('capture')))
    cfg.hotkey = false
}
async function run(w, action, ...a) {
  if (action === 'state') return getState()
  if (action === 'window') {
    if (a[0] === 'close') w.close()
    if (a[0] === 'minimize') w.minimize()
    if (a[0] === 'max') w.isMaximized() ? w.unmaximize() : w.maximize()
    if (a[0] === 'top') w.setAlwaysOnTop(!!a[1])
    if (a[0] === 'opacity') w.setOpacity(Math.max(0.25, Math.min(1, Number(a[1]))))
    if (a[0] === 'present') {
      const active = presenting.has(w)
      if (a[1] && !active && !w.isFullScreen()) {
        presenting.add(w)
        if (isMac) w.setSimpleFullScreen(true)
        else w.setFullScreen(true)
      } else if (!a[1] && active) {
        presenting.delete(w)
        if (isMac) w.setSimpleFullScreen(false)
        else w.setFullScreen(false)
      }
    }
    return
  }
  if (action === 'unlock') {
    if (!locked) return
    if (!verify(a[0])) throw Error('密码不正确')
    locked = false
    tell('switch')
    return
  }
  if (locked) throw Error('请先解锁')
  // Bind native dialogs and asynchronous result delivery to one unlocked catalog.
  const issued = rev
  function ensureCurrent() {
    if (issued !== rev || locked || exiting || w.isDestroyed())
      throw Error('资源库已切换或锁定，本次操作已取消')
  }
  async function inScope(operation) {
    const result = await operation
    ensureCurrent()
    return result
  }
  const [p, q] = a
  switch (action) {
    case 'pick': {
      const r = await dialog.showOpenDialog(w, {
        title: '导入素材',
        properties: [p === 'dir' ? 'openDirectory' : 'openFile', 'multiSelections']
      })
      ensureCurrent()
      return r.canceled ? null : importFiles(r.filePaths, q)
    }
    case 'import':
      return importFiles(p, q)
    case 'bytes':
      return job('保存素材', () => saveBytes(p))
    case 'paste': {
      const text = clipboard.readText().trim()
      if (/^pichub:\/\//i.test(text)) return { text }
      const link = clipboard.read('public.file-url') || clipboard.read('text/uri-list')
      if (link?.startsWith('file:'))
        return importFiles(
          link
            .trim()
            .split(/\r?\n/)
            .map((s) => require('node:url').fileURLToPath(s)),
          p
        )
      const img = clipboard.readImage()
      if (!img.isEmpty())
        return job('粘贴图片', () =>
          saveBytes({ name: '剪贴板 ' + Date.now() + '.png', bytes: img.toPNG(), ...p })
        )
      return { text }
    }
    case 'link':
      if (!Array.isArray(p?.urls) || !p.urls.length || p.urls.some((u) => typeof u !== 'string'))
        throw Error('请提供有效的链接列表')
      return job('收藏链接', async () => {
        const ids = [],
          errors = []
        for (const [idx, address] of p.urls.entries()) {
          tell('progress', { title: '收藏链接', done: idx, total: p.urls.length, name: address })
          if (cancel) return { ids, errors, cancelled: true, remaining: p.urls.slice(idx) }
          try {
            const url = safeURL(address)
            let r
            if (p.bookmark)
              r = await saveBytes({ ...p, bookmark: true, url, name: p.name || new URL(url).hostname })
            else {
              transfer = new AbortController()
              const signal = AbortSignal.any([transfer.signal, AbortSignal.timeout(25000)])
              const response = await fetch(url, { signal, credentials: 'omit' })
              if (!response.ok || !response.body) throw Error('下载失败 ' + response.status)
              const type = response.headers.get('content-type')?.split(';')[0]
              const ext = Object.keys(mime).find((k) => mime[k] === type)
              if (!ext || !type.startsWith('image/')) throw Error('请使用图片直链，网页请保存为书签')
              const data = []
              let len = 0
              for await (const chunk of response.body) {
                len += chunk.length
                if (len > 80 * 1024 * 1024) throw Error('超过 80 MB')
                data.push(chunk)
              }
              const base = clean(
                p.name || decodeURIComponent(path.basename(new URL(url).pathname)) || '网络图片'
              ).replace(/\.[A-Za-z0-9]{1,6}$/, '')
              if (cancel) return { ids, errors, cancelled: true, remaining: p.urls.slice(idx) }
              r = await saveBytes({ ...p, url, name: base + '.' + ext, bytes: Buffer.concat(data) })
            }
            ids.push(r.id)
          } catch (e) {
            if (cancel) return { ids, errors, cancelled: true, remaining: p.urls.slice(idx) }
            errors.push({ url: address, message: e.message })
          } finally {
            transfer = undefined
          }
        }
        return { ids, errors, cancelled: cancel, remaining: [] }
      })
    case 'cancel':
      cancel = true
      transfer?.abort()
      return
    case 'folder':
      return change(() => library.folder(p))
    case 'removeFolder':
      return change(() => library.removeFolder(p, q))
    case 'patch':
      return change(() => library.patch(p, q))
    case 'extras':
      return inScope(
        require('./extras.cjs').run(p, q, {
          library,
          fileFor: (...args) => {
            ensureCurrent()
            return fileFor(...args)
          },
          ensureCurrent
        })
      )
    case 'dups': {
      const ids = p ? new Set(p) : null
      return inScope(
        require('./tools.cjs').duplicateGroups(
          library.state().items.filter((i) => !i.trashed && (!ids || ids.has(i.id))),
          q,
          library.root
        )
      )
    }
    case 'multi':
      return change(() => library.patchMany(p, { restore: q === 'restore' }))
    case 'prefs':
      return change(() => library.setPrefs(p))
    case 'purge':
      return change(() => library.purge(p))
    case 'rebuild':
      return job('刷新预览和文件信息', () => library.rebuild(p))
    case 'linkTarget': {
      if (w !== main) return
      const target = pendingLink
      pendingLink = ''
      return target
    }
    case 'findByImage': {
      const response = await dialog.showOpenDialog(w, {
        title: '选择参考图',
        filters: [
          {
            name: '图像',
            extensions: ['png', 'jpeg', 'jpg', 'gif', 'webp', 'avif', 'bmp', 'heic', 'tiff', 'svg']
          }
        ],
        properties: ['openFile']
      })
      ensureCurrent()
      if (response.canceled) return
      const src = response.filePaths[0],
        dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pichub-ref-'))
      try {
        const thumb = path.join(dir, 'ref.jpg')
        const r = await require('./media.cjs').analyze(src, thumb)
        ensureCurrent()
        if (!r.phash || !r.thumb) throw Error('无法识别这张参考图')
        return {
          phash: r.phash,
          colors: r.colors,
          meta: { colorWeights: r.meta.colorWeights },
          src: 'data:image/jpeg;base64,' + (await inScope(fsp.readFile(thumb))).toString('base64'),
          name: path.basename(src)
        }
      } finally {
        await fsp.rm(dir, { force: true, recursive: true })
      }
    }
    case 'capture':
      return inScope(capture())
    case 'quickLook':
      if (isMac) w.previewFile(fileFor(p))
      return
    case 'cover': {
      const version = rev
      let bytes = q
      if (q === 'pick') {
        const response = await dialog.showOpenDialog(w, {
          title: '选择封面',
          filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tif', 'tiff', 'avif'] }],
          properties: ['openFile']
        })
        if (response.canceled) return
        const f = response.filePaths[0]
        if ((await fsp.stat(f)).size > 80 * 1024 * 1024) throw Error('封面文件请小于 80 MB')
        bytes = await fsp.readFile(f)
      }
      if (q === 'paste') {
        const img = clipboard.readImage()
        if (img.isEmpty()) throw Error('剪贴板中没有图片')
        bytes = img.toPNG()
      }
      if (version !== rev) throw Error('资源库已切换，请重试')
      await job('更新封面', () => library.cover(p, bytes))
      return true
    }
    case 'copy':
      clipboard.writeText(String(p))
      return
    case 'copyImage': {
      const img = nativeImage.createFromPath(fileFor(p, !!q))
      if (img.isEmpty()) throw Error('此格式无法直接复制为图片')
      clipboard.writeImage(img)
      return
    }
    case 'path':
      return fileFor(p)
    case 'reveal':
      shell.showItemInFolder(fileFor(p))
      return
    case 'open': {
      const file = fileFor(p)
      if (
        !/\.(png|jpe?g|psd|gif|bmp|svg|heif|heic|webp|avif|tif{1,2}|ico|pdf|ai|xd|indd|afdesign|sketch|mp[34]|mov|m4[va]|wav|webm|mkv|flac|aac|ogg|obj|glb|ttf|otf|woff2?|txt|md|csv|cr[23]|dng|arw|nef)$/i.test(
          file
        )
      ) {
        shell.showItemInFolder(file)
        return
      }
      const msg = await shell.openPath(file)
      if (msg) throw Error(msg)
      return
    }
    case 'external':
      return shell.openExternal(safeURL(p))
    case 'reference':
      if (ref && !ref.isDestroyed()) ref.close()
      ref = windowFor(true, p)
      ref.once('closed', function () {
        if (ref === this) ref = null
      })
      return
    case 'backup':
    case 'export': {
      const dir =
        q?.dest && process.env.PICHUB_TEST_HOME
          ? pathGuard(q.dest)
          : await chooseFolder(w, action === 'backup' ? '选择备份位置' : '选择导出位置')
      ensureCurrent()
      if (!dir) return
      if (inside(root, pathGuard(dir))) throw Error('请选择当前资源库之外的位置')
      return job(
        '正在写入文件',
        () => (action === 'backup' ? library.backup(dir) : library.exportTo(p, dir, q || {})),
        false
      )
    }
    case 'merge': {
      const answer = await dialog.showOpenDialog(w, {
        title: p === 'legacy' ? '选择旧版 .library 素材库' : '合并资源库或导入 PICHUB 素材包',
        filters: p === 'pack' ? [{ name: 'PICHUB 素材包', extensions: ['pichubpack'] }] : [],
        properties:
          p === 'pack' ? ['openFile'] : ['openDirectory', ...(isMac ? ['treatPackageAsDirectory'] : [])]
      })
      ensureCurrent()
      if (answer.canceled) return
      return job('导入资源库', () => library.merge(answer.filePaths[0]))
    }
    case 'newLibrary':
    case 'openLibrary':
    case 'recent': {
      let target
      if (action === 'newLibrary') {
        const result = await dialog.showSaveDialog(w, {
          title: '创建资源库',
          defaultPath: '新资源库.pichub',
          buttonLabel: '创建'
        })
        ensureCurrent()
        if (result.canceled) return
        target = result.filePath.replace(/\.pichub$/i, '') + '.pichub'
        if (inside(root, target)) throw Error('请选择当前库之外的位置')
        if (busy) throw Error('请等待当前任务结束再创建资源库')
        fs.mkdirSync(target)
      } else {
        target =
          action === 'recent' && cfg.recent.includes(p) ? p : await chooseFolder(w, '选择 .pichub 资源库文件夹')
        ensureCurrent()
        if (!target) return
        if (!fs.existsSync(path.join(target, 'catalog.sqlite')))
          throw Error('请选择包含 catalog.sqlite 的 PICHUB 资源库')
      }
      if (busy) throw Error('请等待当前任务结束再切换资源库')
      switchLibrary(target)
      return root
    }
    case 'showLibrary':
      return shell.openPath(root)
    case 'extensionDir':
      return shell.openPath(
        app.isPackaged ? path.join(process.resourcesPath, 'PICHUB-extension') : path.join(ROOT, 'extension')
      )
    case 'pair':
      if (!bridge) throw Error('请先开启浏览器采集')
      clipboard.writeText(cfg.token)
      return
    case 'password': {
      if (!verify(p)) throw Error('原密码不正确')
      const salt = randomBytes(16).toString('hex')
      if (typeof q !== 'string' || (q && q.length < 4)) throw Error('新密码至少需要 4 位')
      persist({ pass: q ? { salt, hash: fingerprint(q, salt) } : null })
      tell('changed')
      return
    }
    case 'lock':
      return lock()
    case 'config': {
      checkOptions(p)
      const options = {}
      for (const k of ['theme', 'dup', 'bridge', 'hotkey']) if (Object.hasOwn(p, k)) options[k] = p[k]
      if (p.renew) options.token = randomBytes(32).toString('hex')
      persist(options)
      if ('bridge' in p || p.renew) await enableBridge()
      if ('hotkey' in p) toggleHotkey()
      tell('changed')
      return { ready: !!bridge, hotkey: cfg.hotkey, bridgeError }
    }
    case 'watch': {
      const dir = p ? await chooseFolder(w, '选择自动导入收件目录') : null
      ensureCurrent()
      if (p && !dir) return
      if (dir && (inside(root, pathGuard(dir)) || inside(pathGuard(dir), root)))
        throw Error('请选择与当前资源库分开的目录')
      persist({ watchers: { ...cfg.watchers, [root]: dir ? pathGuard(dir) : null } })
      watch()
      tell('changed')
      return
    }
    default:
      throw Error('不支持的操作')
  }
}
ipcMain.handle('pichub', async (event, action, ...args) => {
  const w = BrowserWindow.fromWebContents(event.sender)
  if (!w || !windows.has(event.sender) || event.senderFrame !== event.sender.mainFrame)
    throw Error('请求来源无效')
  try {
    return await run(w, action, ...args)
  } catch (error) {
    throw Error(error.message || String(error))
  }
})
ipcMain.on('pichub-drag', (e, id) => {
  try {
    if (!windows.has(e.sender) || e.senderFrame !== e.sender.mainFrame) return
    const file = fileFor(id)
    let img
    try {
      img = nativeImage.createFromPath(fileFor(id, true))
    } catch {}
    if (!img || img.isEmpty()) img = nativeImage.createFromPath(icon)
    e.sender.startDrag({ file, icon: img.resize({ width: 80 }) })
  } catch {}
})
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_e, args) => {
    args.forEach(receiveLink)
    main?.show()
  })
  app.on('activate', () => {
    if (main && !main.isDestroyed()) main.show()
  })
  app.on('before-quit', (e) => {
    exiting = true
    if (busy && running) {
      e.preventDefault()
      cancel = true
      transfer?.abort()
      running.then(
        () => app.quit(),
        () => app.quit()
      )
      return
    }
    exiting = true
  })
  app.on('will-quit', () => {
    clearInterval(watchTimer)
    globalShortcut.unregisterAll()
    bridge?.close()
    library?.close()
  })
  app.on('window-all-closed', () => app.quit())
  app
    .whenReady()
    .then(async () => {
      cfg = loadSettings(configPath, defaults)
      protocol.handle('pichub-media', media)
      session.defaultSession.setPermissionRequestHandler((wc, permission, cb) =>
        cb(permission === 'clipboard-sanitized-write' && windows.has(wc))
      )
      app.setAboutPanelOptions({
        applicationName: 'PICHUB',
        applicationVersion: app.getVersion(),
        copyright: 'PICHUB · 本地素材管理'
      })
      const base = path.join(user, '资源库', '我的资源库.pichub')
      fs.mkdirSync(base, { recursive: true })
      let missing =
        cfg.root && cfg.root !== base && !fs.existsSync(path.join(cfg.root, 'catalog.sqlite')) ? cfg.root : ''
      if (missing) cfg.root = ''
      locked = !!cfg.pass
      try {
        switchLibrary(cfg.root || base)
      } catch (e) {
        if (cfg.root === base || !cfg.root) throw e
        missing = cfg.root
        switchLibrary(base)
      }
      await enableBridge()
      toggleHotkey()
      main = windowFor()
      menu()
      if (missing && !locked)
        main.webContents.once('did-finish-load', () =>
          tell('toast', '上次使用的资源库不可用。已打开默认库，可在资源库管理中重新选择。')
        )
      main.on('close', (e) => {
        if (!exiting && busy) {
          e.preventDefault()
          tell('toast', '请等待任务完成，或先取消当前任务')
          return
        }
        if (ref && !ref.isDestroyed()) ref.close()
      })
    })
    .catch((e) => {
      console.error(e)
      if (!process.env.PICHUB_TEST_HOME) dialog.showErrorBox('PICHUB 启动失败', String(e.message))
      app.exit(1)
    })
}
