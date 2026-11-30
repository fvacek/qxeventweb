import path from "path"
import UnoCSS from 'unocss/vite';
import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';

// import devtools from 'solid-devtools/vite';

export default defineConfig({
  plugins: [
    // devtools(),
    UnoCSS(),
    solidPlugin(),
  ],
  server: {
    port: 3000,
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          // Split vendor libraries into separate chunks
          if (id.includes('node_modules')) {
            if (id.includes('@kobalte/core')) return 'kobalte';
            if (id.includes('libshv-js')) return 'libshv';
            if (id.includes('@solidjs/router')) return 'solid-router';
            if (id.includes('solid-js')) return 'solid-core';
            if (id.includes('class-variance-authority') || 
                id.includes('clsx')) {
              return 'utils';
            }
            // Group remaining smaller vendor libraries
            return 'vendor';
          }
        }
      }
    },
    chunkSizeWarningLimit: 1000
  },
    resolve: {
      alias: {
        "~": path.resolve(__dirname, "./src")
      }
    },
})
