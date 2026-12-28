'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const hex = (s, n) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/i.test(s)
function checkOptions(v) {
  if (!record(v)) throw Error('设置格式无效')
  if (Object.hasOwn(v, 'theme') && !['system', 'dark', 'light'].includes(v.theme)) throw Error('未知的外观设置')
  if (Object.hasOwn(v, 'dup') && !['reuse', 'skip', 'copy'].includes(v.dup)) throw Error('未知的重复文件策略')
  for (const k of ['bridge', 'hotkey', 'renew'])
    if (Object.hasOwn(v, k) && typeof v[k] !== 'boolean') throw Error('开关值无效')
}
// Missing settings mean first run. An unreadable or truncated existing profile must never become a new profile.
function loadSettings(filename, defaults) {
  let text
  try {
    text = fs.readFileSync(filename, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return { ...defaults }
    throw Error('无法读取设置，请检查文件权限。未覆盖 ' + filename)
  }
  try {
    const raw = JSON.parse(text)
    if (!record(raw) || !['token', 'recent', 'root'].every((k) => Object.hasOwn(raw, k))) throw Error()
    if (raw.hotkey === '') raw.hotkey = false
    checkOptions(raw)
    const data = { ...defaults, ...raw }
    if (
      !hex(data.token, 64) ||
      !Array.isArray(data.recent) ||
      !data.recent.every((p) => typeof p === 'string' && path.isAbsolute(p))
    )
      throw Error()
    if (typeof data.root !== 'string' || (data.root && !path.isAbsolute(data.root))) throw Error()
    if (data.pass !== undefined && data.pass !== null && !(hex(data.pass.salt, 32) && hex(data.pass.hash, 64)))
      throw Error()
    for (const k of ['libraryIds', 'watchers', 'catalogs'])
      if (data[k] !== undefined && !record(data[k])) throw Error()
    return data
  } catch {
    throw Error(
      '设置文件损坏，请先从备份恢复该文件。为保留原有锁定设置，已停止打开资源库。文件未被覆盖 ' + filename
    )
  }
}
function saveSettings(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true })
  const tmp = filename + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true })
    fs.renameSync(tmp, filename)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
module.exports = { loadSettings, saveSettings, checkOptions }
