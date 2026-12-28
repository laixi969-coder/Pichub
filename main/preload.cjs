const { contextBridge, ipcRenderer, webUtils } = require('electron')
contextBridge.exposeInMainWorld('hub', {
  platform: process.platform,
  call: (name, ...args) => ipcRenderer.invoke('pichub', name, ...args),
  paths: (files) => Array.from(files, (f) => webUtils.getPathForFile(f)).filter(Boolean),
  drag: (id) => ipcRenderer.send('pichub-drag', id),
  on(fn) {
    const handler = (_, type, value) => fn(type, value)
    ipcRenderer.on('pichub-event', handler)
    return () => ipcRenderer.removeListener('pichub-event', handler)
  }
})
