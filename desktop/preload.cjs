const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('forge', {
  templates: () => ipcRenderer.invoke('forge:list'),
  games: () => ipcRenderer.invoke('forge:games'),
  gameCover: (filename) => ipcRenderer.invoke('forge:game-cover', filename),
  gameComparison: (filename) => ipcRenderer.invoke('forge:game-comparison', filename),
  saveGameCover: (request) => ipcRenderer.invoke('forge:save-game-cover', request),
  openGames: () => ipcRenderer.invoke('forge:open-games'),
  playGame: (request) => ipcRenderer.invoke('forge:play-game', request),
  saveGame: (filename) => ipcRenderer.invoke('forge:save-game', filename),
  deleteGame: (filename) => ipcRenderer.invoke('forge:delete-game', filename),
  plugins: () => ipcRenderer.invoke('forge:plugins'),
  createTemplate: (definition) => ipcRenderer.invoke('forge:create-template', definition),
  templateCover: (filename) => ipcRenderer.invoke('forge:template-cover', filename),
  describeTemplate: (html) => ipcRenderer.invoke('forge:describe-template', html),
  exportPlugin: (name) => ipcRenderer.invoke('forge:export-plugin', name),
  togglePlugin: (request) => ipcRenderer.invoke('forge:toggle-plugin', request),
  openPlugins: () => ipcRenderer.invoke('forge:open-plugins'),
  settings: () => ipcRenderer.invoke('forge:settings'),
  readLog: () => ipcRenderer.invoke('forge:read-log'),
  openLogs: () => ipcRenderer.invoke('forge:open-logs'),
  saveSettings: (request) => ipcRenderer.invoke('forge:save-settings', request),
  testModel: (id) => ipcRenderer.invoke('forge:test-model', id),
  deleteModel: (id) => ipcRenderer.invoke('forge:delete-model', id),
  useModel: (id) => ipcRenderer.invoke('forge:use-model', id),
  generate: (request) => ipcRenderer.invoke('forge:generate', request),
  cancelGeneration: (requestId) => ipcRenderer.invoke('forge:cancel-generation', requestId),
  onGenerationProgress: (listener) => {
    ipcRenderer.on('forge:generation-progress', (_event, progress) => listener(progress));
  },
  openHtml: () => ipcRenderer.invoke('forge:open-html'),
  readHtml: (request) => ipcRenderer.invoke('forge:read-html', request),
  previewHtmlEdit: (request) => ipcRenderer.invoke('forge:preview-html-edit', request),
  saveHtmlEdit: (request) => ipcRenderer.invoke('forge:save-html-edit', request),
  preview: (request) => ipcRenderer.invoke('forge:preview', request),
  onTunedGame: (listener) => ipcRenderer.on('forge:tuned-game', (_event, game) => listener(game)),
  save: (filename) => ipcRenderer.invoke('forge:save', filename)
});
