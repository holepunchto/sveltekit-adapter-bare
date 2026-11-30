import process from 'bare-process'

// AppKit (macOS) emits 'willClose' when the user clicks the red X. Without
// this the process keeps running after the window is gone.
export function onclose(win, fn) {
  win.native?.on?.('willClose', fn)
}

export function exit() {
  process.exit(0)
}
