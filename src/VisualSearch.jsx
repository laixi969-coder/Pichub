import React, { useMemo, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { Mini } from './Grid'
import { colorDiff } from './filter'

// Compare luminance structure and palette independently. No originals leave the library.
function distance(a, b, weight) {
  let d = 0
  for (let i = 0; i < 16; i++) {
    const xor = parseInt(a.phash[i], 16) ^ parseInt(b.phash[i], 16)
    d += [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4][xor]
  }
  const palette = (p, q) =>
    p.colors.reduce(
      (s, c, i) =>
        s +
        (p.meta?.colorWeights?.[i] ?? 1 / p.colors.length) * Math.min(...q.colors.map((v) => colorDiff(c, v))),
      0
    )
  return (d / 64) * (1 - weight) + ((palette(a, b) + palette(b, a)) / (2 * 255 * Math.sqrt(3))) * weight
}
export default function VisualSearch({ d, items, call, onSelect, close, toast, url }) {
  const [ref, set] = useState(d.item),
    [weight, change] = useState(0.4),
    [waiting, busy] = useState(false)
  const rows = useMemo(
    () =>
      ref
        ? items
            .filter((i) => i.id !== ref.id && i.phash && i.colors.length)
            .map((i) => [i, distance(ref, i, weight)])
            .sort((a, b) => a[1] - b[1])
            .slice(0, 80)
        : [],
    [ref, weight, items]
  )
  async function pick() {
    try {
      busy(true)
      const next = await call('findByImage')
      if (next) set(next)
    } catch (e) {
      toast(e.message)
    } finally {
      busy(false)
    }
  }
  return (
    <div
      className="modal-shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialog dialog-visual" role="dialog" aria-label="以图找图">
        <header>
          <h3>以图找图</h3>
          <button title="关闭" onClick={close}>
            <X size={17} />
          </button>
        </header>
        <div className="dialog-body">
          <div className="flex">
            {ref && (
              <>
                <img className="vs-ref" src={ref.src || url(ref, true)} />
                <strong>{ref.name}</strong>
              </>
            )}
            <div className="spacer" />
            <button className="plain" disabled={waiting} onClick={pick}>
              <ImagePlus size={15} />
              {waiting ? '正在分析…' : '选取参考图'}
            </button>
          </div>
          <p>在当前资源库中按构图和颜色由近到远排列，最多显示 80 项。参考图仅在本机分析，不会自动入库。</p>
          {ref && (
            <>
              <div className="flex">
                偏重构图
                <input
                  style={{ flex: 1 }}
                  aria-label="颜色权重"
                  type="range"
                  min="0"
                  max="1"
                  step=".05"
                  value={weight}
                  onChange={(e) => change(+e.target.value)}
                />
                偏重颜色
              </div>
              {rows.length ? (
                <div className="vs-results">
                  {rows.map(([i]) => (
                    <button key={i.id} title={'定位 ' + i.name} onClick={() => onSelect(i.id)}>
                      <div className="media-thumb">
                        <Mini item={i} url={url} />
                      </div>
                      <span>{i.name}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p>库中没有其他可比较的图片</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
