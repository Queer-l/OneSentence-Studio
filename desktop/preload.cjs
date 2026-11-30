const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('forge', {
  templates: () => ipcRenderer.invoke('forge:list'),
  games: () => ipcRenderer.invoke('forge:games'),
  openGames: () => ipcRenderer.invoke('forge:open-games'),
  playGame: (request) => ipcRenderer.invoke('forge:play-game', request),
  saveGame: (filename) => ipcRenderer.invoke('forge:save-game', filename),
  plugins: () => ipcRenderer.invoke('forge:plugins'),
  createTemplate: (definition) => ipcRenderer.invoke('forge:create-template', definition),
  describeTemplate: (html) => ipcRenderer.invoke('forge:describe-template', html),
  exportPlugin: (name) => ipcRenderer.invoke('forge:export-plugin', name),
  togglePlugin: (request) => ipcRenderer.invoke('forge:toggle-plugin', request),
  openPlugins: () => ipcRenderer.invoke('forge:open-plugins'),
  settings: () => ipcRenderer.invoke('forge:settings'),
  saveSettings: (request) => ipcRenderer.invoke('forge:save-settings', request),
  testModel: (id) => ipcRenderer.invoke('forge:test-model', id),
  deleteModel: (id) => ipcRenderer.invoke('forge:delete-model', id),
  useModel: (id) => ipcRenderer.invoke('forge:use-model', id),
  generate: (request) => ipcRenderer.invoke('forge:generate', request),
  preview: (request) => ipcRenderer.invoke('forge:preview', request),
  onTunedGame: (listener) => ipcRenderer.on('forge:tuned-game', (_event, game) => listener(game)),
  save: (filename) => ipcRenderer.invoke('forge:save', filename)
});
