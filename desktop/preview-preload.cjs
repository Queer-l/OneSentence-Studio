const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gamePreview', {
  onState: (listener) => ipcRenderer.on('preview:state', (_event, state) => listener(state)),
  reload: () => ipcRenderer.send('preview:reload'),
  tune: (values) => ipcRenderer.invoke('preview:tune', values),
  saveTuning: (values) => ipcRenderer.invoke('preview:save-tuning', values)
});
