// Validadores pequeños y sin dependencias para los datos que llegan por la API.
// Cada función lanza un Error con statusCode 400 y un mensaje en español.

function fail(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function str(value, { field, required = false, max = 255, fallback = '' } = {}) {
  if (value === undefined || value === null) {
    if (required) throw fail(`El campo "${field}" es obligatorio.`);
    return fallback;
  }
  const text = String(value).trim();
  if (required && !text) throw fail(`El campo "${field}" es obligatorio.`);
  if (text.length > max) throw fail(`El campo "${field}" no puede superar ${max} caracteres.`);
  return text;
}

// Solo http(s) (o una ruta relativa que empiece con /). Rechaza javascript:, data:, etc.
function url(value, { field, allowRelative = false } = {}) {
  const text = str(value, { field, max: 2048 });
  if (!text) return '';
  if (allowRelative && /^\/(?!\/)[^\s]*$/.test(text)) return text;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw fail(`El campo "${field}" debe ser una URL válida (https://...).`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw fail(`El campo "${field}" debe empezar con http:// o https://.`);
  }
  return parsed.toString();
}

// Acepta una URL de GitHub o solo el nombre de usuario ("octocat").
function githubUrl(value) {
  const text = str(value, { field: 'githubUrl', max: 2048 });
  if (!text) return '';
  if (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(text)) return `https://github.com/${text}`;
  const parsed = url(text, { field: 'githubUrl' });
  if (!/^(www\.)?github\.com$/i.test(new URL(parsed).hostname)) {
    throw fail('El campo "githubUrl" debe apuntar a github.com.');
  }
  return parsed;
}

function email(value, { field = 'email' } = {}) {
  const text = str(value, { field, max: 254 });
  if (text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw fail(`El campo "${field}" no es un correo válido.`);
  return text;
}

function oneOf(value, allowed, { field, fallback }) {
  if (value === undefined || value === null || value === '') return fallback;
  if (!allowed.includes(value)) throw fail(`El campo "${field}" debe ser uno de: ${allowed.join(', ')}.`);
  return value;
}

// YYYY-MM-DD o cadena vacía.
function date(value, { field }) {
  const text = str(value, { field, max: 10 });
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) {
    throw fail(`El campo "${field}" debe tener formato AAAA-MM-DD.`);
  }
  return text;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  return value === true || value === 1 || value === 'true';
}

function int(value, { field, min = 0, max = 100000, fallback = 0 } = {}) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw fail(`El campo "${field}" debe ser un entero entre ${min} y ${max}.`);
  return n;
}

function stringList(value, { field, maxItems = 30, maxLength = 40 } = {}) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw fail(`El campo "${field}" debe ser una lista.`);
  if (value.length > maxItems) throw fail(`El campo "${field}" admite como máximo ${maxItems} elementos.`);
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const text = String(item ?? '').trim();
    if (!text) continue;
    if (text.length > maxLength) throw fail(`Los elementos de "${field}" no pueden superar ${maxLength} caracteres.`);
    const key = text.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(text);
    }
  }
  return out;
}

module.exports = { fail, str, url, githubUrl, email, oneOf, date, bool, int, stringList };
