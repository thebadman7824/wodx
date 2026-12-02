/** The page gets two calls and nothing else: read the world folder and write files into it. */
const {contextBridge, ipcRenderer} = require("electron");

contextBridge.exposeInMainWorld("wodxWorld", {
  load: () => ipcRenderer.invoke("world:load"),
  save: files => ipcRenderer.invoke("world:save", files)
});
