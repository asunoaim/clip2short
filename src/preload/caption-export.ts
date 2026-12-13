import { ipcRenderer } from 'electron'

ipcRenderer.on('caption-export:port', (ev, initPayload) => {
  window.postMessage(
    {
      type: 'caption-export-init',
      initPayload
    },
    '*',
    ev.ports
  )
})
