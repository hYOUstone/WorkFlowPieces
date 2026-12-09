import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'API_PROXY_TARGET');
  const server = {
    host: '127.0.0.1',
    port: 4200,
    strictPort: true,
    proxy: {
      '/api': { target: env.API_PROXY_TARGET || 'http://127.0.0.1:3001' }
    }
  };
  return { server, preview: server };
});
