'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('orb', { send: (a) => ipcRenderer.send('orb', String(a)) });
