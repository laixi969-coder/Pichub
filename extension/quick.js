'use strict'

// Executed once in the main frame's isolated world, after an explicit click in the popup.
// No access to pairing, folder IDs, notes or tag values is needed here.
function enableQuick(id, url, target) {
  if (top !== window || url !== location.href || !/^https?:$/.test(location.protocol)) return false
  const api = globalThis.browser || chrome
  globalThis.__pichubQuick?.close()
  const host = document.createElement('div')
  host.dataset.pichubQuick = ''
  const root = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = [
    ':host{all:initial!important;display:block!important;position:fixed!important;bottom:18px!important;right:18px!important;z-index:2147483647!important;width:min(276px,calc(100vw - 36px))!important;pointer-events:auto!important}',
    'section{position:relative;background:#292745;color:#fff;border:2px solid #887cec;border-radius:14px;box-shadow:0 6px 28px #14112c44;padding:12px 14px;font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
    'section.drag{border-style:dashed;background:#5647c7}',
    'b{font-weight:650;letter-spacing:.4px}',
    'div{color:#cdc7ff;margin:4px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;direction:rtl;text-align:left;unicode-bidi:plaintext}',
    'button{position:absolute;top:5px;right:5px;border:0;border-radius:7px;background:none;width:28px;height:28px;font:20px/1 sans-serif;color:#fff;cursor:pointer}',
    'button:hover,button:focus-visible{background:#ffffff22}'
  ].join('')
  const box = document.createElement('section')
  const title = document.createElement('b')
  title.textContent = 'PICHUB  ·  快速采集'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = '×'
  button.title = '停止本页快速采集'
  button.setAttribute('aria-label', button.title)
  const destination = document.createElement('div')
  destination.title = destination.textContent = target
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  status.textContent = 'Alt / Option 点击图片，或拖到这里'
  box.append(title, button, destination, status)
  root.append(style, box)
  document.documentElement.append(host)
  const controller = new AbortController()
  const listen = (name, fn) => window.addEventListener(name, fn, { signal: controller.signal, capture: true })
  let dragged,
    count = 0,
    queue = Promise.resolve(),
    restoreTimer
  const timer = setInterval(checkPage, 400)
  function close() {
    if (controller.signal.aborted) return
    controller.abort()
    clearInterval(timer)
    clearTimeout(restoreTimer)
    host.remove()
    delete globalThis.__pichubQuick
    try {
      api.runtime.sendMessage({ type: 'pichub-quick-stop', id }).catch(() => {})
    } catch {
      /* Extension was unloaded. */
    }
  }
  function checkPage() {
    if (!host.isConnected || location.href !== url) close()
    return !controller.signal.aborted
  }
  function source(event) {
    if (!event.isTrusted || !checkPage() || document.hidden || !host.getClientRects().length) return
    const image = event.composedPath().find((node) => node instanceof HTMLImageElement)
    if (image?.naturalWidth && image.complete)
      return { url: image.currentSrc || image.src, title: image.alt.slice(0, 100) }
  }
  function collect(img) {
    if (
      img.url.length > 16777250 ||
      !/^(https?:\/\/|data:image\/(png|jpeg|webp|gif|avif);base64,)/i.test(img.url)
    ) {
      status.textContent = '原图过大或格式不支持，请改用截图。'
      return
    }
    queue = queue
      .then(async () => {
        if (!checkPage()) return
        status.textContent = '正在收藏…'
        const result = await api.runtime.sendMessage({ type: 'pichub-quick-save', id, img })
        if (result?.expired) return close()
        if (result?.skipped) {
          status.textContent = '已按桌面端设置跳过重复素材。'
          return
        }
        status.textContent = result?.ok
          ? '已收藏 ' + ++count + ' 张 · 可继续点选或拖入'
          : result?.error || '请重新打开采集面板。'
      })
      .catch(() => {
        status.textContent = '连接已断开，请重新打开采集面板。'
      })
  }
  button.onclick = (event) => {
    if (event.isTrusted) close()
  }
  listen('click', (event) => {
    if (!event.altKey || event.button !== 0) return
    const img = source(event)
    if (!img) return
    event.preventDefault()
    event.stopImmediatePropagation()
    collect(img)
  })
  listen('dragstart', (event) => {
    dragged = source(event)
    box.classList.toggle('drag', !!dragged)
  })
  function reset() {
    dragged = null
    box.classList.remove('drag')
  }
  listen('dragend', reset)
  for (const name of ['dragover', 'drop'])
    listen(name, (event) => {
      if (
        !dragged ||
        !event.isTrusted ||
        !event.composedPath().includes(host) ||
        !checkPage() ||
        document.hidden
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (name === 'dragover') event.dataTransfer.dropEffect = 'copy'
      else {
        collect(dragged)
        reset()
      }
    })
  listen('pagehide', close)
  listen('popstate', checkPage)
  listen('hashchange', checkPage)
  function hideForShot(hidden) {
    box.hidden = hidden
    clearTimeout(restoreTimer)
    // Closing the popup mid-screenshot can prevent its cleanup callback.
    if (hidden)
      restoreTimer = setTimeout(() => {
        box.hidden = false
      }, 30000)
  }
  globalThis.__pichubQuick = { id, close, hideForShot }
  return true
}
