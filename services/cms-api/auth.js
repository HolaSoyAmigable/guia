const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const SECRET_FILE = path.join(process.env.CMS_DATA_DIR || path.join(__dirname, 'data'), 'auth-secret');

function loadSecret() {
  if (process.env.CMS_AUTH_SECRET) return process.env.CMS_AUTH_SECRET;
  try {
    return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } catch {
    const secret = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
    fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
    return secret;
  }
}

const SECRET = loadSecret();

function sign(payloadB64) {
  return crypto.createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
}

// Huella del hash de contraseña: si cambia la contraseña, los tokens anteriores dejan de valer.
function fingerprint(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 16);
}

function createToken(email, passwordHash) {
  const payload = Buffer.from(JSON.stringify({ sub: email, fp: fingerprint(passwordHash), exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function verifyToken(token) {
  const [payload, signature] = String(token || '').split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function getBearerToken(req) {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

// Limite simple de intentos de login por IP (ventana de 15 min).
const attempts = new Map();
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

function loginAllowed(ip) {
  const entry = attempts.get(ip);
  if (!entry || Date.now() - entry.start > WINDOW_MS) return true;
  return entry.count < MAX_ATTEMPTS;
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) attempts.set(ip, { start: now, count: 1 });
  else entry.count++;
}

function clearLoginFailures(ip) {
  attempts.delete(ip);
}

module.exports = { fingerprint, createToken, verifyToken, getBearerToken, loginAllowed, recordLoginFailure, clearLoginFailures };
