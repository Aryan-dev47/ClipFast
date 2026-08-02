const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  selectFile: () => ipcRenderer.invoke('select-file'),
  selectSavePath: (defaultName) => ipcRenderer.invoke('select-save-path', defaultName),
  getMetadata: (inputPath) => ipcRenderer.invoke('get-metadata', inputPath),
  processVideo: (options) => ipcRenderer.invoke('process-video', options),
  onProgress: (callback) => ipcRenderer.on('process-progress', (event, percent) => callback(percent))
});
