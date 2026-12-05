import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { AI_HTTP_TIMEOUT_MS } from './modules/ai/shared/index';
import { DEFAULT_PORT } from './server/local-service';
const apiPort = process.env.PORT || String(DEFAULT_PORT);
const webPort = process.env.WEB_PORT || '5173';
if (!/^\d+$/.test(apiPort) || Number(apiPort) < 1 || Number(apiPort) > 65535)
  throw new Error('PORT 必须是 1 至 65535 的端口号。');
if (!/^\d+$/.test(webPort) || Number(webPort) < 1 || Number(webPort) > 65535)
  throw new Error('WEB_PORT 必须是 1 至 65535 的端口号。');
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      treeshake: {
        // shared/ 下出口（index.ts）与页面/栏目登记文件（page-routes.ts、pages.ts、field-names.ts）保留加载副作用，
        // 避免整条登记链被裁掉；其余纯 schema/工具文件没被用到时摇掉，免得经 index.ts 引轻量常量把整套 zod 校验打进首屏
        moduleSideEffects: (id) => {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/shared/')) return true;
          return /(?:^|\/)(?:index|page-routes|pages|field-names)\.ts$/.test(normalized);
        },
      },
    },
  },
  server: {
    port: Number(webPort),
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${Number(apiPort)}`,
        timeout: AI_HTTP_TIMEOUT_MS,
        proxyTimeout: AI_HTTP_TIMEOUT_MS,
      },
    },
  },
});

