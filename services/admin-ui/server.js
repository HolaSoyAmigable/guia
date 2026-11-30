const http = require('node:http');
const path = require('node:path');
const { setCorsHeaders, serveStaticFile } = require('../../shared/http-utils');

const PORT = Number(process.env.ADMIN_PORT || 4000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  if (urlObj.pathname === '/health') {
    setCorsHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ service: 'admin-ui', status: 'ok', port: PORT }));
    return;
  }

  if (urlObj.pathname === '/config.js') {
    const cfg = {
      CMS_API: process.env.CMS_API_URL || 'http://localhost:4001',
      GENERATOR_API: process.env.GENERATOR_URL || 'http://localhost:8001',
      METRICS_API: process.env.METRICS_URL || 'http://localhost:8000',
      VISITOR_URL: process.env.VISITOR_URL || 'http://localhost:4004',
    };
    setCorsHeaders(res);
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`window.APP_CONFIG = ${JSON.stringify(cfg)};`);
    return;
  }

  serveStaticFile(res, PUBLIC_DIR, urlObj.pathname, path.join(PUBLIC_DIR, 'index.html'));
});

server.listen(PORT, () => {
  console.log(`[Vista Administrador] CMS Studio en http://localhost:${PORT}`);
});
