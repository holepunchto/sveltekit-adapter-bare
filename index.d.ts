import type { Adapter } from '@sveltejs/kit'
import type { Plugin } from 'vite'

export interface WindowOptions {
  width?: number
  height?: number
  inspectable?: boolean
}

export interface UpdatesOptions {
  /** Show the native dialog that offers to restart into a ready update. Defaults to `true`. */
  prompt?: boolean
  /** The most ms a release found while the app runs waits before it downloads. Defaults to an hour. */
  delay?: number
}

export interface AdapterOptions {
  out?: string
  window?: WindowOptions
  /** Pear updates from the `upgrade` link in package.json, or `false` to turn them off. */
  updates?: UpdatesOptions | false
  /** The port the app listens on, kept across launches so web storage persists. Defaults to one derived from the package name. */
  port?: number
}

export default function plugin(opts?: AdapterOptions): Adapter

/**
 * Vite plugin that automatically externalises all bare-* packages found in the
 * project's dependencies so Vite's SSR bundler doesn't try to process them.
 * Add it to the `plugins` array in vite.config.ts.
 */
export function vitePlugin(): Plugin
