/**
 * proxy.js — Proxy local para a API do Replicate
 *
 * Uso:
 *   node proxy.js
 *
 * Endpoints:
 *   POST /replicate  → proxy para api.replicate.com (cria predição / polling)
 *   GET  /image?url= → baixa imagem do CDN e devolve ao browser (evita CORS / expiração)
 *
 * Depois abra a demo com o token na URL:
 *   demo-camiseta.html?token=r8_xxx
 */

const http  = require('http');
const https = require('https');
const PORT  = 3131;

// ── helper: faz request HTTPS e retorna { status, headers, buffer } ──────────
function httpsRequest(options, bodyBuffer) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status:  res.statusCode,
        headers: res.headers,
        buffer:  Buffer.concat(chunks)
      }));
    });
    req.on('error', reject);
    if (bodyBuffer) req.write(bodyBuffer);
    req.end();
  });
}

// ── helper: lê body da req como Buffer ───────────────────────────────────────
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ── server ───────────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Prefer');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // ── GET /image?url=https://... ─────────────────────────────────────────────
  if (req.method === 'GET' && req.url.startsWith('/image')) {
    const imageUrl = new URL('http://x' + req.url).searchParams.get('url');
    if (!imageUrl) { res.writeHead(400); res.end('Missing url param'); return; }

    try {
      const parsed  = new URL(imageUrl);
      const { status, headers, buffer } = await httpsRequest({
        hostname: parsed.hostname,
        path:     parsed.pathname + parsed.search,
        method:   'GET',
        headers:  { 'User-Agent': 'replicate-proxy/1.0' }
      });

      const contentType = headers['content-type'] || 'image/png';
      if (status !== 200) { res.writeHead(status); res.end(buffer); return; }

      const dataUri = `data:${contentType};base64,${buffer.toString('base64')}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ dataUri }));
    } catch (err) {
      console.error('/image error:', err.message);
      res.writeHead(502);
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ── POST /replicate ────────────────────────────────────────────────────────
  if (req.method !== 'POST' || req.url !== '/replicate') {
    res.writeHead(404); res.end('Not found'); return;
  }

  let parsed;
  try {
    const bodyBuf = await readBody(req);
    parsed = JSON.parse(bodyBuf.toString('utf8'));
  } catch (err) {
    res.writeHead(400); res.end('Invalid JSON: ' + err.message); return;
  }

  const { token, path, payload, prefer } = parsed;
  const isGet   = !payload;
  const apiPath = path || '/v1/models/google/nano-banana-pro/predictions';

  const reqHeaders = {
    'Authorization': `Bearer ${token}`,
    ...(isGet ? {} : { 'Content-Type': 'application/json' }),
    ...(prefer ? { 'Prefer': prefer } : {})
  };

  let bodyBuffer = null;
  if (!isGet) {
    bodyBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
    reqHeaders['Content-Length'] = bodyBuffer.byteLength;
  }

  console.log(`→ ${isGet ? 'GET' : 'POST'} ${apiPath} (${bodyBuffer ? (bodyBuffer.byteLength/1024).toFixed(0)+' KB' : 'no body'})`);

  try {
    const { status, buffer } = await httpsRequest({
      hostname: 'api.replicate.com',
      path:     apiPath,
      method:   isGet ? 'GET' : 'POST',
      headers:  reqHeaders
    }, bodyBuffer);

    const text = buffer.toString('utf8');
    console.log(`← ${status}`, text.slice(0, 300));

    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(text);
  } catch (err) {
    console.error('Proxy error:', err.message);
    res.writeHead(502);
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, () => {
  console.log(`\n✅  Proxy rodando em http://localhost:${PORT}`);
  console.log(`    POST /replicate  → api.replicate.com`);
  console.log(`    GET  /image?url= → baixa imagem do CDN\n`);
  console.log(`    Abra a demo: demo-camiseta.html?token=r8_...\n`);
});