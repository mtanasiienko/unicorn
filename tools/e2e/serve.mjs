// Статичний сервер кореня репозиторію для e2e-перевірок (абсолютні шляхи /assets/ працюють як на zlit.io).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function serve() {
  return new Promise((res) => {
    const s = createServer(async (req, rsp) => {
      let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (p.endsWith('/')) p += 'index.html';
      try { rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); rsp.end(await readFile(join(ROOT, p))); }
      catch { rsp.writeHead(404); rsp.end('nf'); }
    }).listen(0, '127.0.0.1', () => res(s));
  });
}

