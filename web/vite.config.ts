import { fileURLToPath, URL } from 'node:url'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const api = process.env.MOYUNG_FLOW_API ?? 'http://127.0.0.1:8000'

/** Preload the Latin IBM Plex Sans font (the first-paint face) so it is not discovered only after CSS parses. */
function preloadSans(): Plugin {
  return {
    name: 'preload-sans',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const file = Object.keys(ctx.bundle ?? {}).find((f) => /ibm-plex-sans-latin-wght-normal.*\.woff2$/.test(f))
        if (!file) return []
        return [{ tag: 'link', injectTo: 'head', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: `/${file}` } }]
      },
    },
  }
}

/** Write .br/.gz siblings for compressible assets; the backend's SpaStatic serves them by Accept-Encoding. */
function precompress(): Plugin {
  let outDir = 'dist'
  return {
    name: 'precompress',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir },
    closeBundle() {
      const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
        const p = join(d, n)
        return statSync(p).isDirectory() ? walk(p) : [p]
      })
      for (const f of walk(outDir)) {
        if (!/\.(js|css|html|svg|json|map|txt)$/.test(f)) continue
        const buf = readFileSync(f)
        if (buf.length < 512) continue
        writeFileSync(`${f}.br`, brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }))
        writeFileSync(`${f}.gz`, gzipSync(buf, { level: 9 }))
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadSans(), precompress()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    rolldownOptions: {
      output: {
        // Rarely-changing deps in their own long-cached chunk: an app deploy re-downloads only the app code.
        advancedChunks: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\/](react|react-dom|scheduler)[\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    fs: { allow: ['..'] }, // perf_budgets.json lives in ../src/moyung_flow
    proxy: { '/api': { target: api, changeOrigin: false } },
  },
})
