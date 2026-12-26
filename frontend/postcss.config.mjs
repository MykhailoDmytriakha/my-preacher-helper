import { fileURLToPath } from 'node:url';

/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: {
    tailwindcss: {},
    [fileURLToPath(new URL('./scripts/postcss-page-width.cjs', import.meta.url))]: {},
  },
};

export default config;
