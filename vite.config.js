import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: {
      'three/addons/': new URL('./node_modules/three/examples/jsm/', import.meta.url).pathname,
    },
  },
  server: { host: true },
});
