// The preview server for npm run speed:time. It answers the way production does, so a first open and a second visit
// compare with real life: compressed files, and the headers Vercel sends.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { defineConfig } from 'vite';

// Read from https://glr-hub.com on 2026-12-16: every file, the page itself included, is stored but checked again on
// every visit. Feature 45 changes this on Vercel. Change it here in the same commit.
const CACHE_CONTROL = 'public, max-age=0, must-revalidate';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.pdf': 'application/pdf',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg',
};
const COMPRESSED = new Set(['.html', '.js', '.css', '.svg', '.json']);

function likeProduction(outDir) {
  return {
    name: 'like-production',
    configurePreviewServer(server) {
      const files = new Map();
      for (const entry of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        const raw = readFileSync(path);
        const type = extname(entry.name);
        const compressed = COMPRESSED.has(type);
        files.set(`/${path.slice(outDir.length + 1).replaceAll('\\', '/')}`, {
          type: TYPES[type] || 'application/octet-stream',
          compressed,
          body: compressed ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : raw,
          etag: `"${createHash('md5').update(raw).digest('hex')}"`,
        });
      }
      server.middlewares.use((request, response, next) => {
        const { pathname } = new URL(request.url, 'http://preview');
        if (pathname.startsWith('/api/')) return next();
        const file = files.get(pathname) ?? files.get('/index.html');
        response.setHeader('Cache-Control', CACHE_CONTROL);
        response.setHeader('ETag', file.etag);
        if (request.headers['if-none-match'] === file.etag) {
          response.statusCode = 304;
          return response.end();
        }
        response.setHeader('Content-Type', file.type);
        if (file.compressed) response.setHeader('Content-Encoding', 'br');
        response.setHeader('Content-Length', file.body.length);
        return response.end(file.body);
      });
    },
  };
}

const outDir = resolve(process.env.SPEED_SITE_DIR);

export default defineConfig({
  plugins: [likeProduction(outDir)],
  build: { outDir },
  preview: {
    host: '127.0.0.1',
    port: 4174,
    strictPort: true,
    proxy: { '/api': { target: process.env.SPEED_BACKEND_URL } },
  },
});
