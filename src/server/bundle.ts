import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

let cached: Promise<{ js: string; css: string }> | undefined

/** Bundles the interface in memory, so there is no build step and nothing generated in the repository. */
export function bundle() {
  return (cached ??= build({
    entryPoints: [join(import.meta.dirname, '..', 'ui', 'main.tsx')], outdir: 'out', write: false, bundle: true, minify: true,
    format: 'iife', target: 'es2023', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.woff2': 'dataurl', '.woff': 'empty', '.svg': 'dataurl' },
    logLevel: 'error',
  }).then(({ outputFiles }) => ({
    js: outputFiles.find((f) => f.path.endsWith('.js'))!.text,
    css: outputFiles.find((f) => f.path.endsWith('.css'))!.text,
  })))
}

const icon = () => `data:image/svg+xml,${encodeURIComponent(readFileSync(join(import.meta.dirname, '..', '..', 'assets', 'icon', 'mark-16.svg'), 'utf8'))}`

export const page = (recording = false) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Octtum</title>
<link rel="icon" type="image/svg+xml" href="${icon()}"><link rel="stylesheet" href="app.css">${recording ? '<script defer src="recording.js"></script>' : ''}<script defer src="app.js"></script></head>
<body><div id="root"></div><noscript>Octtum needs JavaScript.</noscript></body></html>
`
