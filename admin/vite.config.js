import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// css.postcss: its own (empty) settings, so the main site's Tailwind config in the folder above
// isn't picked up.
export default defineConfig({ plugins: [react()], css: { postcss: { plugins: [] } } })
