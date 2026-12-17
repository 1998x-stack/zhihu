// Tiny CORS-open HTTP receiver so the zhihu page (https) can POST its dataset
// directly to the local host filesystem (http://127.0.0.1:8921 is treated as
// trustworthy by Chrome, so mixed-content is allowed; CORS handled here).
import { createServer } from 'node:http';
import { writeFileSync, mkdirSync } from 'node:fs';

const PORT = Number(process.env.PORT || 8921);
const DEST = process.env.DEST || '/Users/x/Desktop/projects/zhihu-follow/raw/_incoming.json';

const server = createServer((req, res) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  if (req.method !== 'POST') { res.writeHead(405, cors); res.end('nope'); return; }
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 200e6) req.destroy(); });
  req.on('end', () => {
    try {
      const dest = req.url.includes('objects') && req.url.includes('questions')
        ? DEST.replace('_incoming', 'followed_questions')
        : DEST;
      mkdirSync(dest.slice(0, dest.lastIndexOf('/')) || '.', { recursive: true });
      writeFileSync(dest, body);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: body.length, dest }));
    } catch (e) { res.writeHead(500, cors); res.end(JSON.stringify({ ok: false, err: String(e && e.message) })); }
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`receiver on :${PORT} -> ${DEST}`));