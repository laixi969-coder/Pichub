'use strict'

// Only loaded in the popup and trusted background. Never inject into web pages.
const endpoint = 'http://127.0.0.1:47831/v1/'
const limit = 12 * 1024 * 1024
async function desktop(token, route, data) {
  let response
  try {
    response = await fetch(endpoint + route, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, ...(data && { 'Content-Type': 'application/json' }) },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(45000)
    })
  } catch {
    throw Object.assign(
      new Error(
        data ? '采集连接中断，请先核对桌面端再重试。' : '无法连接 PICHUB，请检查桌面端是否已打开采集。'
      ),
      { disconnected: true }
    )
  }
  const result = await response.json().catch(() => null)
  if (!result || (response.ok && data && !result.id && !result.skipped))
    throw Object.assign(new Error('无法确认收藏结果，请检查桌面端。'), { disconnected: true })
  if (!response.ok)
    throw Object.assign(new Error(result.error || '采集失败，请重试。'), { status: response.status })
  return result
}

// 1.1 uses the desktop's opaque library ID. With 1.0, fail closed if the
// library name changed or none of its original folders can be recognized.
function libraryKey(library) {
  return library.libraryId ? 'id:' + library.libraryId : 'legacy:' + library.name
}
function folderPath(folders, id) {
  if (!id) return '待整理'
  const parts = [],
    seen = new Set()
  while (id) {
    const folder = folders.get(id)
    if (!folder || seen.has(id)) return ''
    parts.unshift(folder.name)
    seen.add(id)
    id = folder.parentId
  }
  return parts.join(' / ')
}
function isDestination(current, key, anchor, fields, path) {
  if (key !== libraryKey(current)) return false
  const folders = new Map(current.folders.map((f) => [f.id, f]))
  if (!current.libraryId && anchor && !folders.has(anchor)) return false
  return folderPath(folders, fields.folderId) === path
}

// Keep a small per-library history of successful captures, never notes or URLs.
async function choices(library, fields) {
  const { recent = [], lastFolder } = await api.storage.local.get(['recent', 'lastFolder'])
  const key = libraryKey(library)
  const ids = new Set(library.folders.map((f) => f.id))
  const old = recent.find((r) => r.key === key && (!r.anchor || ids.has(r.anchor)))
  const selected = fields?.folderId ?? old?.selected ?? lastFolder
  const next = {
    key,
    anchor: library.libraryId ? null : library.folders[0]?.id,
    selected: ids.has(selected) ? selected : '',
    folders: (old?.folders || []).filter((f) => ids.has(f.id)),
    tags: old?.tags || []
  }
  if (fields) {
    if (next.selected) {
      const id = next.selected
      const count = (next.folders.find((f) => f.id === id)?.count || 0) + 1
      next.folders = [{ id, count }, ...next.folders.filter((f) => f.id !== id)].slice(0, 12)
    }
    next.tags = [...new Set([...fields.tags, ...next.tags])].slice(0, 12)
  }
  if (fields || lastFolder !== undefined || (old && next.folders.length !== old.folders.length)) {
    await api.storage.local.set({ recent: [next, ...recent.filter((r) => r.key !== key)].slice(0, 8) })
    if (lastFolder !== undefined) await api.storage.local.remove('lastFolder')
  }
  return next
}

function filename(img, pageTitle) {
  let base = ''
  if (!img.url.startsWith('data:')) {
    const value = new URL(img.url).pathname.split('/').pop() || ''
    try {
      base = decodeURIComponent(value)
    } catch {
      base = value
    }
  }
  return (img.title || base || pageTitle || '网页图片').slice(0, 180)
}
async function imageData(url) {
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal: AbortSignal.timeout(18000)
  })
  if (!response.ok) throw new Error('图片源站拒绝访问，可改用截图。')
  const mime = response.headers.get('content-type')?.split(';')[0].toLowerCase()
  if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(mime)) throw new Error('暂不支持此图片格式，请改用截图。')
  const reader = response.body.getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new Error('单张图片不能超过 12 MB。')
    }
    parts.push(value)
  }
  return new Promise((resolve, reject) => {
    const file = new FileReader()
    file.onload = () => resolve(file.result)
    file.onerror = () => reject(new Error('图片读取失败。'))
    file.readAsDataURL(new Blob(parts, { type: mime }))
  })
}
