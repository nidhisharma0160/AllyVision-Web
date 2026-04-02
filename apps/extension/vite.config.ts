import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './public/manifest.json';

const popupHtml = decodeURIComponent(new URL('./src/popup/index.html', import.meta.url).pathname);
const developerHtml = decodeURIComponent(new URL('./src/developer/index.html', import.meta.url).pathname);

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  resolve: {
    alias: {
      '@': decodeURIComponent(new URL('./src', import.meta.url).pathname),
      '@shared': decodeURIComponent(new URL('../../packages/shared/src', import.meta.url).pathname)
    }
  },
  build: {
    outDir: 'dist-extension',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: popupHtml,
        developer: developerHtml
      }
    }
  }
});