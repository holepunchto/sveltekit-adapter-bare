// Over-the-air updates from the app's Pear link (package.json "upgrade"), applied by swapping the
// installed app for the new one and opening it again: the .AppImage file on Linux, the .app on macOS,
// as pear install lays them out.
import os from 'bare-os'
import path from 'bare-path'
import process from 'bare-process'
import { spawn } from 'bare-daemon'
import Corestore from 'corestore'
import Hyperswarm from 'hyperswarm'
import Updater from 'pear-runtime-updater'

const BUNDLE = /\.app$/

/**
 * @param {{ upgrade: string, version: string, name: string, onchange: (state: object) => void }} opts
 */
export async function startUpdates({ upgrade, version, name, delay, onchange }) {
  const bundle = installed()
  // only an installed desktop app can be swapped; a bare run or a mobile package has none
  if (!bundle) return null

  const store = new Corestore(path.join(dataDir(name), 'pear-runtime', 'corestore'))
  const swarm = new Hyperswarm()
  swarm.on('connection', (connection) => store.replicate(connection))

  const updater = new Updater({
    // the swap is a rename, so the download lands beside the bundle, on its volume
    dir: path.join(path.dirname(bundle), `.${path.basename(bundle)}-update`),
    store,
    version,
    upgrade,
    app: bundle,
    name: path.basename(bundle),
    // a release found while running waits a random time up to this, so seeders are not swamped; one found at start does not
    ...(Number.isInteger(delay) && { delay })
  })

  let state = { status: 'current', version, next: null, progress: null }
  const set = (change) => {
    state = { ...state, ...change }
    onchange(state)
  }

  updater.on('error', (err) => set({ status: 'error', error: String(err?.message ?? err) }))
  updater.on('update-scheduled', (wait) => set({ status: 'scheduled', at: Date.now() + wait }))
  updater.on('updating', () => set({ status: 'downloading' }))
  updater.on('updating-progress', ({ download }) => set({ progress: download?.progress ?? null }))
  updater.on('updated', () => set({ status: 'ready', next: updater.nextVersion, progress: 1 }))

  await updater.ready()
  swarm.join(updater.drive.core.discoveryKey)

  return {
    get state() {
      return state
    },
    // swaps the new bundle in and opens it; the caller exits this one
    async restart() {
      if (state.status !== 'ready') return false
      try {
        await updater.applyUpdate()
      } catch (err) {
        // the updater latches once applied, so a failed swap stays failed until the next start
        set({ status: 'error', error: String(err?.message ?? err) })
        return false
      }
      relaunch(bundle)
      return true
    },
    // the app is leaving: peers are dropped without unannouncing, and closing the store ends any download
    async close() {
      await swarm.destroy({ force: true })
      await store.close()
    }
  }
}

// the AppImage's runtime names its own file; a macOS app runs from inside its .app
function installed() {
  if (os.platform() === 'linux') return process.env.APPIMAGE || null
  if (os.platform() !== 'darwin') return null
  for (let dir = path.dirname(os.execPath()); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (BUNDLE.test(dir)) return dir
  }
  return null
}

// after this process has gone: a GTK or AppKit app started while its old copy runs hands over to it
// a daemon, not a child: a child forked from this exiting, threaded process can die before it runs
function relaunch(bundle) {
  const open = os.platform() === 'darwin' ? 'open -n "$1"' : 'exec "$1"'
  const script = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done; ${open}`
  spawn('/bin/sh', ['-c', script, 'relaunch', bundle])
}

function dataDir(name) {
  const home = os.homedir()
  if (os.platform() === 'darwin') return path.join(home, 'Library', 'Application Support', name)
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), name)
}
