import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Eye,
  File,
  FlipHorizontal,
  GripVertical,
  Link2,
  Maximize2,
  Minimize2,
  Monitor,
  PanelRight,
  Pin,
  Pipette,
  RotateCcw,
  RotateCw,
  Save,
  Scaling,
  SquareDashed,
  X,
  ZoomIn,
  ZoomOut,
  ArrowUpRight,
  Blend
} from 'lucide-react'
import Inspector, { fileSize, copyText, openSource } from './Inspector'
import MediaPlayer from './PHMedia'
import Model from './Model'
import './ph-preview.css'

const clamp = (v, low = 0, high = 1) => Math.max(low, Math.min(high, v))
const field = (e) => e.target.matches?.('textarea,input,select,[contenteditable=true]')
const imageTypes = new Set(
  'jpg jpeg jpe jfif png gif bmp apng avif ico webp svg svgz tiff tif heif heic jxl'.split(' ')
)
const videoTypes = new Set('mp4 m4v mov mkv webm avi flv f4v mts m2ts ts mpg mpeg 3gp wmv ogv'.split(' '))
const audioTypes = new Set('mp3 ogg wav aac flac m4a aiff aif alac wma opus caf oga'.split(' '))
const textTypes = new Set(
  'txt text md markdown csv log json xml yml yaml ini css html js tsx jsx srt vtt'.split(' ')
)
const fontTypes = new Set('otf ttf ttc woff woff2'.split(' '))

function Btn({ label, children, active, ...rest }) {
  return (
    <button
      type="button"
      className={active ? 'phv-btn on' : 'phv-btn'}
      title={label}
      aria-label={label}
      aria-pressed={active != null ? active : undefined}
      {...rest}
    >
      {children}
    </button>
  )
}

function Missing({ item, onOpen, reason }) {
  return (
    <div className="phv-empty">
      <File size={44} strokeWidth={1.25} />
      <strong>{item.name}</strong>
      <div>
        {item.ext?.toUpperCase()}　{fileSize(item.size)}
      </div>
      <span>{reason || '尚无可用的内置预览'}</span>
      {onOpen && (
        <Btn label="用默认应用打开" onClick={() => onOpen(item)}>
          <ArrowUpRight size={15} />
          用默认应用打开
        </Btn>
      )}
    </div>
  )
}

function TextViewer({ item, url, onSaveCopy, toast, onOpen, dirty }) {
  const [text, setText] = useState(null),
    [error, setError] = useState(''),
    [size, setSize] = useState(16)
  const [initial, setInitial] = useState(null),
    [busy, setBusy] = useState(false),
    editor = useRef(null)
  useEffect(() => {
    dirty.current = initial !== text
    return () => {
      dirty.current = false
    }
  }, [initial, text])
  useEffect(() => {
    const ctrl = new AbortController()
    if (item.size > 5 * 1024 * 1024) {
      setError('文本超过 5 MB，请用外部编辑器查看')
      return
    }
    fetch(url(item), { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw Error('无法读取文本')
        return r.text()
      })
      .then((s) => {
        if (!ctrl.signal.aborted) {
          setInitial(s)
          setText(s)
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message)
      })
    return () => ctrl.abort()
  }, [item.id])
  if (error) return <Missing {...{ item, onOpen, reason: error }} />
  return (
    <div className="phv-document">
      <div className="phv-tools">
        <Btn label="减小字号" onClick={() => setSize(Math.max(10, size - 2))}>
          <ZoomOut size={16} />
        </Btn>
        <span>{size} px</span>
        <Btn label="增大字号" onClick={() => setSize(Math.min(50, size + 2))}>
          <ZoomIn size={16} />
        </Btn>
        <span>{text?.length || 0} 字符</span>
        <Btn label="复制文本" onClick={() => copyText(text, toast, '文本')} disabled={!text}>
          <Copy size={15} />
        </Btn>
        {onSaveCopy && (
          <Btn
            label="保存为新文件"
            disabled={busy || text === initial || text === null}
            onClick={async () => {
              setBusy(true)
              try {
                await onSaveCopy(
                  item.name + ' - 副本.' + item.ext,
                  'text/plain',
                  new TextEncoder().encode(text)
                )
                setInitial(text)
                editor.current?.focus()
              } catch (e) {
                toast?.(e.message || '保存失败')
              } finally {
                setBusy(false)
              }
            }}
          >
            <Save size={15} />
            保存副本
          </Btn>
        )}
      </div>
      <textarea
        ref={editor}
        value={text ?? ''}
        aria-label="文本内容"
        readOnly={text === null || !onSaveCopy}
        onChange={(e) => setText(e.target.value)}
        style={{ fontSize: size }}
        spellCheck={false}
        placeholder={text === null ? '正在读取…' : '在此输入文字，修改后可保存为副本'}
      />
    </div>
  )
}

function TypeViewer({ item, url, onOpen }) {
  const [size, setSize] = useState(46),
    [face, setFace] = useState(''),
    [error, setError] = useState(false)
  const [sample, setSample] = useState(
    'PICHUB\n设计，让灵感触手可及。\nThe quick brown fox jumps over the lazy dog.\n0123456789 !? @#'
  )
  useEffect(() => {
    const name = 'ph-font-' + crypto.randomUUID()
    let alive = true,
      loaded
    fetch(url(item))
      .then((r) => {
        if (!r.ok) throw Error()
        return r.arrayBuffer()
      })
      .then((raw) => new FontFace(name, raw).load())
      .then((f) => {
        if (alive) {
          loaded = f
          document.fonts.add(f)
          setFace(name)
        }
      })
      .catch(() => {
        if (alive) setError(true)
      })
    return () => {
      alive = false
      if (loaded) document.fonts.delete(loaded)
    }
  }, [item.id])
  if (error) return <Missing {...{ item, onOpen, reason: '此字体无法在内置视图中载入' }} />
  return (
    <div className="phv-document">
      <div className="phv-tools">
        <span>编辑样文</span>
        <input
          type="range"
          aria-label="字号"
          min="12"
          max="180"
          value={size}
          onChange={(e) => setSize(Number(e.target.value))}
        />
        <span>{size} px</span>
        {onOpen && (
          <Btn label="在系统中查看字体" onClick={() => onOpen(item)}>
            <ArrowUpRight size={15} />
            系统字体工具
          </Btn>
        )}
      </div>
      <textarea
        aria-label="字体样文"
        value={sample}
        onChange={(e) => setSample(e.target.value)}
        spellCheck={false}
        style={{ fontFamily: face || 'inherit', fontSize: size, lineHeight: 1.55 }}
      />
    </div>
  )
}

// Store annotations as fractions of the original image, even when working rotated or mirrored.
function transformRect(rect, turn, flip, inverse = false) {
  let { x, y, w, h } = rect
  if (inverse && flip) x = 1 - x - w
  for (let n = 0; n < (inverse ? (4 - turn) % 4 : turn); n++) [x, y, w, h] = [1 - y - h, x, h, w]
  if (!inverse && flip) x = 1 - x - w
  return { x, y, w, h }
}
function rectStyle({ x, y, w, h }) {
  return { left: x * 100 + '%', top: y * 100 + '%', width: w * 100 + '%', height: h * 100 + '%' }
}
function pixelRect(r, w, h) {
  if (!r) return [0, 0, w, h]
  const x = clamp(Math.round(r.x * w), 0, w - 1),
    y = clamp(Math.round(r.y * h), 0, h - 1)
  return [
    x,
    y,
    clamp(Math.round((r.x + r.w) * w) - x, 1, w - x),
    clamp(Math.round((r.y + r.h) * h) - y, 1, h - y)
  ]
}

function ImageViewer(props) {
  const { item, url, onPatch, onSaveCopy, toast, onOpen, focus, previewOnly = false } = props
  const ref = useRef(null),
    image = useRef(null),
    gesture = useRef(null),
    probe = useRef(null)
  const [size, setSize] = useState({ w: 0, h: 0 }),
    [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [thumb, setThumb] = useState(previewOnly),
    [failed, setFailed] = useState(false)
  const [tool, setTool] = useState('move'),
    [turn, setTurn] = useState(0),
    [flip, setFlip] = useState(false)
  const [zoom, setZoom] = useState(0),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [dragging, setDragging] = useState(false)
  const [back, setBack] = useState('auto'),
    [gray, setGray] = useState(false)
  const [box, setBox] = useState(null),
    [draft, setDraft] = useState(null),
    [color, setColor] = useState(null)
  const [busy, setBusy] = useState(false),
    [hidden, setHidden] = useState(false),
    [ratio, setRatio] = useState(0)
  const w = turn % 2 ? size.h : size.w,
    h = turn % 2 ? size.w : size.h
  const fit = Math.max(0.0001, Math.min((viewport.w - 36) / (w || 1), (viewport.h - 36) / (h || 1), 1))
  const scale = zoom || fit
  const drawW = w * scale,
    drawH = h * scale
  const canSave = onSaveCopy && !thumb && size.w && !busy
  const annotations = (item.annotations || []).filter(
    (a) => a.time == null && [a.x, a.y, a.w, a.h].every(Number.isFinite)
  )
  const crop = tool === 'crop' ? box : null
  const [cx, cy, cw, ch] = pixelRect(crop, w, h)
  const visible = !!w && !!viewport.w
  useLayoutEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([e]) =>
      setViewport({ w: e.contentRect.width, h: e.contentRect.height })
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  const resetView = () => {
    setZoom(0)
    setPan({ x: 0, y: 0 })
  }
  const selectTool = (next) => {
    setTool(next)
    setBox(null)
    setDraft(null)
    setColor(null)
  }
  function adjustZoom(next, anchor = { x: 0, y: 0 }) {
    const z = clamp(next, Math.min(fit, 0.05), Math.max(16, fit))
    setPan((p) => ({
      x: anchor.x + ((p.x - anchor.x) * z) / scale,
      y: anchor.y + ((p.y - anchor.y) * z) / scale
    }))
    setZoom(z)
  }
  function showDetail(a) {
    setHidden(false)
    setDraft(a)
    setTool('note')
    const region = transformRect(a, turn, flip)
    setBox(region)
    setZoom(fit)
    setPan({ x: 0, y: 0 })
  }
  useEffect(() => {
    if (Number.isFinite(focus?.a?.x) && w && viewport.w) showDetail(focus.a)
  }, [focus?.seq, w > 0, viewport.w > 0])
  useEffect(() => {
    function keys(e) {
      if (field(e) || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return
      const k = e.key.toLowerCase()
      if (k === 'escape' && tool !== 'move') selectTool('move')
      else if (k === 'c' && onPatch && !item.trashed) selectTool(tool === 'note' ? 'move' : 'note')
      else if (k === 'i') selectTool(tool === 'color' ? 'move' : 'color')
      else if (k === '0') resetView()
      else if (k === '1') adjustZoom(1)
      else if (k === '+' || k === '=') adjustZoom(scale * 1.25)
      else if (k === '-') adjustZoom(scale / 1.25)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  function pointer(e) {
    const r = ref.current.getBoundingClientRect()
    const p = { x: e.clientX - r.left - viewport.w / 2, y: e.clientY - r.top - viewport.h / 2 }
    return { ...p, u: (p.x - pan.x) / drawW + 0.5, v: (p.y - pan.y) / drawH + 0.5 }
  }
  function sample(p) {
    if (!image.current || !visible || p.u < 0 || p.u > 1 || p.v < 0 || p.v > 1) {
      setColor(null)
      return
    }
    if (!probe.current) {
      let c = document.createElement('canvas')
      c.width = c.height = 1
      probe.current = c.getContext('2d', { willReadFrequently: true })
    }
    const a = transformRect({ x: p.u, y: p.v, w: 0, h: 0 }, turn, flip, true)
    const x = clamp(Math.floor(a.x * size.w), 0, size.w - 1),
      y = clamp(Math.floor(a.y * size.h), 0, size.h - 1)
    const c = probe.current
    try {
      c.clearRect(0, 0, 1, 1)
      c.drawImage(image.current, x, y, 1, 1, 0, 0, 1, 1)
      const rgba = Array.from(c.getImageData(0, 0, 1, 1).data)
      const hex =
        '#' +
        rgba
          .slice(0, rgba[3] === 255 ? 3 : 4)
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase()
      setColor(hex)
      return hex
    } catch {
      setColor('取色不可用')
    }
  }
  function start(e) {
    if (!visible || e.button > 1 || draft || busy) return
    const p = pointer(e)
    const action = e.button === 1 ? 'move' : tool
    if (action === 'color') {
      const hex = sample(p)
      if (hex) copyText(hex, toast, '颜色 ' + hex)
      return
    }
    ref.current.setPointerCapture(e.pointerId)
    gesture.current = { ...p, u: clamp(p.u), v: clamp(p.v), pan, action }
    setDragging(true)
    if (action !== 'move') setBox(null)
  }
  function move(e) {
    if (!visible) return
    const p = pointer(e),
      g = gesture.current
    if (!g) {
      if (tool === 'color') sample(p)
      return
    }
    if (g.action === 'move') {
      const mx = (viewport.w + drawW) / 2 - 24,
        my = (viewport.h + drawH) / 2 - 24
      setPan({ x: clamp(g.pan.x + p.x - g.x, -mx, mx), y: clamp(g.pan.y + p.y - g.y, -my, my) })
      return
    }
    let dx = clamp(p.u) - g.u,
      dy = clamp(p.v) - g.v
    if (g.action === 'crop' && ratio) {
      const r = (ratio * h) / w
      dx = Math.sign(dx) * Math.min(Math.abs(dx), Math.abs(dy) * r)
      dy = (Math.sign(dy) * Math.abs(dx)) / r
    }
    const next = { x: g.u + Math.min(0, dx), y: g.v + Math.min(0, dy), w: Math.abs(dx), h: Math.abs(dy) }
    g.rect = next
    setBox(next)
  }
  function stop(e) {
    const g = gesture.current
    gesture.current = null
    setDragging(false)
    if (!g || g.action === 'move') return
    if (e.type === 'pointercancel' || !g.rect || g.rect.w * drawW < 3 || g.rect.h * drawH < 3) {
      setBox(null)
      return
    }
    if (g.action === 'note') setDraft({ text: '', ...transformRect(g.rect, turn, flip, true) })
  }
  async function submit() {
    if (!draft?.text.trim() || busy) return
    setBusy(true)
    const a = { ...draft, id: draft.id || crypto.randomUUID(), text: draft.text.trim() }
    const rest = item.annotations || []
    try {
      await onPatch(item.id, {
        annotations: draft.id ? rest.map((old) => (old.id === a.id ? a : old)) : [...rest, a]
      })
      selectTool('move')
    } catch (e) {
      toast?.(e.message || '保存标注失败')
    } finally {
      setBusy(false)
    }
  }
  async function exportImage() {
    if (!canSave || !cw || !ch) return
    if (cw * ch > 100_000_000 || Math.max(cw, ch) > 32767) {
      toast?.('图像过大，请缩小裁切区域')
      return
    }
    setBusy(true)
    const c = document.createElement('canvas')
    try {
      c.width = cw
      c.height = ch
      const ctx = c.getContext('2d')
      ctx.translate(w / 2 - cx, h / 2 - cy)
      ctx.scale(flip ? -1 : 1, 1)
      ctx.rotate((turn * Math.PI) / 2)
      if (gray) ctx.filter = 'grayscale(100%)'
      ctx.drawImage(image.current, -size.w / 2, -size.h / 2, size.w, size.h)
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('无法创建图片，请缩小裁切区域')
      await onSaveCopy(item.name + ' - 编辑.png', 'image/png', new Uint8Array(await blob.arrayBuffer()))
    } catch (e) {
      toast?.(e.message || '保存失败')
    } finally {
      c.width = c.height = 0
      setBusy(false)
    }
  }
  if (failed) return <Missing {...{ item, onOpen }} />
  const hint =
    tool === 'crop'
      ? '拖动框选要保留的区域'
      : tool === 'note'
        ? '拖动框选标注区域'
        : tool === 'color'
          ? '单击图片复制颜色'
          : thumb
            ? '仅预览缩略图'
            : ''
  function rotate(n) {
    selectTool('move')
    setTurn((turn + n + 4) % 4)
    resetView()
  }
  return (
    <div className="phv-image">
      <div
        ref={ref}
        className={'phv-canvas phv-back-' + back + ' phv-tool-' + tool + (dragging ? ' dragging' : '')}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
        onWheel={(e) => {
          if (visible && !dragging)
            adjustZoom(scale * Math.exp(-clamp(e.deltaY, -120, 120) * 0.0035), pointer(e))
        }}
        onDoubleClick={(e) => {
          if (tool === 'move') Math.abs(scale - 1) < 0.001 && zoom ? resetView() : adjustZoom(1, pointer(e))
        }}
      >
        <div
          className="phv-plane"
          style={{
            width: drawW,
            height: drawH,
            marginLeft: pan.x - drawW / 2,
            marginTop: pan.y - drawH / 2,
            visibility: visible ? 'visible' : 'hidden'
          }}
        >
          <img
            ref={image}
            draggable={false}
            alt={item.name}
            src={url(item, thumb)}
            crossOrigin="anonymous"
            onLoad={(e) => setSize({ w: e.target.naturalWidth, h: e.target.naturalHeight })}
            onError={() => {
              if (!thumb && item.thumb) setThumb(true)
              else setFailed(true)
            }}
            style={{
              width: size.w * scale,
              height: size.h * scale,
              transform: 'translate(-50%,-50%) scaleX(' + (flip ? -1 : 1) + ') rotate(' + turn * 90 + 'deg)',
              filter: gray ? 'grayscale(100%)' : 'none'
            }}
          />
          {!hidden &&
            tool !== 'crop' &&
            annotations.map((a, i) => (
              <button
                key={a.id}
                title={a.text}
                className="phv-mark"
                style={rectStyle(transformRect(a, turn, flip))}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => showDetail(a)}
              >
                <b>{i + 1}</b>
              </button>
            ))}
          {box && <div className={'phv-selection ' + (crop ? 'phv-crop' : '')} style={rectStyle(box)} />}
        </div>
        {!visible && <div className="phv-hint">正在载入…</div>}
      </div>
      {hint && !draft && (
        <div className="phv-tip">
          {tool === 'crop' && (
            <select
              aria-label="裁切宽高比"
              value={String(ratio)}
              onChange={(e) => {
                setRatio(+e.target.value)
                setBox(null)
              }}
            >
              <option value="0">自由比例</option>
              <option value="1">1∶1</option>
              <option value={4 / 3}>4∶3</option>
              <option value={3 / 4}>3∶4</option>
              <option value={16 / 9}>16∶9</option>
              <option value={9 / 16}>9∶16</option>
            </select>
          )}
          {color?.startsWith('#') && <span className="phv-color" style={{ background: color }} />}
          {tool === 'color' && color ? color : crop ? cw + ' × ' + ch + ' px' : hint}
          {tool !== 'move' && (
            <Btn label="取消" onClick={() => selectTool('move')}>
              <X size={14} />
            </Btn>
          )}
        </div>
      )}
      {draft && (
        <form
          className="phv-annotate"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            autoFocus
            aria-label="标注内容"
            placeholder="输入标注文字，回车保存"
            value={draft.text}
            readOnly={item.trashed}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') selectTool('move')
            }}
          />
          <Btn label="取消标注" onClick={() => selectTool('move')}>
            <X size={16} />
          </Btn>
          {!item.trashed && (
            <button type="submit" className="phv-primary" disabled={!draft.text.trim() || busy}>
              保存
            </button>
          )}
        </form>
      )}
      <div className="phv-tools">
        <Btn label="缩小 (-)" onClick={() => adjustZoom(scale / 1.25)}>
          <ZoomOut size={16} />
        </Btn>
        <Btn
          label="原始尺寸 (1)"
          onClick={() => {
            setZoom(1)
            setPan({ x: 0, y: 0 })
          }}
        >
          {Math.round(scale * 1000) / 10}%
        </Btn>
        <Btn label="放大 (+)" onClick={() => adjustZoom(scale * 1.25)}>
          <ZoomIn size={16} />
        </Btn>
        <Btn label="适应窗口 (0)" onClick={resetView}>
          <Scaling size={16} />
        </Btn>
        <i />
        {onPatch && !item.trashed && (
          <Btn
            label="区域标注 (C)"
            active={tool === 'note'}
            onClick={() => selectTool(tool === 'note' ? 'move' : 'note')}
          >
            <SquareDashed size={16} />
          </Btn>
        )}
        {!!annotations.length && (
          <Btn label="显示标注" active={!hidden} onClick={() => setHidden(!hidden)}>
            <Eye size={16} />
          </Btn>
        )}
        <Btn
          label="取原图颜色 (I)"
          active={tool === 'color'}
          onClick={() => selectTool(tool === 'color' ? 'move' : 'color')}
        >
          <Pipette size={15} />
        </Btn>
        <Btn label="黑白预览" active={gray} onClick={() => setGray(!gray)}>
          <Blend size={16} />
        </Btn>
        <Btn
          label="切换底色"
          onClick={() => setBack({ auto: 'checker', checker: 'dark', dark: 'light', light: 'auto' }[back])}
        >
          <span className={'phv-back-chip phv-back-' + back} />
        </Btn>
        <i />
        <Btn label="向左旋转" onClick={() => rotate(-1)}>
          <RotateCcw size={16} />
        </Btn>
        <Btn label="向右旋转" onClick={() => rotate(1)}>
          <RotateCw size={16} />
        </Btn>
        <Btn
          label="水平翻转"
          active={flip}
          onClick={() => {
            selectTool('move')
            setFlip(!flip)
          }}
        >
          <FlipHorizontal size={16} />
        </Btn>
        {!thumb && onSaveCopy && (
          <>
            <Btn
              label="裁切"
              active={tool === 'crop'}
              onClick={() => selectTool(tool === 'crop' ? 'move' : 'crop')}
            >
              <Crop size={16} />
            </Btn>
            <Btn
              label="另存为 PNG 副本"
              disabled={!canSave || (tool === 'crop' && !crop)}
              onClick={exportImage}
            >
              <Save size={15} />
              {busy ? '保存中' : '存副本'}
            </Btn>
          </>
        )}
      </div>
    </div>
  )
}

function Viewer(p) {
  const { item, url, toast, onOpen } = p
  const ext = item.ext?.toLowerCase() || ''
  if (imageTypes.has(ext)) return <ImageViewer {...p} />
  if (audioTypes.has(ext) || videoTypes.has(ext)) return <MediaPlayer {...p} video={videoTypes.has(ext)} />
  if (fontTypes.has(ext)) return <TypeViewer {...p} />
  if (['glb', 'obj', 'stl'].includes(ext)) return <Model {...p} />
  if (textTypes.has(ext)) return <TextViewer {...p} />
  if (ext === 'pdf') return <iframe className="phv-pdf" title={item.name} src={url(item)} />
  if (ext === 'url')
    return (
      <div className="phv-empty">
        <Link2 size={35} strokeWidth={1.4} />
        <strong>{item.name}</strong>
        <span>{item.url}</span>
        <Btn label="打开网页" onClick={() => openSource(item.url, toast)}>
          <ArrowUpRight size={15} />
          打开网页
        </Btn>
        <Btn label="复制网址" onClick={() => copyText(item.url, toast, '网址')}>
          <Copy size={15} />
          复制网址
        </Btn>
      </div>
    )
  if (item.thumb) return <ImageViewer {...p} previewOnly />
  return <Missing {...{ item, onOpen }} />
}

export default function Preview(props) {
  const {
    item,
    items = [],
    reference = false,
    onClose,
    onSelect,
    onAlwaysOnTop,
    onOpacity,
    onReference,
    onOpen,
    onDrag,
    initialAnnotation,
    initialSlideshow = false
  } = props
  const [top, setTop] = useState(true),
    [opacity, setOpacity] = useState(1)
  const [inspect, setInspect] = useState(!reference && window.innerWidth > 1020)
  const [focus, setFocus] = useState(initialAnnotation ? { a: initialAnnotation, seq: 1, id: item.id } : null)
  const [slideshow, setSlideshow] = useState(!!initialSlideshow)
  useEffect(() => {
    props.onSlideshow?.(slideshow)
  }, [slideshow])
  const dirty = useRef(false)
  const canLeave = () => !dirty.current || window.confirm('文字尚未保存为副本，放弃修改并离开？')
  const close = () => {
    if (canLeave()) onClose?.()
  }
  const index = items.findIndex((x) => x.id === item?.id)
  const showNav = items.length > 1 && index >= 0 && onSelect
  const go = (d) => {
    if (showNav && canLeave()) onSelect(items[(index + d + items.length) % items.length].id)
  }
  useEffect(() => {
    function onKey(e) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
      if (field(e)) {
        if (e.key === 'Escape') e.target.blur()
        return
      }
      if (e.key === 'Escape') {
        if (slideshow) setSlideshow(false)
        else close()
      } else if (e.key === 'ArrowLeft' && showNav) go(-1)
      else if (e.key === 'ArrowRight' && showNav) go(1)
      else if (e.key === 'F5') setSlideshow((v) => !v)
      else if (e.key === 'Tab') setInspect((v) => !v)
      else if (
        (e.key === 'Enter' || e.key === ' ') &&
        e.target.tagName !== 'BUTTON' &&
        !e.target.closest?.('video,audio')
      )
        close()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  if (!item) return null
  return (
    <div
      className={'phv-shell' + (slideshow ? ' phv-slides' : '') + (reference ? ' phv-reference' : '')}
      role="dialog"
      aria-label="内容预览"
      aria-modal="true"
    >
      {!slideshow && (
        <div className="phv-header">
          <Btn label={reference ? '关闭窗口' : '返回列表 (Esc)'} onClick={close}>
            {reference ? <X size={16} /> : <ArrowLeft size={17} />}
          </Btn>
          {showNav && (
            <>
              <i />
              <Btn label="上一项" onClick={() => go(-1)}>
                <ChevronLeft size={15} />
              </Btn>
              <span className="phv-count">
                {index + 1} / {items.length}
              </span>
              <Btn label="下一项" onClick={() => go(1)}>
                <ChevronRight size={15} />
              </Btn>
            </>
          )}
          <div
            className="phv-name"
            title={item.name}
            draggable={!!onDrag}
            onDragStart={(e) => {
              if (onDrag) {
                e.preventDefault()
                onDrag(item)
              }
            }}
          >
            {onDrag && <GripVertical size={13} />}
            <strong>{item.name}</strong>
            <span>{item.ext?.toUpperCase()}</span>
          </div>
          {reference && (
            <>
              <Btn
                label="窗口置顶"
                active={top}
                onClick={() => {
                  setTop(!top)
                  onAlwaysOnTop?.(!top)
                }}
              >
                <Pin size={15} />
              </Btn>
              <input
                className="phv-opacity"
                type="range"
                min="0.25"
                max="1"
                step="0.05"
                aria-label="窗口透明度"
                title={'不透明度 ' + Math.round(opacity * 100) + '%'}
                value={opacity}
                onChange={(e) => {
                  setOpacity(+e.target.value)
                  onOpacity?.(+e.target.value)
                }}
              />
            </>
          )}
          {!reference && onReference && (
            <Btn label="打开参考窗口" onClick={() => onReference(item)}>
              <Monitor size={16} />
            </Btn>
          )}
          {onOpen && (
            <Btn label="用默认应用打开" onClick={() => onOpen(item)}>
              <ArrowUpRight size={16} />
            </Btn>
          )}
          <Btn label="简报模式 (F5)" onClick={() => setSlideshow(true)}>
            <Maximize2 size={15} />
          </Btn>
          <Btn label="检查器 (Tab)" active={inspect} onClick={() => setInspect(!inspect)}>
            <PanelRight size={16} />
          </Btn>
        </div>
      )}
      <div className="phv-center">
        <main className="phv-viewport">
          <Viewer key={item.id} {...props} dirty={dirty} focus={focus?.id === item.id ? focus : null} />
        </main>
        {inspect && !slideshow && (
          <div className="phv-side">
            <Inspector
              {...props}
              compact
              items={[item]}
              onReference={reference ? null : onReference}
              onJump={(a) => setFocus((old) => ({ a, id: item.id, seq: (old?.seq || 0) + 1 }))}
            />
          </div>
        )}
        {slideshow && (
          <div className="phv-slidenav">
            {showNav && (
              <>
                <Btn label="上一项" onClick={() => go(-1)}>
                  <ChevronLeft size={16} />
                </Btn>
                <span>
                  {index + 1} / {items.length}
                </span>
                <Btn label="下一项" onClick={() => go(1)}>
                  <ChevronRight size={16} />
                </Btn>
              </>
            )}
            <Btn label="退出简报" onClick={() => setSlideshow(false)}>
              <Minimize2 size={16} />
            </Btn>
          </div>
        )}
      </div>
    </div>
  )
}
