import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const local = process.env.VITE_USE_FIREBASE_EMULATOR === 'true';

export default defineConfig({
  // The local launcher supplies all client settings, independent of .env files.
  ...(local && { envDir: false }),
  plugins: [
    react(),
    tailwindcss(),
    // Mirror Hono's runtime marker only for the paired local demo stack.
    local && process.env.DEEPER_PLAYTEST_ENABLED === 'true' && {
      name: 'playtest-demo',
      apply: 'serve',
      transformIndexHtml: () => [
        { tag: 'meta', attrs: { name: 'deeper-playtest', content: 'enabled' }, injectTo: 'head' },
      ],
    },
  ],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
  },
  server: {
    fs: {
      deny: [
        '.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.local/**',
        '**/*.log', 'firebase-applet-config.json', `${process.cwd()}/dist/client/**`,
      ],
    },
    proxy: {
      ...(local && {
        '/identitytoolkit.googleapis.com/': 'http://127.0.0.1:9099',
        '/securetoken.googleapis.com/': 'http://127.0.0.1:9099',
        '/emulator/auth/': 'http://127.0.0.1:9099',
      }),
      '/api': {
        target: local ? 'http://127.0.0.1:8787' : 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
});
