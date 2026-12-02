/** The page gets these calls and nothing else: read the world folder and write files into it; save or open a file the person picks; list folders; upload a file or make a folder (world folder or app files folder only); the start screen's worlds and snapshots. */
const {contextBridge, ipcRenderer} = require("electron");

contextBridge.exposeInMainWorld("wodxWorld", {
  load: () => ipcRenderer.invoke("world:load"),
  save: files => ipcRenderer.invoke("world:save", files)
});

// The start screen and snapshots: list, make and open worlds; take a snapshot; restore one (the main process asks first)
contextBridge.exposeInMainWorld("wodxWorlds", {
  state: () => ipcRenderer.invoke("worlds:state"),
  list: () => ipcRenderer.invoke("worlds:list"),
  open: folder => ipcRenderer.invoke("worlds:open", folder),
  make: title => ipcRenderer.invoke("worlds:make", title),
  start: () => ipcRenderer.invoke("worlds:start"),
  snapshots: folder => ipcRenderer.invoke("worlds:snapshots", folder),
  snapshot: ({folder, label} = {}) => ipcRenderer.invoke("worlds:snapshot", {folder, label}),
  restore: ({folder, snapshot} = {}) => ipcRenderer.invoke("worlds:restore", {folder, snapshot})
});

contextBridge.exposeInMainWorld("wodxFile", {
  save: ({data, type, filename}) => ipcRenderer.invoke("file:save", {data, type, filename}),
  open: ({title, extensions}) => ipcRenderer.invoke("file:open", {title, extensions}),
  list: target => ipcRenderer.invoke("file:list", target),
  // Into the world folder or the app's own files folder only (main.js checks)
  upload: ({target, name, data}) => ipcRenderer.invoke("file:upload", {target, name, data}),
  mkdir: target => ipcRenderer.invoke("file:mkdir", target)
});
