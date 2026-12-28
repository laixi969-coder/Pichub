import React, { useEffect, useState, useMemo, useRef } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ExternalLink,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  Link2,
  Maximize2,
  Music2,
  PanelRight,
  Pin,
  PinOff,
  Plus,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react'
import { namesFor, sourceHost } from './filter'
import './ph-inspector.css'

export function fileSize(n) {
  if (!Number.isFinite(n) || n < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return Number(n.toFixed(n < 10 ? 2 : 1)) + ' ' + units[i]
}

export function timecode(t) {
  if (!Number.isFinite(t) || t < 0) return '0:00'
  let n = Math.floor(t)
  const two = (x) => String(x).padStart(2, '0')
  return (
    (n >= 3600 ? Math.floor(n / 3600) + ':' + two(Math.floor(n / 60) % 60) : Math.floor(n / 60)) +
    ':' +
    two(n % 60)
  )
}

export async function copyText(text, toast, what = '内容') {
  try {
    if (window.hub?.call) await window.hub.call('copy', String(text))
    else await navigator.clipboard.writeText(text)
    toast?.('已复制' + what)
  } catch {
    toast?.('无法写入剪贴板，请检查系统权限')
  }
}

export function openSource(raw, toast) {
  try {
    const source = new URL(raw.trim())
    if (!['http:', 'https:'].includes(source.protocol)) throw new Error()
    Promise.resolve(window.hub.call('external', source.href)).catch((e) => toast?.(e.message || '打开失败'))
  } catch {
    toast?.('请填写有效的 http 或 https 网址')
  }
}

// Keep edits attached to the original selection when another tile receives focus.
function Draft({
  value = '',
  save,
  multi,
  placeholder,
  label,
  tall,
  readOnly,
  focus,
  toast,
  normalize = (v) => v.trim()
}) {
  const [draft, setDraft] = useState(value)
  const dirty = useRef(false),
    pending = useRef(null),
    active = useRef(false)
  const current = useRef(null)
  useEffect(() => {
    if (!active.current || !dirty.current) setDraft(value)
  }, [value])
  function reset() {
    dirty.current = false
    clearTimeout(pending.current)
    setDraft(value)
  }
  function flush() {
    clearTimeout(pending.current)
    if (!dirty.current) return
    const next = normalize(draft)
    dirty.current = false
    if (next === null) {
      setDraft(value)
      toast?.('名称不可为空或包含路径分隔符')
      return
    }
    setDraft(next)
    if (next !== value || multi) Promise.resolve(save(next)).catch((err) => toast?.(err.message || '保存失败'))
  }
  current.current = flush
  useEffect(
    () => () => {
      clearTimeout(pending.current)
      current.current?.()
    },
    []
  )
  const input = {
    value: draft,
    readOnly,
    placeholder,
    'aria-label': label,
    title: label,
    autoFocus: focus,
    onFocus: () => {
      active.current = true
    },
    onChange: (e) => {
      dirty.current = true
      setDraft(e.target.value)
      if (tall) {
        clearTimeout(pending.current)
        pending.current = setTimeout(() => current.current?.(), 650)
      }
    },
    onBlur: () => {
      active.current = false
      flush()
    },
    onKeyDown: (e) => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        reset()
        e.target.blur()
      }
      if (e.key === 'Enter' && (!tall || e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        e.target.blur()
      }
    }
  }
  return tall ? <textarea {...input} rows={4} /> : <input {...input} />
}

function SelectionThumb({ item, url, onPreview, onDrag }) {
  const [failed, setFailed] = useState(false)
  const image = item.thumb || /^(jpe?g|png|apng|gif|webp|avif|svg|bmp|ico)$/i.test(item.ext)
  const Icon = item.ext === 'url' ? Link2 : /^(mp3|aac|wav|flac|m4a|ogg)$/i.test(item.ext) ? Music2 : File
  return (
    <button
      className="phi-thumb"
      onClick={() => onPreview?.(item)}
      title={'查看 ' + item.name}
      draggable={!!onDrag}
      onDragStart={(e) => {
        if (onDrag) {
          e.preventDefault()
          onDrag(item)
        }
      }}
    >
      {image && !failed ? (
        <img src={url(item, !!item.thumb)} alt={item.name} onError={() => setFailed(true)} draggable={false} />
      ) : (
        <span className="phi-file">
          <Icon size={30} strokeWidth={1.35} />
          {item.ext?.toUpperCase()}
        </span>
      )}
      {onPreview && (
        <span className="phi-expand">
          <Maximize2 size={13} />
        </span>
      )}
    </button>
  )
}

// The immutable library array is shared between selections. Build the lookup once in
// short slices, then consult only the selected hosts and tags as the selection changes.
const evidenceCache = new WeakMap()
const recentPeriod = 30 * 24 * 60 * 60 * 1000

function indexEvidence(index, item, since) {
  function record(key) {
    let signal = index.get(key)
    if (!signal) index.set(key, (signal = { count: 0, folders: new Map() }))
    signal.count++
    for (const id of item.folders || []) signal.folders.set(id, (signal.folders.get(id) || 0) + 1)
  }
  const host = sourceHost(item.url)
  if (host) record('host:' + host)
  for (const tag of item.tags || []) if (tag) record('tag:' + tag)
  if (Number.isFinite(item.added) && item.added >= since && item.added <= since + recentPeriod) record('recent')
}

function useFolderEvidence(library) {
  const [snapshot, setSnapshot] = useState(null)
  useEffect(() => {
    if (!library?.length) {
      setSnapshot(null)
      return
    }
    const cached = evidenceCache.get(library)
    if (cached) {
      setSnapshot(cached)
      return
    }
    const index = new Map(),
      since = Date.now() - recentPeriod
    let i = 0,
      timer
    function next() {
      const deadline = performance.now() + 5
      while (i < library.length) {
        const item = library[i++]
        if (!item.trashed && item.folders?.length) indexEvidence(index, item, since)
        if (i % 128 === 0 && performance.now() >= deadline) break
      }
      if (i < library.length) timer = setTimeout(next, 0)
      else {
        const result = { library, index, since }
        evidenceCache.set(library, result)
        setSnapshot(result)
      }
    }
    next()
    return () => clearTimeout(timer)
  }, [library])
  return snapshot?.library === library ? snapshot : null
}

function recommendFolders(history, items, counts, byId) {
  if (!history || items.length >= history.library.length || items.some((i) => i.trashed)) return []
  const selected = new Map(),
    results = new Map()
  for (const item of items) indexEvidence(selected, item, history.since)
  // 'added' is the item import time, not a folder assignment timestamp.
  if (!selected.has('recent')) selected.set('recent', { count: 0, folders: new Map() })
  const compare = (a, b) => b.relevance - a.relevance || b.coverage - a.coverage || b.hits - a.hits
  for (const [key, own] of selected) {
    const others = history.index.get(key)
    if (!others) continue
    const recent = key === 'recent'
    const host = key.startsWith('host:')
    for (const [id, total] of others.folders) {
      if (counts.get(id) === items.length || !byId.has(id)) continue
      const included = own.folders.get(id) || 0
      const hits = total - included
      const coverage = recent ? 0 : own.count - included
      if (recent ? hits < 2 : hits <= 0 || !coverage) continue
      const reason = recent
        ? '近 30 天收录 ' + hits + ' 项'
        : (host ? '同站 ' + key.slice(5) : '同标签「' + key.slice(4) + '」') + ' · ' + hits + ' 项'
      const entry = { folder: byId.get(id), relevance: recent ? 0 : host ? 2 : 1, hits, coverage, reason }
      if (!results.has(id) || compare(entry, results.get(id)) < 0) results.set(id, entry)
    }
  }
  return [...results.values()].sort(compare).slice(0, 3)
}

function FolderSuggestions({ suggestions, counts, total, apply, collapsed, onCollapse }) {
  const [pending, setPending] = useState(false)
  if (!suggestions.length) return null
  return (
    <div className="phi-recommend">
      <button className="phi-recommend-head" aria-expanded={!collapsed} onClick={onCollapse}>
        建议归类 <ChevronDown size={13} style={{ transform: collapsed ? 'rotate(-90deg)' : '' }} />
      </button>
      {!collapsed &&
        suggestions.map(({ folder, reason }) => {
          const missing = total - (counts.get(folder.id) || 0)
          return (
            <button
              key={folder.id}
              className="phi-recommend-row"
              disabled={pending}
              title={folder.path + '\n' + reason + '\n添加到 ' + missing + ' 项素材'}
              aria-label={'添加到 ' + folder.path}
              onClick={async () => {
                setPending(true)
                try {
                  await apply({ addFolders: [folder.id] })
                } finally {
                  setPending(false)
                }
              }}
            >
              <Folder size={14} color={folder.color || 'var(--muted)'} />
              <span>
                <b>{folder.path}</b>
                <small>{reason}</small>
              </span>
              {total > 1 ? <small>+{missing}</small> : <Plus size={14} />}
            </button>
          )
        })}
    </div>
  )
}

const normalized = (value) => value.trim().normalize('NFKC').toLowerCase()

function FolderPicker({ folders, counts, total, apply, onNewFolder, toast, onClose }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [limit, setLimit] = useState(64)
  const [busy, setBusy] = useState(false)
  const field = useRef(null),
    list = useRef(null),
    uid = React.useId()
  const name = q.trim()
  const matches = useMemo(() => {
    const key = normalized(q)
    if (!key) return folders
    const words = key.split(/[\s/\\]+/).filter(Boolean)
    if (!words.length) return []
    const exact = [],
      prefix = [],
      rest = []
    for (const f of folders) {
      if (!words.every((word) => f.search.includes(word))) continue
      if (f.leaf === key) exact.push(f)
      else if (f.leaf.startsWith(key)) prefix.push(f)
      else rest.push(f)
    }
    return [...exact, ...prefix, ...rest]
  }, [folders, q])
  const create =
    !!onNewFolder &&
    !!name &&
    name !== '.' &&
    name !== '..' &&
    !/[\/\\\x00-\x1f]/.test(name) &&
    matches[0]?.leaf !== normalized(name)
  const length = matches.length + Number(create)
  const index = Math.min(active, length - 1)
  const creating = create && index === matches.length
  useEffect(() => {
    if (index < 0) return
    list.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' })
  }, [index, q, creating])
  function search(value) {
    setQ(value)
    setActive(0)
    setLimit(64)
    if (list.current) list.current.scrollTop = 0
  }
  async function choose(folder) {
    if (busy) return
    setBusy(true)
    try {
      if (!folder) {
        if (!create) return
        const f = await onNewFolder(name)
        if (f?.id) {
          await apply({ addFolders: [f.id] })
          search('')
        }
      } else {
        await apply({ [counts.get(folder.id) === total ? 'removeFolders' : 'addFolders']: [folder.id] })
      }
    } catch (e) {
      toast?.(e.message || '归类失败')
    } finally {
      setBusy(false)
      field.current?.focus({ preventScroll: true })
      field.current?.select()
    }
  }
  function keys(e) {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (length) setActive(Math.max(0, Math.min(length - 1, index + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter' && e.target === field.current) {
      e.preventDefault()
      if (e.repeat) return
      if (e.shiftKey && create) choose(null)
      else if (index >= 0) choose(matches[index])
    }
  }

  return (
    <div className="phi-picker" onKeyDown={keys}>
      <div className="phi-filter">
        <Search size={13} />
        <input
          ref={field}
          autoFocus
          placeholder="筛选文件夹"
          aria-label="筛选文件夹"
          role="combobox"
          aria-expanded="true"
          aria-controls={uid}
          aria-activedescendant={index < 0 ? undefined : uid + '-' + index}
          autoComplete="off"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        {q && (
          <button
            title="清空搜索"
            onClick={() => {
              search('')
              field.current?.focus()
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <div
        ref={list}
        className="phi-options"
        id={uid}
        role="listbox"
        aria-label="选择文件夹"
        aria-multiselectable="true"
        onScroll={(e) => {
          const el = e.currentTarget
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 56 && limit < matches.length)
            setLimit((n) => n + 64)
        }}
      >
        {matches.slice(0, Math.max(limit, index + 1)).map((f, i) => {
          const n = counts.get(f.id) || 0
          return (
            <button
              key={f.id}
              type="button"
              id={uid + '-' + i}
              tabIndex={-1}
              title={f.path}
              role="option"
              aria-selected={n === total}
              data-current={i === index ? '' : undefined}
              onMouseDown={(e) => e.preventDefault()}
              disabled={busy}
              onClick={() => {
                setActive(i)
                choose(f)
              }}
            >
              <Folder size={14} color={f.color || 'currentColor'} />
              <span>{f.path}</span>
              {n === total ? (
                <Check size={14} />
              ) : n > 0 ? (
                <small title="点击补齐到全部选中项">
                  {n}/{total}
                </small>
              ) : null}
            </button>
          )
        })}
        {create && (
          <button
            className="phi-create-folder"
            disabled={busy}
            role="option"
            aria-selected="false"
            id={uid + '-' + matches.length}
            tabIndex={-1}
            data-current={creating ? '' : undefined}
            title={'新建并添加「' + name + '」'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(null)}
          >
            <FolderPlus size={14} />
            <span>新建并添加「{name}」</span>
          </button>
        )}
        {!length && (
          <div className="phi-sub">{!folders.length && !name ? '输入名称新建文件夹' : '没有匹配的文件夹'}</div>
        )}
      </div>
      <div className="phi-picker-end">
        <small>{busy ? '正在更新…' : create && matches.length ? '⇧ Enter 新建' : '↑↓ 选择 · 回车切换'}</small>
        <button onClick={onClose}>完成</button>
      </div>
    </div>
  )
}

function TagEditor({ allTags, counts, total, apply }) {
  const [q, setQ] = useState(''),
    [focus, setFocus] = useState(false)
  const input = useRef(null)
  const tags = useMemo(
    () =>
      Array.from(new Set(allTags))
        .filter((v) => v && counts.get(v) !== total && v.toLowerCase().includes(q.trim().toLowerCase()))
        .slice(0, 10),
    [q, allTags, counts, total]
  )
  function add(v) {
    const vals = Array.from(
      new Set(
        v
          .split(/[,，;；\n]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      )
    )
    if (vals.length) apply({ addTags: vals })
    setQ('')
  }
  return (
    <>
      <div
        className="phi-tags"
        onClick={(e) => {
          if (e.target === e.currentTarget) input.current?.focus()
        }}
      >
        {[...counts].map(([tag, n]) => (
          <span key={tag} className={'phi-pill' + (n < total ? ' phi-partial' : '')}>
            <button
              title={n < total ? '补齐至所有选中项' : tag}
              disabled={n === total}
              onClick={() => add(tag)}
            >
              {tag}
              {n < total ? ' ' + n + '/' + total : ''}
            </button>
            <button
              title={'移除标签 ' + tag}
              aria-label={'移除 ' + tag}
              onClick={() => apply({ removeTags: [tag] })}
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          value={q}
          aria-label="添加标签"
          placeholder={counts.size ? '添加…' : '输入标签，回车添加'}
          onFocus={() => setFocus(true)}
          onBlur={() => {
            if (q.trim()) add(q)
            setFocus(false)
          }}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (['Enter', ',', '，'].includes(e.key)) {
              e.preventDefault()
              add(q)
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              setQ('')
              setFocus(false)
            }
          }}
        />
      </div>
      {focus && tags.length > 0 && (
        <div className="phi-suggest">
          {tags.map((t) => (
            <button key={t} title={t} onMouseDown={(e) => e.preventDefault()} onClick={() => add(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export default function Inspector({
  items = [],
  libraryItems,
  folders = [],
  onPatch,
  onBatch,
  multi,
  onPreview,
  onOpen,
  onDrag,
  url,
  toast,
  onReference,
  onReveal,
  onNewFolder,
  allTags = [],
  compact = false,
  onJump,
  openFolders = 0,
  onFilterColor
}) {
  const [showPicker, setShowPicker] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [hover, setHover] = useState(0)
  const [showDetails, setShowDetails] = useState(true)
  const container = useRef(null),
    picker = useRef(null)
  const selection = items.map((i) => i.id).join('|')
  const total = items.length,
    item = items[0],
    single = total === 1
  useEffect(() => {
    setShowPicker(false)
    setHover(0)
    if (container.current) container.current.scrollTop = 0
  }, [selection])
  useEffect(() => {
    if (openFolders) {
      setShowPicker(true)
      requestAnimationFrame(() => {
        const input = picker.current?.querySelector('.phi-filter input')
        input?.focus({ preventScroll: true })
        input?.select()
        picker.current?.querySelector('.phi-picker')?.scrollIntoView({ block: 'nearest' })
      })
    }
  }, [openFolders])
  const { tags, places, colors, bytes } = useMemo(() => {
    const tags = new Map(),
      places = new Map(),
      colors = new Set()
    let bytes = 0
    for (const x of items) {
      for (const t of x.tags || []) tags.set(t, (tags.get(t) || 0) + 1)
      for (const id of x.folders || []) places.set(id, (places.get(id) || 0) + 1)
      for (const c of x.colors || []) if (/^#[0-9a-f]{6}$/i.test(c) && colors.size < 10) colors.add(c)
      bytes += Number(x.size) || 0
    }
    return { tags, places, colors: [...colors], bytes }
  }, [items])
  const folderList = useMemo(() => {
    const paths = namesFor(folders)
    return folders.map((f) => ({
      ...f,
      path: paths.get(f.id),
      leaf: normalized(f.name),
      search: normalized(paths.get(f.id))
    }))
  }, [folders])
  const folderById = useMemo(() => new Map(folderList.map((f) => [f.id, f])), [folderList])
  const history = useFolderEvidence(folders.length ? libraryItems : null)
  const suggestions = useMemo(
    () => (showPicker ? [] : recommendFolders(history, items, places, folderById)),
    [history, items, places, folderById, showPicker]
  )
  if (!total)
    return (
      <div className="phi-inspector phi-empty">
        <PanelRight size={28} strokeWidth={1.35} />
        <strong>检查器</strong>
        <span>选择素材后查看详细信息</span>
      </div>
    )
  const common = (k) => (items.every((x) => x[k] === item[k]) ? item[k] : undefined)
  const rating = common('rating'),
    pinned = common('pinned')
  const inTrash = items.some((x) => x.trashed)
  const weights = single ? item.meta?.colorWeights : null
  const weighted =
    Array.isArray(weights) &&
    weights.length === colors.length &&
    colors.length === item.colors?.length &&
    weights.every((w) => Number.isFinite(w) && w >= 0 && w <= 1) &&
    weights.some((w) => w > 0)
  const apply = async (patch) => {
    if (inTrash) return
    try {
      // Preserve previous modification times on selected items already in the target folder.
      const targets = patch.addFolders
        ? items.filter((x) => patch.addFolders.some((id) => !x.folders?.includes(id)))
        : patch.removeFolders
          ? items.filter((x) => patch.removeFolders.some((id) => x.folders?.includes(id)))
          : items
      if (!targets.length) return
      if (single) await onPatch(item.id, patch)
      else if (onBatch)
        await onBatch(
          targets.map((x) => x.id),
          patch
        )
      else await Promise.all(targets.map((i) => onPatch(i.id, patch)))
    } catch (e) {
      toast?.(e.message || '未能更新素材')
    }
  }
  const source = item.url || ''
  const date = (v) =>
    v
      ? new Date(v).toLocaleString('zh-CN', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        })
      : ''
  const details = [
    ['格式', single ? item.ext?.toUpperCase() : common('ext')?.toUpperCase() || '多种格式'],
    ['大小', fileSize(bytes)],
    ['尺寸', common('width') && common('height') ? item.width + ' × ' + item.height + ' px' : null],
    ['时长', single && item.duration > 0 ? timecode(item.duration) : null],
    ['添加时间', single ? date(item.added) : null],
    ['修改时间', single ? date(item.modified) : null]
  ]
  if (single)
    for (const [key, label] of Object.entries({
      make: '厂商',
      model: '型号',
      camera: '相机',
      lens: '镜头',
      iso: 'ISO',
      aperture: '光圈',
      focalLength: '焦距',
      shutter: '快门',
      dateTaken: '拍摄日期',
      sampleRate: '采样率',
      channels: '声道数',
      title: '标题',
      artist: '艺术家',
      album: '专辑',
      bpm: 'BPM',
      colorSpace: '色彩空间',
      pages: '页数',
      dpi: 'DPI',
      codec: '编码'
    })) {
      if (['number', 'string'].includes(typeof item.meta?.[key]))
        details.push([
          label,
          key === 'dateTaken'
            ? date(item.meta[key])
            : key === 'sampleRate'
              ? item.meta[key] + ' Hz'
              : item.meta[key]
        ])
    }
  return (
    <aside
      ref={container}
      className="phi-inspector"
      aria-label="检查器"
      onKeyDown={(e) => {
        if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) e.stopPropagation()
      }}
    >
      <div className="phi-top">
        <strong>{single ? '检查器' : '已选 ' + total + ' 项'}</strong>
        {single && onReference && (
          <button title="在参考窗口中打开" onClick={() => onReference(item)}>
            <Maximize2 size={15} />
          </button>
        )}
        {single && onOpen && (
          <button title="用默认应用打开" onClick={() => onOpen(item)}>
            <ArrowUpRight size={16} />
          </button>
        )}
        {single && onReveal && (
          <button title="在文件管理器中显示" onClick={() => onReveal(item)}>
            <FolderOpen size={16} />
          </button>
        )}
      </div>
      <div key={selection} className="phi-body">
        {!compact && (
          <div className={'phi-thumbs' + (single ? '' : ' phi-many')}>
            {items.slice(0, 4).map((i) => (
              <SelectionThumb key={i.id} item={i} {...{ url, onPreview, onDrag }} />
            ))}
            {total > 4 && <span className="phi-more">+{total - 4}</span>}
          </div>
        )}
        {inTrash && <div className="phi-sub">恢复素材后可继续编辑</div>}
        <fieldset disabled={inTrash}>
          {single ? (
            <div className="phi-name">
              <Draft
                value={item.name}
                save={(name) => apply({ name })}
                label="素材名称"
                normalize={(v) => (v.trim() && !/[\\/\u0000]/.test(v) ? v.trim() : null)}
                toast={toast}
              />
              <span>{item.ext?.toUpperCase()}</span>
            </div>
          ) : (
            <div className="phi-name">
              <strong>{total} 件素材</strong>
              <span>{fileSize(bytes)}</span>
            </div>
          )}
          <div className="phi-stars" onMouseLeave={() => setHover(0)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                title={rating === n ? '取消评分' : n + ' 星'}
                aria-label={n + ' 星'}
                onMouseEnter={() => setHover(n)}
                onClick={() => apply({ rating: rating === n ? 0 : n })}
              >
                <Star
                  size={17}
                  fill={n <= (hover || rating) ? 'currentColor' : 'none'}
                  strokeWidth={1.55}
                  className={n <= (hover || rating) ? 'phi-rated' : ''}
                />
              </button>
            ))}
            {rating === undefined && !single && <small>混合</small>}
            <button
              title={pinned ? '取消置顶' : '置顶'}
              className={'phi-pin' + (pinned ? ' active' : '')}
              onClick={() => apply({ pinned: !pinned })}
            >
              {pinned ? <PinOff size={15} /> : <Pin size={15} />}
            </button>
          </div>
          {single && (
            <div className="phi-source">
              <Link2 size={13} />
              <Draft
                value={source}
                label="来源网址"
                placeholder="来源网址"
                save={(url) => apply({ url })}
                toast={toast}
              />
              {source && (
                <button title="在浏览器中打开来源" onClick={() => openSource(source, toast)}>
                  <ExternalLink size={13} />
                </button>
              )}
            </div>
          )}
          <div className="phi-section" ref={picker}>
            <button
              className="phi-group-title"
              aria-expanded={showPicker}
              onClick={() => setShowPicker((v) => !v)}
            >
              <span>文件夹</span>
              {showPicker ? <X size={15} /> : <Plus size={15} />}
            </button>
            {showPicker && (
              <FolderPicker
                counts={places}
                folders={folderList}
                {...{ total, apply, onNewFolder, toast }}
                onClose={() => setShowPicker(false)}
              />
            )}
            {[...places.keys()]
              .map((id) => folderById.get(id))
              .filter(Boolean)
              .map((f) => (
                <div key={f.id} className="phi-place">
                  <Folder size={14} color={f.color || 'var(--muted)'} />
                  <span title={f.path}>{f.path}</span>
                  {places.get(f.id) < total && (
                    <button
                      className="phi-complete"
                      title="补齐至所有选中项"
                      onClick={() => apply({ addFolders: [f.id] })}
                    >
                      {places.get(f.id)}/{total}
                    </button>
                  )}
                  <button title="从文件夹移出" onClick={() => apply({ removeFolders: [f.id] })}>
                    <X size={12} />
                  </button>
                </div>
              ))}
            {!places.size && !showPicker && (
              <button className="phi-unset" onClick={() => setShowPicker(true)}>
                未分类
              </button>
            )}
            {!showPicker && (
              <FolderSuggestions
                suggestions={suggestions}
                counts={places}
                total={total}
                apply={apply}
                collapsed={collapsed}
                onCollapse={() => setCollapsed((x) => !x)}
              />
            )}
          </div>
          <div className="phi-section">
            <h4>标签</h4>
            <TagEditor counts={tags} {...{ allTags, total, apply }} />
          </div>
          <div className="phi-section">
            <h4>备注</h4>
            {single ? (
              <Draft
                tall
                value={item.note || ''}
                placeholder="添加备注…"
                label="备注"
                save={(note) => apply({ note })}
                toast={toast}
              />
            ) : (
              <BatchNote items={items} multi={multi} toast={toast} />
            )}
          </div>
        </fieldset>
        {single && !!item.annotations?.length && (
          <div className="phi-section">
            <h4>
              标注 <small>{item.annotations.length}</small>
            </h4>
            {item.annotations.map((a, k) => (
              <div className="phi-annotation" key={a.id}>
                <button onClick={() => (onJump ? onJump(a) : onPreview?.(item, a))}>
                  <b>{a.time != null ? timecode(a.time) : String(k + 1).padStart(2, '0')}</b>
                  <span>{a.text}</span>
                </button>
                {!inTrash && (
                  <button
                    onClick={() => apply({ annotations: item.annotations.filter((x) => x.id !== a.id) })}
                    title="删除标注"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {!!colors.length && (
          <div className="phi-section">
            <h4>主色</h4>
            <div className="phi-swatches">
              {colors.map((c, i) => (
                <button
                  key={c}
                  aria-label={c}
                  title={
                    c +
                    (weighted ? ' · ' + Math.round(weights[i] * 1000) / 10 + '%' : '') +
                    ' · 点击复制' +
                    (onFilterColor ? '，右键筛选' : '')
                  }
                  style={{ background: c, flexGrow: weighted ? weights[i] * 100 : undefined }}
                  onClick={() => copyText(c, toast, '颜色 ' + c)}
                  onContextMenu={(e) => {
                    if (onFilterColor) {
                      e.preventDefault()
                      onFilterColor(c)
                    }
                  }}
                />
              ))}
            </div>
          </div>
        )}
        <div className="phi-section">
          <button className="phi-group-title" onClick={() => setShowDetails((v) => !v)}>
            <span>文件信息</span>
            <ChevronDown size={14} style={{ transform: showDetails ? '' : 'rotate(-90deg)' }} />
          </button>
          {showDetails && (
            <dl>
              {details.map(([k, v]) =>
                v != null && v !== '' ? (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ) : null
              )}
            </dl>
          )}
        </div>
      </div>
    </aside>
  )
}

function BatchNote({ items, multi, toast }) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  async function append() {
    if (!text.trim() || pending) return
    setPending(true)
    try {
      await multi(items.map((i) => [i.id, { note: [i.note, text.trim()].filter(Boolean).join('\n') }]))
      setText('')
    } catch (e) {
      toast?.(e.message || '无法追加备注，请稍后重试')
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      <textarea
        aria-label="批量追加备注"
        disabled={pending}
        rows={3}
        value={text}
        placeholder="向选中素材追加备注…"
        onChange={(e) => setText(e.target.value)}
      />
      <button className="phi-add" disabled={pending || !text.trim()} onClick={append}>
        {pending ? '写入中…' : '追加到 ' + items.length + ' 项'}
      </button>
    </>
  )
}
