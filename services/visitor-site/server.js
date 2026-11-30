const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { setCorsHeaders, sendText, serveStaticFile } = require('../../shared/http-utils');

const PORT = Number(process.env.VISITOR_PORT || 4004);
const SITE_DIR = process.env.CMS_OUTPUT_DIR || path.resolve(__dirname, '../../generated-site');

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
    res.end(JSON.stringify({ service: 'visitor-site', status: 'ok', port: PORT }));
    return;
  }

  if (!fs.existsSync(path.join(SITE_DIR, 'index.html'))) {
    sendText(
      res,
      503,
      '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui;padding:40px;text-align:center;"><h2>Blog aún no construido</h2><p>Entra a CMS Studio y ejecuta una construcción para publicar el sitio del visitante.</p></body></html>',
      'text/html; charset=utf-8'
    );
    return;
  }

  serveStaticFile(res, SITE_DIR, urlObj.pathname);
});

server.listen(PORT, () => {
  console.log(`[Vista Visitante] Blog público en http://localhost:${PORT} (sirviendo ${SITE_DIR})`);
});
