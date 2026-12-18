// A tiny static server for local play (browsers do not load ES modules from file://). No dependencies.
//   node serve.mjs [port]        add --lan to reach it from a phone on the same network
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' };
const port = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) ?? 8080);
const host = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1';

createServer(async (request, response) => {
  try {
    const url = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.join(root, url.endsWith('/') ? url + 'index.html' : url);
    // only files inside this folder, and no dot files (.git and friends)
    const inside = path.relative(root, file);
    if (inside.startsWith('..') || path.isAbsolute(inside) || inside.split(path.sep).some((part) => part.startsWith('.'))) throw new Error('outside');
    const body = await readFile(file);
    response.writeHead(200, { 'content-type': `${types[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8` });
    response.end(body);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(port, host, () => console.log(`Wife Rescue: http://localhost:${port}/`));
