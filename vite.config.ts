import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// BASE_PATH is set by the Pages workflow to "/<repo>/".
export default defineConfig(({ command, isPreview }) => ({
  plugins: [react()],
  base: process.env.BASE_PATH || (command === 'build' || isPreview ? '/gp-flow/' : '/'),
  server: { port: 5173, strictPort: true },
}));
