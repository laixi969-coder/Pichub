export const split = (v) => [
  ...new Set(
    String(v || '')
      .split(/[,，、\n]+/)
      .map((x) => x.trim())
      .filter(Boolean)
  )
]
export const family = (ext) => {
  if (
    /^(jpe?g|png|gif|bmp|tiff?|avif|webp|apng|svg|heic|heif|ico|raw|arw|dng|cr[23]|nef|jfif|jxl|psd|ai|xd|sketch)$/.test(
      ext
    )
  )
    return '图片'
  if (/^(mp4|m4v|mov|webm|mkv|avi|mts|wmv|flv|mpe?g|ts)$/.test(ext)) return '视频'
  if (/^(mp3|wav|flac|aac|m4a|ogg|aiff|opus)$/.test(ext)) return '音频'
  if (/^(woff2?|ttf|otf|ttc)$/.test(ext)) return '字体'
  if (/^(txt|pdf|md|docx?|pptx?|xlsx?|csv|rtf)$/.test(ext)) return '文档'
  if (/^(obj|stl|glb)$/.test(ext)) return '模型'
  if (ext === 'url') return '书签'
  return '其他'
}
const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
const col = (s) => [1, 3, 5].map((n) => parseInt(s.slice(n, n + 2), 16))
export function colorDiff(a, b) {
  const [r, g, k] = col(a),
    [x, y, z] = col(b)
  return Math.hypot(r - x, g - y, k - z)
}
export function namesFor(folders) {
  const by = new Map(folders.map((f) => [f.id, f]))
  return new Map(
    folders.map((f) => {
      let p = f,
        labels = [],
        seen = new Set()
      while (p && !seen.has(p.id)) {
        seen.add(p.id)
        labels.unshift(p.name)
        p = by.get(p.parentId)
      }
      return [f.id, labels.join(' / ')]
    })
  )
}
export function descendants(folders, id) {
  const ids = new Set([id])
  for (const id of ids) for (const f of folders) if (f.parentId === id) ids.add(f.id)
  return ids
}
export const needsReview = (item) => !item.trashed && !item.folders.length && !item.reviewed
export function sourceHost(raw) {
  const url = typeof raw === 'string' ? raw.trim() : ''
  if (!/^https?:\/\//i.test(url)) return ''
  try {
    return new URL(url).hostname.replace(/^www\./i, '').replace(/\.$/, '')
  } catch {
    return ''
  }
}

export function sourceName(url) {
  return sourceHost(url) || (url ? '其他来源' : '无来源网址')
}
export const pathMatches = (path, query) =>
  norm(query)
    .trim()
    .split(/\s+/)
    .every((term) => norm(path).includes(term))
export function match(item, f = {}, map = new Map()) {
  const checks = []
  const { width: w, height: h } = item
  if (f.text) {
    const text = norm(
      [
        item.name,
        item.ext,
        item.url,
        item.note,
        item.meta?.body,
        ...item.tags,
        ...item.folders.map((id) => map.get(id)),
        ...item.annotations.map((a) => a.text)
      ].join(' ')
    )
    checks.push(
      norm(f.text)
        .trim()
        .split(/\s+/)
        .every((q) => text.includes(q))
    )
  }
  if (f.source) checks.push(sourceName(item.url) === f.source)
  if (f.kind) checks.push(family(item.ext) === f.kind)
  if (f.ext) checks.push(split(norm(f.ext).replace(/\./g, '')).includes(item.ext))
  if (f.rating) checks.push(f.rating === 'none' ? item.rating === 0 : item.rating >= +f.rating)
  if (f.pin) checks.push(!!item.pinned)
  if (f.shape)
    checks.push(
      !!(w && h) &&
        (f.shape === '横向'
          ? w > h
          : f.shape === '竖向'
            ? h > w
            : f.shape === '方形'
              ? w === h
              : f.shape === '全景'
                ? w >= 2 * h
                : h >= 2 * w)
    )
  if (f.tag) for (const name of split(f.tag)) checks.push(item.tags.includes(name))
  if (f.folder) checks.push(item.folders.includes(f.folder))
  if (f.tone) checks.push(item.meta?.grayscale === (f.tone === '灰度'))
  if (f.color) checks.push(item.colors.some((c) => colorDiff(f.color, c) < +(f.tolerance || 65)))
  if (f.blank)
    checks.push(
      f.blank === 'folder'
        ? !item.folders.length
        : f.blank === 'tag'
          ? !item.tags.length
          : f.blank === 'note'
            ? !item.note
            : f.blank === 'url'
              ? !item.url
              : !item.annotations.length
    )
  if (f.since) checks.push(item.added >= Date.now() - Number(f.since) * 86400000)
  // A range is one predicate even when other conditions are combined with OR.
  if (f.after || f.until)
    checks.push(
      (!f.after || item.added >= new Date(f.after + 'T00:00:00').getTime()) &&
        (!f.until || item.added <= new Date(f.until + 'T23:59:59.999').getTime())
    )
  if (f.modified) checks.push(item.modified >= new Date(f.modified + 'T00:00:00').getTime())
  if (f.camera) checks.push(norm(JSON.stringify(item.meta)).includes(norm(f.camera)))
  for (const [k, v] of [
    ['width', w],
    ['height', h],
    ['duration', item.duration],
    ['size', item.size / 1048576],
    ['bpm', item.meta?.bpm],
    ['iso', item.meta?.iso]
  ]) {
    const min = f[k],
      max = f[k + 'Max']
    if (min || max) checks.push(+v > 0 && (!min || +v >= +min) && (!max || +v <= +max))
  }
  return !checks.length || (f.any ? checks.some(Boolean) : checks.every(Boolean))
}
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
export function resultList(state, scope, query, filters, order, desc, names) {
  const accept = scopeMatcher(state, scope, names)
  const narrowed = !!Object.keys(filters).length,
    terms = query.trim() ? { text: query } : null
  const list = state.items.filter(
    (i) =>
      (scope[0] === 'trash') === !!i.trashed &&
      accept(i) &&
      (!terms || match(i, terms, names)) &&
      (!narrowed || match(i, filters, names))
  )
  return list.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (desc ? -1 : 1) *
        (typeof a[order] === 'string' ? collator.compare(a[order], b[order]) : a[order] - b[order]) ||
      b.added - a.added ||
      a.id.localeCompare(b.id)
  )
}

// A saved search keeps its parent scope, free text and rules as separate AND clauses.
function scopeMatcher(state, [mode, key], names, seen = new Set()) {
  switch (mode) {
    case 'folder': {
      const sub = descendants(state.folders, key)
      return (i) => i.folders.some((id) => sub.has(id))
    }
    case 'smart': {
      const smart = state.prefs.smart?.find((g) => g.id === key)
      if (!smart || seen.has(key)) return () => false
      seen.add(key)
      const base = scopeMatcher(state, smart.scope || ['all'], names, seen)
      return (i) =>
        base(i) && (!smart.query || match(i, { text: smart.query }, names)) && match(i, smart.rules, names)
    }
    case 'inbox':
      return needsReview
    case 'shortlist':
      return (i) => !!i.shortlisted
    case 'tag':
      return (i) => i.tags.includes(key)
    case 'unfiled':
      return (i) => !i.folders.length
    case 'untagged':
      return (i) => !i.tags.length
    case 'recent': {
      const cutoff = Date.now() - 7 * 86400000
      return (i) => i.added >= cutoff
    }
    case 'pinned':
      return (i) => !!i.pinned
    default:
      return () => true
  }
}
export const cleanRules = (rules) => {
  const next = { ...rules }
  if (!next.color) delete next.tolerance
  if (!Object.keys(next).some((k) => k !== 'any')) delete next.any
  return next
}
