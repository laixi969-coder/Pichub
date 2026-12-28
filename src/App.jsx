import React, { useMemo, useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronLeft,
  ChevronRight,
  PanelRight,
  PanelLeft,
  MoreHorizontal,
  Star,
  FolderOpen,
  Folder,
  FolderPlus,
  ImagePlus,
  Images,
  Stamp,
  Library,
  Trash2,
  Settings,
  Clock3,
  SlidersHorizontal,
  Plus,
  Tags,
  Tag,
  Pin,
  Check,
  Clock,
  FileX2,
  ArrowUpDown,
  LayoutGrid,
  GalleryHorizontalEnd,
  GalleryVerticalEnd,
  List,
  ChevronDown,
  Puzzle,
  Paperclip,
  Command,
  Camera,
  Scan,
  StickyNote,
  Search,
  Link2,
  PackageOpen,
  ArrowUpFromLine,
  Upload,
  Download,
  X,
  Minus,
  Maximize2,
  ChevronsUpDown,
  FileQuestion,
  Sparkles,
  Settings2,
  Layers,
  MousePointer2,
  Shield,
  Copy,
  Keyboard,
  Undo2,
  Filter,
  FolderSearch,
  FolderHeart,
  History,
  PlayCircle,
  MoreVertical,
  LockKeyhole,
  RotateCcw,
  ExternalLink,
  FileDown,
  ListFilter,
  Monitor,
  BookOpen,
  CheckCheck
} from 'lucide-react'
import { Grid, Welcome, Mini } from './Grid'
import { namesFor, resultList, descendants, needsReview } from './filter'
import Inspector, { fileSize } from './Inspector'
import Preview from './Preview'
import Dialogs from './Dialogs'
import TagManager from './TagManager'
import Extras from './Extras'
import Capture from './Capture'
import VisualSearch from './VisualSearch'
import { Inbox, Bookmark, Columns2, ListChecks, CheckCircle2, FolderTree } from 'lucide-react'
import Compare, { comparable } from './Compare'
import Organize from './Organize.jsx'
import { Explore, FindPlace, FilterTrail } from './Explore'
import './style.css'
import './workflow.css'
const hub = window.hub,
  call = hub.call,
  reference = new URLSearchParams(location.search).get('reference'),
  isMac = hub.platform === 'darwin'
const errorText = (e) => String(e?.message || e).replace(/^.*?Error: (Error: )?/, '')
const basic = [
  ['all', Images, '全部素材'],
  ['inbox', Inbox, '待整理'],
  ['shortlist', Bookmark, '候选集'],
  ['recent', Clock3, '最近添加'],
  ['unfiled', FolderOpen, '未分类'],
  ['untagged', Tag, '无标签'],
  ['pinned', Pin, '已置顶'],
  ['trash', Trash2, '废纸篓']
]
const orderList = [
  ['added', '添加时间'],
  ['modified', '修改时间'],
  ['name', '文件名称'],
  ['rating', '评分'],
  ['size', '文件大小'],
  ['ext', '文件格式'],
  ['width', '图片宽度'],
  ['height', '图片高度'],
  ['duration', '媒体时长']
]
const modes = [
  ['grid', LayoutGrid, '网格'],
  ['flow', GalleryVerticalEnd, '瀑布流'],
  ['fit', GalleryHorizontalEnd, '自适应'],
  ['list', List, '列表']
]
export function Btn({ icon: Icon, label, active, onClick, children, disabled, className = '', ...rest }) {
  return (
    <button
      type="button"
      className={'ib ' + (active ? 'on ' : '') + className}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      {...rest}
    >
      {Icon && <Icon size={16.5} strokeWidth={1.8} />}
      {children}
    </button>
  )
}
function Head({ children, close }) {
  return (
    <header className={'titlebar ' + (isMac ? 'mac' : 'pc')}>
      {children}
      {!isMac && (
        <div className="window-buttons">
          <Btn icon={Minus} label="最小化" onClick={() => call('window', 'minimize')} />
          <Btn icon={Maximize2} label="最大化" onClick={() => call('window', 'max')} />
          <Btn icon={X} label="关闭" onClick={() => call('window', 'close')} />
        </div>
      )}
    </header>
  )
}
function Menu({ pop, clear }) {
  const ref = useRef()
  useLayoutEffect(() => {
    const el = ref.current,
      r = el.getBoundingClientRect()
    el.style.left = Math.max(6, Math.min(window.innerWidth - r.width - 8, pop.x)) + 'px'
    el.style.top = Math.max(6, Math.min(window.innerHeight - r.height - 8, pop.y)) + 'px'
  }, [pop])
  return (
    <div
      className="popshield"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) clear()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        clear()
      }}
    >
      <div ref={ref} className="popmenu" role="menu">
        {pop.rows.filter(Boolean).map((r, i) =>
          r === '-' ? (
            <hr key={i} />
          ) : (
            <button
              key={i}
              role="menuitem"
              className={r[4] ? 'red' : ''}
              disabled={!r[2]}
              onClick={() => {
                clear()
                r[2]?.()
              }}
            >
              {r[0] ? React.createElement(r[0], { size: 15 }) : <span style={{ width: 15 }} />}
              <span>{r[1]}</span>
              <kbd>{r[3]}</kbd>
            </button>
          )
        )}
      </div>
    </div>
  )
}
function App() {
  const [s, set] = useState({ items: [], folders: [], prefs: {}, cfg: {}, name: '' }),
    [loaded, ready] = useState(false),
    [sel, select] = useState([]),
    [scope, setScope] = useState(['all']),
    [query, setQ] = useState(''),
    [filters, filter] = useState({}),
    [size, zoom] = useState(+localStorage.tileSize || 178),
    [layout, setL] = useState(localStorage.layout || 'grid'),
    [order, sort] = useState('added'),
    [desc, flip] = useState(true),
    [showLeft, left] = useState(true),
    [showRight, right] = useState(true),
    [pop, popup] = useState(null),
    [dlg, modal] = useState(null),
    [preview, view] = useState(reference),
    [anchor, setAnchor] = useState(null),
    [dragging, dropzone] = useState(false),
    [progress, progressSet] = useState(null),
    [message, show] = useState(''),
    [entry, go] = useState(0),
    [collapsed, fold] = useState([]),
    [focus, target] = useState(null),
    [pwd, secret] = useState(''),
    [place, searchPlace] = useState(''),
    [undoEntry, offerUndo] = useState(null),
    [requestFolders, showFolders] = useState(false)
  const latest = useRef(null),
    history = useRef([{ scope: ['all'] }]),
    restoreScroll = useRef(null),
    previewSelection = useRef([]),
    last = useRef(),
    undoStack = useRef([]),
    timer = useRef(),
    q = useRef(),
    pv = useRef(null),
    slides = useRef(false)
  // A folder request belongs to one selection. Do not replay it when the inspector remounts.
  useEffect(() => {
    if (requestFolders) showFolders(false)
  }, [requestFolders])
  const prefs = s.prefs,
    folders = s.folders,
    items = s.items,
    all = useMemo(() => items.filter((i) => !i.trashed), [items])
  const inbox = useMemo(() => all.filter(needsReview), [all])
  const shortlist = useMemo(() => all.filter((i) => i.shortlisted), [all])
  const names = useMemo(() => namesFor(folders), [folders]),
    by = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const groups = prefs.smart || [],
    tags = useMemo(
      () =>
        [
          ...new Set([
            ...all.flatMap((i) => i.tags),
            ...(prefs.customTags || []),
            ...(prefs.tagGroups || []).flatMap((g) => g.tags)
          ])
        ].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      [all, prefs]
    )
  const tagCounts = useMemo(() => {
    let o = new Map()
    for (const i of all) for (const t of i.tags) o.set(t, (o.get(t) || 0) + 1)
    return o
  }, [all])
  const active = scope[0],
    key = scope[1],
    folderId = active === 'folder' ? key : ''
  const list = useMemo(
    () => resultList(s, scope, query, filters, order, desc, names),
    [items, folders, prefs, scope, query, filters, order, desc, names]
  )
  const ids = useMemo(() => list.map((i) => i.id), [list]),
    current = useMemo(() => sel.map((id) => by.get(id)).filter(Boolean), [sel, by])
  const i = by.get(preview),
    marked = !!Object.keys(filters).length,
    trash = active === 'trash'
  const heading =
    basic.find((a) => a[0] === active)?.[2] ||
    (active === 'folder'
      ? folders.find((f) => f.id === key)?.name
      : active === 'smart'
        ? groups.find((f) => f.id === key)?.name
        : key) ||
    '全部素材'
  const compareSet = useMemo(() => {
    const selected = current.filter(comparable)
    if (selected.length >= 2) return selected
    const pool = (active === 'shortlist' ? list : shortlist).filter(comparable)
    if (selected.length === 1) return [selected[0], ...pool.filter((i) => i.id !== selected[0].id)]
    return pool
  }, [current, list, shortlist, active])
  const compare = () =>
    compareSet.length < 2
      ? toast('请选择两张图片，或先把图片加入候选集')
      : open('compare', { ids: compareSet.map((i) => i.id) })
  const toggleCandidate = (rows) =>
    onBatch(
      rows.map((i) => i.id),
      { shortlisted: !rows.every((i) => i.shortlisted) }
    )
  const organize = () => open('organize', { ids: sel.length ? sel : ids })
  const url = (x, thumb = false) =>
    'pichub-media://' + s.rev + '/' + (thumb ? 'thumb' : 'file') + '/' + x.id + '?v=' + x.modified
  const toast = (msg, action = false) => {
    offerUndo(action === true ? undoStack.current.at(-1) : null)
    clearTimeout(timer.current)
    show(String(msg))
    timer.current = setTimeout(() => show(''), action ? 6000 : 3500)
  }
  const problem = (e) => toast(errorText(e))
  // A change event may overtake an import's refresh. Both callers must wait for the winning snapshot.
  const refresh = () => {
    const load = call('state').then((data) => {
      if (latest.current !== load) return latest.current
      set(data)
      ready(true)
      return data
    })
    latest.current = load
    return load
  }
  const open = (kind, fields = {}) => {
    show('')
    popup(null)
    modal({ kind, ...fields })
  }
  const close = () => modal(null)
  function navigate(newScope, index, carry = false) {
    const initial = typeof index === 'number'
    const next = initial ? history.current[index] : null
    if (!initial || next?.snapshot) {
      history.current[entry] = {
        scope,
        query,
        filters,
        sel,
        order,
        desc,
        scroll: document.querySelector('.grid-viewport')?.scrollTop || 0,
        snapshot: true
      }
    }
    if (initial) go(index)
    else if (JSON.stringify(scope) !== JSON.stringify(newScope)) {
      history.current = history.current.slice(0, entry + 1).concat([{ scope: newScope }])
      go(history.current.length - 1)
    }
    if (newScope[0] === 'folder' && collapsed.length) {
      const ancestors = new Set(['folders'])
      const parents = new Map(folders.map((f) => [f.id, f.parentId]))
      for (let id = parents.get(newScope[1]); id && !ancestors.has(id); id = parents.get(id)) ancestors.add(id)
      fold((old) => old.filter((id) => !ancestors.has(id)))
    }
    setScope(newScope)
    searchPlace('')
    filter(next?.filters || (carry ? filters : {}))
    setQ(next?.query ?? (carry ? query : ''))
    select(next?.sel || [])
    if (next?.order) {
      sort(next.order)
      flip(next.desc)
    }
    restoreScroll.current = next?.scroll || 0
    last.current = next?.sel?.at(-1)
    target(null)
    view(null)
    previewSelection.current = []
    popup(null)
    modal(null)
  }
  const jump = (id) => {
    navigate(['all'])
    select([id])
    target(id)
  }
  function locate(value) {
    const [, type, id] = /^pichub:\/\/(item|folder|smart)\/([a-z0-9-]+)\/?$/i.exec(value.trim()) || []
    if (type === 'item' && by.has(id)) {
      navigate([by.get(id).trashed ? 'trash' : 'all'])
      select([id])
      target(id)
    } else if ((type === 'folder' && names.has(id)) || (type === 'smart' && groups.some((g) => g.id === id)))
      navigate([type, id])
    else toast('在当前资源库中找不到这个链接的目标')
  }
  const copyLink = async (type, id) => {
    await call('copy', 'pichub://' + type + '/' + id)
    toast('已复制 PICHUB 链接')
  }
  const locateRef = useRef(locate)
  locateRef.current = locate
  const consumeLink = () =>
    call('linkTarget')
      .then((value) => {
        if (value) locateRef.current(value)
      })
      .catch(problem)
  useEffect(() => {
    if (loaded && !s.locked && !reference) consumeLink()
  }, [loaded, s.locked])
  function adjacent(step) {
    for (let n = entry + step; history.current[n]; n += step) {
      const [mode, id] = history.current[n].scope
      if (mode === 'folder' && !names.has(id)) continue
      if (mode === 'smart' && !groups.some((g) => g.id === id)) continue
      return n
    }
    return -1
  }
  const previous = adjacent(-1),
    next = adjacent(1)
  const back = (n) => {
    if (n >= 0) navigate(history.current[n].scope, n)
  }
  const reset = () => {
    history.current = [{ scope: ['all'] }]
    show('')
    offerUndo(null)
    fold([])
    undoStack.current = []
    navigate(['all'], 0)
    secret('')
    refresh().catch(problem)
  }
  useEffect(() => {
    const off = hub.on((type, data) => {
      if (type === 'changed') refresh().catch(problem)
      if (type === 'switch') reset()
      if (type === 'toast') toast(data)
      if (type === 'progress') progressSet(data)
      if (type === 'link' && !reference) consumeLink()
      if (type === 'command') onCmd.current(data)
    })
    const fail = (e) => {
      e.preventDefault()
      problem(e.reason)
    }
    window.addEventListener('unhandledrejection', fail)
    refresh().catch(problem)
    return () => {
      off()
      window.removeEventListener('unhandledrejection', fail)
    }
  }, [])
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)'),
      apply = () =>
        (document.documentElement.dataset.theme =
          s.cfg.theme === 'system' ? (dark.matches ? 'dark' : 'light') : s.cfg.theme || 'light')
    apply()
    dark.addEventListener('change', apply)
    return () => dark.removeEventListener('change', apply)
  }, [s.cfg.theme])
  useEffect(() => {
    if (!loaded) return
    const exists = new Set(ids)
    select((old) => (old.every((id) => exists.has(id)) ? old : old.filter((id) => exists.has(id))))
    if (preview && !by.has(preview)) view(null)
  }, [ids, loaded])
  useEffect(() => {
    localStorage.tileSize = size
    localStorage.layout = layout
  }, [layout, size])
  useEffect(() => {
    if (preview) pv.current = preview
    else if (slides.current) {
      slides.current = false
      call('window', 'present', false)
    }
  }, [preview])
  const setPrefs = async (o) => call('prefs', o)
  const patchFields = [
    'tags',
    'folders',
    'rating',
    'pinned',
    'name',
    'note',
    'url',
    'annotations',
    'trashed',
    'reviewed',
    'shortlisted'
  ]
  async function multi(entries, record = true) {
    if (!entries.length) return
    if (record && entries.some(([id, patch]) => by.get(id)?.trashed && patch.trashed !== false))
      throw Error('请先还原素材再编辑')
    const prev =
      record &&
      entries.map(([id, p]) => {
        const item = by.get(id)
        const keys = new Set(Object.keys(p))
        if (p.addFolders || p.removeFolders) keys.add('folders')
        if (p.addTags || p.removeTags || keys.has('folders')) keys.add('tags')
        return [
          id,
          Object.fromEntries(patchFields.filter((k) => keys.has(k)).map((k) => [k, item[k] ?? false]))
        ]
      })
    await call('multi', entries, record ? undefined : 'restore')
    if (record) {
      undoStack.current.push(prev)
      const patch = entries[0][1]
      const outcome = patch.addFolders
        ? '已添加到文件夹'
        : patch.removeFolders
          ? '已移出文件夹'
          : patch.reviewed === true
            ? '已完成整理'
            : patch.reviewed === false
              ? '已放回待整理'
              : patch.shortlisted === true
                ? '已加入候选集'
                : patch.shortlisted === false
                  ? '已移出候选集'
                  : patch.trashed === false
                    ? '已还原'
                    : patch.addTags
                      ? '已添加标签'
                      : null
      if (outcome) toast(outcome + ' · ' + entries.length + ' 项', true)
      else if (undoEntry) {
        offerUndo(null)
        show('')
      }
      if (undoStack.current.length > 20) undoStack.current.shift()
    }
  }
  const onBatch = (rows, p) => multi(rows.map((id) => [id, p]))
  const onPatch = (id, p) => onBatch([id], p)
  async function undo(expected) {
    const stack = undoStack.current
    if (expected && stack.at(-1) !== expected) return
    const prev = stack.pop()
    if (!prev) return toast('没有可以撤销的修改')
    offerUndo(null)
    try {
      // Folder deletion is permanent. An earlier undo may only restore surviving memberships.
      const changes = prev.map(([id, patch]) => [
        id,
        patch.folders ? { ...patch, folders: patch.folders.filter((folder) => names.has(folder)) } : patch
      ])
      await multi(changes, false)
      if (stack === undoStack.current) toast('已撤销上一次修改')
    } catch (e) {
      stack.push(prev)
      problem(e)
    }
  }
  async function newFolder(name) {
    return call('folder', { name, parentId: folderId || null })
  }
  function previewOf(item, annotation) {
    if (!item) return
    if (!preview) previewSelection.current = sel.length > 1 && sel.includes(item.id) ? sel : []
    setAnchor(annotation)
    view(item.id)
    select([item.id])
    target(item.id)
  }
  function stopPreview() {
    slides.current = false
    call('window', 'present', false)
    if (reference) return call('window', 'close')
    view(null)
    target(pv.current)
    if (previewSelection.current.length) select(previewSelection.current.filter((id) => ids.includes(id)))
    previewSelection.current = []
  }
  async function imported(r, destination = folderId) {
    if (!r) return
    if (r.ids?.length) {
      const snapshot = await refresh()
      if (snapshot.rev !== s.rev || snapshot.locked) return
      if (!destination || destination !== folderId || query || marked || place)
        navigate(destination ? ['folder', destination] : ['all'])
      select(r.ids.slice(0, 200))
      target(r.ids[0])
    }
    if (r.errors?.length) open('errors', { errors: r.errors, canRetry: true, destination })
    else
      toast(
        (r.cancelled ? '已停止 · ' : '') +
          (r.ids?.length ? '已收录 ' + r.ids.length + ' 项' : '任务完成') +
          (r.skipped ? '，跳过 ' + r.skipped + ' 项' : '')
      )
  }
  async function onSaveCopy(name, mime, bytes) {
    const saved = await call('bytes', { name, bytes, folderId, duplicate: 'copy' })
    toast('已保存到资源库')
    if (!preview && !reference) jump(saved.id)
  }
  const selectedIds = () => (sel.length ? sel : ids)
  function popupRows(e, rows) {
    e.preventDefault()
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    popup({
      x: e.type === 'contextmenu' ? e.clientX : r.x,
      y: e.type === 'contextmenu' ? e.clientY : r.bottom + 5,
      rows
    })
  }
  const confirm = (title, text, cb, label = '确定', danger = false) =>
    open('confirm', { title, text, cb, label, danger })
  async function remove(arr = sel, permanent = trash) {
    if (!arr.length) return
    if (permanent)
      return confirm(
        '永久删除 ' + arr.length + ' 项？',
        '将彻底删除所选的库内副本，此操作无法撤销。外部来源文件不会被删除。',
        async () => {
          await call('purge', arr)
          undoStack.current = []
          select([])
          view(null)
        },
        '永久删除',
        true
      )
    await onBatch(arr, { trashed: true })
    view(null)
    select([])
    toast('已移入废纸篓，可在侧栏还原', true)
  }
  async function command(cmd) {
    if (s.locked || reference) return
    if (trash && ['assign', 'rename', 'action'].includes(cmd)) return toast('请先还原素材再编辑')
    switch (cmd) {
      case 'settings':
      case 'library':
      case 'extension':
      case 'help':
      case 'dups':
      case 'jump':
      case 'filter':
      case 'smart':
      case 'action':
      case 'note':
      case 'link':
      case 'folder':
      case 'tags':
      case 'extras':
        return open(cmd)
      case 'import':
      case 'importDir':
        return imported(await call('pick', cmd === 'import' ? 'file' : 'dir', { folderId }))
      case 'paste': {
        const r = await call('paste', { folderId })
        if (Array.isArray(r?.ids)) return imported(r)
        if (r?.text?.toLowerCase().startsWith('pichub://')) return locate(r.text)
        if (r?.id) {
          jump(r.id)
          toast('图片已粘贴')
        } else if (r?.text?.trim())
          open(/^https?:\/\//i.test(r.text.trim()) ? 'link' : 'note', { text: r.text.trim() })
        else toast('剪贴板里没有可用的图片或文字')
        return
      }
      case 'capture':
        return open('capture', await call('capture'))
      case 'export':
        return selectedIds().length ? open('export', { ids: selectedIds() }) : toast('暂无可导出的素材')
      case 'search':
        return q.current?.focus()
      case 'inspector':
        return right((v) => !v)
      case 'trash':
        return remove()
      case 'reference':
        return current.length && call('reference', current[0].id)
      case 'lock':
        return call('lock')
      case 'rename':
        return current.length && open('rename', { items: current })
      case 'present':
        if (list.length) {
          slides.current = true
          previewOf(current[0] || list[0])
        }
        return
      case 'assign':
        if (sel.length) {
          right(true)
          showFolders(true)
        }
        return
      case 'undo':
        return undo()
    }
  }
  const onCmd = useRef(null)
  onCmd.current = (c) => command(c).catch(problem)
  const cmd = (t) => onCmd.current(t)
  function choose(id, e = {}) {
    const anchor = sel.includes(last.current) ? last.current : sel[0]
    const a = ids.indexOf(anchor),
      b = ids.indexOf(id)
    if (e.shiftKey && a !== -1) select(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
    else if (e.metaKey || e.ctrlKey)
      select((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]))
    else select([id])
    last.current = e.shiftKey && a !== -1 ? anchor : id
    target(id)
  }
  const addMenu = (e) =>
    popupRows(e, [
      [ImagePlus, '导入素材…', () => cmd('import'), isMac ? '⌘I' : 'Ctrl I'],
      [FolderPlus, '导入文件夹…', () => cmd('importDir')],
      [Paperclip, '从剪贴板粘贴', () => cmd('paste')],
      [Camera, '屏幕截图', () => cmd('capture')],
      [Link2, '收藏网址或图片链接', () => cmd('link')],
      [StickyNote, '新建文本笔记', () => cmd('note')],
      '-',
      [Puzzle, '浏览器采集扩展', () => cmd('extension')],
      [PackageOpen, '导入素材包…', async () => imported(await call('merge', 'pack'))]
    ])
  function itemMenu(e, item) {
    const arr = sel.includes(item.id) ? sel : [item.id]
    if (!sel.includes(item.id)) choose(item.id)
    const one = arr.length === 1
    if (trash)
      return popupRows(e, [
        [RotateCcw, '还原所选', () => onBatch(arr, { trashed: false })],
        [Trash2, '永久删除…', () => remove(arr, true), '', true]
      ])
    popupRows(e, [
      one && [Scan, '预览', () => previewOf(item), 'Space'],
      [
        Bookmark,
        arr.every((id) => by.get(id)?.shortlisted) ? '移出候选集' : '加入候选集',
        () => toggleCandidate(arr.map((id) => by.get(id)))
      ],
      arr.length > 1 && [ListChecks, '整理所选…', () => open('organize', { ids: arr })],
      !item.folders.length && [
        CheckCircle2,
        item.reviewed ? '放回待整理' : '完成整理',
        () =>
          onBatch(
            arr.filter((id) => !by.get(id)?.folders.length),
            { reviewed: !item.reviewed }
          )
      ],
      one && item.phash && [Scan, '查找相似图片…', () => open('visual', { item })],
      one && [Monitor, '独立参考窗', () => call('reference', item.id)],
      one && [ExternalLink, '在默认应用打开', () => openOriginal(item)],
      one && [FolderOpen, '显示所在位置', () => call('reveal', item.id)],
      '-',
      [Pin, item.pinned ? '取消置顶' : '置顶', () => onBatch(arr, { pinned: !item.pinned })],
      [
        FolderPlus,
        '添加到文件夹…',
        () => {
          right(true)
          showFolders(true)
        },
        'F'
      ],
      folderId && [Folder, '移出当前文件夹', () => onBatch(arr, { removeFolders: [folderId] })],
      [Tag, '编辑标签…', () => open('bulkTags', { ids: arr })],
      [Stamp, '执行动作…', () => open('action', { ids: arr }), 'G'],
      [StickyNote, '重命名…', () => open('rename', { items: arr.map((id) => by.get(id)) }), 'F2'],
      '-',
      one && [Link2, '复制素材链接', () => copyLink('item', item.id)],
      [Copy, '复制信息…', () => open('copy', { items: arr.map((id) => by.get(id)) })],
      [Download, '导出所选…', () => open('export', { ids: arr })],
      one && [ImagePlus, '自定义封面…', () => onCover(item.id, 'pick')],
      one && [Paperclip, '从剪贴板设置封面', () => onCover(item.id, 'paste')],
      [
        RotateCcw,
        '重设封面与文件信息',
        async () => {
          const r = await call('rebuild', arr)
          if (r.errors.length) open('errors', { errors: r.errors, title: '以下项目刷新失败' })
          else toast('预览已刷新')
        }
      ],
      '-',
      [Trash2, '移入废纸篓', () => remove(arr, false), '⌫', true]
    ])
  }
  const mainMenu = (e) =>
    popupRows(e, [
      [Library, '管理资源库…', () => cmd('library')],
      [Settings, '偏好设置…', () => cmd('settings')],
      [Puzzle, '浏览器采集扩展', () => cmd('extension')],
      [Sparkles, '工具与插件', () => cmd('extras')],
      '-',
      [Tags, '管理标签', () => cmd('tags')],
      [Stamp, '快捷动作', () => cmd('action'), 'G'],
      [Scan, '以图找图…', () => open('visual', { item: current.find((i) => i.phash) })],
      [Copy, '查找相同或相似项', () => cmd('dups')],
      [PlayCircle, '全屏简报', () => cmd('present'), 'F5'],
      [Undo2, '撤销上次修改', () => cmd('undo')],
      '-',
      s.cfg.hasLock && [LockKeyhole, '锁定 PICHUB', () => cmd('lock')],
      [Keyboard, '快捷键与帮助', () => cmd('help')]
    ])
  const openOriginal = (i) => (i.ext === 'url' && i.url ? call('external', i.url) : call('open', i.id))
  const onCover = async (id, bytes) => {
    if (await call('cover', id, bytes)) toast('已更新封面')
  }
  const shared = {
    url,
    onCover,
    toast,
    onPatch,
    onBatch,
    multi,
    onPreview: previewOf,
    onReference: (i) => call('reference', i.id),
    onOpen: openOriginal,
    onReveal: (i) => call('reveal', i.id),
    onNewFolder: newFolder,
    onDrag: (i) => hub.drag(i.id),
    folders,
    allTags: tags,
    onFilterColor: (color) => filter({ ...filters, color }),
    onSaveCopy
  }
  const dialogProps = {
    s,
    call,
    prefs,
    setPrefs,
    names,
    allTags: tags,
    items: all,
    selected: current,
    toast,
    close,
    onClose: close,
    onBatch,
    onPatch,
    multi,
    open,
    confirm,
    selectId: jump,
    onSelect: jump,
    onTag: (tag) => navigate(['tag', tag]),
    scope,
    navigate,
    url,
    filters,
    filter,
    query,
    setQ,
    list,
    folderId,
    imported,
    refresh,
    cmd,
    groups,
    heading,
    remove,
    onSaveCopy
  }
  useEffect(() => {
    function handle(e) {
      const key = e.key,
        lower = key.toLowerCase(),
        mod = e.metaKey || e.ctrlKey
      if (pop) {
        if (key === 'Escape') {
          popup(null)
          e.preventDefault()
        }
        return
      }
      if (dlg) {
        if (
          key === 'Escape' &&
          !e.defaultPrevented &&
          !e.isComposing &&
          dlg.kind !== 'organize' &&
          !document.querySelector('.dialog[aria-busy="true"]')
        )
          close()
        return
      }
      if (
        e.isComposing ||
        !loaded ||
        s.locked ||
        i ||
        reference ||
        e.target.closest?.('input,textarea,select,[contenteditable=true]')
      )
        return
      const execute = (fn) => {
        e.preventDefault()
        fn()
      }
      if (e.shiftKey && !mod && lower === 'b' && current.length && !trash)
        return execute(() => toggleCandidate(current))
      if (e.shiftKey && !mod && lower === 'c' && !trash) return execute(compare)
      if (mod) {
        if (lower === 'a') return execute(() => select(ids))
        if (lower === 'z' && !e.shiftKey && !e.altKey) return execute(() => cmd('undo'))
        if (lower === 'v') return execute(() => cmd('paste'))
        if (lower === 'c' && sel.length === 1) return execute(() => call('copyImage', sel[0]))
        if (key === ',' && !isMac) return execute(() => cmd('settings'))
        return
      }
      if (key === 'Escape' && sel.length) {
        select([])
        return
      }
      if (key === 'Escape') {
        select([])
        if (query) setQ('')
        else if (marked) filter({})
        return
      }
      if (key === 'Tab') return execute(() => left((v) => !v))
      if (key === ' ' && prefs.space === 'page')
        return execute(() => {
          const v = document.querySelector('.grid-viewport')
          v?.scrollBy({ top: v.clientHeight * 0.9 * (e.shiftKey ? -1 : 1), behavior: 'smooth' })
        })
      if (key === ' ' && isMac && prefs.space === 'quick' && current.length)
        return execute(() => call('quickLook', current[0].id))
      if (key === ' ' || key === 'Enter') return execute(() => previewOf(current[0] || list[0]))
      if (['Backspace', 'Delete'].includes(key)) return execute(() => cmd('trash'))
      if (/^Arrow/.test(key) && list.length) {
        const d = Number(document.querySelector('.grid-viewport')?.dataset.cols) || 1,
          at = ids.indexOf(sel.includes(focus) ? focus : sel.at(-1))
        const next =
          at < 0
            ? 0
            : Math.min(
                list.length - 1,
                Math.max(0, at + { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -d, ArrowDown: d }[key])
              )
        return execute(() => choose(ids[next], e))
      }
      if (/^[0-5]$/.test(key) && sel.length)
        return execute(() => (trash ? toast('请先还原素材再编辑') : onBatch(sel, { rating: Number(key) })))
      const action = { f: 'assign', g: 'action', f2: 'rename', f5: 'present', '/': 'search' }[lower]
      if (action) return execute(() => cmd(action))
      const custom = (prefs.actions || []).find((a) => a.key && a.key.toLowerCase() === lower)
      if (!trash && custom && sel.length)
        execute(() => onBatch(sel, custom.patch).then(() => toast('动作已执行')))
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  })

  const treeCounts = useMemo(() => {
    const counts = new Map(),
      byId = new Map(folders.map((f) => [f.id, f]))
    for (const i of all) {
      const set = new Set()
      for (let id of i.folders) for (; id && !set.has(id); id = byId.get(id)?.parentId) set.add(id)
      for (const id of set) counts.set(id, (counts.get(id) || 0) + 1)
    }
    return counts
  }, [folders, all])
  const treeByParent = useMemo(() => {
    const m = new Map()
    for (const f of folders) {
      const k = f.parentId || null
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(f)
    }
    return m
  }, [folders])
  function toggle(k) {
    fold((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]))
  }
  async function dropInto(e, id) {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.classList.remove('over')
    dropzone(false)
    const input = e.dataTransfer.getData('application/x-pichub')
    if (input) {
      let keys
      try {
        keys = JSON.parse(input)
      } catch {
        return toast('无法读取拖入的素材')
      }
      if (!Array.isArray(keys)) return toast('无法读取拖入的素材')
      const live = [...new Set(keys)].filter((x) => by.has(x) && !by.get(x).trashed)
      if (!live.length) return toast('请先还原素材再归类')
      const rows = live.filter((x) => !by.get(x).folders.includes(id))
      if (!rows.length) return toast('已在这个文件夹中')
      return onBatch(rows, { addFolders: [id] })
    }
    await imported(await call('import', hub.paths(Array.from(e.dataTransfer.files)), { folderId: id }), id)
  }
  function tree(parent = null, depth = 0, seen = new Set()) {
    return (treeByParent.get(parent) || []).map((f) => {
      if (seen.has(f.id)) return null
      seen.add(f.id)
      const child = treeByParent.has(f.id),
        fav = (prefs.fav || []).includes(f.id)
      return (
        <React.Fragment key={f.id}>
          <button
            className={'navrow folderrow ' + (folderId === f.id ? 'active' : '')}
            style={{ paddingLeft: 6 + depth * 14 }}
            onClick={() => navigate(['folder', f.id])}
            title={f.name}
            onDragOver={(e) => {
              e.preventDefault()
              e.currentTarget.classList.add('over')
            }}
            onDragLeave={(e) => e.currentTarget.classList.remove('over')}
            onDrop={(e) => dropInto(e, f.id)}
            onContextMenu={(e) =>
              popupRows(e, [
                [FolderPlus, '新建子文件夹', () => open('folder', { parentId: f.id })],
                [Link2, '复制文件夹链接', () => copyLink('folder', f.id)],
                [Settings2, '编辑文件夹…', () => open('folder', { folder: f })],
                [
                  Pin,
                  fav ? '取消快速访问' : '添加到快速访问',
                  () =>
                    setPrefs({ fav: fav ? prefs.fav.filter((x) => x !== f.id) : [...(prefs.fav || []), f.id] })
                ],
                '-',
                [Trash2, '删除文件夹…', () => open('deleteFolder', { folder: f }), '', true]
              ])
            }
          >
            {child ? (
              <span
                className="arrow"
                onClick={(e) => {
                  e.stopPropagation()
                  toggle(f.id)
                }}
              >
                {collapsed.includes(f.id) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              </span>
            ) : (
              <span className="arrow" />
            )}
            <Folder size={15} color={f.color || '#8994b0'} fill={f.color || '#aebbd1'} strokeWidth={1.2} />
            <span>{f.name}</span>
            <small>{treeCounts.get(f.id) || ''}</small>
          </button>
          {!collapsed.includes(f.id) && child && depth < 80 && tree(f.id, depth + 1, seen)}
        </React.Fragment>
      )
    })
  }
  const section = (k, name, add, body, Icon = Plus, tip = '新建') => (
    <div className="side-sec">
      <div className="sec-line">
        <button onClick={() => toggle(k)} className="sec-label">
          {collapsed.includes(k) ? <ChevronRight size={12} /> : <ChevronDown size={12} />} {name}
        </button>
        {add && <Btn icon={Icon} label={tip + name} onClick={add} />}
      </div>
      {!collapsed.includes(k) && body}
    </div>
  )
  const popSort = (e) =>
    popupRows(e, [
      ...orderList.map(([id, n]) => [id === order ? Check : null, n, () => sort(id)]),
      '-',
      [desc ? Check : null, '降序排列', () => flip(true)],
      [!desc ? Check : null, '升序排列', () => flip(false)]
    ])
  const popLayout = (e) =>
    popupRows(
      e,
      modes.map(([k, I, n]) => [I, n, () => setL(k), layout === k ? '✓' : ''])
    )
  const counts = {
    all: all.length,
    inbox: inbox.length,
    shortlist: shortlist.length,
    trash: items.length - all.length,
    unfiled: all.filter((i) => !i.folders.length).length,
    untagged: all.filter((i) => !i.tags.length).length,
    pinned: all.filter((i) => i.pinned).length,
    recent: all.filter((i) => Date.now() - i.added < 604800000).length
  }
  const nav = (mode, id, Icon, t, count, extra = {}) => (
    <button
      key={id || mode}
      title={t}
      className={'navrow ' + (active === mode && key === id ? 'active' : '')}
      onClick={() => navigate(id ? [mode, id] : [mode])}
      {...extra}
    >
      <Icon size={16} strokeWidth={1.8} />
      <span>{t}</span>
      {count !== undefined && <small>{count}</small>}
    </button>
  )
  const empty = all.length === 0 && active === 'all' && !query && !marked
  if (loaded && s.locked)
    return (
      <>
        <Head>
          <b>PICHUB</b>
        </Head>
        <form
          className="unlock"
          onSubmit={(e) => {
            e.preventDefault()
            call('unlock', pwd).catch(problem)
          }}
        >
          <LockKeyhole size={32} />
          <h2>PICHUB 已锁定</h2>
          <input
            autoFocus
            type="password"
            placeholder="应用密码"
            value={pwd}
            onChange={(e) => secret(e.target.value)}
          />
          <button className="primary">解锁</button>
          {message && <p>{message}</p>}
        </form>
      </>
    )
  if (!loaded)
    return (
      <div className="unlock">
        <img width="64" src="brand.svg" />
        <b>{message || '正在打开 PICHUB…'}</b>
      </div>
    )
  return (
    <div
      id="shell"
      onDragOver={(e) => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files'))
          dropzone(!e.target.closest('.folderrow,.find-place .navrow'))
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) dropzone(false)
      }}
      onDrop={async (e) => {
        dropzone(false)
        e.preventDefault()
        if (dlg || reference) return
        const files = hub.paths(Array.from(e.dataTransfer.files))
        if (files.length) return imported(await call('import', files, { folderId }))
        const link = e.dataTransfer.getData('text/uri-list')
        if (link) open('link', { text: link })
      }}
    >
      <Head>
        <div className="brand">
          <img src="brand.svg" />
          PICHUB
        </div>
        {reference ? (
          <div className="refname">{i?.name || '参考窗口'}</div>
        ) : (
          <>
            <Btn label="开关侧栏" icon={PanelLeft} onClick={() => left(!showLeft)} />
            <div className="vline" />
            <Btn label="后退" icon={ChevronLeft} disabled={previous < 0} onClick={() => back(previous)} />
            <Btn label="前进" icon={ChevronRight} disabled={next < 0} onClick={() => back(next)} />
            <div className="spacer" />
            {!i && (
              <label className="search">
                <Search size={16} />
                <input
                  ref={q}
                  type="text"
                  placeholder="搜索名称、标签、备注或网址"
                  value={query}
                  onChange={(e) => {
                    const v = e.target.value
                    if (/^pichub:\/\//i.test(v.trim())) {
                      e.target.blur()
                      locate(v)
                    } else setQ(v)
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Escape') {
                      setQ('')
                      e.target.blur()
                    }
                    if (e.key === 'Enter') {
                      e.target.blur()
                      if (ids.length) choose(ids[0])
                    }
                  }}
                />
                {query ? (
                  <Btn label="清除搜索" icon={X} onClick={() => setQ('')} />
                ) : (
                  <kbd>{isMac ? '⌘ F' : 'Ctrl F'}</kbd>
                )}
              </label>
            )}
            <div className="spacer" />
            <Btn label="截屏收集" icon={Camera} onClick={() => cmd('capture')} />
            <Btn label="浏览器采集扩展" icon={Puzzle} active={s.bridgeReady} onClick={() => cmd('extension')} />
            <div className="vline" />
            <Btn label="显示检查器" active={showRight} icon={PanelRight} onClick={() => right(!showRight)} />
            <Btn label="更多功能" icon={MoreHorizontal} onClick={mainMenu} />
          </>
        )}
      </Head>
      {!reference && (
        <div className="workbench">
          {showLeft && (
            <aside className="sidebar">
              <button className="librarySelect" onClick={() => cmd('library')}>
                <span className="libraryIcon">
                  <Library size={19} />
                </span>
                <span>{s.name}</span>
                <ChevronsUpDown size={15} />
              </button>
              {folders.length + tags.length + groups.length > 0 && (
                <label className="place-search">
                  <Search size={14} />
                  <input
                    aria-label="查找分类或标签"
                    placeholder="查找分类或标签"
                    value={place}
                    onChange={(e) => searchPlace(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      const first = document.querySelector('.find-place .navrow')
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        searchPlace('')
                        e.target.blur()
                      }
                      if (e.key === 'ArrowDown' && first) {
                        e.preventDefault()
                        first.focus()
                      }
                      if (e.key === 'Enter') first?.click()
                    }}
                  />
                  {place && (
                    <button title="清除分类搜索" onClick={() => searchPlace('')}>
                      <X size={13} />
                    </button>
                  )}
                </label>
              )}
              <div className="nav-scroll">
                {place.trim() ? (
                  <FindPlace
                    {...{ folders, tags, groups, names, navigate }}
                    query={place}
                    onDropItems={dropInto}
                  />
                ) : (
                  <>
                    {basic
                      .filter(([mode]) => mode !== 'untagged' && mode !== 'unfiled')
                      .map(([mode, I, n]) => nav(mode, undefined, I, n, counts[mode]))}
                    {!!prefs.fav?.some((id) => names.has(id)) &&
                      section(
                        'fav',
                        '快速访问',
                        null,
                        prefs.fav
                          .filter((id) => names.has(id))
                          .map((id) => nav('folder', id, FolderHeart, names.get(id)))
                      )}
                    {section(
                      'folders',
                      '文件夹',
                      () => cmd('folder'),
                      <>
                        {nav('unfiled', undefined, FolderOpen, '未分类', counts.unfiled)}
                        {folders.length ? (
                          tree()
                        ) : (
                          <button className="side-empty" onClick={() => cmd('folder')}>
                            <FolderPlus size={14} />
                            新建文件夹
                          </button>
                        )}
                      </>
                    )}
                    {section(
                      'smart',
                      '智能文件夹',
                      () => cmd('smart'),
                      groups.length ? (
                        groups.map((g) =>
                          nav('smart', g.id, Layers, g.name, undefined, {
                            onContextMenu: (e) =>
                              popupRows(e, [
                                [Link2, '复制智能文件夹链接', () => copyLink('smart', g.id)],
                                [Settings2, '编辑规则…', () => open('smart', { group: g })],
                                [
                                  Trash2,
                                  '删除智能文件夹',
                                  async () => {
                                    await setPrefs({ smart: groups.filter((v) => v.id !== g.id) })
                                    navigate(['all'])
                                  },
                                  '',
                                  true
                                ]
                              ])
                          })
                        )
                      ) : (
                        <button className="side-empty" onClick={() => cmd('smart')}>
                          <Layers size={14} />
                          创建智能文件夹
                        </button>
                      )
                    )}
                    {section(
                      'tags',
                      '标签',
                      () => cmd('tags'),
                      <>
                        {nav('untagged', undefined, Tag, '无标签', counts.untagged)}
                        {tags.length ? (
                          <>
                            {tags.slice(0, 80).map((t) => nav('tag', t, Tag, t, tagCounts.get(t) || 0))}
                            {tags.length > 80 && (
                              <button className="side-empty" onClick={() => cmd('tags')}>
                                查看全部标签
                              </button>
                            )}
                          </>
                        ) : (
                          <button className="side-empty" onClick={() => cmd('tags')}>
                            <Tag size={14} />
                            管理标签
                          </button>
                        )}
                      </>,
                      Settings2,
                      '管理'
                    )}
                  </>
                )}
              </div>
              <div className="sidebar-bottom">
                <button onClick={() => cmd('extras')}>
                  <Sparkles size={16} />
                  工具与插件
                </button>
                <Btn label="偏好设置" icon={Settings} onClick={() => cmd('settings')} />
              </div>
            </aside>
          )}
          <main className="stage">
            <div className="toolbar">
              <div className="scope-title">
                {folderId && names.get(folderId)?.includes(' / ') && (
                  <button
                    className="parent-path"
                    title={names.get(folderId)}
                    onClick={() => navigate(['folder', folders.find((f) => f.id === folderId).parentId])}
                  >
                    {names.get(folderId).split(' / ').slice(0, -1).join(' / ')}
                  </button>
                )}
                <h1 title={heading}>{heading}</h1>
              </div>
              <span className="count">{ids.length}</span>
              <div className="spacer" />
              {!trash && list.length > 0 && (
                <button
                  className="toolbar-action"
                  onClick={organize}
                  title={sel.length ? '整理选中的 ' + sel.length + ' 项' : '整理当前列表 ' + ids.length + ' 项'}
                  aria-label="整理建议"
                >
                  <ListChecks size={16} />
                  <span>整理</span>
                </button>
              )}
              {!trash && compareSet.length >= 2 && (
                <button
                  className="toolbar-action"
                  title="比较图片 (Shift+C)"
                  aria-label="比较图片"
                  onClick={compare}
                >
                  <Columns2 size={16} />
                  <span>比较</span>
                </button>
              )}
              {trash ? (
                <button className="plain neg" disabled={!list.length} onClick={() => remove(ids, true)}>
                  {marked || query ? '永久删除当前结果（' + ids.length + '）' : '清空废纸篓'}
                </button>
              ) : (
                <div className="splitbtn">
                  <button onClick={() => cmd('import')}>
                    <Plus size={15} />
                    导入
                  </button>
                  <button title="更多导入方式" aria-label="更多导入方式" onClick={addMenu}>
                    <ChevronDown size={13} />
                  </button>
                </div>
              )}
              <Btn label="条件筛选" icon={ListFilter} active={marked} onClick={() => cmd('filter')}>
                <span className="wide">筛选</span>
              </Btn>
              <Btn label="排序" icon={ArrowUpDown} onClick={popSort} />
              <Btn label="浏览布局" icon={modes.find((m) => m[0] === layout)[1]} onClick={popLayout}>
                <ChevronDown size={11} />
              </Btn>
            </div>
            {(marked || query) && (
              <FilterTrail
                {...{ query, setQ, filters, filter, names }}
                edit={() => cmd('filter')}
                wideSearch={active !== 'all' && !trash ? () => navigate(['all'], undefined, true) : null}
                save={trash ? null : () => open('smart', { rules: filters, scope, query, origin: heading })}
              />
            )}
            <Grid
              list={list}
              selected={sel}
              choose={choose}
              replaceSelection={select}
              onPreview={previewOf}
              onMenu={itemMenu}
              onDrag={
                trash
                  ? null
                  : (e, item) => {
                      if (e.altKey) {
                        e.preventDefault()
                        hub.drag(item.id)
                        return
                      }
                      const ids = sel.includes(item.id) ? sel : [item.id]
                      e.dataTransfer.setData('application/x-pichub', JSON.stringify(ids))
                      e.dataTransfer.effectAllowed = 'copy'
                    }
              }
              url={url}
              size={size}
              layout={layout}
              focus={focus}
              restoreScroll={restoreScroll}
              onCandidate={trash ? null : (item) => toggleCandidate([item])}
              reset={JSON.stringify([scope, query, filters])}
            >
              {empty ? (
                <Welcome command={cmd} />
              ) : (
                <div className="intro small">
                  <FolderSearch size={43} strokeWidth={1.2} />
                  <h2>
                    {query || marked
                      ? '没有符合条件的素材'
                      : active === 'inbox'
                        ? '暂时没有待整理的素材'
                        : active === 'shortlist'
                          ? '还没有候选素材'
                          : trash
                            ? '废纸篓是空的'
                            : '这里还没有素材'}
                  </h2>
                  <p>
                    {query || marked
                      ? '换个关键词，或清除当前筛选。'
                      : active === 'inbox'
                        ? '还没归类的收藏会自动出现在这里。'
                        : active === 'shortlist'
                          ? '在缩略图右上角点书签，跨文件夹挑选，再并排比较。'
                          : trash
                            ? '移入废纸篓的素材可以在这里还原。'
                            : active === 'smart'
                              ? '满足规则的素材会自动出现在这里。'
                              : '将素材拖进来，或切换到全部素材。'}
                  </p>
                  <button className="plain" onClick={() => navigate(query || marked ? scope : ['all'])}>
                    {query || marked ? '清除条件' : '查看全部素材'}
                  </button>
                </div>
              )}
            </Grid>
            {sel.length > 0 && (
              <div className="selection-tools">
                <button onClick={() => select([])} title="取消选择">
                  <X size={14} />
                  {sel.length} 项
                </button>
                {trash ? (
                  <>
                    <button onClick={() => onBatch(sel, { trashed: false })}>
                      <RotateCcw size={14} />
                      还原
                    </button>
                    <button onClick={() => remove()}>
                      <Trash2 size={14} />
                      永久删除
                    </button>
                  </>
                ) : (
                  <>
                    {active === 'inbox' && (
                      <button
                        onClick={() => onBatch(sel, { reviewed: true })}
                        title="保留在全部素材并移出待整理"
                        aria-label="完成整理"
                      >
                        <CheckCircle2 size={15} />
                        <span>完成整理</span>
                      </button>
                    )}
                    <button
                      aria-label={current.every((i) => i.shortlisted) ? '移出候选' : '加入候选'}
                      title="切换候选状态 (Shift+B)"
                      onClick={() => toggleCandidate(current)}
                    >
                      <Bookmark
                        size={14}
                        fill={current.every((i) => i.shortlisted) ? 'currentColor' : 'none'}
                      />
                      <span>{current.every((i) => i.shortlisted) ? '移出候选' : '候选'}</span>
                    </button>
                    <button onClick={() => cmd('assign')}>
                      <FolderPlus size={15} />
                      归类
                    </button>
                    <button onClick={() => open('bulkTags', { ids: sel })}>
                      <Tag size={14} />
                      标签
                    </button>
                    <button onClick={() => cmd('export')}>
                      <Download size={14} />
                      导出
                    </button>
                    <button onClick={() => remove()} title="移入废纸篓">
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
            )}
            <footer className="statusline">
              <span>
                {list.length} 项{sel.length ? '　已选 ' + sel.length + ' 项' : ''}
              </span>
              <span className="wide">
                {fileSize((current.length ? current : list).reduce((a, i) => a + i.size, 0))}
              </span>
              <div className="spacer" />
              {layout !== 'list' && (
                <>
                  <Minus size={12} />
                  <input
                    aria-label="缩略图大小"
                    type="range"
                    min="90"
                    max="340"
                    value={size}
                    onChange={(e) => zoom(+e.target.value)}
                  />
                  <Plus size={12} />
                </>
              )}
              {modes.map(([k, I, n]) => (
                <Btn key={k} icon={I} label={n} active={layout === k} onClick={() => setL(k)} />
              ))}
            </footer>
          </main>
          {showRight && (
            <aside className="details">
              {current.length ? (
                <Inspector {...shared} libraryItems={all} items={current} openFolders={requestFolders} />
              ) : (
                <Explore
                  {...{ list, filters, filter, prefs, cmd, active, organize }}
                  inboxCount={inbox.length}
                  onInbox={() => navigate(['inbox'])}
                  onCompare={compare}
                  canCompare={compareSet.length >= 2}
                  shortlisted={shortlist.length}
                />
              )}
            </aside>
          )}
        </div>
      )}
      {i && (
        <Preview
          {...shared}
          initialSlideshow={slides.current}
          onSlideshow={(v) => {
            slides.current = v
            call('window', 'present', v)
          }}
          item={i}
          items={reference ? all : list}
          initialAnnotation={anchor}
          onSelect={(id) => previewOf(by.get(id))}
          onClose={stopPreview}
          reference={!!reference}
          onAlwaysOnTop={(b) => call('window', 'top', b)}
          onOpacity={(v) => call('window', 'opacity', v)}
        />
      )}
      {pop && <Menu pop={pop} clear={() => popup(null)} />}
      {dlg &&
        (dlg.kind === 'capture' ? (
          <Capture src={dlg.src} windows={dlg.windows} onClose={close} onSave={onSaveCopy} />
        ) : dlg.kind === 'compare' ? (
          <Compare items={dlg.ids.map((id) => by.get(id)).filter(comparable)} {...{ url, close, onBatch }} />
        ) : dlg.kind === 'organize' ? (
          <Organize {...dialogProps} d={dlg} />
        ) : dlg.kind === 'visual' ? (
          <VisualSearch {...dialogProps} d={dlg} />
        ) : dlg.kind === 'extras' ? (
          <Extras {...dialogProps} />
        ) : dlg.kind === 'tags' ? (
          <TagManager {...dialogProps} />
        ) : (
          <Dialogs {...dialogProps} d={dlg} key={dlg.kind} />
        ))}
      {progress && (
        <div className="progress">
          <div>
            <b>{progress.title}</b>
            <span>{progress.total ? progress.done + ' / ' + progress.total : '处理中…'}</span>
            {['导入素材', '收藏链接'].includes(progress.title) && (
              <Btn label="取消任务" icon={X} onClick={() => call('cancel')} />
            )}
          </div>
          {!!progress.total && <progress value={progress.done} max={progress.total} />}
          <small>{progress.name}</small>
        </div>
      )}
      {dragging && (
        <div className="dropzone">
          <Download size={38} />
          <b>松开以导入到{folderId ? heading : s.name}</b>
        </div>
      )}
      {message && (
        <div className="toast" role="status" onClick={() => show('')}>
          {message}
          {undoEntry && undoEntry === undoStack.current.at(-1) && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                undo(undoEntry)
              }}
            >
              <Undo2 size={14} />
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  )
}
class Recovery extends React.Component {
  state = { error: null }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    return this.state.error ? (
      <div className="unlock">
        <h2>无法显示当前内容</h2>
        <p>{this.state.error.message}</p>
        <button className="primary" onClick={() => location.reload()}>
          重新加载
        </button>
      </div>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')).render(
  <Recovery>
    <App />
  </Recovery>
)
