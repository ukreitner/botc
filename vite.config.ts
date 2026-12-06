import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// BASE: '/botc/' on GitHub Pages, './' for the Android (Capacitor) bundle.
export default defineConfig({
  base: process.env.BASE ?? './',
  plugins: [react()],
  define: {
    __BUILD_SHA__: JSON.stringify((process.env.GITHUB_SHA ?? 'dev').slice(0, 7)),
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as never);
