import { test } from 'brittle'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { pathToFileURL } from 'url'
import adapter, { app_port } from '../index.js'

const LINK = 'pear://mawqbyuy6w4nkz1krmrdo1zaurhkinzdpahybezwzeginjg5brwy'

test('without an upgrade link updates are off and the updater stays out', async (t) => {
  const out = await adapt(t, { name: 'recipe-box', version: '1.0.0' })

  t.is(updates(out), null)
  t.absent(fs.readFileSync(path.join(out, 'updates.js'), 'utf8').includes('pear-runtime-updater'))
  t.is(await started(out), null)
})

test('an upgrade link turns updates on from package.json', async (t) => {
  const out = await adapt(t, {
    name: 'recipe-box',
    productName: 'Recipe Box',
    version: '1.0.3',
    upgrade: LINK
  })

  t.alike(updates(out), {
    upgrade: LINK,
    version: '1.0.3',
    name: 'recipe-box',
    title: 'Recipe Box',
    prompt: true,
    delay: null
  })
  t.ok(fs.readFileSync(path.join(out, 'updates.js'), 'utf8').includes('pear-runtime-updater'))
})

test('the title falls back to the package name', async (t) => {
  const out = await adapt(t, { name: 'recipe-box', version: '1.0.0', upgrade: LINK })

  t.is(updates(out).title, 'recipe-box')
})

test('updates: false turns updates off despite a link', async (t) => {
  const pkg = { name: 'recipe-box', version: '1.0.0', upgrade: LINK }
  const out = await adapt(t, pkg, { updates: false })

  t.is(updates(out), null)
  t.is(await started(out), null)
})

test('prompt and delay come from the options', async (t) => {
  const pkg = { name: 'recipe-box', version: '1.0.0', upgrade: LINK }

  const own = await adapt(t, pkg, { updates: { prompt: false, delay: 60000 } })
  t.is(updates(own).prompt, false)
  t.is(updates(own).delay, 60000)

  const odd = await adapt(t, pkg, { updates: { delay: 1.5 } })
  t.is(updates(odd).delay, null, 'a delay that is not a whole number of ms is dropped')
})

test('an upgrade that is not a pear link is rejected', async (t) => {
  const pkg = { name: 'recipe-box', version: '1.0.0', upgrade: 'https://example.com' }

  await t.exception(adapt(t, pkg), /must be a pear:\/\/ link/)
})

test('the app keeps one port per name across builds, unless the options set one', async (t) => {
  const out = await adapt(t, { name: 'recipe-box', version: '1.0.0' })
  t.is(port(out), app_port('recipe-box'))
  t.not(app_port('recipe-box'), app_port('tip-split'))
  t.ok(app_port('recipe-box') >= 10000 && app_port('recipe-box') < 30000)

  const chosen = await adapt(t, { name: 'recipe-box', version: '1.0.0' }, { port: 4321 })
  t.is(port(chosen), 4321)
})

test('an upgrade link without a version is rejected', async (t) => {
  await t.exception(adapt(t, { name: 'recipe-box', upgrade: LINK }), /needs a "version"/)
})

// Runs the adapter in a scratch project, with a stand-in for SvelteKit's builder
async function adapt(t, pkg, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-bare-'))
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }))

  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg))

  // the adapter reads package.json from the working directory, esbuild resolves from its own
  const out = path.join(dir, 'build')
  const cwd = process.cwd()
  process.chdir(dir)
  try {
    await adapter({ out, ...opts }).adapt(builder(dir))
  } finally {
    process.chdir(cwd)
  }

  return out
}

function builder(dir) {
  return {
    config: { kit: { paths: { base: '' } } },
    prerendered: { paths: [] },
    log: { minor() {} },
    getBuildDirectory: (name) => path.join(dir, '.svelte-kit', name),
    rimraf: (target) => fs.rmSync(target, { recursive: true, force: true }),
    mkdirp: (target) => fs.mkdirSync(target, { recursive: true }),
    generateManifest: () => '{}',
    writeClient(dest) {
      fs.mkdirSync(dest, { recursive: true })
      fs.writeFileSync(path.join(dest, 'app.js'), '')
    },
    writePrerendered(dest) {
      fs.mkdirSync(dest, { recursive: true })
    },
    writeServer(dest) {
      fs.mkdirSync(dest, { recursive: true })
      fs.writeFileSync(path.join(dest, 'index.js'), 'export class Server {}\n')
    },
    // as SvelteKit's, which swaps whole-word placeholders in every file it copies
    copy(from, to, { replace }) {
      const words = new RegExp(`\\b(${Object.keys(replace).join('|')})\\b`, 'g')
      for (const file of fs.readdirSync(from, { recursive: true })) {
        const source = path.join(from, file)
        if (fs.statSync(source).isDirectory()) continue
        const target = path.join(to, file)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        const data = fs.readFileSync(source, 'utf8')
        fs.writeFileSync(
          target,
          data.replace(words, (_, key) => replace[key])
        )
      }
    }
  }
}

function port(out) {
  const entry = fs.readFileSync(path.join(out, 'index.js'), 'utf8')
  return Number(entry.match(/^const requested_port = Number\(cmd\.flags\.port \?\? (\d+)\)$/m)[1])
}

function updates(out) {
  const entry = fs.readFileSync(path.join(out, 'index.js'), 'utf8')
  return JSON.parse(entry.match(/^const UPDATES = (.*)$/m)[1])
}

async function started(out) {
  const { startUpdates } = await import(pathToFileURL(path.join(out, 'updates.js')))
  return startUpdates({})
}
