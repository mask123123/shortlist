const { contextBridge, ipcRenderer } = require('electron')

// No Node handles, generic IPC, event objects or secrets cross the context boundary.
if (process.isMainFrame) {
  if (location.protocol === 'file:') {
    contextBridge.exposeInMainWorld('offlineLanguage', () =>
      ipcRenderer.invoke('workbench:offline-language'),
    )
    contextBridge.exposeInMainWorld('reconnect', () => ipcRenderer.invoke('workbench:retry'))
  } else {
    contextBridge.exposeInMainWorld(
      'shortlist',
      Object.freeze({
        supportedPrograms:
          process.argv
            .find((arg) => arg.startsWith('--shortlist-programs='))
            ?.split('=')[1]
            .split(',') ?? [],
        systemLanguage: process.argv.includes('--shortlist-system-zh') ? 'zh-CN' : 'en',
        setLanguage: (choice) => ipcRenderer.invoke('workbench:language', choice),
        ...(process.argv.includes('--shortlist-local-invite')
          ? { showLocalInvite: () => ipcRenderer.invoke('workbench:invite') }
          : {}),
        ...(process.argv.includes('--shortlist-local-invite') &&
        process.argv.includes('--shortlist-check-program')
          ? { checkProgram: (slug) => ipcRenderer.invoke('workbench:catalog-check', slug) }
          : {}),
        startApplication: (request) => ipcRenderer.invoke('workbench:apply', request),
        closeApplication: () => ipcRenderer.invoke('workbench:close-application'),
        openPortal: (url) => ipcRenderer.invoke('workbench:school', url),
      }),
    )
  }
}
