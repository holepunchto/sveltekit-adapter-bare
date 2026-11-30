import process from 'bare-process'
import GTKApplication from 'bare-gtk/application'

// GTK quits with its last window, before an async shutdown could finish, so the
// app holds on until the shutdown exits
export function onclose(win, fn) {
  GTKApplication.getDefault().hold()
  win.native.on('closeRequest', fn)
}

// Tearing Bare down in bare-gtk's runtime can corrupt the heap once WebKitGTK
// has loaded (bare-gtk 0.4.3 and later), so the app ends as the signal would
// have ended it, once its own cleanup is done
export function exit(signal = 'SIGTERM') {
  process.removeAllListeners(signal)
  process.kill(process.pid, signal)
}
