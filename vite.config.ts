import { defineConfig } from 'vite'
export default defineConfig({
  root: 'ui',
  base: './',
  build: {
    outDir: '../web',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { output: { entryFileNames: 'app.js', assetFileNames: 'app.[ext]' } },
  },
})
