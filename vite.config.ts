import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  publicDir: false,
  test: { environment: 'node' },
});
