import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(({ mode }) => ({
  root: 'src/web',
  plugins: [vue()],
  // `--mode http` builds the UI for the test server.
  build: { outDir: mode === 'http' ? '../../dist/web-http' : '../../dist/web', emptyOutDir: true },
  server: {
    // The address `tauri dev` opens (src-tauri/tauri.conf.json).
    port: 1420,
    strictPort: true,
    // A regular expression, because the prefix '/api' also matches the module /api.ts.
    proxy: { '^/api/': { target: 'http://127.0.0.1:4477', changeOrigin: true } },
  },
}));
