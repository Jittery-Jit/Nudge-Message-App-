'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const invoke = async (name, ...args) => {
  const response = await ipcRenderer.invoke(`nudge:${name}`, ...args);
  if (!response.ok) throw new Error(response.error);
  return response.value;
};
contextBridge.exposeInMainWorld('nudge', {
  getState: () => invoke('get-state'),
  update: () => invoke('update'),
  saveSettings: patch => invoke('settings', patch),
  send: payload => invoke('send', payload),
  connect: address => invoke('connect', address),
  refresh: () => invoke('refresh'),
  copyCode: code => invoke('copy-code', code),
  preview: text => invoke('preview', text),
  hide: () => invoke('hide'),
  clearHistory: () => invoke('clear'),
  onState: callback => { const handler = (_event, value) => callback(value); ipcRenderer.on('nudge:state', handler); return () => ipcRenderer.removeListener('nudge:state', handler); }
});
