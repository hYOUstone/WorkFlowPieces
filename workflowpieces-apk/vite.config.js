import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('../', import.meta.url)), 'API_PROXY_TARGET');
  const server = {
    host: '127.0.0.1',
    port: 4200,
    strictPort: true,
    proxy: {
      '/api': { target: env.API_PROXY_TARGET || 'http://127.0.0.1:3000' }
    }
  };
  return { server, preview: server };
});
