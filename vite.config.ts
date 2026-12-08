import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Bind Vite to the same port the browser uses.
      // When the browser opens on port 3001 but Vite listens on 3000 the HMR
      // WebSocket fails, Vite triggers a full page reload, and any in-flight
      // XHR PUT to Cloudflare R2 is aborted — causing upload failures.
      port: 3001,
      // Allow Vite to fall back to the next free port if 3001 is taken.
      strictPort: false,
      hmr: process.env.DISABLE_HMR === 'true'
        ? false
        : {
            // Tell the browser-side HMR client which port to connect to.
            // Must match the port the browser uses to open the app.
            clientPort: 3001,
          },
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
