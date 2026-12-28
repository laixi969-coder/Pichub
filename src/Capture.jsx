import React, { useEffect, useRef, useState } from 'react'
import { Crop, Maximize, RotateCcw, X } from 'lucide-react'
import './ph-capture.css'

export default function Capture({ src, windows = [], onClose, onSave }) {
  const img = useRef(null)
  const start = useRef(null)
  const dialog = useRef(null)
  const [selection, setSelection] = useState(0)
  const choices = windows.filter((w) => typeof w?.src === 'string' && w.src.length)
  const target = choices[selection - 1]
  const source = target?.src || src
  const scope = target ? '窗口' : '全屏'
  const [size, setSize] = useState(null)
  const [rect, setRect] = useState(null)
  const [writing, setWriting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const previous = document.activeElement
    dialog.current.focus()
    return () => previous?.focus()
  }, [])

  useEffect(() => {
    function key(event) {
      if (event.key !== 'Escape' && event.key !== 'Enter') return
      if (event.key === 'Enter' && event.target.matches?.('button,select')) return
      event.stopImmediatePropagation()
      event.preventDefault()
      if (writing) return
      if (event.key === 'Escape') onClose()
      else if (size && !event.repeat) save(rect)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  function chooseSource(e) {
    start.current = null
    setRect(null)
    setSize(null)
    setError('')
    setSelection(Number(e.target.value))
    dialog.current.focus()
  }

  function pointer(e) {
    const bounds = img.current.getBoundingClientRect()
    const fit = (n) => Math.max(0, Math.min(1, n))
    return {
      x: Math.round(size.w * fit((e.clientX - bounds.left) / bounds.width)),
      y: Math.round(size.h * fit((e.clientY - bounds.top) / bounds.height))
    }
  }

  function begin(e) {
    if (!size || writing || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = pointer(e)
    setRect(null)
    setError('')
  }

  function move(e) {
    if (!start.current || !e.isPrimary) return
    const a = start.current,
      b = pointer(e)
    const w = Math.abs(a.x - b.x),
      h = Math.abs(a.y - b.y)
    setRect(w && h ? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w, h } : null)
  }

  async function save(selection) {
    if (writing || !size) return
    setWriting(true)
    setError('')
    try {
      const { x = 0, y = 0, w, h } = selection || size
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d').drawImage(img.current, x, y, w, h, 0, 0, w, h)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('无法生成截图，请缩小范围后重试')
      const name =
        (target ? '窗口截图 ' : '截图 ') +
        new Date().toLocaleString('sv-SE', { hour12: false }).replaceAll(':', '-') +
        '.png'
      const result = await onSave(name, 'image/png', new Uint8Array(await blob.arrayBuffer()))
      if (result === false) throw new Error('截图未保存，请重试')
      onClose()
    } catch (err) {
      setError(err.message || '保存截图失败')
    } finally {
      setWriting(false)
    }
  }

  return (
    <div
      ref={dialog}
      className="ph-capture"
      role="dialog"
      aria-label="屏幕截图"
      aria-modal="true"
      tabIndex={-1}
    >
      <div className="ph-cap-title">
        <b>屏幕截图</b>
        {choices.length > 0 && (
          <select aria-label="截图来源" value={selection} onChange={chooseSource} disabled={writing}>
            <option value="0">整个屏幕</option>
            {choices.map((w, i) => (
              <option key={i} value={i + 1}>
                {w.name || '窗口 ' + (i + 1)}
              </option>
            ))}
          </select>
        )}
        <span>拖动选取区域，按 Enter 保存，Esc 取消</span>
        <button type="button" disabled={writing} onClick={onClose} aria-label="取消截图">
          <X size={18} />
        </button>
      </div>
      <div className="ph-cap-stage">
        <div
          className="ph-cap-picture"
          onPointerDown={begin}
          onPointerMove={move}
          onPointerUp={(e) => {
            move(e)
            start.current = null
          }}
          onPointerCancel={() => {
            start.current = null
            setRect(null)
          }}
        >
          <img
            key={selection}
            ref={img}
            draggable={false}
            alt="待裁剪的截图"
            src={source.startsWith('data:') ? source : 'data:image/png;base64,' + source}
            onLoad={(e) => setSize({ w: e.target.naturalWidth, h: e.target.naturalHeight })}
            onError={() => setError('图像载入失败，请检查录屏权限并重新截图')}
          />
          {size && rect && (
            <div
              className="ph-cap-box"
              style={{
                left: (100 * rect.x) / size.w + '%',
                top: (100 * rect.y) / size.h + '%',
                width: (100 * rect.w) / size.w + '%',
                height: (100 * rect.h) / size.h + '%'
              }}
            />
          )}
        </div>
      </div>
      <div className="ph-cap-bar">
        <span role="status" className={error ? 'ph-cap-error' : ''}>
          {error ||
            (writing
              ? '正在保存…'
              : size
                ? (rect ? '选区 ' : scope + ' ') + (rect || size).w + ' × ' + (rect || size).h + ' px'
                : '正在读取…')}
        </span>
        <button type="button" disabled={!rect || writing} onClick={() => setRect(null)}>
          <RotateCcw size={15} />
          重选
        </button>
        <button type="button" disabled={!size || writing} onClick={() => save(null)}>
          <Maximize size={15} />
          保存{scope}
        </button>
        <button type="button" className="ph-cap-primary" disabled={!rect || writing} onClick={() => save(rect)}>
          <Crop size={15} />
          保存选区
        </button>
      </div>
    </div>
  )
}
