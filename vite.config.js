import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);
const { name } = require('./package.json');

export default defineConfig({
  base: './',
  build: {
    emptyOutDir: true,
    outDir: 'dist',
    rollupOptions: {
      input: {
        index: './index.html'
      },
      output: {
        entryFileNames: `js/${name}.min.js`,
        chunkFileNames: `js/${name}.[name].js`,
        assetFileNames: assetInfo => {
          if (assetInfo.names?.some(n => n.endsWith('.css'))) return `css/${name}.min.css`;
          return 'assets/[name][extname]';
        }
      }
    },
    sourcemap: true
  },
  server: {
    open: false,
    port: 8080,
    strictPort: false
  }
});
