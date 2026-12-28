const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { loadSettings, saveSettings } = require('../main/settings.cjs')
const defaults = {
  token: 'a'.repeat(64),
  recent: [],
  root: '',
  dup: 'reuse',
  theme: 'light',
  bridge: false,
  hotkey: false
}
function sample(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-settings-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  return path.join(base, 'config.json')
}
test('损坏配置和残缺配置不当作首次启动，也不覆盖原件', (t) => {
  const f = sample(t)
  assert.deepEqual(loadSettings(f, defaults), defaults)
  for (const text of [
    '{',
    '{}',
    '[]',
    JSON.stringify({ ...defaults, token: undefined }),
    JSON.stringify({ ...defaults, pass: {} }),
    JSON.stringify({ ...defaults, bridge: 'true' })
  ]) {
    fs.writeFileSync(f, text)
    assert.throws(() => loadSettings(f, defaults), /设置文件损坏/)
    assert.equal(fs.readFileSync(f, 'utf8'), text)
  }
})
test('兼容 1.0 空快捷键并保留密码及库位置，写入后只保留目标文件', (t) => {
  const f = sample(t),
    root = path.dirname(f)
  const legacy = {
    ...defaults,
    hotkey: '',
    pass: { salt: '0'.repeat(32), hash: 'a'.repeat(64) },
    root,
    recent: [root]
  }
  fs.writeFileSync(f, JSON.stringify(legacy))
  const profile = loadSettings(f, defaults)
  assert.deepEqual(profile, { ...legacy, hotkey: false })
  saveSettings(f, profile)
  assert.deepEqual(loadSettings(f, defaults), profile)
  assert.deepEqual(fs.readdirSync(root), ['config.json'])
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o077, 0)
})
