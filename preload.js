const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("api", {
  isElectron: true,
  openFiles: () => ipcRenderer.invoke("files:open"),
  readPaths: (paths) => ipcRenderer.invoke("files:read", paths),
  save: (payload) => ipcRenderer.invoke("files:save", payload),
  exportJSON: (payload) => ipcRenderer.invoke("files:exportJSON", payload),
  reveal: (p) => ipcRenderer.invoke("app:reveal", p),
  onInjected: (cb) => ipcRenderer.on("files:injected", (_e, descs) => cb(descs)),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch (e) { return ""; }
  }
});