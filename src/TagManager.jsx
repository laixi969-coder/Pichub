import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  Tags,
  Tag,
  Folder,
  FolderOpen,
  Search,
  Plus,
  X,
  ChevronRight,
  Pencil,
  Trash2,
  FolderPlus,
  ChevronLeft,
  Layers
} from 'lucide-react'
import './ph-tag-manager.css'

const unique = (xs) => [...new Set(xs)]
const split = (v) =>
  unique(
    v
      .split(/[,，;；\n]/)
      .map((t) => t.trim())
      .filter(Boolean)
  )
const pageSize = 100

// Tags are strings on assets. Group membership and unused labels are library-level preferences.
export default function TagManager({ items = [], prefs = {}, setPrefs, multi, onTag, onClose, toast }) {
  const groups = prefs.tagGroups || [],
    manual = prefs.customTags || []
  const [scope, setScope] = useState('*'),
    [query, setQuery] = useState(''),
    [sort, setSort] = useState('count')
  const [picked, setPicked] = useState(new Set()),
    [modal, setModal] = useState(null)
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const list = useRef(null),
    head = useRef(null)
  const search = useRef(null)
  const selectedGroup = groups.find((g) => g.id === scope)
  const summary = useMemo(() => {
    const entries = new Map()
    function add(name) {
      if (!entries.has(name)) entries.set(name, { name, groups: [], count: 0 })
      return entries.get(name)
    }
    for (const x of items) for (const name of new Set(x.tags || [])) add(name).count++
    for (const name of manual) add(name)
    for (const g of groups) for (const name of new Set(g.tags)) add(name).groups.push(g)
    return [...entries.values()]
  }, [items, prefs.tagGroups, prefs.customTags])
  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return summary
      .filter(
        (t) =>
          (scope === '*' || (scope === '-' ? !t.groups.length : t.groups.some((g) => g.id === scope))) &&
          t.name.toLocaleLowerCase().includes(q)
      )
      .sort(
        (a, b) =>
          (sort === 'count' ? b.count - a.count : 0) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      )
  }, [summary, scope, query, sort])
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const subset = visible.slice(page * pageSize, (page + 1) * pageSize)
  const all = visible.length > 0 && visible.every((x) => picked.has(x.name))
  useEffect(() => {
    if (head.current) head.current.indeterminate = picked.size > 0 && !all
  }, [all, picked])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [page, scope, query, sort])
  useEffect(() => {
    if (page >= pages) setPage(pages - 1)
  }, [page, pages])
  useEffect(() => {
    function key(e) {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (busy) return
        if (modal) setModal(null)
        else if (picked.size) setPicked(new Set())
        else if (query) setQuery('')
        else onClose()
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && !modal) {
        e.preventDefault()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  function switchScope(id) {
    setScope(id)
    setPicked(new Set())
    setQuery('')
    setPage(0)
  }
  function select(name) {
    const next = new Set(picked)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    setPicked(next)
  }
  function show(op, values = {}) {
    setError('')
    setModal({ op, value: '', names: [...picked], ...values })
  }
  async function submit(e) {
    e.preventDefault()
    if (busy || !modal) return
    const { op, names, value, gid } = modal
    const text = value.trim()
    const removed = new Set(names)
    setError('')
    setBusy(true)
    try {
      if (op === 'group' || op === 'renameGroup') {
        if (!text || groups.some((g) => g.name === text && g.id !== gid)) throw Error('请输入不重复的群组名')
        const id = gid || crypto.randomUUID()
        const next = gid
          ? groups.map((g) => (g.id === gid ? { ...g, name: text } : g))
          : [...groups, { id, name: text, tags: names }]
        await setPrefs({ tagGroups: next })
        switchScope(id)
      } else if (op === 'deleteGroup') {
        await setPrefs({ tagGroups: groups.filter((g) => g.id !== gid) })
        switchScope('*')
      } else if (op === 'tags') {
        const values = split(text)
        if (!values.length) throw Error('请输入至少一个标签')
        const update = { customTags: unique([...manual, ...values]) }
        if (selectedGroup)
          update.tagGroups = groups.map((g) =>
            g.id === scope ? { ...g, tags: unique([...g.tags, ...values]) } : g
          )
        await setPrefs(update)
        switchScope(scope)
      } else if (op === 'assign' || op === 'unassign') {
        const target = op === 'assign' ? text : scope
        if (!groups.some((g) => g.id === target)) throw Error('请选择目标群组')
        const next = groups.map((g) =>
          g.id !== target
            ? g
            : {
                ...g,
                tags: op === 'assign' ? unique([...g.tags, ...names]) : g.tags.filter((t) => !removed.has(t))
              }
        )
        await setPrefs({ tagGroups: next })
      } else {
        const replace = op !== 'delete'
        if (replace && (!text || split(text).length !== 1 || split(text)[0] !== text))
          throw Error('请输入单个标签名')
        if (op === 'rename' && summary.some((t) => t.name === text && text !== names[0]))
          throw Error('同名标签已存在，请使用合并')
        const change = (tags) => unique(tags.flatMap((t) => (!removed.has(t) ? [t] : replace ? [text] : [])))
        const updates = items
          .filter((i) => i.tags?.some((t) => removed.has(t)))
          .map((i) => [i.id, { tags: change(i.tags) }])
        const next = groups.map((g) => ({ ...g, tags: change(g.tags) }))
        const custom = change(manual)
        // Update selected assets together so a failed write never partially retags a batch.
        if (updates.length) await multi(updates)
        await setPrefs({ tagGroups: next, customTags: custom })
        setQuery('')
      }
      setModal(null)
      setPicked(new Set())
    } catch (err) {
      setError(err.message || '操作未完成，请重试')
    } finally {
      setBusy(false)
    }
  }
  function sidebar(id, title, count, Icon) {
    return (
      <button
        type="button"
        key={id}
        className={'pht-entry' + (scope === id ? ' selected' : '')}
        onClick={() => switchScope(id)}
      >
        <Icon size={15} />
        <span title={title}>{title}</span>
        <small>{count}</small>
      </button>
    )
  }
  const op = modal?.op
  const titles = {
    tags: '批量创建标签',
    group: '新建标签群组',
    renameGroup: '重命名群组',
    deleteGroup: '删除群组',
    assign: '添加到群组',
    unassign: '从群组移除',
    rename: '重命名标签',
    delete: '删除标签',
    merge: '合并标签'
  }
  const confirm = op === 'delete' || op === 'deleteGroup' || op === 'unassign'
  const affected =
    modal && ['rename', 'delete', 'merge'].includes(op)
      ? items.filter((i) => i.tags?.some((t) => modal.names.includes(t))).length
      : null
  return (
    <div
      className="pht-shade"
      role="dialog"
      aria-label="标签管理"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !modal && !busy) onClose()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <section className="pht-window">
        <div className="pht-title">
          <Tags size={17} />
          <strong>标签管理</strong>
          <span>
            {summary.length} 个标签，{groups.length} 个群组
          </span>
          <button title="关闭" aria-label="关闭标签管理" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        <div className="pht-body">
          <div className="pht-side">
            {sidebar('*', '全部标签', summary.length, Tags)}
            {sidebar('-', '未分组', summary.filter((x) => !x.groups.length).length, Layers)}
            <div className="pht-group-title">
              标签群组
              <button title="新建标签群组" onClick={() => show('group')}>
                <Plus size={15} />
              </button>
            </div>
            {groups.map((g) => sidebar(g.id, g.name, g.tags.length, scope === g.id ? FolderOpen : Folder))}
            {!groups.length && (
              <button className="pht-create" onClick={() => show('group')}>
                <FolderPlus size={15} />
                新建群组
              </button>
            )}
          </div>
          <div className="pht-content">
            <div className="pht-filter">
              <label>
                <Search size={14} />
                <input
                  ref={search}
                  value={query}
                  aria-label="筛选标签"
                  placeholder="筛选标签"
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPage(0)
                    setPicked(new Set())
                  }}
                />
              </label>
              <select aria-label="标签排序" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="count">按使用次数</option>
                <option value="name">按名称</option>
              </select>
              <button className="pht-primary" onClick={() => show('tags')}>
                <Plus size={15} />
                新建标签
              </button>
            </div>
            {selectedGroup && (
              <div className="pht-group-row">
                <Folder size={15} />
                <strong>{selectedGroup.name}</strong>
                <button
                  title="重命名群组"
                  onClick={() => show('renameGroup', { gid: scope, value: selectedGroup.name })}
                >
                  <Pencil size={14} />
                </button>
                <button title="删除群组" onClick={() => show('deleteGroup', { gid: scope })}>
                  <Trash2 size={14} />
                </button>
              </div>
            )}
            <div className="pht-head">
              <input
                ref={head}
                type="checkbox"
                aria-label="选择全部筛选结果"
                checked={all}
                onChange={() => setPicked(all ? new Set() : new Set(visible.map((t) => t.name)))}
              />
              <span>标签名</span>
              <span>所属群组</span>
              <span>素材数</span>
              <span />
            </div>
            <div className="pht-rows" ref={list}>
              {subset.map((t) => {
                const labels = t.groups.map((g) => g.name).join('、')
                return (
                  <div
                    key={t.name}
                    className={'pht-row' + (picked.has(t.name) ? ' selected' : '')}
                    onClick={() => select(t.name)}
                  >
                    <input
                      aria-label={'选择标签 ' + t.name}
                      type="checkbox"
                      checked={picked.has(t.name)}
                      onChange={() => select(t.name)}
                      onClick={(e) => e.stopPropagation()}
                    />
                    <div title={t.name}>
                      <Tag size={13} />
                      <span>{t.name}</span>
                    </div>
                    <span title={labels}>{labels || '—'}</span>
                    <span>{t.count}</span>
                    <button
                      title={'查看素材 ' + t.name}
                      onClick={(e) => {
                        e.stopPropagation()
                        onTag(t.name)
                      }}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )
              })}
              {!visible.length && (
                <div className="pht-empty">
                  <Tags size={30} strokeWidth={1.25} />
                  <strong>{query ? '没有匹配的标签' : selectedGroup ? '群组内还没有标签' : '暂无标签'}</strong>
                  {!query && selectedGroup && (
                    <button onClick={() => switchScope('*')}>从全部标签中选择</button>
                  )}
                </div>
              )}
            </div>
            <div className="pht-actions">
              <span>{picked.size ? '已选 ' + picked.size + ' 项' : '共 ' + visible.length + ' 项'}</span>
              {picked.size > 0 && (
                <>
                  {picked.size === 1 && (
                    <button onClick={() => show('rename', { value: [...picked][0] })}>改名</button>
                  )}
                  {picked.size > 1 && (
                    <button onClick={() => show('merge', { value: [...picked][0] })}>合并</button>
                  )}
                  {groups.length > 0 ? (
                    <button onClick={() => show('assign', { value: groups[0].id })}>添加到群组</button>
                  ) : (
                    <button onClick={() => show('group')}>新建群组</button>
                  )}
                  {selectedGroup && <button onClick={() => show('unassign')}>移出群组</button>}
                  <button className="pht-danger" onClick={() => show('delete')}>
                    删除
                  </button>
                </>
              )}
              {pages > 1 && (
                <div>
                  <button disabled={!page} onClick={() => setPage(page - 1)}>
                    <ChevronLeft size={14} />
                  </button>
                  {page + 1}/{pages}
                  <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {modal && (
          <div className="pht-scrim">
            <form className="pht-form" onSubmit={submit}>
              <strong>{titles[op]}</strong>
              {op === 'group' && modal.names.length > 0 && (
                <p>已选的 {modal.names.length} 个标签会一起加入新群组。</p>
              )}
              {op === 'deleteGroup' && <p>删除「{selectedGroup?.name}」后，标签和已标记的素材都会保留。</p>}
              {op === 'unassign' && (
                <p>
                  从「{selectedGroup?.name}」移除 {modal.names.length} 个标签，不影响素材上的标签。
                </p>
              )}
              {affected !== null && (
                <p>
                  {op === 'delete'
                    ? '从素材与群组中移除标签，保留素材文件。'
                    : op === 'merge'
                      ? '选中标签将替换成以下名称，重复标签会合并。'
                      : '所有使用该标签的素材将同步更新。'}
                  涉及 {affected} 项素材。
                </p>
              )}
              {op === 'tags' && (
                <p>
                  多个标签可用逗号或换行分隔。
                  {selectedGroup ? '新建标签将加入「' + selectedGroup.name + '」。' : ''}
                </p>
              )}
              {op === 'assign' ? (
                <select
                  autoFocus
                  value={modal.value}
                  aria-label="目标群组"
                  onChange={(e) => setModal({ ...modal, value: e.target.value })}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              ) : op === 'tags' ? (
                <textarea
                  autoFocus
                  aria-label="新建标签"
                  rows={4}
                  value={modal.value}
                  placeholder="输入标签名称"
                  onChange={(e) => setModal({ ...modal, value: e.target.value })}
                />
              ) : (
                !confirm && (
                  <input
                    autoFocus
                    aria-label={titles[op]}
                    placeholder="输入名称"
                    value={modal.value}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setModal({ ...modal, value: e.target.value })}
                  />
                )
              )}
              {error && <p className="pht-danger">{error}</p>}
              <div>
                <button type="button" disabled={busy} onClick={() => setModal(null)}>
                  取消
                </button>
                <button
                  type="submit"
                  className={confirm ? 'pht-remove' : 'pht-primary'}
                  disabled={busy || (!confirm && !modal.value.trim())}
                >
                  {busy ? '处理中…' : confirm ? '确认' + (op === 'unassign' ? '移除' : '删除') : '确定'}
                </button>
              </div>
            </form>
          </div>
        )}
      </section>
    </div>
  )
}
