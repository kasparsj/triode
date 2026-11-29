import { fileURLToPath } from 'node:url';
import stock from '../../vite.config.js';

export default {
  plugins: stock.plugins,
  define: stock.define,
  resolve: { dedupe: ['three', 'react', 'react-dom'] },
  base: './',
  build: {
    target: 'esnext',
    outDir: '.omx/builds/playground-preview',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('./preview.html', import.meta.url)) },
  },
};
