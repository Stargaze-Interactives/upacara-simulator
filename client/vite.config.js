import { defineConfig } from 'vite';
// base './' lets the build work under any path (Vercel, dll.).
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 900 } });
