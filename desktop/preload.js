'use strict';
// 网页只能请求这五个动作，拿不到 Node、文件或其他系统能力
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cabinShell', {
  fold: () => ipcRenderer.send('panel', 'fold'),
  hide: () => ipcRenderer.send('panel', 'hide'),
  locked: () => ipcRenderer.send('panel', 'locked'),
  retry: () => ipcRenderer.send('panel', 'retry'),
  open: (path) => ipcRenderer.send('panel', 'open', String(path)),
});
