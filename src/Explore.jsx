import React, { useState, useMemo } from 'react'
import {
  Folder,
  Tag,
  Globe,
  ChevronRight,
  Search,
  Layers,
  X,
  BookmarkPlus,
  SlidersHorizontal,
  ArrowRight,
  Inbox,
  Check
} from 'lucide-react'
import { family, sourceName, split, cleanRules, colorDiff, pathMatches } from './filter'
const labels = {
  text: '包含',
  kind: '类型',
  shape: '形状',
  since: '最近',
  blank: '缺少',
  rating: '评分',
  tone: '色彩',
  ext: '格式',
  source: '来源',
  folder: '文件夹',
  tag: '标签',
  color: '主色',
  camera: '相机',
  after: '起始',
  until: '截止',
  modified: '修改于',
  width: '宽度',
  height: '高度',
  duration: '时长',
  size: '大小',
  iso: 'ISO',
  bpm: 'BPM'
}
const missing = { folder: '分类', tag: '标签', note: '备注', url: '来源', annotation: '标注' }
function describe(k, v, names) {
  if (k === 'pin') return '已置顶'
  if (k === 'folder') return names.get(v) || '分类已删除'
  if (k === 'blank') return '缺少' + missing[v]
  if (k === 'rating') return v === 'none' ? '未评分' : v + ' 星及以上'
  if (k === 'since') return '最近 ' + v + ' 天'
  const key = k.replace(/Max$/, '')
  return (
    (labels[key] || key) +
    (k !== key ? ' ≤ ' : ['width', 'height', 'size', 'duration', 'iso', 'bpm'].includes(k) ? ' ≥ ' : ' · ') +
    v
  )
}
export function FilterTrail({ query, setQ, filters, filter, names, save, edit, wideSearch }) {
  const remove = (key, part) => {
    const draft = { ...filters }
    if (key === 'tag' && split(draft.tag).length > 1)
      draft.tag = split(draft.tag)
        .filter((t) => t !== part)
        .join(', ')
    else delete draft[key]
    filter(cleanRules(draft))
  }
  const rows = Object.entries(filters).filter(([k]) => !['any', 'tolerance'].includes(k))
  return (
    <div className="trail">
      {!!rows.length && (
        <button onClick={edit} title="编辑条件">
          <SlidersHorizontal size={14} />
          {filters.any ? '任一' : '全部'}
        </button>
      )}
      {query && (
        <button className="rule-value" onClick={() => setQ('')} title="移除搜索词">
          <Search size={12} />
          <span>{query}</span>
          <X size={12} />
        </button>
      )}
      {rows.map(([k, v]) =>
        (k === 'tag' ? split(v) : [v]).map((p) => (
          <button
            className="rule-value"
            key={k + p}
            title={'移除' + describe(k, p, names)}
            onClick={() => remove(k, p)}
          >
            {k === 'color' && <i style={{ background: p }} />}
            <span>{describe(k, p, names)}</span>
            <X size={12} />
          </button>
        ))
      )}
      {wideSearch && (
        <button className="text-action" onClick={wideSearch}>
          在全库查找
        </button>
      )}
      <div className="spacer" />
      {save && (
        <button title="保存为智能文件夹" aria-label="保存为智能文件夹" className="text-action" onClick={save}>
          <BookmarkPlus size={14} />
          保存
        </button>
      )}
      <button
        onClick={() => {
          setQ('')
          filter({})
        }}
      >
        清除筛选
      </button>
    </div>
  )
}
function aggregate(items) {
  const buckets = { kind: new Map(), shape: new Map(), source: new Map(), tag: new Map(), palette: new Map() }
  function add(key, x) {
    const m = buckets[key]
    m.set(x, (m.get(x) || 0) + 1)
  }
  for (const i of items) {
    add('kind', family(i.ext))
    add('source', sourceName(i.url))
    for (const t of i.tags) add('tag', t)
    for (const c of i.colors.slice(0, 3)) add('palette', c)
    if (i.width > 0 && i.height > 0)
      add('shape', i.width === i.height ? '方形' : i.width > i.height ? '横向' : '竖向')
  }
  return Object.fromEntries(
    Object.entries(buckets).map(([k, m]) => [
      k,
      Array.from(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'))
    ])
  )
}
function Choices({ title, field, rows, filters, toggle, groups }) {
  const [more, expand] = useState(false),
    [q, search] = useState('')
  if (!rows.length) return null
  const find = more ? q.trim().toLowerCase() : ''
  const filtered = find ? rows.filter(([k]) => k.toLowerCase().includes(find)) : rows
  const groupMap = new Map()
  if (groups)
    for (const g of groups) for (const tag of g.tags || []) if (!groupMap.has(tag)) groupMap.set(tag, g.name)
  return (
    <section className="explore-part">
      <header>
        {title}
        {rows.length > 5 && (
          <button
            onClick={() => {
              expand(!more)
              search('')
            }}
          >
            {more ? '收起' : '查看全部 ' + rows.length}
          </button>
        )}
      </header>
      {more && (
        <input type="search" placeholder={'查找' + title} value={q} onChange={(e) => search(e.target.value)} />
      )}
      <div className={more ? 'facet-more' : ''}>
        {filtered.slice(0, more ? 200 : 5).map(([name, n]) => {
          const marked = field === 'tag' ? split(filters.tag).includes(name) : filters[field] === name
          return (
            <button
              className={'explore-line' + (marked ? ' is-on' : '')}
              aria-pressed={marked}
              key={name}
              title={name}
              onClick={() => toggle(field, name)}
            >
              {marked ? (
                <Check size={13} />
              ) : field === 'source' ? (
                <Globe size={13} />
              ) : field === 'tag' ? (
                <Tag size={13} />
              ) : null}
              {groupMap.has(name) && <small>{groupMap.get(name)}</small>}
              <span>{name}</span>
              <small>{n}</small>
            </button>
          )
        })}
        {!filtered.length && <p>没有符合的选项</p>}
        {more && filtered.length > 200 && <p>输入关键词缩小范围</p>}
      </div>
    </section>
  )
}
export function Explore({
  list,
  filters,
  filter,
  prefs,
  cmd,
  inboxCount,
  active,
  onInbox,
  onCompare,
  canCompare,
  shortlisted,
  organize
}) {
  const data = useMemo(() => aggregate(list), [list])
  const swatches = useMemo(() => {
    const colors = []
    for (const [hex] of data.palette.slice(0, 280)) {
      if (colors.every((c) => colorDiff(c, hex) >= 53)) colors.push(hex)
      if (colors.length === 10) break
    }
    return colors
  }, [data])
  function toggle(field, value) {
    const draft = { ...filters }
    if (field === 'tag') {
      const tags = split(filters.tag)
      if (tags.includes(value)) tags.splice(tags.indexOf(value), 1)
      else tags.push(value)
      draft.tag = tags.join(', ')
      if (!tags.length) delete draft.tag
    } else if (draft[field] === value) delete draft[field]
    else draft[field] = value
    filter(cleanRules(draft))
  }
  const choices = { filters, toggle }
  return (
    <div className="explore">
      <div className="detail-title">
        按线索查找
        <button onClick={() => cmd('filter')} title="编辑更多条件">
          <SlidersHorizontal size={14} />
          更多条件
        </button>
      </div>
      {active === 'inbox' && !!list.length && (
        <section className="guide-point">
          <strong>先收下，稍后再整理</strong>
          <p>加入任一文件夹即可移出待整理。只想保留标签时，选中素材并点「完成整理」。</p>
          <button className="primary" onClick={organize}>
            查看整理建议
            <ArrowRight size={14} />
          </button>
        </section>
      )}
      {active === 'shortlist' && shortlisted > 0 && (
        <section className="guide-point">
          <strong>跨文件夹保留候选</strong>
          <p>选择两张以上图片进行比较。移出候选会保留原件和分类。</p>
          <button className="primary" disabled={!canCompare} onClick={onCompare}>
            比较候选图片
          </button>
        </section>
      )}
      {!list.length && (
        <section className="guide-point">
          <strong>当前没有可筛选的素材</strong>
          <p>内容会随当前列表变化。选择素材后，这里会显示它的属性和分类建议。</p>
        </section>
      )}
      {!!list.length && (
        <>
          <Choices title="素材类型" field="kind" rows={data.kind} {...choices} />
          {!!swatches.length && (
            <section className="explore-part">
              <header>常见颜色</header>
              <div className="color-choices">
                {swatches.map((c) => (
                  <button
                    key={c}
                    aria-label={'筛选颜色 ' + c}
                    title={c}
                    style={{ background: c }}
                    onClick={() => toggle('color', c)}
                    aria-pressed={filters.color === c}
                  />
                ))}
              </div>
            </section>
          )}
          <Choices title="来源网站" field="source" rows={data.source} {...choices} />
          <Choices title="相关标签" field="tag" rows={data.tag} groups={prefs.tagGroups} {...choices} />
          <Choices title="画面方向" field="shape" rows={data.shape} {...choices} />
        </>
      )}
      {active !== 'inbox' && active !== 'trash' && inboxCount > 0 && (
        <button className="inbox-link" onClick={onInbox}>
          <Inbox size={15} />
          {inboxCount} 项待整理
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  )
}
export function FindPlace({ query, folders, tags, groups, names, navigate, onDropItems }) {
  const matches = [
    ...folders.map((f) => ['folder', f.id, names.get(f.id), Folder]),
    ...groups.map((g) => ['smart', g.id, g.name, Layers]),
    ...tags.map((t) => ['tag', t, t, Tag])
  ].filter(([, id, n]) => pathMatches(n, query))
  function move(e) {
    if (e.nativeEvent.isComposing || !['Escape', 'ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return
    e.stopPropagation()
    if (e.key === 'Enter' || e.key === ' ') return
    e.preventDefault()
    const input = document.querySelector('.place-search input')
    if (e.key === 'Escape') input.focus()
    else if (e.key === 'ArrowDown') e.target.nextElementSibling?.focus()
    else (e.target.previousElementSibling || input).focus()
  }
  return (
    <div className="find-place" onKeyDown={move}>
      {matches.slice(0, 120).map(([mode, id, name, Icon]) => (
        <button
          className="navrow"
          title={name}
          key={mode + id}
          onClick={() => navigate([mode, id])}
          onDragOver={(e) => mode === 'folder' && e.preventDefault()}
          onDrop={mode === 'folder' ? (e) => onDropItems(e, id) : undefined}
        >
          <Icon size={15} />
          <span>{name}</span>
        </button>
      ))}
      {!matches.length && <p>没有匹配的分类或标签</p>}
      {matches.length > 120 && <p>输入更多关键词缩小范围</p>}
    </div>
  )
}
