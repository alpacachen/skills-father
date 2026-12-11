import { randomBytes } from 'node:crypto';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

const developmentNonce = randomBytes(16).toString('base64');
const devPort = 5177;
const imageOrigins = [
  'https://github.com',
  'https://avatars.githubusercontent.com',
  'https://raw.githubusercontent.com',
  'https://cloudcache.tencent-cloud.com',
  'https://skillhub-1388575217.cos.accelerate.myqcloud.com',
];

const desktopCsp: Plugin = {
  name: 'desktop-csp',
  transformIndexHtml(_, { filename, server }) {
    if (path.basename(filename) !== 'index.html') return;
    const directives = [
      "default-src 'none'",
      server ? `script-src 'self' 'nonce-${developmentNonce}'` : "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: ${imageOrigins.join(' ')}`,
      ...(server ? [`connect-src 'self' ws://127.0.0.1:${devPort}`] : []),
    ];
    return [{
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: directives.join('; ') },
      injectTo: 'head-prepend',
    }];
  },
};

export default defineConfig(({ command }) => ({
  main: {
    // yauzl-promise only uses crc32. Bundle it with Node's implementation so
    // the packaged app does not need a different native addon for each CPU.
    resolve: { alias: { '@node-rs/crc32': 'node:zlib' } },
  },
  preload: {},
  renderer: {
    plugins: [react(), desktopCsp],
    ...(command === 'serve' && { html: { cspNonce: developmentNonce } }),
    server: { host: '127.0.0.1', port: devPort, strictPort: true },
  },
}));
