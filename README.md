# sveltekit-adapter-bare

> ⚠️ **Highly experimental.** This adapter is a proof of concept for running a SvelteKit app inside the [bare](https://github.com/holepunchto/bare) runtime so it can be packaged with [`bare-build`](https://github.com/holepunchto/bare-build) and rendered in a native window via [`bare-native`](https://github.com/holepunchto/bare-native). Expect rough edges, missing features, and breaking changes.

A SvelteKit [adapter](https://svelte.dev/docs/kit/adapters) that produces a server bundle runnable by `bare` instead of Node.js. The output is a plain `build/` directory you can hand to `bare-build` to produce a single-file, native-windowed app.

![bare-svelte](example.png)

Demo: https://github.com/Drache93/bare-svelte-demo

## Install

```sh
npm install --save-dev sveltekit-adapter-bare
```

All bare runtime deps (`bare-http1`, `bare-fs`, `bare-native`, `bare-fetch`, `bare-form-data`, `paparam`, etc.) are pulled in transitively — you don't need to declare them in your own `package.json`.

## Configure

In `svelte.config.js`, swap out your adapter:

```js
import adapter from 'sveltekit-adapter-bare'

/** @type {import('@sveltejs/kit').Config} */
const config = {
  compilerOptions: {
    // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
    runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
  },
  kit: {
    adapter: adapter({
      window: { width: 1200, height: 800, inspectable: false }
    }),
    csrf: { checkOrigin: false }
  }
}

export default config
```

Options:

| option               | default   | description                                                 |
| -------------------- | --------- | ----------------------------------------------------------- |
| `out`                | `'build'` | Directory to emit the server bundle.                        |
| `window.width`       | `800`     | Native window width in pixels.                              |
| `window.height`      | `600`     | Native window height in pixels.                             |
| `window.inspectable` | `false`   | Enable the WebView's remote DevTools inspector.             |
| `updates`            | `{}`      | Pear updates, see [below](#over-the-air-updates-with-pear). |

## Vite plugin

Add `vitePlugin()` to `vite.config.ts` to automatically externalize all `bare-*` packages from Vite's SSR bundler. Without this, Vite tries to bundle native Bare modules and fails.

```ts
import { vitePlugin as bareExternals } from 'sveltekit-adapter-bare'
import { sveltekit } from '@sveltejs/kit/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [sveltekit(), bareExternals()],
  ssr: {
    // vitePlugin handles bare-* automatically; add non-bare holepunch packages manually:
    external: ['distributed-drive', 'hyperdb', 'corestore', 'hyperswarm', 'hyperdrive', ...]
  }
})
```

## Android back navigation

On Android, the adapter automatically intercepts the system back gesture/button (via [`bare-navigation-android`](https://github.com/holepunchto/bare-navigation-android)) and calls `history.back()` in the WebView — no app code required.

To intercept the event and run custom logic, listen for the cancelable `bare:back` DOM event in your layout:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import { onMount } from 'svelte'
  onMount(() => {
    const handler = (e) => {
      e.preventDefault()
      // custom logic — e.g. show a confirmation dialog before closing
    }
    window.addEventListener('bare:back', handler)
    return () => window.removeEventListener('bare:back', handler)
  })
</script>
```

Calling `e.preventDefault()` suppresses the default `history.back()`. To close the app explicitly use `BackHandler.close()` from `bare-navigation-android`.

> **Manifest requirement**: add `android:enableOnBackInvokedCallback="true"` to your `<application>` tag and set `minSdkVersion` to at least 33. Without the flag, edge-swipe gestures are not intercepted (button presses still work).

## Over-the-air updates with Pear

Give the app a Pear link and it updates itself: set `upgrade` in `package.json`, next to a
`version` that rises with each release. The app runs [pear-runtime](https://github.com/holepunchto/pear-runtime)
once it is installed, with its store and downloads in the app's data dir.

```json
{ "name": "recipe-box", "productName": "Recipe Box", "version": "1.0.3", "upgrade": "pear://…" }
```

`pear touch` makes the link. Stage each release as `package.json` at the root and the built app
under `by-arch/<platform>-<arch>/app/`, the layout [pear-runtime-updater](https://github.com/holepunchto/pear-runtime-updater) reads:

```
stage/package.json
stage/by-arch/linux-x64/app/Recipe Box.AppImage
stage/by-arch/darwin-arm64/app/Recipe Box.app
```

each named after `productName` (or `name`), as `bare-build --package` makes them. Then
`pear stage <link> stage` and `pear seed <link>`. People install it with `pear install <link>`.

The installed app looks for updates while it runs and downloads them in the background. When
one is ready it asks, in a native dialog, whether to restart into it; the update swaps the
installed `.AppImage` or `.app` for the new one and opens it again. Closing the dialog answers
Later.

| option           | default   | description                                                           |
| ---------------- | --------- | --------------------------------------------------------------------- |
| `updates`        | `{}`      | `false` turns updates off even when `package.json` has a link.        |
| `updates.prompt` | `true`    | `false` drops the native dialog, for an app with its own update UI.   |
| `updates.delay`  | `3600000` | Most ms a release found while the app runs waits before it downloads. |

Your own update UI instead: set `updates: { prompt: false }` and listen in the page.

```svelte
<script>
  import { onMount } from 'svelte'
  let update = $state({ status: 'off' })
  onMount(async () => {
    update = await (await fetch('/__bare/update')).json()
    const changed = (e) => (update = e.detail)
    window.addEventListener('bare:update', changed)
    return () => window.removeEventListener('bare:update', changed)
  })
  // restarts into the update; the app exits and the new version opens
  const restart = () => fetch('/__bare/update', { method: 'POST' })
</script>

{#if update.status === 'ready'}
  <button onclick={restart}>Restart to update to {update.next}</button>
{/if}
```

A release is fetched as soon as the app opens. One staged while it runs waits a random time, up to
`delay` (an hour by default), so a popular release does not swamp its seeders.

`status` is `off` (no link, or not an installed bundle), `current`, `scheduled` (found while running,
with `at`, when it will download), `downloading` (with
`progress` from 0 to 1), `ready` (with `next`, the new version) or `error`. Without `upgrade`,
pear-runtime stays out of the bundle.

## Graceful shutdown and `sveltekit:close`

The adapter fires `sveltekit:close` on process exit (Ctrl-C, SIGTERM, and native window close), and waits for its handlers before the process exits. Use it to tear down long-lived resources:

```ts
// src/hooks.server.ts
process.on('sveltekit:close', async () => {
  await app?.close()
})
```

`bare-native`'s `Window` does not forward the native window's close, so the adapter listens on the native window itself: `willClose` on macOS and `closeRequest` on Linux.

**Linux exit status**: bare-gtk's runtime can corrupt the heap as it tears Bare down once WebKitGTK has loaded. So on Linux, after `sveltekit:close`, the app ends as the signal would have ended it, exit status 130 after Ctrl-C and 143 otherwise, instead of exiting 0.

## Build

Three steps — SvelteKit produces the bare-compatible server, `bare-build` links it for a target platform against the `bare-native` runtime, and `bare-build` wraps the result into a native app:

```sh
# 1. Vite build — the adapter emits ./build
npm run build

# 2. Build the native app for the target host/arch using the bare-native runtime
npx bare-build \
  --out build/darwin-arm64 \
  --host darwin-arm64 \
  --runtime bare-native/runtime \
  build/index.js
```

Swap `--host` / `--out` to target a different platform (`linux-x64`, `android-arm64`, etc.).

The emitted entry (`build/index.js`) is a small `paparam` CLI that spins up `bare-http1`, opens a `bare-native` window, and loads `http://localhost:<port>`:

```sh
./build/<platform>/<name>.app --width 800 --height 600 --inspectable
```

Flags:

- `--host` (default `127.0.0.1`) — interface to listen on. Pass `0.0.0.0` to reach the app from other devices.
- `--port` (default: the `port` option, or one derived from the package name) — TCP port. The WebView's origin includes the port, so the same port on every launch keeps localStorage and IndexedDB. When it is in use, the app takes a free port for that launch, with empty web storage. `0` always asks the OS for a free port.
- `--width`, `--height` — native window size (override `window` option from `svelte.config.js`).
- `--inspectable` — enable the WebView's remote inspector (connect from desktop Chrome via `chrome://inspect`).

## What the adapter does

- Bundles SvelteKit's server with `esbuild`, aliasing `node:*` builtins to their `bare-*` equivalents.
- Patches out SvelteKit's lazy `obfuscated_import("node:crypto")` fallback — `globalThis.crypto` is assigned at startup from `bare-crypto`.
- Stubs `node:async_hooks` (bare doesn't ship an equivalent; SvelteKit's `AsyncLocalStorage` usage works against a minimal shim).
- Emits an `assets.js` module with one static `import.meta.asset()` call per file in `client/` and `prerendered/`, so `bare-module-traverse` preserves every static asset when `bare-build` bundles the app.
- Correctly forwards multiple `Set-Cookie` headers using `getSetCookie()` instead of flattening them.

## Known limitations

- `multipart/form-data` file uploads are not implemented (text fields only).
- No HTTPS, no clustering, no compression, no range requests.

## License

Apache-2.0
