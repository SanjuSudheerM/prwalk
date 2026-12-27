import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  // The map code is shared with the command-line tool, one folder up. Only that folder and the logos are served.
  resolve: { alias: { '@prwalk': dir('../src'), '@': dir('./src') } },
  // One script and one stylesheet with the fonts inside, so prwalk --app can put the whole app in one file.
  build: { assetsInlineLimit: Number.MAX_SAFE_INTEGER, rolldownOptions: { output: { codeSplitting: false } } },
  server: { fs: { allow: [dir('.'), dir('../src'), dir('../assets/brand')] } },
  test: { environment: 'jsdom', setupFiles: './src/vitest-setup.ts' },
})
