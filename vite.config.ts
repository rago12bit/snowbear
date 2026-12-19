import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The service worker reads this to keep every built file for offline use.
  build: { manifest: 'asset-manifest.json' },
});
