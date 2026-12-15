// Local test server for the virtual game: serves the site from this folder's repo and answers
// /api with the real server logic over a store kept in memory. Nothing leaves this machine, and
// pages are served without the analytics tag.
//
//   node server/virtual/dev.mjs [port]

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as rules from '../../virtual/rules.js';
import { createService, memoryStore } from './service.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = Number(process.argv[2] ?? process.env.PORT ?? 8743);
const service = createService({ rules, store: memoryStore() });

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.riv': 'application/octet-stream',
};

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/api') {
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const out = await service.handle(JSON.parse(raw || '{}'));
      res.writeHead(out.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(out.body));
      return;
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if ((await stat(file).catch(() => null))?.isDirectory()) file = path.join(file, 'index.html');
    let body = await readFile(file);
    const ext = path.extname(file);
    if (ext === '.html') {
      body = Buffer.from(body.toString()
        .replace(/\s*<script[^>]*analytics\.js[^>]*><\/script>/g, '')
        .replace(/\s*<!-- Pinterest Tag -->[\s\S]*?<!-- end Pinterest Tag -->/g, ''));
    }
    res.writeHead(200, { 'content-type': types[ext] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch (error) {
    if (error.code === 'ENOENT') { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
    console.error(error);
    res.writeHead(500, { 'content-type': 'text/plain' }).end('Server error');
  }
}).listen(port, () => console.log(`Yoink virtual test server on http://localhost:${port}/virtual/`));
