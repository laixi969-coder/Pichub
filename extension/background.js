'use strict'
if (typeof importScripts === 'function') importScripts('transfer.js')
const api = globalThis.browser || chrome

api.runtime.onInstalled.addListener(async () => {
  await api.contextMenus.removeAll()
  api.contextMenus.create({ id: 'pick', contexts: ['image'], title: '收藏这张图片到 PICHUB…' })
  api.contextMenus.create({ id: 'mark', contexts: ['page', 'link'], title: '收藏网址到 PICHUB…' })
  api.contextMenus.create({ id: 'batch', contexts: ['page', 'image'], title: '批量采集页面图片…' })
})

api.contextMenus.onClicked.addListener(async (info, tab) => {
  // The user confirms the destination and tags before any data is sent.
  const url = info.menuItemId === 'mark' ? info.linkUrl || info.pageUrl : info.srcUrl || info.pageUrl
  if (!url || url.length > 5000000) return
  await api.storage.session.set({
    intent: { action: info.menuItemId, tabId: tab.id, url, pageUrl: tab.url || info.pageUrl, time: Date.now() }
  })
  await api.action.setBadgeText({ text: '1', tabId: tab.id })
  try {
    await api.action.openPopup()
  } catch {
    /* manual opening on older browsers */
  }
})

if (api.storage.local.setAccessLevel) {
  api.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {})
}

api.tabs.onRemoved.addListener((tabId) => api.storage.session.remove('quick-' + tabId))

async function quickCapture(message, sender) {
  const key = 'quick-' + sender.tab.id
  const session = (await api.storage.session.get(key))[key]
  if (!session || session.id !== message.id) return { expired: true }
  if (message.type === 'pichub-quick-stop') {
    await api.storage.session.remove(key)
    return { ok: true }
  }
  if (
    !sender.tab.active ||
    sender.url !== session.fields.url ||
    (session.documentId && sender.documentId !== session.documentId)
  )
    return { expired: true }
  const img = message.img
  if (
    typeof img?.url !== 'string' ||
    img.url.length > (limit * 4) / 3 + 32 ||
    !/^(https?:\/\/|data:image\/(png|jpeg|webp|gif|avif);base64,)/i.test(img.url)
  ) {
    return { error: '原图格式不支持，请改用截图。' }
  }
  if (/^https?:/i.test(img.url)) {
    const url = new URL(img.url)
    if (url.username || url.password) return { error: '原图需要登录，请改用截图。' }
    if (url.origin !== new URL(sender.url).origin) {
      const origins = [url.protocol + '//' + url.hostname + '/*']
      if (url.hostname === '127.0.0.1' || !(await api.permissions.contains({ origins }))) {
        return { error: '请在采集面板中选中该站图片并授权，或改用截图。' }
      }
    }
  }
  const { token } = await api.storage.local.get('token')
  if (!token) return { expired: true }
  const dataUrl = await imageData(img.url)
  const current = await desktop(token, 'library')
  if (!isDestination(current, session.key, session.anchor, session.fields, session.path)) {
    return { error: '保存目标已变化，请重新启用快速采集。' }
  }
  if ((await api.storage.session.get(key))[key]?.id !== session.id) return { expired: true }
  try {
    const result = await desktop(token, 'capture', {
      ...session.fields,
      dataUrl,
      name: filename(img, sender.tab.title)
    })
    if (result.skipped) return { skipped: true }
  } catch (error) {
    if (error.status === 409) return { error: '保存目标已变化，请重新启用快速采集。' }
    throw error
  }
  await choices(current, session.fields).catch(() => {})
  return { ok: true }
}

api.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    sender.id !== api.runtime.id ||
    sender.frameId !== 0 ||
    !sender.tab ||
    !['pichub-quick-save', 'pichub-quick-stop'].includes(message?.type)
  )
    return
  quickCapture(message, sender)
    .then(reply)
    .catch(() => reply({ error: '收藏失败。请检查连接，在面板授权图片域名或改用截图。' }))
  return true
})
