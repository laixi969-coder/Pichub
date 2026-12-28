import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Blocks, Check, ChevronDown, FileText, Folder, FolderPlus, Globe, Search, Tag, X } from 'lucide-react'
import { Mini } from './Grid'
import { applyPlan, folded, groupItems, planGroups, selectedItems, templates } from './organize.js'
import './organize.css'

const modes = {
  type: ['素材类型', Blocks, '按图片、视频、文档等类型分组。'],
  domain: ['来源网站', Globe, '按来源域名分组，自动合并带 www 和不带 www 的地址。'],
  tag: ['相同标签', Tag, '每项只计入最常见的共同标签，次数相同时取原顺序靠前的标签。'],
  prefix: ['文件名前缀', FileText, '提取重复的开头，如「海报-01」和「海报02」都会归入「海报」。']
}

function CheckGroup({ label, count, total, onChange }) {
  const ref = useRef(null)
  useEffect(() => {
    ref.current.indeterminate = count > 0 && count < total
  }, [count, total])
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={total > 0 && count === total}
      disabled={!total}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

function Target({ group, names, change }) {
  const { choice, folder, error } = group
  const auto = folder?.autoTags || []
  return (
    <div className="org-target">
      <div className="org-line">
        <span className="org-destination">{folder ? <Folder size={15} /> : <FolderPlus size={15} />}归入</span>
        <select
          aria-label="目标文件夹"
          value={choice.folderId}
          onChange={(e) => change({ ...choice, folderId: e.target.value })}
        >
          <option value="">新建顶级文件夹</option>
          {[...names].map(([id, path]) => (
            <option value={id} key={id}>
              {path}
            </option>
          ))}
        </select>
        {!choice.folderId && (
          <input
            aria-label="新文件夹名称"
            placeholder="输入名称"
            value={choice.name}
            aria-invalid={!!error}
            onChange={(e) => change({ ...choice, name: e.target.value })}
          />
        )}
      </div>
      {error ? (
        <p className="org-error">{error}</p>
      ) : (
        <p className="org-ellipsis" title={auto.join('、')}>
          {folder
            ? choice.folderId
              ? '使用已有文件夹'
              : '同名文件夹已存在，将归入「' + folder.name + '」'
            : '确认后新建「' + group.destination + '」，同名目标只创建一次'}
          {auto.length > 0 && ' · 自动添加标签 ' + auto.join('、')}
        </p>
      )}
    </div>
  )
}

function Samples({ group, selection, toggle, url }) {
  const [limit, more] = useState(48)
  return (
    <div className="org-samples">
      <div className="org-grid">
        {group.items.slice(0, limit).map((item) => {
          const selected = selection.get(item.id) ?? group.known
          const already = group.folder && item.folders.includes(group.folder.id)
          const title = item.name + (item.ext ? '.' + item.ext : '')
          return (
            <button
              key={item.id}
              className="org-card"
              aria-label={title}
              aria-pressed={selected}
              title={title + (already ? ' · 已在目标文件夹' : '')}
              onClick={() => toggle([item], !selected)}
            >
              <div className="org-image">
                <Mini item={item} url={url} />
                <span className="org-tick">{selected && <Check size={12} strokeWidth={3} />}</span>
                {already && <span className="org-existing">已归入</span>}
              </div>
              <span className="org-ellipsis">{item.name}</span>
            </button>
          )
        })}
      </div>
      {limit < group.items.length && (
        <button className="org-more" onClick={() => more(limit + 48)}>
          显示更多素材 · 还有 {group.items.length - limit} 项 <ChevronDown size={14} />
        </button>
      )}
    </div>
  )
}

export default function Organize({ d, items, s, names, url, call, multi, close }) {
  const [mode, setMode] = useState('type')
  const [choices, setChoices] = useState(new Map())
  const [selection, setSelection] = useState(new Map())
  const [active, activate] = useState('')
  const [query, search] = useState('')
  const [limit, setLimit] = useState(90)
  const [template, preset] = useState('type')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [firstLibrary] = useState(() => !s.folders.length)
  const working = useRef(false)
  const panel = useRef(null)
  const source = useMemo(() => selectedItems(items, d.ids), [items, d.ids])
  const groups = useMemo(() => groupItems(source, mode), [source, mode])
  const plan = useMemo(
    () => planGroups(groups, s.folders, choices, selection, template),
    [groups, s.folders, choices, selection, template]
  )
  const visible = plan.groups.filter((g) => folded(g.label).includes(folded(query)))
  const current = visible.find((g) => g.key === active) || visible[0]
  const visibleItems = visible.reduce((a, g) => a + g.items.length, 0)
  const visibleChecked = visible.reduce((a, g) => a + g.included, 0)
  const hidden = plan.checked - visibleChecked
  const resetFilter = (v) => {
    search(v)
    setLimit(90)
  }
  const toggle = (rows, yes) =>
    setSelection((prev) => {
      const next = new Map(prev)
      for (const item of rows) next.set(item.id, yes)
      return next
    })
  const change = (value) => setChoices((prev) => new Map(prev).set(current.key, value))
  const chooseMode = (key) => {
    setMode(key)
    activate('')
    resetFilter('')
    setFailure('')
  }
  const cancel = () => {
    if (!working.current) close()
  }
  useEffect(() => {
    panel.current.focus()
  }, [])
  const handleKey = (e) => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    if (e.key === 'Tab') {
      const fields = panel.current.querySelectorAll('button:enabled,input:enabled,select:enabled')
      const first = fields[0],
        last = fields[fields.length - 1]
      if (!first) {
        e.preventDefault()
        return
      }
      if (e.shiftKey && (e.target === first || e.target === panel.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && e.target === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  async function submit() {
    if (working.current || plan.invalid || !plan.changes.length) return
    working.current = true
    setFailure('')
    setBusy(true)
    try {
      await applyPlan(plan, call, multi)
      close()
    } catch (e) {
      setFailure(String(e?.message || e).replace(/^.*Error: /, '') + '。尚未归类，已创建的空文件夹会保留。')
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  return (
    <div
      className="modal-shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancel()
      }}
    >
      <section
        className="dialog dialog-organize"
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label="整理建议"
        aria-busy={busy}
        aria-modal="true"
        onKeyDown={handleKey}
      >
        <header>
          <div className="org-line">
            <h3>整理建议</h3>
            <span>{source.length} 项素材</span>
          </div>
          <button aria-label="关闭整理建议" disabled={busy} onClick={cancel}>
            <X size={18} />
          </button>
        </header>
        <div className="org-controls" inert={busy}>
          <div className="org-line">
            <div className="org-tabs" role="group" aria-label="分组方式">
              {Object.entries(modes).map(([key, [label, Icon]]) => (
                <button key={key} aria-pressed={key === mode} onClick={() => chooseMode(key)}>
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </div>
            {mode === 'type' && firstLibrary && (
              <label className="org-template">
                命名模板
                <select aria-label="命名模板" value={template} onChange={(e) => preset(e.target.value)}>
                  {Object.entries(templates).map(([id, t]) => (
                    <option key={id} value={id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <p>
            {modes[mode][2]}
            {mode !== 'type' && ' 无匹配的素材默认不选。'}
          </p>
        </div>
        <div className="org-panes" inert={busy}>
          <aside>
            <div className="org-filter">
              <Search size={14} />
              <input
                aria-label="筛选分组"
                placeholder="筛选分组"
                value={query}
                onChange={(e) => resetFilter(e.target.value)}
              />
              {query && (
                <button aria-label="清空筛选" onClick={() => resetFilter('')}>
                  <X size={14} />
                </button>
              )}
            </div>
            <label className="org-all">
              <CheckGroup
                label="全选可见组"
                total={visibleItems}
                count={visibleChecked}
                onChange={(yes) =>
                  toggle(
                    visible.flatMap((g) => g.items),
                    yes
                  )
                }
              />
              {query ? '当前结果' : '全部分组'}
              <span>{visible.length} 组</span>
            </label>
            <div className="org-groups" key={mode + query}>
              {visible.slice(0, limit).map((g) => (
                <div className={'org-group' + (current?.key === g.key ? ' current' : '')} key={g.key}>
                  <CheckGroup
                    label={'选择分组 ' + g.label}
                    count={g.included}
                    total={g.items.length}
                    onChange={(yes) => toggle(g.items, yes)}
                  />
                  <button aria-current={g.key === current?.key} title={g.label} onClick={() => activate(g.key)}>
                    <span className="org-mini">
                      <Mini item={g.items[0]} key={g.items[0].id} url={url} />
                    </span>
                    <span className="org-labels">
                      <strong className="org-ellipsis">{g.label}</strong>
                      <span className={'org-ellipsis' + (g.error ? ' org-error' : '')}>
                        {g.error ? '检查目标' : g.folder ? names.get(g.folder.id) : '新建 · ' + g.destination}
                      </span>
                    </span>
                    <small>
                      {g.included}/{g.items.length}
                    </small>
                  </button>
                </div>
              ))}
              {visible.length > limit && (
                <button className="org-more" onClick={() => setLimit(limit + 90)}>
                  显示更多分组
                  <ChevronDown size={14} />
                </button>
              )}
            </div>
          </aside>
          {current ? (
            <div className="org-detail">
              <div className="org-line org-title">
                <strong className="org-ellipsis" title={current.label}>
                  {current.label}
                </strong>
                <span>
                  已选 {current.included} / {current.items.length}
                </span>
                <button onClick={() => toggle(current.items, current.included !== current.items.length)}>
                  {current.included === current.items.length ? '取消全组' : '选择全组'}
                </button>
              </div>
              <Target group={current} names={names} change={change} />
              <Samples key={current.key} group={current} selection={selection} toggle={toggle} url={url} />
            </div>
          ) : (
            <div className="org-empty">
              <Folder size={30} strokeWidth={1.4} />
              {source.length ? '没有匹配的分组' : '暂无可整理的素材'}
              {query && (
                <button className="plain" onClick={() => resetFilter('')}>
                  查看所有分组
                </button>
              )}
            </div>
          )}
        </div>
        <footer>
          <div className="org-summary" aria-live="polite">
            {failure ? (
              <span role="alert" className="org-error">
                {failure}
              </span>
            ) : plan.invalid ? (
              <button
                className="org-error"
                onClick={() => {
                  resetFilter('')
                  activate(plan.groups.find((g) => g.error && g.included).key)
                }}
              >
                {plan.invalid} 项的分类目标无效，点击检查
              </button>
            ) : (
              <strong>
                {plan.changes.length
                  ? '归类 ' +
                    plan.changes.length +
                    ' 项至 ' +
                    plan.targets +
                    ' 个文件夹 · 新建 ' +
                    plan.create.size +
                    ' 个'
                  : plan.already
                    ? '所选素材已全部归入目标文件夹'
                    : '请勾选要整理的素材'}
                {!!plan.already && !!plan.changes.length && ' · 跳过已归入的 ' + plan.already + ' 项'}
              </strong>
            )}
            {hidden > 0 ? (
              <button onClick={() => resetFilter('')}>
                另有 {hidden} 项勾选被筛选隐藏，仍计入总数 · 查看全部
              </button>
            ) : (
              <p>
                保留原分类和标签。{plan.create.size > 0 ? '撤销时会保留新建的文件夹。' : '确认前不会修改素材。'}
              </p>
            )}
          </div>
          <button className="plain" disabled={busy} onClick={cancel}>
            取消
          </button>
          <button
            className="primary"
            disabled={busy || !!plan.invalid || !plan.changes.length}
            onClick={submit}
          >
            {busy
              ? '正在归类…'
              : '确认归类' + (plan.changes.length && !plan.invalid ? ' ' + plan.changes.length + ' 项' : '')}
          </button>
        </footer>
      </section>
    </div>
  )
}
