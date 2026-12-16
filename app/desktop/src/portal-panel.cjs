const { contextBridge, ipcRenderer } = require('electron')
if (process.isMainFrame && location.protocol === 'file:') {
  contextBridge.exposeInMainWorld(
    'applicationPanel',
    Object.freeze({
      command: (action, data) => ipcRenderer.send('panel:action', action, data),
      onState: (callback) => ipcRenderer.on('panel:state', (_event, state) => callback(state)),
    }),
  )
}
