import { defineConfig } from 'vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [
    tsconfigPaths(),
    tanstackStart({
      server: {
        preset: 'vercel'
      }
    }),
    viteReact(),
  ],
  build: {
    sourcemap: process.env.VITE_SOURCEMAP === 'true',
  },
});
