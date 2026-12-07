'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('note', {
  onNote: callback => ipcRenderer.on('nudge:note', (_event, note) => callback(note)),
  dismiss: () => ipcRenderer.invoke('nudge:dismiss')
});
