import { defineConfig } from 'vite';

export default defineConfig({
  base: '/torpedo-riptide/',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
