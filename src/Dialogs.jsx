import React, { useState, useEffect, useMemo } from 'react'
import {
  X,
  Check,
  Plus,
  Trash2,
  ChevronRight,
  FolderOpen,
  Tag,
  ExternalLink,
  Settings2,
  Scan,
  Copy,
  ChevronDown,
  ChevronUp,
  Monitor,
  Globe,
  Library,
  Layers,
  ArrowUpRight,
  Star,
  Search,
  Play,
  LockKeyhole,
  Upload,
  File,
  Folder,
  Download,
  RefreshCw,
  RotateCcw
} from 'lucide-react'
import { version } from '../package.json'
import { Mini } from './Grid'
import { fileSize } from './Inspector'
import { split, descendants, sourceName, pathMatches, cleanRules } from './filter'
const titles = {
  folder: '新建文件夹',
  deleteFolder: '删除文件夹',
  bulkTags: '添加标签',
  filter: '筛选素材',
  smart: '智能文件夹',
  rename: '重命名',
  note: '新建文本笔记',
  link: '收藏链接',
  library: '资源库管理',
  extension: '浏览器采集扩展',
  settings: '偏好设置',
  export: '导出素材',
  help: '使用帮助',
  action: '快捷动作',
  dups: '重复扫描',
  copy: '复制素材信息',
  jump: '快速跳转',
  errors: '部分素材未导入'
}
const Opt = ({ values }) =>
  values.map((v) =>
    Array.isArray(v) ? (
      <option value={v[0]} key={v[0]}>
        {v[1]}
      </option>
    ) : (
      <option key={v} value={v}>
        {v}
      </option>
    )
  )
const Row = ({ label, desc, children }) => (
  <div className="prefRow">
    <div>
      <b>{label}</b>
      {desc && <p>{desc}</p>}
    </div>
    <div>{children}</div>
  </div>
)
const gen = () => crypto.randomUUID()
function FilterForm({ rules: r, update, props }) {
  const { names, prefs, setPrefs } = props
  const sources = useMemo(
    () => Array.from(new Set(props.items.map((i) => sourceName(i.url)))).sort(),
    [props.items]
  )
  function choice(label, key, values) {
    return (
      <label>
        {label}
        <select value={r[key] || ''} onChange={(e) => update(key, e.target.value)}>
          <option value="">不限</option>
          <Opt values={values} />
        </select>
      </label>
    )
  }
  function input(label, key, type = 'text', placeholder = '不限') {
    return (
      <label>
        {label}
        <input
          type={type}
          value={r[key] || ''}
          placeholder={placeholder}
          onChange={(e) => update(key, e.target.value)}
        />
      </label>
    )
  }
  return (
    <>
      <div className="pairs">
        {input('包含文字', 'text')}
        {choice('类型', 'kind', ['图片', '视频', '音频', '字体', '文档', '书签', '模型', '其他'])}
        {input('扩展名', 'ext', 'text', 'jpg, png, psd')}
        {input('标签', 'tag', 'text', '多个标签用逗号分隔')}
        {choice('文件夹', 'folder', [...names])}
        {choice('评分', 'rating', [
          ['none', '未评分'],
          ...[1, 2, 3, 4, 5].map((n) => [n, '★'.repeat(n) + ' 及以上'])
        ])}
        {choice('形状', 'shape', ['横向', '竖向', '方形', '全景', '长图'])}
        {choice('添加于', 'since', [
          [1, '最近 24 小时'],
          [7, '最近 7 天'],
          [30, '最近 30 天'],
          [365, '最近一年']
        ])}
        {choice('缺少信息', 'blank', [
          ['folder', '未分类'],
          ['tag', '无标签'],
          ['url', '无来源'],
          ['note', '无备注'],
          ['annotation', '无标注']
        ])}
        {choice(
          '来源网站',
          'source',
          sources.includes(r.source) || !r.source ? sources : [r.source, ...sources]
        )}
        {choice('色彩', 'tone', ['灰度', '彩色'])}
        <label>
          主色调
          <div className="flex">
            <input
              type="color"
              value={r.color || '#7660dc'}
              onChange={(e) => update('color', e.target.value)}
            />
            {r.color ? (
              <button className="plain" onClick={() => update('color', '')}>
                {r.color} ×
              </button>
            ) : (
              <span className="hint">点击选择</span>
            )}
          </div>
        </label>
      </div>
      {r.color && (
        <label className="inlineCheck">
          色差范围
          <input
            type="range"
            min="10"
            max="180"
            value={r.tolerance || 65}
            onChange={(e) => update('tolerance', e.target.value)}
          />
        </label>
      )}
      <details>
        <summary>分辨率、大小、时间及媒体条件</summary>
        <div className="pairs">
          {[
            ['width', '宽度 px'],
            ['height', '高度 px'],
            ['size', '大小 MB'],
            ['duration', '时长 秒'],
            ['bpm', 'BPM'],
            ['iso', 'ISO']
          ].map(([k, t]) => (
            <label key={k}>
              {t}
              <div className="flex">
                <input
                  type="number"
                  min="0"
                  placeholder="最小"
                  value={r[k] || ''}
                  onChange={(e) => update(k, e.target.value)}
                />
                <span>–</span>
                <input
                  type="number"
                  min="0"
                  placeholder="最大"
                  value={r[k + 'Max'] || ''}
                  onChange={(e) => update(k + 'Max', e.target.value)}
                />
              </div>
            </label>
          ))}
          {input('开始日期', 'after', 'date')}
          {input('结束日期', 'until', 'date')}
          {input('修改于此日期后', 'modified', 'date')}
          {input('相机或元数据', 'camera')}
        </div>
      </details>
      <div className="flex">
        <label className="inlineCheck">
          <input type="checkbox" checked={!!r.any} onChange={(e) => update('any', e.target.checked)} />
          匹配任一条件
        </label>
        <label className="inlineCheck">
          <input type="checkbox" checked={!!r.pin} onChange={(e) => update('pin', e.target.checked)} />
          置顶
        </label>
      </div>
    </>
  )
}
function Duplicates({ items, list, call, toast, url, multi, close }) {
  const [similar, sim] = useState(false),
    [threshold, th] = useState(87),
    [data, show] = useState(null),
    [current, scope] = useState(false),
    [wait, loading] = useState(false)
  const index = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  async function scan() {
    loading(true)
    try {
      const r = await call('dups', current ? list.map((i) => i.id) : null, { similar, threshold })
      show(r)
    } finally {
      loading(false)
    }
  }
  return (
    <>
      <div className="pairs">
        <label>
          检测方式
          <select
            value={similar ? 'sim' : 'same'}
            onChange={(e) => {
              sim(e.target.value === 'sim')
              show(null)
            }}
          >
            <option value="same">相同文件 · 完整内容</option>
            <option value="sim">相似图片 · 视觉指纹</option>
          </select>
        </label>
        <label>
          范围
          <select
            value={Number(current)}
            onChange={(e) => {
              scope(e.target.value === '1')
              show(null)
            }}
          >
            <option value="0">整个资源库</option>
            <option value="1">当前列表</option>
          </select>
        </label>
      </div>
      {similar && (
        <label className="inlineCheck">
          最低相似度 {threshold}%
          <input
            type="range"
            min="65"
            max="100"
            value={threshold}
            onChange={(e) => {
              th(+e.target.value)
              show(null)
            }}
          />
        </label>
      )}
      <p className="hint">
        只比较库内可用文件。请先核对各版本，相似图片不一定是同一张图。移入废纸篓后仍可还原。
      </p>
      <button className="primary" onClick={scan} disabled={wait}>
        {wait ? '扫描中…' : '开始扫描'}
      </button>
      {data && <h4>{data.length ? '发现 ' + data.length + ' 组候选' : '没有重复候选'}</h4>}
      {data?.map((row, j) => (
        <div className="duplicate" key={j}>
          <b>第 {j + 1} 组</b>
          {row.map((id) => {
            const i = index.get(id)
            return i ? (
              <div key={id} className="duperow">
                <div className="dthumb">
                  <Mini item={i} url={url} />
                </div>
                <div>
                  {i.name}.{i.ext}
                  <p>
                    {fileSize(i.size)} · {i.width}×{i.height} · {i.tags.join(' ') || '无标签'} · {i.note}
                  </p>
                </div>
                <button
                  className="plain"
                  onClick={async () => {
                    const rest = row.filter((a) => a !== id && index.has(a))
                    if (
                      !confirm(
                        '保留「' +
                          i.name +
                          '」并将其余 ' +
                          rest.length +
                          ' 个文件移入废纸篓？标签和分类将合并至保留项。'
                      )
                    )
                      return
                    await multi([
                      [
                        id,
                        {
                          addTags: rest.flatMap((id) => index.get(id).tags),
                          addFolders: rest.flatMap((id) => index.get(id).folders)
                        }
                      ],
                      ...rest.map((id) => [id, { trashed: true }])
                    ])
                    show(null)
                    toast('已处理该组，可重新扫描')
                  }}
                >
                  保留此项
                </button>
              </div>
            ) : null
          })}
        </div>
      ))}
    </>
  )
}
function Playback({ p, exit }) {
  const { prefs, setPrefs, names, onBatch, toast, d, selected, open } = p,
    actions = prefs.actions || []
  const [form, edit] = useState(null)
  const set = (k, v) => edit({ ...form, [k]: v })
  const ids = d.ids || selected.map((i) => i.id)
  if (!form)
    return (
      <>
        <p className="hint">用一次操作完成归类、标签和评分。先选中素材再执行动作。当前选中 {ids.length} 项。</p>
        {actions.map((a) => (
          <Row key={a.id} label={a.name} desc={a.key ? '快捷键 ' + a.key.toUpperCase() : ''}>
            <button className="plain" onClick={() => edit(a)}>
              编辑
            </button>
            <button
              disabled={!ids.length}
              className="primary"
              onClick={() =>
                exit(async () => {
                  await onBatch(ids, a.patch)
                  toast('已完成动作')
                })
              }
            >
              执行
            </button>
          </Row>
        ))}
        <button className="plain" onClick={() => edit({ id: gen(), name: '', key: '', patch: {} })}>
          <Plus size={15} />
          新建动作
        </button>
      </>
    )
  const patch = form.patch,
    change = (k, v) => {
      const next = { ...patch }
      if (v === undefined) delete next[k]
      else next[k] = v
      set('patch', next)
    }
  return (
    <>
      <div className="pairs">
        <label>
          动作名称
          <input autoFocus value={form.name} onChange={(e) => set('name', e.target.value)} />
        </label>
        <label>
          快捷键
          <input
            value={form.key}
            maxLength={1}
            onChange={(e) => set('key', e.target.value)}
            placeholder="一个英文字母，避开 F 和 G"
          />
        </label>
        <label>
          添加标签
          <input
            disabled={!!patch.tags}
            defaultValue={patch.addTags?.join(', ')}
            onBlur={(e) => change('addTags', split(e.target.value))}
          />
        </label>
        <label>
          添加到文件夹
          <select
            disabled={!!patch.folders}
            value={patch.addFolders?.[0] || ''}
            onChange={(e) => change('addFolders', e.target.value ? [e.target.value] : undefined)}
          >
            <option value="">保持原样</option>
            <Opt values={[...names]} />
          </select>
        </label>
        <label>
          评分
          <select
            value={patch.rating ?? ''}
            onChange={(e) => change('rating', e.target.value === '' ? undefined : Number(e.target.value))}
          >
            <option value="">不更改</option>
            <Opt values={[0, 1, 2, 3, 4, 5]} />
          </select>
        </label>
      </div>
      <label className="inlineCheck">
        <input
          type="checkbox"
          checked={!!patch.tags}
          onChange={(e) => change('tags', e.target.checked ? [] : undefined)}
        />
        清空标签
      </label>
      <label className="inlineCheck">
        <input
          type="checkbox"
          checked={!!patch.folders}
          onChange={(e) => change('folders', e.target.checked ? [] : undefined)}
        />
        清空文件夹
      </label>
      <div className="flex">
        {actions.some((a) => a.id === form.id) && (
          <>
            <button
              className="plain neg"
              onClick={() => exit(() => setPrefs({ actions: actions.filter((a) => a.id !== form.id) }))}
            >
              删除动作
            </button>
            <button
              className="plain"
              onClick={() => edit({ ...form, id: gen(), key: '', name: form.name + ' 副本' })}
            >
              克隆
            </button>
          </>
        )}
        <div className="spacer" />
        <button className="plain" onClick={() => edit(null)}>
          返回
        </button>
        <button
          className="primary"
          disabled={!form.name.trim()}
          onClick={() =>
            exit(async () => {
              if (
                form.key &&
                (!/^[a-z]$/i.test(form.key) ||
                  /[fg]/i.test(form.key) ||
                  actions.some((a) => a.id !== form.id && a.key.toLowerCase() === form.key.toLowerCase()))
              )
                throw Error('快捷键不可用')
              const save = { ...patch }
              if (save.folders) delete save.addFolders
              if (save.tags) delete save.addTags
              await setPrefs({
                actions: [...actions.filter((a) => a.id !== form.id), { ...form, patch: save }]
              })
            })
          }
        >
          保存动作
        </button>
      </div>
    </>
  )
}
export default function Dialogs(p) {
  const {
    d,
    s,
    close,
    open,
    toast,
    call,
    folderId,
    filters,
    filter,
    groups,
    names,
    prefs,
    setPrefs,
    query,
    setQ,
    list,
    items,
    selected,
    imported,
    url,
    multi,
    navigate,
    onBatch
  } = p
  const k = d.kind,
    [v, set] = useState({
      name: d.folder?.name || d.group?.name || d.items?.[0]?.name || '',
      text: d.text || '',
      tags: d.folder?.autoTags?.join(', ') || '',
      color: d.folder?.color || '#8f9fbd',
      parent: d.folder?.parentId || d.parentId || '',
      mode: 'files',
      format: 'png',
      quality: '88',
      pattern: '{name}_{n}',
      start: '1',
      bookmark: true,
      inputs: '',
      ...d.values
    }),
    [wait, waiting] = useState(false)
  const [linked, keepScope] = useState(!!(d.group?.scope || d.scope))
  const fromScope = d.group?.scope || d.scope,
    fromQuery = d.group?.query || d.query || ''
  const [r, setRules] = useState(d.group?.rules || d.rules || filters)
  const update = (field, val) => {
    const obj = { ...r }
    if (!val) delete obj[field]
    else obj[field] = val
    if (field === 'color' && !val) delete obj.tolerance
    setRules(obj)
  }
  const input = (field, placeholder, extra = {}) => (
    <input
      value={v[field] ?? ''}
      placeholder={placeholder}
      onChange={(e) => set({ ...v, [field]: e.target.value })}
      {...extra}
    />
  )
  const area = (field, placeholder, more = {}) => (
    <textarea
      value={v[field] || ''}
      placeholder={placeholder}
      onChange={(e) => set({ ...v, [field]: e.target.value })}
      rows={5}
      {...more}
    />
  )
  const check = (field, label) => (
    <label className="inlineCheck">
      <input type="checkbox" checked={!!v[field]} onChange={(e) => set({ ...v, [field]: e.target.checked })} />
      {label}
    </label>
  )
  const config = (o) => call('config', o)
  async function exit(fn) {
    if (wait) return
    try {
      waiting(true)
      const remain = await fn()
      if (remain !== 'stay') close()
    } catch (e) {
      toast(String(e.message).replace(/^.*Error: /, ''))
    } finally {
      waiting(false)
    }
  }
  const title = d.title || (d.folder?.name && k === 'folder' && '编辑文件夹') || titles[k],
    opts = prefs.saved || []
  let content,
    ok,
    okText = '确定',
    danger = false,
    other
  if (k === 'confirm') {
    content = <p>{d.text}</p>
    ok = d.cb
    okText = d.label
    danger = d.danger
  }
  if (k === 'errors')
    content = (
      <>
        {d.canRetry && d.errors.some((e) => e.path) && (
          <button
            className="plain"
            disabled={wait}
            onClick={() =>
              exit(async () => {
                const paths = d.errors.map((e) => e.path).filter(Boolean)
                const result = await call('import', paths, { folderId: d.destination })
                close()
                await imported(result, d.destination)
                return 'stay'
              })
            }
          >
            重试失败项
          </button>
        )}
        {d.errors.map((e, i) => (
          <p key={i}>
            {e.name} {e.message || String(e)}
          </p>
        ))}
      </>
    )
  if (k === 'folder') {
    const exclude = d.folder ? descendants(s.folders, d.folder.id) : new Set()
    content = (
      <>
        <label>名称{input('name', '文件夹名称', { autoFocus: true })}</label>
        <label>
          上级目录
          <select value={v.parent} onChange={(e) => set({ ...v, parent: e.target.value })}>
            <option value="">资源库顶层</option>
            <Opt values={[...names].filter(([id]) => !exclude.has(id))} />
          </select>
        </label>
        <label>自动添加标签{input('tags', '用逗号分隔，例如 海报, 插画')}</label>
        <label className="inlineCheck">文件夹颜色{input('color', '', { type: 'color' })}</label>
      </>
    )
    ok = async () => {
      const f = await call('folder', {
        id: d.folder?.id,
        name: v.name.trim(),
        parentId: v.parent || null,
        autoTags: split(v.tags),
        color: v.color
      })
      if (!d.folder) navigate(['folder', f.id])
    }
    okText = '保存'
  }
  if (k === 'deleteFolder') {
    const removed = descendants(s.folders, d.folder.id)
    const affected = s.items.filter((i) => !i.trashed && i.folders.some((id) => removed.has(id)))
    const exclusive = affected.filter((i) => i.folders.every((id) => removed.has(id))).length
    content = (
      <>
        <p>删除「{names.get(d.folder.id) || d.folder.name}」及其子文件夹？默认只移除分类关系，保留全部素材。</p>
        {exclusive > 0 && check('trash', '将失去所有分类的 ' + exclusive + ' 项素材移入废纸篓')}
        {affected.length > exclusive && (
          <p className="hint">仍属于其他文件夹的 {affected.length - exclusive} 项素材会保留在原项目中。</p>
        )}
      </>
    )
    ok = async () => {
      await call('removeFolder', d.folder.id, !!v.trash && exclusive > 0)
      navigate(['all'])
    }
    okText = '确认删除'
    danger = true
  }
  if (k === 'bulkTags') {
    content = (
      <>
        <p>为 {d.ids.length} 项添加标签，原有标签保留。</p>
        {input('tags', '逗号分隔', { autoFocus: true })}
        <div className="tagchoices">
          {p.allTags.slice(0, 45).map((t) => (
            <button key={t} onClick={() => set({ ...v, tags: [...new Set([...split(v.tags), t])].join(', ') })}>
              {t}
            </button>
          ))}
        </div>
      </>
    )
    ok = () => onBatch(d.ids, { addTags: split(v.tags) })
    okText = '添加'
  }
  if (k === 'filter' || k === 'smart') {
    content = (
      <>
        {k === 'smart' ? (
          <label>智能文件夹名称{input('name', '例如：最近收藏的海报', { autoFocus: true })}</label>
        ) : (
          !!opts.length && (
            <div className="tagchoices">
              {opts.map((g) => (
                <span key={g.id}>
                  <button onClick={() => setRules(g.rules)}>{g.name}</button>
                  <button
                    aria-label="移除预设"
                    onClick={() => setPrefs({ saved: opts.filter((x) => x.id !== g.id) })}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )
        )}
        {k === 'smart' && fromScope && (fromScope[0] !== 'all' || fromQuery) && (
          <label className="inlineCheck">
            <input type="checkbox" checked={linked} onChange={(e) => keepScope(e.target.checked)} />
            限定在「{d.group?.origin || d.origin}」{fromQuery ? '，搜索“' + fromQuery + '”' : ''}
          </label>
        )}
        <FilterForm rules={r} update={update} props={p} />
        {k === 'filter' && (
          <div className="flex">
            {input('inputs', '可选，输入筛选预设名称')}
            <button
              className="plain"
              disabled={!v.inputs.trim()}
              onClick={async () => {
                await setPrefs({
                  saved: [
                    ...opts.filter((g) => g.name !== v.inputs.trim()),
                    { name: v.inputs.trim(), id: gen(), rules: cleanRules(r) }
                  ]
                })
                toast('已保存筛选预设')
              }}
            >
              存为预设
            </button>
          </div>
        )}
      </>
    )
    other = (
      <button className="plain" onClick={() => setRules({})}>
        重置
      </button>
    )
    ok =
      k === 'smart'
        ? async () => {
            if (!v.name.trim()) throw Error('请填名称')
            const id = d.group?.id || gen()
            await setPrefs({
              smart: [
                ...groups.filter((g) => g.id !== id),
                {
                  id,
                  name: v.name.trim(),
                  rules: cleanRules(r),
                  ...(linked && fromScope
                    ? { scope: fromScope, query: fromQuery, origin: d.group?.origin || d.origin }
                    : {})
                }
              ]
            })
            navigate(['smart', id])
          }
        : () => filter(cleanRules(r))
    okText = k === 'smart' ? '保存规则' : '应用筛选'
  }
  if (k === 'note' || k === 'link') {
    content = (
      <>
        <label>
          名称{input('name', k === 'note' ? '我的笔记' : '留空使用域名', { autoFocus: k === 'note' })}
        </label>
        <label>
          {k === 'note' ? '笔记正文' : '网址，每行一个'}
          {area('text', k === 'note' ? '开始写笔记…' : 'https://…', { autoFocus: k === 'link' })}
        </label>
        {k === 'link' && check('bookmark', '保存为网页书签，取消勾选可下载图片直链')}
        <label>标签{input('tags', '用逗号分隔')}</label>
        <p className="hint">目标位置　{names.get(folderId) || s.name}</p>
      </>
    )
    ok = async () => {
      if (!v.text.trim()) throw Error('内容不能为空')
      const r =
        k === 'link'
          ? await call('link', {
              name: v.name,
              urls: v.text
                .trim()
                .split(/\n/)
                .map((x) => x.trim())
                .filter(Boolean),
              bookmark: v.bookmark,
              folderId,
              tags: split(v.tags)
            })
          : await call('bytes', {
              name: (v.name || '笔记') + '.txt',
              bytes: new TextEncoder().encode(v.text),
              tags: split(v.tags),
              folderId,
              duplicate: 'copy'
            })
      if (r.cancelled) {
        set({ ...v, text: [...r.errors.map((e) => e.url), ...r.remaining].join('\n') })
        throw Error('已停止，已保存 ' + r.ids.length + ' 项。未完成的链接已保留。')
      }
      if (r.errors?.length) {
        set({ ...v, text: r.errors.map((e) => e.url).join('\n') })
        throw Error(
          '成功 ' +
            r.ids.length +
            ' 项。已保留 ' +
            r.errors.length +
            ' 个失败链接供重试。' +
            r.errors[0].message
        )
      }
      if (r.id || r.ids?.length) p.selectId(r.id || r.ids[0])
      toast('已保存')
    }
    okText = '保存到库'
  }

  if (k === 'rename') {
    const rows = d.items.map((i, j) => [
      i.id,
      {
        name:
          d.items.length === 1
            ? v.name
            : v.replace && v.search
              ? i.name.split(v.search).join(v.to || '')
              : v.pattern
                  .replaceAll('{name}', i.name)
                  .replaceAll('{date}', new Date(i.added).toISOString().slice(0, 10))
                  .replaceAll('{tag}', i.tags[0] || '')
                  .replaceAll('{folder}', names.get(i.folders[0])?.split(' / ').pop() || '')
                  .replaceAll('{n}', String((Number(v.start) || 0) + j).padStart(3, '0'))
      }
    ])
    content =
      d.items.length === 1 ? (
        <label>素材名称{input('name', '名称', { autoFocus: true, onFocus: (e) => e.target.select() })}</label>
      ) : (
        <>
          {check('replace', '查找和替换')}
          {v.replace ? (
            <div className="pairs">
              <label>查找{input('search', '查找文字')}</label>
              <label>替换为{input('to', '留空删除')}</label>
            </div>
          ) : (
            <>
              <div className="pairs">
                <label>命名模板{input('pattern', '输入名称', { autoFocus: true })}</label>
                <label>开始序号{input('start', '1', { type: 'number' })}</label>
              </div>
              <div className="tagchoices">
                {['{name}', '{n}', '{tag}', '{folder}', '{date}'].map((t, j) => (
                  <button key={t} onClick={() => set({ ...v, pattern: v.pattern + t })}>
                    {['原名', '序号', '标签', '分类', '日期'][j]}
                  </button>
                ))}
              </div>
            </>
          )}
          {rows.slice(0, 8).map(([id, o], j) => (
            <p className="hint" key={id}>
              {d.items[j].name} → {o.name}
            </p>
          ))}
          <p>共修改 {rows.length} 项的库内名称。不会修改外部源文件。</p>
        </>
      )
    ok = async () => {
      if (v.replace && !v.search) throw Error('请输入查找内容')
      if (new Set(rows.map(([, o]) => o.name.trim())).size !== rows.length)
        throw Error('预览中有重复名称，请加入序号')
      await multi(rows)
    }
    okText = '重命名'
  }
  if (k === 'copy') {
    const items = d.items
    content = (
      <>
        <p>复制 {items.length} 项</p>
        {[
          ['名称', (i) => i.name],
          ['库内文件路径', (i) => call('path', i.id)],
          ['标签', (i) => i.tags.join(', ')],
          ['来源', (i) => i.url],
          ['分类', (i) => i.folders.map((id) => names.get(id)).join(', ')]
        ].map(([n, fn]) => (
          <button
            key={n}
            className="plain"
            onClick={() =>
              exit(async () => {
                await call('copy', (await Promise.all(items.map(fn))).join('\n'))
                toast('已复制' + n)
              })
            }
          >
            {n}
          </button>
        ))}
        {items.length === 1 && (
          <>
            <button className="plain" onClick={() => exit(() => call('copyImage', items[0].id))}>
              复制原图
            </button>
            <button className="plain" onClick={() => exit(() => call('copyImage', items[0].id, true))}>
              复制缩略图
            </button>
          </>
        )}
      </>
    )
  }
  if (k === 'export') {
    content = (
      <>
        <p>已选 {d.ids.length} 项　·　同名文件将自动添加序号，不会覆盖。</p>
        <label>
          导出方式
          <select value={v.mode} onChange={(e) => set({ ...v, mode: e.target.value })}>
            <Opt
              values={[
                ['files', '原始文件'],
                ['tree', '按文件夹层级导出'],
                ['convert', '调整图片格式和尺寸'],
                ['csv', 'CSV 素材清单'],
                ['pack', 'PICHUB 素材包 (.pichubpack)']
              ]}
            />
          </select>
        </label>
        {v.mode === 'convert' && (
          <>
            {!!prefs.convert && (
              <button className="plain" onClick={() => set({ ...v, ...prefs.convert })}>
                使用上次预设
              </button>
            )}
            <div className="pairs">
              <label>
                图片格式
                <select value={v.format} onChange={(e) => set({ ...v, format: e.target.value })}>
                  <Opt values={['png', 'webp', 'jpeg']} />
                </select>
              </label>
              <label>
                质量　{v.quality}
                <input
                  type="range"
                  min="5"
                  max="100"
                  value={v.quality}
                  onChange={(e) => set({ ...v, quality: e.target.value })}
                />
              </label>
              <label>最大宽度{input('width', '原始', { type: 'number', min: 1 })}</label>
              <label>最大高度{input('height', '原始', { type: 'number', min: 1 })}</label>
            </div>
            {check('savePreset', '记住转换设置')}
          </>
        )}
        {v.mode === 'csv' && <p className="hint">清单包括来源、备注及本地路径，外发前请检查私人信息。</p>}
        {v.mode === 'pack' && (
          <p className="hint">素材包保留文件、标签与文件夹信息，可导入其他 PICHUB 资源库。</p>
        )}
      </>
    )
    ok = async () => {
      const fields = {
        mode: v.mode,
        format: v.format,
        width: +v.width || undefined,
        height: +v.height || undefined,
        quality: +v.quality
      }
      if (v.mode === 'convert' && v.savePreset) await setPrefs({ convert: fields })
      const r = await call('export', d.ids, fields)
      if (r?.errors?.length)
        throw Error('已导出 ' + r.count + ' 项，失败 ' + r.errors.length + ' 项。' + r.errors[0].message)
      if (r) toast('导出完成 · ' + r.count + ' 项')
    }
    okText = '选择导出目录…'
  }
  if (k === 'library') {
    content = (
      <>
        <div className="lib-active">
          <b>
            <Library size={18} /> {s.name}
          </b>
          <p>{s.root}</p>
          <button className="plain" onClick={() => call('showLibrary')}>
            打开所在目录
          </button>
        </div>
        <div className="pairs">
          {[
            ['新建资源库…', 'newLibrary'],
            ['打开资源库…', 'openLibrary'],
            ['备份整库…', 'backup'],
            ['合并另一个库…', 'merge'],
            ['导入旧版素材库（试验）…', 'legacy'],
            ['导入 PICHUB 素材包…', 'pack'],
            ['重建预览和元数据', 'rebuild']
          ].map(([n, act]) => (
            <button
              key={act}
              className="plain"
              onClick={() =>
                exit(async () => {
                  const r = ['pack', 'legacy'].includes(act) ? await call('merge', act) : await call(act)
                  if (r && act === 'backup') toast('已备份到 ' + r)
                  if (act === 'rebuild' && !r?.errors?.length) toast('刷新完成')
                  if (r?.ids)
                    toast(
                      '已收录 ' +
                        r.ids.length +
                        ' 项，跳过 ' +
                        r.skipped +
                        ' 项，失败 ' +
                        r.errors.length +
                        ' 项'
                    )
                  if (r?.errors?.length) {
                    open('errors', { errors: r.errors, title: '以下项目处理失败' })
                    return 'stay'
                  }
                })
              }
            >
              {n}
            </button>
          ))}
        </div>
        <p className="hint">
          旧版素材库迁移只读导入 .library 目录。原件与整理信息保存在当前库。切换设备前请备份整个 .pichub
          目录，不要同时从两台设备写入同一个库。
        </p>
        {s.cfg.recent
          .filter((r) => r !== s.root)
          .map((r) => (
            <Row key={r} label={r.split(/[\\/]/).pop()} desc={r}>
              <button className="plain" onClick={() => exit(() => call('recent', r))}>
                切换
              </button>
            </Row>
          ))}
      </>
    )
  }
  if (k === 'settings') {
    const watch = s.cfg.watchers?.[s.root]
    content = (
      <>
        <Row label="外观">
          <select value={s.cfg.theme} onChange={(e) => config({ theme: e.target.value })}>
            <Opt
              values={[
                ['system', '跟随系统'],
                ['light', '浅色'],
                ['dark', '深色']
              ]}
            />
          </select>
        </Row>
        <Row label="导入相同文件时" desc="比较文件内容，外部源文件保持原样。">
          <select value={s.cfg.dup} onChange={(e) => config({ dup: e.target.value })}>
            <Opt
              values={[
                ['reuse', '复用已有素材'],
                ['skip', '跳过重复'],
                ['copy', '保留独立副本']
              ]}
            />
          </select>
        </Row>
        <Row label="空格键">
          <select value={prefs.space || 'preview'} onChange={(e) => setPrefs({ space: e.target.value })}>
            <option value="preview">打开预览</option>
            <option value="page">向下滚动一页</option>
            {window.hub.platform === 'darwin' && <option value="quick">系统快速查看</option>}
          </select>
        </Row>
        <Row label="读取 IPTC 关键词" desc="导入图片时将内嵌关键词添加为标签。">
          <input
            type="checkbox"
            checked={!!prefs.importIPTC}
            onChange={(e) => setPrefs({ importIPTC: e.target.checked })}
          />
        </Row>
        <Row label="监测文件夹" desc={watch || '运行时自动收录顶层新增或变动的文件。已有文件可手动导入。'}>
          {watch && (
            <button className="plain" onClick={() => call('watch', false)}>
              停止
            </button>
          )}
          <button className="plain" onClick={() => call('watch', true)}>
            {watch ? '更换…' : '选择目录…'}
          </button>
        </Row>
        <Row label="全局截图快捷键" desc={window.hub.platform === 'darwin' ? '⌘ ⇧ Y' : 'Ctrl + Shift + Y'}>
          <input
            type="checkbox"
            checked={!!s.cfg.hotkey}
            onChange={async (e) => {
              const p = e.target.checked
              const r = await config({ hotkey: p })
              if (p && !r.hotkey) toast('快捷键已被占用')
            }}
          />
        </Row>
        <Row label="浏览器采集" desc={s.bridgeReady ? '本机已连接 · 127.0.0.1:47831' : '未开启'}>
          <button className="plain" onClick={() => open('extension')}>
            设置扩展
          </button>
        </Row>
        <details>
          <summary>应用锁　{s.cfg.hasLock ? '已启用' : '未设置'}</summary>
          <p className="hint">应用锁只限制界面访问，不加密磁盘文件。请妥善保存密码。</p>
          {s.cfg.hasLock && input('pwd', '原密码', { type: 'password' })}
          {input('next', '新密码，至少 4 位', { type: 'password' })}
          {input('again', '确认新密码', { type: 'password' })}
          <div className="flex">
            <button
              className="plain"
              onClick={() =>
                exit(async () => {
                  if (!v.next || v.next.length < 4 || v.next !== v.again) throw Error('请检查新密码与确认密码')
                  await call('password', v.pwd || '', v.next)
                  toast('密码已设置，重启时生效，也可在菜单立即锁定')
                })
              }
            >
              设置密码
            </button>
            {s.cfg.hasLock && (
              <button className="plain neg" onClick={() => exit(() => call('password', v.pwd || '', ''))}>
                关闭应用锁
              </button>
            )}
          </div>
        </details>
        <p className="hint">PICHUB 1.1　·　本地素材管理　·　免费使用，无需注册</p>
      </>
    )
  }
  if (k === 'extension') {
    content = (
      <>
        <Row
          label={s.bridgeReady ? '采集服务已开启' : '开启本机采集服务'}
          desc={s.bridgeError || '仅监听本机 · 127.0.0.1:47831'}
        >
          <input
            type="checkbox"
            checked={s.bridgeReady}
            onChange={async (e) => {
              const r = await config({ bridge: e.target.checked })
              if (r.bridgeError) toast(r.bridgeError)
            }}
          />
        </Row>
        <h4>1　加载 PICHUB 采集扩展</h4>
        <p>
          在 Chrome 或 Edge 的扩展管理页打开「开发者模式」，选择「加载已解压的扩展程序」，选取 PICHUB-extension
          目录。请将扩展文件夹保留在固定位置。
        </p>
        <button className="plain" onClick={() => call('extensionDir')}>
          <FolderOpen size={15} />
          打开扩展文件夹
        </button>
        <h4>2　配对一次</h4>
        <p>复制配对码，粘贴到浏览器工具栏的 PICHUB 扩展中并连接。请勿将配对码分享给他人。</p>
        <div className="flex">
          <button
            className="primary"
            disabled={!s.bridgeReady}
            onClick={async () => {
              await call('pair')
              toast('配对码已复制')
            }}
          >
            复制配对码
          </button>
          <button
            className="plain"
            onClick={async () => {
              if (confirm('重置后所有已连接的扩展都需要重新配对。')) {
                await config({ renew: true })
                toast('配对码已重置')
              }
            }}
          >
            重置
          </button>
        </div>
        <h4>3　开始收集</h4>
        <p>在网页上右击图片，或从扩展按大小、格式批量选择。素材会进入当前打开的「{s.name}」。</p>
      </>
    )
  }
  if (k === 'jump') {
    const rows = [
      ...Array.from(names, ([id, n]) => [n, 'folder', id]),
      ...p.allTags.map((t) => [t, 'tag', t]),
      ...groups.map((g) => [g.name, 'smart', g.id])
    ]
      .filter((a) => pathMatches(a[0], v.text))
      .slice(0, 50)
    content = (
      <>
        {input('text', '输入文件夹或标签名称', {
          autoFocus: true,
          onKeyDown: (e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && rows.length) navigate(rows[0].slice(1))
          }
        })}
        {!rows.length && <p>没有找到文件夹或标签</p>}
        {rows.map(([n, type, id]) => (
          <button className="jump-row" key={type + id} onClick={() => navigate([type, id])}>
            {type === 'folder' ? (
              <Folder size={15} />
            ) : type === 'tag' ? (
              <Tag size={15} />
            ) : (
              <Layers size={15} />
            )}
            {n}
          </button>
        ))}
      </>
    )
  }
  if (k === 'action') content = <Playback p={p} exit={exit} />
  if (k === 'dups') content = <Duplicates {...p} />
  if (k === 'help')
    content = (
      <>
        <p>
          拖放文件导入，拖到左侧文件夹即可归类。按住 {window.hub.platform === 'darwin' ? 'Option' : 'Alt'}{' '}
          拖动单个素材可将原件拖到外部应用。右键可访问更多操作。
        </p>
        {[
          ['预览或退出', 'Enter / Space / Esc'],
          ['连续多选、逐项多选', 'Shift / ⌘ 或 Ctrl'],
          ['添加到文件夹、执行动作', 'F / G'],
          ['切换候选、比较图片', 'Shift + B / Shift + C'],
          ['评分、清除评分', '1–5 / 0'],
          ['界面侧栏、重命名', 'Tab / F2'],
          ['全屏简报、图片标注', 'F5 / 预览中 C'],
          ['导入、搜索、跳转', '⌘ 或 Ctrl + I / F / J'],
          ['导出、撤销整理', '⌘ 或 Ctrl + E / Z'],
          ['复制图片、粘贴到库', '⌘ 或 Ctrl + C / V']
        ].map(([n, t]) => (
          <Row key={n} label={n}>
            <kbd>{t}</kbd>
          </Row>
        ))}
        <p className="hint">PICHUB　{version}　·　使用资源库管理进行独立备份。</p>
      </>
    )
  return (
    <div
      className="modal-shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !wait) close()
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        aria-busy={wait}
        className={'dialog dialog-' + k}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || wait) {
            e.stopPropagation()
            return
          }
          if (
            e.key === 'Enter' &&
            ok &&
            e.target.tagName === 'INPUT' &&
            !['checkbox', 'range', 'color'].includes(e.target.type)
          ) {
            e.preventDefault()
            exit(ok)
          }
        }}
      >
        <header>
          <h3>{title}</h3>
          <button title="关闭" disabled={wait} onClick={close}>
            <X size={17} />
          </button>
        </header>
        <div className="dialog-body">{content}</div>
        {ok && (
          <footer>
            {other}
            <div className="spacer" />
            <button className="plain" disabled={wait} onClick={close}>
              取消
            </button>
            <button
              className={'primary' + (danger ? ' destructive' : '')}
              disabled={wait}
              onClick={() => exit(ok)}
            >
              {wait ? '处理中…' : okText}
            </button>
          </footer>
        )}
      </div>
    </div>
  )
}
