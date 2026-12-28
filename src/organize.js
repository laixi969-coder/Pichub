import { family, sourceHost } from './filter.js'

export const templates = {
  type: { label: '按类型命名', folders: {} },
  design: {
    label: '设计资料',
    folders: {
      图片: '图像参考',
      视频: '动效参考',
      音频: '声音灵感',
      字体: '字体样张',
      文档: '设计文档',
      模型: '三维素材',
      书签: '设计网站'
    }
  },
  film: {
    label: '视频创作',
    folders: {
      图片: '画面参考',
      视频: '镜头素材',
      音频: '音乐与音效',
      字体: '字幕字体',
      文档: '脚本与文案',
      模型: '场景模型',
      书签: '参考链接'
    }
  }
}

const clean = (value) =>
  String(value || '')
    .normalize('NFC')
    .trim()
export const folded = (value) => clean(value).normalize('NFKC').toLowerCase()

// Use only the supplied IDs. An empty selection must never expand to the entire library.
export function selectedItems(items, ids) {
  const byId = new Map(items.filter((i) => !i.trashed).map((i) => [i.id, i]))
  return [...new Set(ids || [])].map((id) => byId.get(id)).filter(Boolean)
}

function prefix(name) {
  const stem = clean(name).normalize('NFKC')
  const label =
    stem.match(/^[【[(]([^】\])]+)[】\])]/)?.[1] || stem.split(/[\s_.—–\-·]+/, 1)[0].replace(/\(?\d+\)?$/, '')
  return clean(label)
}

// A single winner per item avoids double-counting multi-tagged assets. Ties keep tag order.
export function groupItems(items, mode) {
  const clues = items.map((i) => {
    if (mode === 'domain') return [sourceHost(i.url)]
    if (mode === 'tag') return i.tags.map(clean)
    if (mode === 'prefix') return [prefix(i.name)]
    return [family(i.ext)]
  })
  const shared = mode === 'tag' || mode === 'prefix'
  const frequencies = new Map()
  if (shared)
    for (const labels of clues)
      for (const key of new Set(labels.map(folded))) {
        if (key) frequencies.set(key, (frequencies.get(key) || 0) + 1)
      }
  const groups = new Map()
  for (let n = 0; n < items.length; n++) {
    let name = clues[n][0]
    if (shared) {
      name = ''
      let best = 1
      for (const label of clues[n]) {
        const count = frequencies.get(folded(label)) || 0
        if (count > best) {
          best = count
          name = label
        }
      }
    }
    const key = mode + ':' + folded(name)
    if (!groups.has(key))
      groups.set(key, {
        key,
        known: !!name,
        label: name || { domain: '无有效来源', tag: '无共同标签', prefix: '无共同前缀' }[mode],
        items: []
      })
    groups.get(key).items.push(items[n])
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.known) - Number(a.known) ||
      b.items.length - a.items.length ||
      a.label.localeCompare(b.label, 'zh-CN', { numeric: true })
  )
}

// Choices are local drafts. Only root names are eligible for automatic reuse.
// Nested destinations are identified explicitly by ID, even when their names coincide.
export function planGroups(groups, folders, choices, selection, template = 'type') {
  const existing = new Map(folders.map((f) => [f.id, f]))
  const roots = new Map()
  for (const f of folders)
    if (!f.parentId) {
      const key = folded(f.name)
      if (!roots.has(key)) roots.set(key, [])
      roots.get(key).push(f)
    }
  const create = new Map(),
    changes = [],
    targets = new Set()
  let checked = 0,
    already = 0,
    invalid = 0
  const previews = groups.map((group) => {
    const suggested = group.key.startsWith('type:')
      ? templates[template].folders[group.label] || group.label
      : group.label
    const value = group.known ? suggested : '待分类'
    const auto = roots.get(folded(value))
    const choice = choices.get(group.key) || { folderId: auto?.length === 1 ? auto[0].id : '', name: value }
    const name = clean(choice.name)
    const matches = roots.get(folded(name)) || []
    const match = choice.folderId
      ? existing.get(choice.folderId)
      : matches.length === 1
        ? matches[0]
        : matches.find((f) => f.name === name)
    let error = ''
    if (choice.folderId && !match) error = '目标文件夹已移除，请重新选择'
    else if (!choice.folderId && (!name || name === '.' || name === '..' || /[\u0000-\u001f]/.test(name)))
      error = '请输入有效的文件夹名称'
    else if (!match && matches.length > 1) error = '有多个相似名称，请直接选择已有文件夹'
    const key = match ? match.id : 'new:' + folded(name)
    const included = group.items.filter((i) => selection.get(i.id) ?? group.known)
    const pending = included.filter((i) => !match || !i.folders.includes(match.id))
    checked += included.length
    already += included.length - pending.length
    if (pending.length) {
      if (error) invalid += pending.length
      else {
        if (!match && !create.has(key)) create.set(key, name)
        targets.add(key)
        for (const i of pending) changes.push([i.id, key])
      }
    }
    return {
      ...group,
      choice,
      error,
      destination: match?.name || create.get(key) || name,
      folder: match,
      included: included.length,
      changed: pending.length
    }
  })
  return { groups: previews, changes, create, checked, already, invalid, targets: targets.size }
}

export async function applyPlan(plan, call, multi) {
  if (plan.invalid) throw Error('请先检查目标文件夹名称')
  if (!plan.changes.length) return
  const created = new Map()
  for (const [key, name] of plan.create) {
    const folder = await call('folder', { name, parentId: null })
    if (!folder?.id) throw Error('未能创建文件夹「' + name + '」')
    created.set(key, folder.id)
  }
  const entries = plan.changes.map(([id, key]) => [id, { addFolders: [created.get(key) ?? key] }])
  await multi(entries)
}
