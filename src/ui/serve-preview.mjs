// Antigravity 本番UI・3Dオフィス・ネットワーク統合プレビュー用ローカルサーバー
// Codex管理の serve.mjs を変更せず、同一CSP・同一ルート構造で preview.html を配信する。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const ALLOWED_PREFIXES = ['/src/', '/assets/', '/fixtures/'];

export function createPreviewServer() {
  return createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    let relPath = null;
    if (urlPath === '/' || urlPath === '/preview.html') relPath = 'src/ui/preview.html';
    else if (urlPath === '/sqlite/sql-wasm.js') relPath = 'node_modules/sql.js/dist/sql-wasm.js';
    else if (urlPath === '/sqlite/sql-wasm.wasm') relPath = 'node_modules/sql.js/dist/sql-wasm.wasm';
    else if (ALLOWED_PREFIXES.some(p => urlPath.startsWith(p)) && !urlPath.includes('..')) {
      relPath = urlPath.slice(1);
    }

    if (!relPath) {
      res.writeHead(404).end();
      return;
    }
    try {
      const fullPath = path.join(rootDir, relPath);
      const bytes = await readFile(fullPath);
      const ext = path.extname(fullPath);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      }).end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4174);
  createPreviewServer().listen(port, '127.0.0.1', () => {
    process.stdout.write(`http://127.0.0.1:${port}/\n`);
  });
}
