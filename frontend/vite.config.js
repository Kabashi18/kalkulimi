import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const local = (path) => fileURLToPath(new URL(path, import.meta.url))
const PLACEHOLDER = '__BUILD_VERSION__'

// Service worker-i ndërtohet nga src/sw.js me listën e saktë të skedarëve. Versioni është hash i përmbajtjes:
// i njëjti kod jep të njëjtin version, ndaj një redeploy pa ndryshime nuk e njofton askënd kot.
const serviceWorker = () => {
  const fill = (version, assets) => {
    const code = readFileSync(local('./src/sw.js'), 'utf8').replace("'__VERSION__'", JSON.stringify(version)).replace('= __ASSETS__', `= ${JSON.stringify(assets)}`)
    if (/__(VERSION|ASSETS)__/.test(code)) throw new Error('src/sw.js: vendet e versionit nuk u plotësuan')
    return code
  }
  return {
    name: 'kalkulimi-sw',
    configureServer(server) {
      server.middlewares.use('/sw.js', (_, res) => {
        res.setHeader('Content-Type', 'text/javascript')
        res.end(fill('dev', []))
      })
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const files = Object.values(bundle)
        const hash = createHash('sha256')
        for (const f of files.sort((a, b) => a.fileName.localeCompare(b.fileName))) hash.update(f.fileName).update(f.type === 'chunk' ? f.code : f.source)
        const version = hash.digest('hex').slice(0, 10)
        for (const f of files) if (f.type === 'chunk') f.code = f.code.replaceAll(PLACEHOLDER, version)
        const assets = files.map((f) => `/${f.fileName}`).filter((f) => !f.endsWith('.html') && !f.endsWith('.map'))
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: fill(version, [...assets, '/theme-init.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png']) })
      }
    }
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react(), serviceWorker()],
  define: { __APP_VERSION__: JSON.stringify(command === 'build' ? PLACEHOLDER : 'dev') },
  resolve: {
    alias: ['html2canvas', 'dompurify', 'canvg'].map((find) => ({ find, replacement: local('./src/lib/empty.js') }))
  },
  worker: { format: 'es' },
  server: { port: 3000, open: true }
}))
