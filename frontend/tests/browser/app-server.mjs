// Shërben dosjen e ndërtuar me të njëjtat rregulla si vercel.json (ridrejtimi te index.html dhe kokat e sigurisë)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const config = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../../vercel.json', import.meta.url)), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// E njëjta politikë sigurie si në prodhim, me adresën e serverit të simuluar në vend të *.supabase.co
const local = (value) => value.replaceAll('wss://*.supabase.co', 'ws://127.0.0.1:*').replaceAll('https://*.supabase.co', 'http://127.0.0.1:*');
const match = (source, pathname) => new RegExp(`^${source}$`).test(pathname);

export const startApp = async (dir, port) => {
  const state = { dir };
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const headers = Object.assign({}, ...config.headers.filter((h) => match(h.source, pathname)).map((h) => Object.fromEntries(h.headers.map((x) => [x.key, local(x.value)]))));
    let file = path.join(state.dir, path.normalize(pathname));
    if (!file.startsWith(state.dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (!config.rewrites.some((r) => match(r.source, pathname))) return res.writeHead(404, headers).end('Not found');
      file = path.join(state.dir, 'index.html');
    }
    return res.writeHead(200, { ...headers, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { state, close: () => (server.closeAllConnections(), server.close()) };
};
