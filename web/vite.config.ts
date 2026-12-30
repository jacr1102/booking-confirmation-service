import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const proxyTo = (target: string, prefix: string) => ({
  target,
  rewrite: (path: string) => path.replace(prefix, ''),
});

export default defineConfig({
  plugins: [react()],
  server: {
    // Mirrors nginx.conf, so the browser code uses the same paths in both environments.
    proxy: {
      '/api': proxyTo('http://127.0.0.1:3000', '/api'),
      '/device': proxyTo('http://127.0.0.1:3001', '/device'),
    },
  },
  test: { environment: 'jsdom', include: ['test/**/*.test.tsx'] },
});
