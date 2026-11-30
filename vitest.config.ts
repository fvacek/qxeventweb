/// <reference types="vitest" />
import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '~': path.resolve(__dirname, './src'),
    },
  },
  // Solid's browser build: the server build, picked under node, never runs effects.
  ssr: {
    resolve: { conditions: ['browser', 'development'], externalConditions: ['browser', 'development'] },
  },
  test: {
    globals: true,
    environment: 'node', // or 'jsdom' for browser tests
    server: { deps: { inline: [/solid-js/] } },
  },
});
