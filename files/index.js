import http from 'bare-http1'
import process from 'bare-process'
import { webcrypto } from 'bare-crypto'
import { Window, View, WebView, Alert } from 'bare-native'
import { command, flag } from 'paparam'
import { handler } from 'HANDLER'
import BackHandler from '#navigation'
import { onclose, exit } from '#exit'
import { startUpdates } from './updates.js'

globalThis.crypto = webcrypto

// Per-boot secret used to gate WebSocket upgrades. handler.js sets it as a
// HttpOnly cookie on the first response; the WebView sends it automatically
// on every subsequent request, including WS upgrades.
globalThis.__BARE_WS_TOKEN = webcrypto.randomUUID()

const cmd = command(
  'app',
  flag('--host <host>', 'Host to listen on').default('127.0.0.1'),
  flag('--port <port>', 'Port to listen on (0 = random, OS-assigned)').default('APP_PORT'),
  flag('--width <px>', 'Window width').default('WINDOW_WIDTH'),
  flag('--height <px>', 'Window height').default('WINDOW_HEIGHT'),
  flag('--inspectable', 'Enable WebView inspector')
)

cmd.parse(process.argv.slice(2), { run: false })

const host = cmd.flags.host ?? '127.0.0.1'
const requested_port = Number(cmd.flags.port ?? APP_PORT)
const width = Number(cmd.flags.width ?? WINDOW_WIDTH)
const height = Number(cmd.flags.height ?? WINDOW_HEIGHT)
const inspectable = cmd.flags.inspectable === true || WINDOW_INSPECTABLE

// { upgrade, version, name, title, prompt, delay } from the app's package.json, or null without an upgrade link
const UPDATES = BARE_UPDATES
let updates = null
let updateState = UPDATES ? { status: 'current', version: UPDATES.version } : { status: 'off' }

const server = http.createServer((req, res) => {
  // the app's own update UI reads the state here and restarts into the update with a POST
  if (req.url === '/__bare/update') {
    if (req.method === 'POST') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ restarting: updateState.status === 'ready' }))
      restartIntoUpdate()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(updateState))
    return
  }

  handler(req, res, () => {
    res.statusCode = 404
    res.end('Not Found')
  })
})

server.on('upgrade', (req, socket) => {
  if (parse_cookies(req.headers['cookie'] ?? '')['_bwt'] !== globalThis.__BARE_WS_TOKEN) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
    socket.destroy()
  }
})

/** @param {string} header @returns {Record<string, string>} */
function parse_cookies(header) {
  const out = {}
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

let win = null
let webView = null
let shuttingDown = false
let prompted = false

function onUpdate(state) {
  updateState = state
  if (webView) {
    const detail = JSON.stringify(state)
    webView.url = `javascript:window.dispatchEvent(new CustomEvent("bare:update",{detail:${detail}}))`
  }

  // the free update UI: one native prompt per update, unless the app shows its own
  if (state.status === 'ready' && UPDATES.prompt && !prompted) {
    prompted = true
    // a dialog closed without choosing answers with its last button, so that one is Later
    Alert.alert(`${UPDATES.title} ${state.next} is ready`, 'Restart now to update?', [
      { text: 'Restart', onPress: () => restartIntoUpdate() },
      { text: 'Later', style: 'cancel' }
    ])
  }
}

async function restartIntoUpdate() {
  if (updates && (await updates.restart())) shutdown()
}

async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true

  // Await any cleanup handlers registered by the app (e.g. in hooks.server.ts)
  const handlers = process.listeners('sveltekit:close')
  if (handlers.length) {
    await Promise.all(handlers.map((fn) => Promise.resolve().then(fn)))
  }

  if (updates) await updates.close().catch(() => {})

  try {
    server.close()
  } catch {}
  // Closing the native window handle lets the AppKit/GTK event loop exit cleanly
  try {
    win?.native?.close()
  } catch {}
  exit(signal)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

// another app or copy holding the port costs this launch its saved web storage, not its start
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE' || server.listening) throw err
  console.log(`Port ${requested_port} is in use; listening on a free one`)
  server.listen(0, host)
})

server.listen(requested_port, host)
server.on('listening', () => {
  // `port: 0` asks the OS for a free port; read the real one back so the
  // WebView connects to the actual listening port.
  const { port } = server.address()
  console.log(`Listening on http://${host}:${port}`)

  win = new Window(width, height)
  webView = new WebView()
  webView.style = { flex: 1 }
  webView.inspectable = inspectable
  webView.url = `http://localhost:${port}`

  // A web view isn't a native view on every platform, so it can't be the
  // window's content itself. A root view hosts it and fills the window.
  const root = new View()
  root.style = { flex: 1 }
  root.appendChild(webView)
  win.content(root).show()

  if (UPDATES) {
    startUpdates({ ...UPDATES, onchange: onUpdate })
      .then((started) => {
        updates = started
        // a bare run or a mobile package has no installed bundle to swap
        if (!started) onUpdate({ status: 'off' })
      })
      .catch((err) =>
        onUpdate({ ...updateState, status: 'error', error: String(err?.message ?? err) })
      )
  }

  onclose(win, () => shutdown())

  BackHandler.on('back', () => {
    webView.url =
      'javascript:(function(){var e=new CustomEvent("bare:back",{cancelable:true,bubbles:true});window.dispatchEvent(e);if(!e.defaultPrevented)history.back()})()'
  })
})

export { server }
