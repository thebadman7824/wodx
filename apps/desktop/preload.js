/** The page gets these calls and nothing else: read the world folder and write files into it; save or open a file the person picks. */
const {contextBridge, ipcRenderer} = require("electron");

contextBridge.exposeInMainWorld("wodxWorld", {
  load: () => ipcRenderer.invoke("world:load"),
  save: files => ipcRenderer.invoke("world:save", files)
});

contextBridge.exposeInMainWorld("wodxFile", {
  save: ({data, type, filename}) => ipcRenderer.invoke("file:save", {data, type, filename}),
  open: ({title, extensions}) => ipcRenderer.invoke("file:open", {title, extensions}),
  list: target => ipcRenderer.invoke("file:list", target)
});
