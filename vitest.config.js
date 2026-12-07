import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The site's browser files live in public/; tests import them directly.
  publicDir: false,
  resolve: { alias: { 'cloudflare:email': new URL('./test/stubs/cloudflare-email.js', import.meta.url).pathname } },
});
