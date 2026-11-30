const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
};

const ALLOWED_ORIGINS = (
  process.env.CORS_ORIGINS ||
  'http://localhost:4000,http://127.0.0.1:4000,http://localhost:4004,http://127.0.0.1:4004'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
}

function setCorsHeaders(res) {
  setSecurityHeaders(res);
  const origin = res.req && res.req.headers && res.req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function sendJson(res, statusCode, data) {
  setCorsHeaders(res);
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendText(res, statusCode, text, contentType = 'text/plain; charset=utf-8') {
  setCorsHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function readBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return; // se descarta el resto para poder responder 413
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(httpError(413, 'Payload demasiado grande'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(httpError(400, 'El cuerpo de la petición no es JSON válido.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, baseDir, requestPath, fallbackFile = null) {
  let cleanPath;
  try {
    cleanPath = decodeURIComponent(requestPath.split('?')[0]);
  } catch {
    sendJson(res, 400, { error: 'URL inválida' });
    return;
  }
  const root = path.resolve(baseDir);
  const rel = cleanPath.replace(/^[/\\]+/, '');
  let filePath = path.resolve(root, rel || 'index.html');
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    sendJson(res, 403, { error: 'Acceso denegado' });
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (fallbackFile && fs.existsSync(fallbackFile)) {
      filePath = fallbackFile;
    } else {
      sendJson(res, 404, { error: 'Archivo no encontrado' });
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  setCorsHeaders(res);
  const stream = fs.createReadStream(filePath);
  stream.once('open', () => {
    res.writeHead(200, { 'Content-Type': contentType });
    stream.pipe(res);
  });
  stream.once('error', () => {
    if (!res.headersSent) sendJson(res, 500, { error: 'No se pudo leer el archivo.' });
    else res.destroy();
  });
}

function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'articulo';
}

module.exports = {
  httpError,
  setCorsHeaders,
  sendJson,
  sendText,
  readBody,
  serveStaticFile,
  slugify,
};
