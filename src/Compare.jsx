import React, { useState, useRef, useEffect } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Columns2,
  SplitSquareHorizontal,
  ArrowLeftRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Star,
  Check,
  Bookmark,
  ImageOff
} from 'lucide-react'
import { fileSize } from './Inspector'
import { family } from './filter'
const native = /^(jpe?g|png|gif|webp|bmp|svg|avif|apng|ico|jfif)$/
export const comparable = (item) =>
  item && !item.trashed && family(item.ext) === '图片' && (native.test(item.ext) || item.thumb)
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
function Picture({ item, url, transform }) {
  const [bad, fail] = useState(false)
  const thumb = !native.test(item.ext)
  return bad ? (
    <div className="cmp-unread">
      <ImageOff />
      无法显示此图片
    </div>
  ) : (
    <img
      alt={item.name}
      draggable={false}
      src={url(item, thumb)}
      onError={() => fail(true)}
      style={{ transform }}
    />
  )
}
export default function Compare({ items, url, close, onBatch }) {
  const [left, setLeft] = useState(0),
    [right, setRight] = useState(1),
    [side, setSide] = useState('B')
  const [overlay, show] = useState(false),
    [split, setSplit] = useState(50)
  const [pose, move] = useState({ z: 1, x: 0, y: 0 }),
    drag = useRef(),
    canvas = useRef()
  const n = items.length,
    a = items[left],
    b = items[right],
    active = side === 'A' ? left : right
  function reset() {
    move({ z: 1, x: 0, y: 0 })
    setSplit(50)
  }
  function swap() {
    setLeft(right)
    setRight(left)
  }
  function pick(index) {
    if (index === active) return
    if (index === left || index === right) swap()
    else if (side === 'A') setLeft(index)
    else setRight(index)
  }
  function step(dir) {
    let next = (active + dir + n) % n
    if (n > 2 && (next === left || next === right)) next = (next + dir + n) % n
    pick(next)
  }
  function adjust(z, x = 0, y = 0) {
    move((prev) => {
      const next = clamp(z, 1, 10),
        half = (next - 1) / 2
      const shift = (p, c) => clamp(c - ((c - p) * next) / prev.z, -half, half)
      return { z: next, x: shift(prev.x, x), y: shift(prev.y, y) }
    })
  }
  function start(e) {
    if (e.button !== 0) return
    const panel = e.target.closest('.cmp-pane') || canvas.current
    if (!overlay) setSide(panel.dataset.side)
    const rect = panel.getBoundingClientRect()
    drag.current = { sx: e.clientX, sy: e.clientY, pose, rect, split: e.target.closest('.cmp-split') }
    canvas.current.setPointerCapture(e.pointerId)
  }
  function pan(e) {
    const d = drag.current
    if (!d) return
    if (d.split) {
      setSplit(clamp(((e.clientX - d.rect.left) * 100) / d.rect.width, 0, 100))
      return
    }
    const { z, x, y } = d.pose,
      t = (z - 1) / 2
    move({
      z,
      x: clamp(x + (e.clientX - d.sx) / d.rect.width, -t, t),
      y: clamp(y + (e.clientY - d.sy) / d.rect.height, -t, t)
    })
  }
  useEffect(() => {
    function keys(e) {
      if (e.target.matches('input') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
      else if (e.key === '0') reset()
      else if (e.key === '+' || e.key === '=') adjust(pose.z * 1.25)
      else if (e.key === '-') adjust(pose.z / 1.25)
      else if (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'b') setSide(e.key.toUpperCase())
      else if (/^[1-5]$/.test(e.key)) onBatch([items[active].id], { rating: Number(e.key) })
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  useEffect(() => {
    if (!a || !b) close()
  }, [a, b])
  if (!a || !b) return null
  const transform = 'translate(' + pose.x * 100 + '%,' + pose.y * 100 + '%) scale(' + pose.z + ')'
  return (
    <div role="dialog" aria-label="图片比较" className="cmp">
      <header>
        <button onClick={close} title="退出比较 (Esc)">
          <ArrowLeft size={17} />
          返回
        </button>
        <div className="spacer" />
        <button aria-pressed={!overlay} onClick={() => show(false)}>
          <Columns2 size={16} />
          并排
        </button>
        <button aria-pressed={overlay} onClick={() => show(true)}>
          <SplitSquareHorizontal size={16} />
          滑动比较
        </button>
        <i />
        <button title="交换左右图片" onClick={swap}>
          <ArrowLeftRight size={16} />
        </button>
        <button aria-label="同步缩小" disabled={pose.z === 1} onClick={() => adjust(pose.z / 1.25)}>
          <ZoomOut size={16} />
        </button>
        <button title="重置缩放" onClick={reset}>
          {Math.round(pose.z * 100)}%
        </button>
        <button aria-label="同步放大" disabled={pose.z === 10} onClick={() => adjust(pose.z * 1.25)}>
          <ZoomIn size={16} />
        </button>
        <div className="spacer" />
        <button aria-label="上一张候选" onClick={() => step(-1)}>
          <ChevronLeft size={16} />
        </button>
        <button aria-label="下一张候选" onClick={() => step(1)}>
          <ChevronRight size={16} />
        </button>
      </header>
      <div className="cmp-info">
        {[a, b].map((item, j) => {
          const s = j ? 'B' : 'A'
          return (
            <div key={s} className={side === s ? 'current' : ''}>
              <button onClick={() => setSide(s)} title={'选择 ' + s + '，可用下方缩略图替换'}>
                <b>{s}</b>
                <span>{item.name}</span>
              </button>
              <small>
                {!native.test(item.ext) ? '预览图 · ' : ''}
                {item.width ? item.width + ' × ' + item.height + ' · ' : ''}
                {fileSize(item.size)}
              </small>
              <button
                onClick={() => onBatch([item.id], { shortlisted: !item.shortlisted })}
                title={(item.shortlisted ? '移出候选' : '加入候选') + ' ' + s}
                aria-pressed={!!item.shortlisted}
              >
                <Bookmark size={16} fill={item.shortlisted ? 'currentColor' : 'none'} />
              </button>
              <button
                title={item.rating === 5 ? '取消五星' : '评为五星'}
                onClick={() => onBatch([item.id], { rating: item.rating === 5 ? 0 : 5 })}
              >
                <Star
                  size={15}
                  fill={item.rating ? '#e1a041' : 'none'}
                  color={item.rating ? '#e1a041' : 'currentColor'}
                />
                {item.rating || '–'}
              </button>
            </div>
          )
        })}
      </div>
      <div
        className={'cmp-canvas' + (overlay ? ' overlap' : '') + (pose.z > 1 ? ' zoomed' : '')}
        ref={canvas}
        onPointerDown={start}
        onPointerMove={pan}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onDoubleClick={() => (pose.z === 1 ? adjust(2) : reset())}
        onWheel={(e) => {
          const r = (e.target.closest('.cmp-pane') || canvas.current).getBoundingClientRect()
          adjust(
            pose.z * Math.exp(-e.deltaY * 0.003),
            (e.clientX - r.left) / r.width - 0.5,
            (e.clientY - r.top) / r.height - 0.5
          )
        }}
      >
        {[a, b].map((item, j) => (
          <div
            key={j}
            data-side={j ? 'B' : 'A'}
            className="cmp-pane"
            style={overlay && j ? { clipPath: 'inset(0 0 0 ' + split + '%)' } : {}}
          >
            <Picture key={item.id} item={item} url={url} transform={transform} />
          </div>
        ))}
        {overlay && (
          <div
            tabIndex={0}
            role="slider"
            aria-label="比较分界线"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(split)}
            className="cmp-split"
            style={{ left: 'clamp(9px,' + split + '%,100% - 9px)' }}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
                e.stopPropagation()
                e.preventDefault()
                setSplit(clamp(split + (e.key === 'ArrowLeft' ? -4 : 4), 0, 100))
              }
            }}
          >
            <ArrowLeftRight size={15} />
          </div>
        )}
      </div>
      <footer>
        <div>
          <strong>替换 {side} 图</strong>
          <span>点上方 A 或 B 切换</span>
        </div>
        <div className="cmp-strip">
          {items.map((i, index) => (
            <button key={i.id} title={i.name} aria-pressed={index === active} onClick={() => pick(index)}>
              <img draggable="false" alt={i.name} src={url(i, i.thumb)} />
              {(left === index || right === index) && <b>{left === index ? 'A' : 'B'}</b>}
            </button>
          ))}
        </div>
        <div>
          <strong>同步缩放</strong>
          <span>滚轮缩放 · 拖动平移</span>
        </div>
      </footer>
    </div>
  )
}
