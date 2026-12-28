import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  X,
  ImagePlus,
  WandSparkles,
  Search,
  Puzzle,
  Download,
  Upload,
  Trash2,
  Check,
  RotateCw,
  SlidersHorizontal,
  ArrowUpRight,
  Images
} from 'lucide-react'
import { match, family, split } from './filter.js'
import sample from '../samples/PICHUB-筛选并加标签.json'
import './extras.css'

const api = (action, p = {}) => window.hub.call('extras', action, p)
const sections = [
  ['collage', '拼图', Images],
  ['suggest', 'AI 整理', WandSparkles],
  ['rank', '语义检索', Search],
  ['plugins', '操作插件', Puzzle]
]
const thumb = (i, url) =>
  i.thumb ? <img src={url(i, true)} alt="" /> : <span className="px-type">{i.ext || '文件'}</span>
const message = (err) =>
  (err.message || String(err)).replace(/^Error invoking remote method .*?: (Error: )?/, '')
const sampleText = JSON.stringify(sample, null, 2)
function downloadExample() {
  const url = URL.createObjectURL(new Blob([sampleText], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'PICHUB-筛选并加标签.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
function Placeholder({ icon: Icon, title, children }) {
  return (
    <div className="px-placeholder">
      <Icon size={30} />
      <strong>{title}</strong>
      <span>{children}</span>
    </div>
  )
}

function Composer({ selected, run, busy, onSaveCopy, toast, url }) {
  const inside = selected.filter((i) => family(i.ext) === '图片' && !i.trashed)
  const [external, setExternal] = useState(null)
  const [options, setOptions] = useState({
    columns: 2,
    gap: 12,
    cellWidth: 480,
    cellHeight: 480,
    fit: 'contain',
    background: '#ffffff'
  })
  const [preview, setPreview] = useState(null)
  const [name, setName] = useState('拼图')
  const [reverse, setReverse] = useState(false)
  const count = external?.names.length || inside.length
  const valid = count >= 2 && count <= 36
  const update = (key, value) => {
    setOptions((s) => ({ ...s, [key]: value }))
    setPreview(null)
  }
  const order = reverse ? [...inside].reverse() : inside
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.src)
    },
    [preview]
  )
  async function pick() {
    const files = await api('chooseImages')
    if (files) {
      setExternal(files)
      setPreview(null)
    }
  }
  async function generate() {
    const result = await api('collage', {
      ...options,
      token: external?.token,
      ids: external ? [] : order.map((i) => i.id)
    })
    const bytes =
      result.bytes instanceof Uint8Array ? result.bytes : new Uint8Array(result.bytes.data || result.bytes)
    if (!bytes.length) throw Error('图片生成失败')
    setPreview({ ...result, bytes, src: URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) })
  }
  async function save() {
    const fileName = name.trim().replace(/\.png$/i, '') + '.png'
    await onSaveCopy(fileName, 'image/png', preview.bytes)
    toast('拼图已存入当前资源库')
  }
  return (
    <>
      <div className="px-bar">
        <button onClick={() => run(pick)} disabled={busy}>
          <ImagePlus />
          从电脑选图
        </button>
        {external && (
          <button
            onClick={() => {
              setExternal(null)
              setPreview(null)
            }}
            disabled={busy}
          >
            改用库内选择
          </button>
        )}
        {!external && valid && (
          <button
            onClick={() => {
              setReverse(!reverse)
              setPreview(null)
            }}
            disabled={busy}
          >
            反转顺序
          </button>
        )}
        <span>
          {external ? '电脑图片' : '库内选中图片'} · {count} 张
        </span>
      </div>
      <div className="px-composer">
        <div className="px-canvas">
          {preview ? (
            <img alt="生成的拼图预览" src={preview.src} />
          ) : !valid ? (
            <Placeholder icon={Images} title="请选择 2 至 36 张图片">
              在素材列表多选，或点击「从电脑选图」。原图不会改变。
            </Placeholder>
          ) : (
            <div
              className="px-source"
              style={{ gridTemplateColumns: 'repeat(' + Math.min(6, count) + ',minmax(0,1fr))' }}
            >
              {external
                ? external.names.map((label, i) => (
                    <div key={i} title={label}>
                      {label}
                    </div>
                  ))
                : order.map((i) => (
                    <div key={i.id} title={i.name}>
                      {thumb(i, url)}
                    </div>
                  ))}
            </div>
          )}
          <small>
            {preview ? preview.width + ' × ' + preview.height + ' px · PNG' : '源图列表 · 生成预览后可保存'}
          </small>
        </div>
        <fieldset disabled={busy}>
          <label>
            每行列数
            <select value={options.columns} onChange={(e) => update('columns', Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
          </label>
          <div className="px-pair">
            {[
              ['cellWidth', '单格宽'],
              ['cellHeight', '单格高']
            ].map(([key, text]) => (
              <label key={key}>
                {text}
                <input
                  type="number"
                  min="80"
                  max="1600"
                  step="10"
                  value={options[key]}
                  onChange={(e) => update(key, Number(e.target.value))}
                />
              </label>
            ))}
          </div>
          <label>
            间距 · {options.gap} px
            <input
              type="range"
              min="0"
              max="96"
              value={options.gap}
              onChange={(e) => update('gap', Number(e.target.value))}
            />
          </label>
          <div className="px-pair">
            <label>
              适配
              <select value={options.fit} onChange={(e) => update('fit', e.target.value)}>
                <option value="contain">完整显示</option>
                <option value="cover">裁切填满</option>
              </select>
            </label>
            <label>
              背景色
              <input
                type="color"
                value={options.background}
                onChange={(e) => update('background', e.target.value)}
              />
            </label>
          </div>
          <label>
            保存名称
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="拼图" />
          </label>
          <button disabled={!valid} onClick={() => run(generate)}>
            生成预览
          </button>
          <button className="px-main" disabled={!preview || !name.trim()} onClick={() => run(save)}>
            <Check />
            存入资源库
          </button>
        </fieldset>
      </div>
    </>
  )
}

function AISection({
  mode,
  items,
  selected,
  onPatch,
  multi,
  onSelect,
  opts,
  change,
  persist,
  run,
  busy,
  toast,
  url,
  stop,
  setStatus
}) {
  const isVision = mode === 'suggest',
    key = isVision ? 'vision' : 'embedding',
    model = opts[key] || ''
  const [models, setModels] = useState(null)
  const [suggestions, setSuggestions] = useState([])
  const [fields, setFields] = useState({ tags: true, note: true, name: false, rating: false })
  const [phrase, setPhrase] = useState('')
  const [results, setResults] = useState(null)
  const [onlySelected, setOnly] = useState(false)
  const ready = selected.filter((i) => !i.trashed && i.thumb && family(i.ext) === '图片')
  const universe = onlySelected ? selected : items
  const picked = suggestions.filter((s) => s.selected && !s.error)
  const active = Boolean(model && opts.address.trim())
  async function connect() {
    const list = await api('models', { address: opts.address })
    setModels(list)
    if (!list.includes(model)) change(key, '')
  }
  async function suggest() {
    setSuggestions([])
    for (const [idx, i] of ready.entries()) {
      if (stop.current) break
      setStatus('分析图片 ' + (idx + 1) + ' / ' + ready.length)
      const data = await api('suggest', { id: i.id, address: opts.address, model })
      setSuggestions((old) => [...old, { ...data, original: i, selected: true, tags: data.tags.join('，') }])
    }
  }
  function edit(id, k, v) {
    setSuggestions((all) => all.map((s) => (s.id === id ? { ...s, [k]: v } : s)))
  }
  async function apply() {
    const current = new Map(items.map((i) => [i.id, i]))
    const entries = picked.map((s) => {
      const item = current.get(s.id)
      if (!item) throw Error('素材已移除，请重新分析')
      const patch = {}
      if (fields.name) patch.name = s.name.trim()
      if (fields.rating) patch.rating = s.rating
      if (fields.note) patch.note = [item.note, s.note.trim()].filter(Boolean).join('\n')
      if (fields.tags) patch.addTags = split(s.tags)
      return [s.id, patch]
    })
    if (multi) await multi(entries)
    else for (const [id, patch] of entries) await onPatch(id, patch)
    setSuggestions((old) => old.filter((item) => !item.selected))
    toast('已保存确认的建议')
  }
  async function search() {
    let top = []
    setResults(null)
    for (let index = 0; index < universe.length; index += 96) {
      if (stop.current) break
      const slice = universe.slice(index, index + 96)
      setStatus('检索文字 ' + (index + slice.length) + ' / ' + universe.length)
      const batch = await api('rank', {
        address: opts.address,
        model,
        text: phrase,
        ids: slice.map((i) => i.id)
      })
      const records = new Map(slice.map((i) => [i.id, i]))
      top = [...top, ...batch.map((result) => ({ ...result, item: records.get(result.id) }))]
        .sort((a, b) => b.score - a.score)
        .slice(0, 60)
      setResults(top)
    }
  }
  return (
    <>
      <div className="px-service">
        <div className="px-bar">
          <input
            aria-label="本机服务地址"
            className="px-grow"
            disabled={busy}
            value={opts.address}
            onChange={(e) => {
              change('address', e.target.value)
              setModels(null)
            }}
            placeholder="http://127.0.0.1:11434"
          />
          <button onClick={() => run(connect)} disabled={busy}>
            <RotateCw />
            读取模型
          </button>
          <select
            value={model}
            disabled={busy}
            onChange={(e) => change(key, e.target.value)}
            aria-label="选择模型"
          >
            <option value="">{isVision ? '选择视觉模型' : '选择向量模型'}</option>
            {(models || [model]).filter(Boolean).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <button disabled={busy || !active} onClick={() => run(persist)}>
            保存设置
          </button>
        </div>
        <p>
          {models && models.length === 0 ? '本机未找到可用模型。' : ''}请先启动 Ollama，安装
          {isVision ? '支持图片的模型，例如 gemma3:4b' : '文字向量模型，例如 embeddinggemma'}
          。仅访问本机，排除标记为云端的模型。
        </p>
      </div>
      {isVision ? (
        <>
          <div className="px-bar">
            <button
              className="px-main"
              disabled={busy || !active || !ready.length}
              onClick={() => run(suggest)}
            >
              <WandSparkles />
              生成建议 · {ready.length} 张
            </button>
            <span>只发送所选图片的缩略图。请核对建议后再写入。</span>
          </div>
          {!suggestions.length ? (
            <Placeholder
              icon={WandSparkles}
              title={ready.length ? '准备分析选中图片' : '请先在库中选中有缩略图的图片'}
            >
              名称与评分可选择替换，标签与描述追加。你可以逐项修改结果。
            </Placeholder>
          ) : (
            <>
              <div className="px-bar">
                {[
                  ['tags', '追加标签'],
                  ['note', '追加备注'],
                  ['name', '替换名称'],
                  ['rating', '替换评分']
                ].map(([k, label]) => (
                  <label className="px-inline" key={k}>
                    <input
                      disabled={busy}
                      type="checkbox"
                      checked={fields[k]}
                      onChange={(e) => setFields({ ...fields, [k]: e.target.checked })}
                    />
                    {label}
                  </label>
                ))}
                <button
                  className="px-main px-right"
                  disabled={busy || !picked.length || !Object.values(fields).some(Boolean)}
                  onClick={() => run(apply)}
                >
                  确认写入 {picked.length} 项
                </button>
              </div>
              <div className="px-results">
                {suggestions.map((s) => (
                  <div className="px-review" key={s.id}>
                    <input
                      type="checkbox"
                      aria-label={'应用到 ' + s.original.name}
                      disabled={busy}
                      checked={s.selected}
                      onChange={(e) => edit(s.id, 'selected', e.target.checked)}
                    />
                    <div className="px-mini">
                      {thumb(s.original, url)}
                      <span>{s.original.name}</span>
                    </div>
                    <div className="px-grow">
                      <div className="px-bar">
                        <input
                          aria-label="建议名称"
                          className="px-grow"
                          value={s.name}
                          onChange={(e) => edit(s.id, 'name', e.target.value)}
                        />
                        <select
                          aria-label="建议评分"
                          value={s.rating}
                          onChange={(e) => edit(s.id, 'rating', Number(e.target.value))}
                        >
                          {[1, 2, 3, 4, 5].map((n) => (
                            <option value={n} key={n}>
                              {n} 星
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        aria-label="建议标签"
                        value={s.tags}
                        onChange={(e) => edit(s.id, 'tags', e.target.value)}
                      />
                      <textarea
                        aria-label="建议备注"
                        rows="2"
                        value={s.note}
                        onChange={(e) => edit(s.id, 'note', e.target.value)}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <form
            className="px-bar"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy && active && phrase.trim() && universe.length) run(search)
            }}
          >
            <input
              aria-label="文字语义检索"
              className="px-grow"
              disabled={busy}
              placeholder="用一句话描述你记得的名称、标签或备注"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
            />
            <label className="px-inline">
              <input
                type="checkbox"
                disabled={busy}
                checked={onlySelected}
                onChange={(e) => setOnly(e.target.checked)}
              />
              仅选中项
            </label>
            <button className="px-main" disabled={busy || !active || !phrase.trim() || !universe.length}>
              <Search />
              检索 {universe.length} 项
            </button>
          </form>
          {!results ? (
            <Placeholder icon={Search} title="按已有文字的含义查找素材">
              名称、标签、备注和标注会交给本机模型生成向量。结果按余弦相似度排序，无需上传原图。
            </Placeholder>
          ) : (
            <Results
              rows={results.map((o) => o.item)}
              scores={results.map((o) => o.score)}
              onSelect={onSelect}
              url={url}
              busy={busy}
            />
          )}
        </>
      )}
    </>
  )
}

function Results({ rows, scores, url, onSelect, busy }) {
  return (
    <div className="px-results">
      {scores && <p>显示最接近的 {scores.length} 项，数值为余弦相似度。</p>}
      <div className="px-grid">
        {rows.slice(0, 60).map((item, j) => (
          <button key={item.id} disabled={busy} onClick={() => onSelect(item.id)} title={'定位 ' + item.name}>
            <div>{thumb(item, url)}</div>
            <span>{item.name}</span>
            <small>
              {scores ? scores[j].toFixed(3) : item.ext} <ArrowUpRight size={12} />
            </small>
          </button>
        ))}
      </div>
      {!rows.length && <p>没有符合条件的素材。</p>}
      {rows.length > 60 && <p>预览前 60 项，确认时将应用到全部 {rows.length} 项。</p>}
    </div>
  )
}

function PluginPanel({ items, selected, prefs, setPrefs, toast, onBatch, url, onSelect, busy, run }) {
  const [chosen, setChosen] = useState(null)
  const [selection, setSelection] = useState(!!selected.length)
  const fileRef = useRef()
  const plugins = Array.isArray(prefs.plugins) ? prefs.plugins.filter((p) => typeof p?.name === 'string') : []
  const results = useMemo(
    () => (chosen ? (selection ? selected : items).filter((i) => match(i, chosen.filter)) : []),
    [chosen, selection, selected, items]
  )
  async function install(value) {
    const plugin = await api('plugin', value)
    if (plugins.some((p) => p.name === plugin.name)) throw Error('同名插件已存在，请先移除旧版本')
    await setPrefs({ plugins: [...plugins, plugin] })
    setChosen(plugin)
    toast('已安装「' + plugin.name + '」')
  }
  async function remove(p) {
    await setPrefs({ plugins: plugins.filter((i) => i.name !== p.name) })
    if (p.name === chosen?.name) setChosen(null)
    toast('已移除插件')
  }
  async function load(f) {
    if (f.size > 64 * 1024) throw Error('插件文件不能超过 64 KB')
    const text = await f.text()
    let value
    try {
      value = JSON.parse(text.replace(/^\uFEFF/, ''))
    } catch {
      throw Error('请选择格式正确的 JSON 文件')
    }
    await install(value)
  }
  async function apply() {
    const checked = await api('plugin', chosen)
    await onBatch(
      results.map((i) => i.id),
      checked.actions
    )
    toast('已执行「' + checked.name + '」，共 ' + results.length + ' 项')
    setChosen(null)
  }
  const actions = chosen?.actions || {}
  const summary = [
    actions.addTags && '添加标签 ' + actions.addTags.join('、'),
    actions.removeTags && '移除标签 ' + actions.removeTags.join('、'),
    'rating' in actions && '设置评分 ' + actions.rating,
    'pinned' in actions && (actions.pinned ? '置顶' : '取消置顶')
  ].filter(Boolean)
  return (
    <>
      <div className="px-bar">
        <button className="px-main" disabled={busy} onClick={() => fileRef.current.click()}>
          <Upload />
          安装 JSON 插件
        </button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files[0]
            e.target.value = ''
            if (f) run(() => load(f))
          }}
        />
        <button onClick={downloadExample}>
          <Download />
          下载示例
        </button>
        <button
          disabled={busy || plugins.some((p) => p.name === sample.name)}
          onClick={() => run(() => install(sample))}
        >
          安装示例
        </button>
      </div>
      <p>
        插件只支持声明式筛选、添加或移除标签、评分和置顶。不会执行脚本或自行联网。安装到当前库后，预览并确认才会修改素材。
      </p>
      <div className="px-plugins">
        <div className="px-menu">
          {plugins.map((p) => (
            <div key={p.name} className={chosen?.name === p.name ? 'active' : ''}>
              <button disabled={busy} onClick={() => run(async () => setChosen(await api('plugin', p)))}>
                <Puzzle />
                {p.name}
              </button>
              <button disabled={busy} title="移除插件" onClick={() => run(() => remove(p))}>
                <Trash2 />
              </button>
            </div>
          ))}
          {!plugins.length && <p>当前库尚未安装插件。</p>}
        </div>
        <div className="px-detail">
          {!chosen ? (
            <>
              <strong>插件示例</strong>
              <pre>{sampleText}</pre>
              <p>可按此格式编写自定义规则。省略 actions 时只列出筛选结果，省略 filter 时对所选范围整体生效。</p>
            </>
          ) : (
            <>
              <strong>{chosen.name}</strong>
              <p>{chosen.description}</p>
              <code>{JSON.stringify(chosen.filter)}</code>
              <div className="px-bar">
                <select
                  value={selection ? 'selected' : 'all'}
                  disabled={busy}
                  onChange={(e) => setSelection(e.target.value === 'selected')}
                >
                  <option value="selected">仅选中项</option>
                  <option value="all">整个资源库</option>
                </select>
                <span>匹配 {results.length} 项</span>
                {!!summary.length && (
                  <button
                    className="px-main px-right"
                    disabled={busy || !results.length}
                    onClick={() => run(apply)}
                  >
                    确认执行
                  </button>
                )}
              </div>
              <p>{summary.length ? summary.join('，') : '此插件仅用于筛选，点击结果可定位素材。'}</p>
              <Results rows={results} onSelect={onSelect} url={url} busy={busy} />
            </>
          )}
        </div>
      </div>
    </>
  )
}

export default function Extras(props) {
  const { onClose, prefs = {}, setPrefs, toast } = props
  const [mode, setMode] = useState('collage')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const stop = useRef(false)
  const [opts, setOpts] = useState({
    address: 'http://127.0.0.1:11434',
    vision: '',
    embedding: '',
    ...prefs.localModels
  })
  const change = (k, v) => setOpts((old) => ({ ...old, [k]: v }))
  const persist = async () => {
    await setPrefs({ localModels: opts })
    toast('已记住本机模型设置')
  }
  async function run(fn) {
    if (busy) return
    setBusy(true)
    setError('')
    setStatus('正在处理…')
    stop.current = false
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
      setStatus('')
    }
  }
  const common = { ...props, mode, busy, run, stop, opts, change, persist, setStatus }
  function close() {
    if (busy) {
      stop.current = true
      setStatus('当前步骤完成后停止')
    } else onClose()
  }
  return (
    <div
      className="px-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') close()
      }}
    >
      <div className="px-extra" role="dialog" aria-label="高级工具" aria-modal="true">
        <div className="px-top">
          <SlidersHorizontal size={17} />
          <h2>高级工具</h2>
          <span>{props.selected.length} 项已选</span>
          <button title={busy ? '停止' : '关闭'} onClick={close}>
            <X />
          </button>
        </div>
        <nav>
          {sections.map(([id, text, Icon]) => (
            <button
              key={id}
              disabled={busy}
              className={mode === id ? 'active' : ''}
              onClick={() => {
                setMode(id)
                setError('')
              }}
            >
              <Icon />
              {text}
            </button>
          ))}
        </nav>
        <div className="px-body">
          {mode === 'collage' ? (
            <Composer {...common} />
          ) : mode === 'plugins' ? (
            <PluginPanel {...common} />
          ) : (
            <AISection key={mode} {...common} />
          )}
        </div>
        {(error || status) && (
          <div className={'px-bottom' + (error ? ' error' : '')} role="status">
            <span>{error || status}</span>
            {busy && (mode === 'suggest' || mode === 'rank') && <button onClick={close}>停止后续任务</button>}
          </div>
        )}
      </div>
    </div>
  )
}
