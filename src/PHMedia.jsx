import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Camera,
  Check,
  Copy,
  Image,
  MessageSquarePlus,
  Music2,
  Repeat2,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react'
import { timecode } from './Inspector'

function Wave({ item, src, media, duration, time }) {
  const [peaks, setPeaks] = useState(null)
  useEffect(() => {
    if (!duration || duration > 1500 || item.size > 48 * 1024 * 1024) return
    const controller = new AbortController()
    let alive = true
    async function decode() {
      const r = await fetch(src, { signal: controller.signal })
      if (!alive || !r.ok) return
      const b = await r.arrayBuffer()
      if (!alive) return
      const ctx = new OfflineAudioContext(1, 1, 12000)
      const raw = await ctx.decodeAudioData(b)
      if (!alive) return
      const data = raw.getChannelData(0),
        length = 180
      const peaks = Array.from({ length }, (_, i) => {
        let peak = 0
        for (
          let j = Math.floor((i * data.length) / length);
          j < Math.floor(((i + 1) * data.length) / length);
          j++
        )
          peak = Math.max(peak, Math.abs(data[j]))
        return peak
      })
      const max = Math.max(0.001, ...peaks)
      setPeaks(peaks.map((x) => Math.max(0.025, x / max)))
    }
    decode().catch(() => {})
    return () => {
      alive = false
      controller.abort()
    }
  }, [src, duration])
  if (!peaks) return null
  return (
    <button
      className="phv-wave"
      type="button"
      title="点击波形跳转"
      onClick={(e) => {
        if (!media.current) return
        const area = e.currentTarget.getBoundingClientRect()
        media.current.currentTime = Math.min(
          duration,
          Math.max(0, ((e.clientX - area.left) / area.width) * duration)
        )
      }}
    >
      {peaks.map((v, i) => (
        <span
          key={i}
          style={{ height: v * 100 + '%' }}
          className={i / peaks.length <= time / duration ? 'phv-played' : ''}
        />
      ))}
    </button>
  )
}

export default function MediaPlayer({ item, url, video, onPatch, onOpen, onSaveCopy, onCover, focus, toast }) {
  const media = useRef(null),
    edit = useRef(null)
  const [failed, setFailed] = useState(false),
    [time, setTime] = useState(0),
    [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1),
    [loop, setLoop] = useState(false)
  const [draft, setDraft] = useState(null),
    [busy, setBusy] = useState(false)
  const Tag = video ? 'video' : 'audio'
  // A metadata edit changes the parent's cache key. Keep playback position and loop settings.
  const [src] = useState(() => url(item))
  const marks = (item.annotations || []).filter((a) => Number.isFinite(a.time)).sort((a, b) => a.time - b.time)
  function jump(t) {
    const node = media.current
    if (!node) return
    node.currentTime = Math.max(0, Math.min(node.duration || Infinity, t))
    setTime(node.currentTime)
  }
  useEffect(() => {
    if (duration && focus?.a?.time != null) {
      media.current?.pause()
      jump(focus.a.time)
      setDraft(focus.a)
    }
  }, [duration, focus?.seq])
  useEffect(() => {
    if (draft) edit.current?.focus()
  }, [!!draft])
  function newNote() {
    const node = media.current
    if (!node || !onPatch || item.trashed) return
    node.pause()
    setDraft({ text: '', time: node.currentTime })
  }
  useEffect(() => {
    const node = media.current
    if (!node) return
    function key(e) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        e.target.matches?.('textarea,input,select,[contenteditable=true]')
      )
        return
      if (e.key === ' ') {
        if (node.paused) node.play().catch(() => {})
        else node.pause()
      } else if (e.key.toLowerCase() === 'c') newNote()
      else if (e.key === ',' || e.key === '.') {
        node.pause()
        jump(node.currentTime + (e.key === '.' ? 1 : -1) / 30)
      } else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  async function capture(action) {
    const node = media.current
    if (busy) return
    if (!node?.videoWidth || node.readyState < 2 || node.seeking) return toast?.('请先播放视频或定位到目标帧')
    setBusy(true)
    node.pause()
    const c = document.createElement('canvas')
    try {
      c.width = node.videoWidth
      c.height = node.videoHeight
      c.getContext('2d').drawImage(node, 0, 0)
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('无法抓取当前画面')
      if (action === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        toast?.('已复制当前帧')
      } else if (action === 'cover') {
        await onCover(item.id, new Uint8Array(await blob.arrayBuffer()))
      } else {
        const name = item.name + ' - ' + timecode(node.currentTime).replaceAll(':', '-') + '.png'
        await onSaveCopy(name, 'image/png', new Uint8Array(await blob.arrayBuffer()))
      }
    } catch (e) {
      toast?.(e.message || '无法抓取当前画面')
    } finally {
      c.width = c.height = 0
      setBusy(false)
    }
  }
  async function saveNote(e) {
    e.preventDefault()
    if (!draft?.text.trim() || busy || !onPatch) return
    setBusy(true)
    const a = { ...draft, id: draft.id || crypto.randomUUID(), text: draft.text.trim() }
    const old = item.annotations || []
    try {
      await onPatch(item.id, { annotations: draft.id ? old.map((x) => (x.id === a.id ? a : x)) : [...old, a] })
      setDraft(null)
    } catch (err) {
      toast?.(err.message || '笔记保存失败')
    } finally {
      setBusy(false)
    }
  }
  if (failed)
    return (
      <div className="phv-empty">
        <strong>{item.name}</strong>
        <span>内置播放器不支持此文件或编码</span>
        <button className="phv-btn" onClick={() => onOpen?.(item)}>
          <ArrowUpRight size={15} />
          使用系统播放器
        </button>
      </div>
    )
  return (
    <div className="phv-player">
      <div className={'phv-media' + (video ? ' phv-video' : ' phv-audio')}>
        {!video && (
          <>
            {item.thumb ? <img src={url(item, true)} alt="音频封面" /> : <Music2 size={46} strokeWidth={1.3} />}
            <strong>{item.meta?.title || item.name}</strong>
            {item.meta?.artist && <span>{item.meta.artist}</span>}
            <Wave {...{ item, src, media, time, duration }} />
          </>
        )}
        <Tag
          ref={media}
          src={src}
          controls
          crossOrigin="anonymous"
          loop={loop}
          preload="metadata"
          controlsList="nodownload"
          onLoadedMetadata={(e) =>
            setDuration(Number.isFinite(e.target.duration) ? e.target.duration : item.duration || 0)
          }
          onTimeUpdate={(e) => setTime(e.target.currentTime)}
          onRateChange={(e) => setRate(e.target.playbackRate)}
          onError={() => setFailed(true)}
        />
      </div>
      {draft && (
        <form className="phv-annotate" onSubmit={saveNote}>
          <span>{timecode(draft.time)}</span>
          <input
            ref={edit}
            value={draft.text}
            placeholder="记录此刻的想法…"
            aria-label="时间笔记"
            readOnly={item.trashed}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDraft(null)
            }}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          />
          <button className="phv-btn" type="button" title="取消" onClick={() => setDraft(null)}>
            <X size={16} />
          </button>
          {!item.trashed && (
            <button className="phv-primary" type="submit" disabled={!draft.text.trim() || busy}>
              <Check size={15} />
              保存
            </button>
          )}
        </form>
      )}
      {marks.length > 0 && (
        <div className="phv-markers">
          {marks.map((a) => (
            <button
              key={a.id}
              className="phv-btn"
              title={a.text}
              onClick={() => {
                media.current?.pause()
                jump(a.time)
                setDraft(a)
              }}
            >
              {timecode(a.time)}　{a.text}
            </button>
          ))}
        </div>
      )}
      <div className="phv-tools">
        <button className="phv-btn" title="后退 5 秒" onClick={() => jump(media.current.currentTime - 5)}>
          <SkipBack size={14} />
        </button>
        <span>
          {timecode(time)} / {timecode(duration)}
        </span>
        <button className="phv-btn" title="前进 5 秒" onClick={() => jump(media.current.currentTime + 5)}>
          <SkipForward size={14} />
        </button>
        <button className={'phv-btn' + (loop ? ' on' : '')} title="循环播放" onClick={() => setLoop(!loop)}>
          <Repeat2 size={16} />
        </button>
        <select
          aria-label="播放速度"
          value={rate}
          onChange={(e) => (media.current.playbackRate = Number(e.target.value))}
        >
          {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3].map((n) => (
            <option value={n} key={n}>
              {n}×
            </option>
          ))}
        </select>
        {onPatch && !item.trashed && (
          <button className="phv-btn" title="添加时间笔记 (C)" onClick={newNote}>
            <MessageSquarePlus size={16} />
            笔记
          </button>
        )}
        {video && (
          <>
            <button className="phv-btn" title="复制当前帧" disabled={busy} onClick={() => capture('copy')}>
              <Copy size={15} />
              复制帧
            </button>
            {onCover && !item.trashed && (
              <button
                className="phv-btn"
                title="将当前帧设为视频封面"
                disabled={busy}
                onClick={() => capture('cover')}
              >
                <Image size={15} />
                设为封面
              </button>
            )}
            {onSaveCopy && (
              <button
                className="phv-btn"
                title="将当前帧存为 PNG"
                disabled={busy}
                onClick={() => capture('save')}
              >
                <Camera size={15} />
                存为图片
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
