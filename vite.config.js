import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// The build's version, shown in the ops console's Devices and versions report:
// package version + the deployed commit (Vercel sets VERCEL_GIT_COMMIT_SHA).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const sha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7)

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(sha ? `${pkg.version}+${sha}` : pkg.version) },
  server: {
    host: true,
  },
})
