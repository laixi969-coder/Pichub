import React, { useState, useRef, useMemo, useEffect, useLayoutEffect } from 'react'
import {
  Bookmark,
  Image,
  Video,
  Music2,
  Type,
  Globe,
  FileText,
  FileBox,
  Pin,
  Star,
  ArrowUpRight,
  FolderPlus,
  Plus,
  ImagePlus,
  ChevronDown,
  Download,
  PackageOpen,
  MousePointer2
} from 'lucide-react'
import { family } from './filter'
import { fileSize, timecode } from './Inspector'
const iconFor = { 图片: Image, 视频: Video, 音频: Music2, 字体: Type, 书签: Globe, 文档: FileText }
export function Mini({ item: i, url, hover = false }) {
  const [bad, fail] = useState(false)
  const Icon = iconFor[family(i.ext)] || FileBox
  const native = /^(jpg|jpeg|png|gif|webp|bmp|svg|avif|apng|ico)$/.test(i.ext)
  if (hover && family(i.ext) === '视频' && /^(mp4|webm|mov|m4v)$/.test(i.ext))
    return (
      <video
        muted
        autoPlay
        loop
        playsInline
        src={url(i)}
        onMouseMove={(e) => {
          const v = e.currentTarget
          if (v.duration && Number.isFinite(v.duration))
            v.currentTime = Math.max(0, Math.min(1, e.nativeEvent.offsetX / v.clientWidth)) * v.duration
        }}
      />
    )
  return !bad && (i.thumb || native) ? (
    <img
      draggable={false}
      alt=""
      onError={() => fail(true)}
      src={url(i, !!i.thumb && !(hover && ['gif', 'apng', 'webp'].includes(i.ext)))}
    />
  ) : (
    <div className={'fallback'}>
      <Icon size={32} strokeWidth={1.5} />
      <b>{i.ext?.toUpperCase() || 'FILE'}</b>
    </div>
  )
}
function plan(items, width, size, layout) {
  const gap = 13,
    pad = 19,
    area = width - 2 * pad,
    cols = layout === 'list' ? 1 : Math.max(1, Math.floor((area + gap) / (size + gap))),
    w = (area + gap) / cols - gap
  const top = Array(cols).fill(10),
    cells = []
  let strip = [],
    ratio = 0,
    t = 10
  function flush(fit) {
    const h = Math.max(55, Math.min(size * 1.45, fit ? (area - (strip.length - 1) * gap) / ratio : size * 0.85))
    let x = pad
    for (const a of strip) {
      const width = Math.min(area, h * a.r)
      cells.push({ x, y: t, w: width, h: h + 31, idx: a.idx })
      x += width + gap
    }
    t += h + 31 + gap
    strip = []
    ratio = 0
  }
  items.forEach((i, idx) => {
    const r = i.width && i.height ? Math.min(2.9, Math.max(0.46, i.width / i.height)) : 1
    if (layout === 'fit') {
      strip.push({ idx, r })
      ratio += r
      if (ratio * size * 0.88 + (strip.length - 1) * gap >= area) flush(true)
      return
    }
    const c = layout === 'flow' ? top.indexOf(Math.min(...top)) : idx % cols
    const h = layout === 'list' ? 56 : Math.round(layout === 'flow' ? w / r : w * 0.83) + 31
    cells.push({ x: pad + c * (w + gap), y: top[c], w, h, idx })
    top[c] += h + (layout === 'list' ? 1 : gap)
  })
  if (strip.length) flush(true)
  return { cells, height: Math.max(t, ...top) + 15, cols }
}
export function Grid({
  list,
  selected,
  choose,
  replaceSelection,
  onPreview,
  onMenu,
  onDrag,
  url,
  size,
  layout,
  reset,
  focus,
  children,
  restoreScroll,
  onCandidate
}) {
  const el = useRef(),
    [area, resize] = useState({ width: 800, height: 600 }),
    [y, setY] = useState(0),
    [hover, setHover] = useState(''),
    [box, setBox] = useState(null)
  const { cells, height, cols } = useMemo(
    () => plan(list, area.width, size, layout),
    [list, area.width, size, layout]
  )
  useLayoutEffect(() => {
    const view = el.current,
      observer = new ResizeObserver(() => resize({ width: view.clientWidth, height: view.clientHeight }))
    observer.observe(view)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    el.current.scrollTop = restoreScroll?.current || 0
    if (restoreScroll) restoreScroll.current = null
    setY(el.current.scrollTop)
  }, [reset])
  useLayoutEffect(() => {
    const view = el.current,
      idx = list.findIndex((i) => i.id === focus),
      c = cells[idx]
    if (!c) return
    if (c.y < view.scrollTop) view.scrollTop = c.y - 10
    else if (c.y + c.h > view.scrollTop + view.clientHeight) view.scrollTop = c.y + c.h - view.clientHeight + 12
  }, [focus, layout, size])
  const sel = useMemo(() => new Set(selected), [selected])
  const visible = cells.filter((c) => c.y + c.h >= y - 280 && c.y <= y + area.height + 280)
  function start(e) {
    if (e.button !== 0 || e.target.closest('[data-card],button,a,input,.intro') || !list.length) return
    const r = el.current.getBoundingClientRect(),
      x0 = e.clientX - r.left,
      y0 = e.clientY - r.top + el.current.scrollTop
    const base = e.metaKey || e.ctrlKey ? selected : []
    replaceSelection(base)
    function move(ev) {
      const x = ev.clientX - r.left,
        yy = ev.clientY - r.top + el.current.scrollTop
      const left = Math.min(x, x0),
        top = Math.min(yy, y0),
        width = Math.abs(x - x0),
        height = Math.abs(yy - y0)
      setBox({ left, top, width, height })
      const found = cells
        .filter((c) => c.x + c.w >= left && c.x <= left + width && c.y + c.h >= top && c.y <= top + height)
        .map((c) => list[c.idx].id)
      replaceSelection([...new Set([...base, ...found])])
    }
    function done() {
      setBox(null)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', done)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', done)
  }
  return (
    <div
      ref={el}
      className={'grid-viewport ' + layout}
      data-cols={cols}
      onMouseDown={start}
      onScroll={(e) => setY(e.currentTarget.scrollTop)}
    >
      {list.length ? (
        <div className="canvas" style={{ height }}>
          {visible.map((c) => {
            const i = list[c.idx],
              active = sel.has(i.id)
            return (
              <div
                key={i.id}
                role="option"
                aria-selected={active}
                title={i.name + (i.ext ? '.' + i.ext : '')}
                data-card={i.id}
                className={'asset-tile' + (active ? ' selected' : '')}
                style={{ top: c.y, left: c.x, width: c.w, height: c.h }}
                onMouseEnter={() => setHover(i.id)}
                onMouseLeave={() => setHover('')}
                onClick={(e) => choose(i.id, e)}
                onDoubleClick={() => onPreview(i)}
                onContextMenu={(e) => onMenu(e, i)}
                draggable={!!onDrag}
                onDragStart={onDrag ? (e) => onDrag(e, i) : undefined}
              >
                <div className="media-thumb">
                  <Mini item={i} url={url} hover={hover === i.id} />
                  {onCandidate && (
                    <button
                      className="card-bookmark"
                      tabIndex={0}
                      aria-label={(i.shortlisted ? '移出候选 ' : '加入候选 ') + i.name}
                      title={i.shortlisted ? '移出候选集' : '加入候选集'}
                      aria-pressed={!!i.shortlisted}
                      onClick={(e) => {
                        e.stopPropagation()
                        onCandidate(i)
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === ' ' || e.key === 'Enter') e.stopPropagation()
                      }}
                    >
                      <Bookmark size={15} fill={i.shortlisted ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  {i.pinned && (
                    <span className="flag">
                      <Pin size={11} fill="currentColor" />
                    </span>
                  )}
                  {!!i.duration && <span className="duration">{timecode(i.duration)}</span>}
                </div>
                <div className="asset-caption">
                  <span>{i.name}</span>
                  {!!i.rating && (
                    <small>
                      <Star size={11} fill="currentColor" />
                      {i.rating}
                    </small>
                  )}
                </div>
                {layout === 'list' && (
                  <>
                    <span>{i.ext.toUpperCase()}</span>
                    <span>{i.width ? i.width + ' × ' + i.height : '—'}</span>
                    <span>{fileSize(i.size)}</span>
                    <span>{new Date(i.added).toLocaleDateString()}</span>
                  </>
                )}
              </div>
            )
          })}
          {box && <div className="selection-frame" style={box} />}
        </div>
      ) : (
        children
      )}
    </div>
  )
}
export function Welcome({ command }) {
  return (
    <div className="intro">
      <svg viewBox="0 0 290 184" width="266" aria-hidden="true">
        <defs>
          <linearGradient id="dawn" x2="0" y2="1">
            <stop stopColor="#6860b8" />
            <stop offset=".58" stopColor="#ecaa98" />
            <stop offset="1" stopColor="#ffdc9f" />
          </linearGradient>
          <linearGradient id="sea" x2=".65" y2="1">
            <stop stopColor="#93e3de" />
            <stop offset="1" stopColor="#226287" />
          </linearGradient>
          <filter id="card-sh">
            <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#11133f" floodOpacity=".15" />
          </filter>
          <clipPath id="crop">
            <rect x="7" y="7" width="120" height="105" rx="6" />
          </clipPath>
        </defs>
        <circle cx="145" cy="93" r="81" fill="var(--soft)" />
        <g transform="translate(26 53) rotate(-16 48 50)" filter="url(#card-sh)">
          <rect width="106" height="107" rx="10" fill="#fff" />
          <rect x="6" y="6" width="94" height="95" rx="6" fill="#f48350" />
          <path d="M6 42 Q50 39 45 101H6Z" fill="#ffc969" />
          <circle cx="64" cy="48" r="28" fill="#ffe7cf" />
          <path d="M37 101L80 19 100 69V97Q100 101 96 101Z" fill="#c14c28" />
        </g>
        <g transform="translate(158 43) rotate(14 48 55)" filter="url(#card-sh)">
          <rect width="107" height="112" rx="10" fill="#fff" />
          <rect x="6" y="6" width="95" height="100" rx="6" fill="url(#sea)" />
          <path d="M6 62Q50 42 101 54V97Q101 106 94 106H6Z" fill="#def3d3" />
          <path d="M6 76Q50 57 101 65V98Q101 106 92 106H6Z" fill="#388495" />
          <path d="M65 42L67 13 78 42Z" fill="white" />
        </g>
        <g transform="translate(75 25) rotate(-2 64 70)" filter="url(#card-sh)">
          <rect width="134" height="137" rx="12" fill="white" />
          <g clipPath="url(#crop)">
            <rect x="7" y="7" width="120" height="105" fill="url(#dawn)" />
            <circle cx="84" cy="49" r="19" fill="#fff0bb" />
            <path d="M0 88L40 47 73 81 120 54 140 64V120H0Z" fill="#7160a0" />
            <path d="M0 100L25 72 52 85 105 41 149 86V120H0Z" fill="#453e75" />
            <path d="M0 74L41 91 64 94 133 68V130H0Z" fill="#282947" />
          </g>
          {['#302e51', '#786097', '#e69583', '#fcd596'].map((c, i) => (
            <rect key={i} x={9 + i * 14} y="119" width="11" height="10" rx="2" fill={c} />
          ))}
          <path stroke="#c9c6d7" strokeWidth="3" strokeLinecap="round" d="M99 124H123" />
        </g>
      </svg>
      <h2>把第一份灵感放进来</h2>
      <p>拖入图片、视频或整个文件夹，也可以直接粘贴。</p>
      <div className="flex">
        <button className="primary" onClick={() => command('import')}>
          <ImagePlus size={16} />
          导入素材
        </button>
        <button className="plain" onClick={() => command('importDir')}>
          <FolderPlus size={16} />
          导入文件夹
        </button>
      </div>
      <button className="linkish" onClick={() => command('extension')}>
        连接浏览器采集扩展 <ArrowUpRight size={14} />
      </button>
    </div>
  )
}
