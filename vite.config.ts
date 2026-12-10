import { defineConfig } from 'vite'

// Logseq loads dist/index.html from disk, so asset URLs must be relative.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
  },
})
