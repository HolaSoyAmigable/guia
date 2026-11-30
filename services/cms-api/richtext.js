// Contenido enriquecido de las publicaciones.
//
// El editor guarda texto con formato como HTML "inline" (negritas, enlaces, código...).
// Aquí se sanea con una lista blanca para que lo guardado sea siempre seguro, y se
// ofrecen utilidades para insertarlo en el HTML que compila el generador estático.
// El generador (servicio externo) solo recibe texto plano y escapa todo, así que el
// formato se inserta después de compilar, sustituyendo marcadores de posición.

const INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 's', 'code', 'a', 'br', 'sub', 'sup', 'mark']);
const VOID_TAGS = new Set(['br']);
const MAX_DEPTH = 8;
const MAX_BLOCKS = 500;
const MAX_TEXT = 100000;

const BLOCK_TYPES = new Set(['paragraph', 'h2', 'h3', 'code', 'quote', 'image', 'note', 'callout', 'list', 'divider']);

function escapeText(text) {
  return String(text)
    .replace(/&(?!(?:#\d{1,7}|#x[0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,30});)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text) {
  return String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function safeHref(raw) {
  const value = String(raw || '').trim().replace(/&amp;/g, '&');
  if (/^(https?:|mailto:)/i.test(value) || /^\/(?!\/)/.test(value) || value.startsWith('#')) return value;
  return '';
}

function extractHref(attrs) {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs || '');
  return m ? m[1] ?? m[2] ?? m[3] ?? '' : '';
}

// Deja solo etiquetas de formato permitidas. Todo lo demás se elimina (el texto se conserva).
function sanitizeInline(input) {
  const source = String(input ?? '').slice(0, MAX_TEXT);
  const tokens = source.match(/<\/?[a-zA-Z][^>]*>|<|[^<]+/g) || [];
  const stack = [];
  let out = '';

  for (const token of tokens) {
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>$/.exec(token);
    if (!tag) {
      out += escapeText(token);
      continue;
    }
    const closing = tag[1] === '/';
    const name = tag[2].toLowerCase();
    if (!INLINE_TAGS.has(name)) continue;

    if (closing) {
      const idx = stack.lastIndexOf(name);
      if (idx === -1) continue;
      while (stack.length > idx) out += `</${stack.pop()}>`;
      continue;
    }
    if (name === 'br') {
      out += '<br>';
      continue;
    }
    if (stack.length >= MAX_DEPTH) continue;
    if (name === 'a') {
      const href = safeHref(extractHref(tag[3]));
      if (!href) continue;
      out += `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">`;
    } else {
      out += `<${name}>`;
    }
    if (!VOID_TAGS.has(name)) stack.push(name);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out;
}

// HTML inline -> texto plano (para extractos, SEO y tiempo de lectura).
function toPlainText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function cleanUrl(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/^https?:\/\//i.test(text) || /^\/(?!\/)/.test(text)) return text.slice(0, 2048);
  return '';
}

// Sanea la lista de bloques de un artículo antes de guardarla.
// Conserva el resto de campos que use el editor, pero fuerza que los textos con formato sean seguros.
function sanitizeBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  const out = [];
  for (const raw of blocks.slice(0, MAX_BLOCKS)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const type = String(raw.type || 'paragraph');
    if (!BLOCK_TYPES.has(type)) continue;

    const block = { ...raw, type, id: String(raw.id || `b${out.length + 1}-${Math.random().toString(36).slice(2, 8)}`).slice(0, 64) };

    if (typeof block.html === 'string') block.html = sanitizeInline(block.html);
    if (type === 'list') {
      const items = Array.isArray(block.items) ? block.items : String(block.content || '').split('\n');
      block.items = items.map((it) => sanitizeInline(it)).filter((it) => toPlainText(it).trim()).slice(0, 200);
      block.ordered = block.ordered === true;
    }
    if (type === 'image') {
      block.url = cleanUrl(block.url || block.content);
      if (block.content !== undefined) block.content = block.url;
      if (typeof block.caption === 'string') block.caption = block.caption.slice(0, 300);
    }
    for (const key of ['content', 'cite', 'author', 'language', 'caption']) {
      if (typeof block[key] === 'string') block[key] = block[key].slice(0, MAX_TEXT);
    }
    out.push(block);
  }
  return out;
}

// --- Marcadores de posición ---------------------------------------------------

function listToHtml(block) {
  const tag = block.ordered ? 'ol' : 'ul';
  return `<${tag} class="rich-list">${(block.items || []).map((it) => `<li>${it}</li>`).join('')}</${tag}>`;
}

function newToken(map) {
  return `RICHTOKEN${map.size + 1}X`;
}

// Registra el contenido con formato de un bloque y devuelve el texto marcador que se envía al generador.
// Devuelve null si el bloque no necesita formato (se envía como texto plano normal).
function registerRich(map, block) {
  if (block.type === 'list') {
    const token = newToken(map);
    map.set(token, {
      html: listToHtml(block),
      plain: (block.items || []).map((it) => `- ${toPlainText(it)}`).join('\n'),
      replaceParagraph: true,
    });
    return token;
  }
  if (typeof block.html === 'string' && block.html) {
    const token = newToken(map);
    map.set(token, { html: block.html, plain: toPlainText(block.html), replaceParagraph: false });
    return token;
  }
  return null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// El generador incluye el código fuente (.qmd) en un <details> plegable. Ahí los marcadores
// se reemplazan por texto plano (escapado) para no inyectar etiquetas dentro de un <pre>.
const SOURCE_PANEL = /<details class="qmd-source">[\s\S]*?<\/details>/;

// Sustituye los marcadores en el HTML compilado por el contenido con formato.
function applyRich(compiledHtml, map) {
  let panel = '';
  let out = compiledHtml.replace(SOURCE_PANEL, (match) => {
    panel = match;
    return '<!--QMD-SOURCE-PANEL-->';
  });

  for (const [token, entry] of map) {
    if (entry.replaceParagraph) {
      const re = new RegExp(`<p[^>]*>\\s*${escapeRegExp(token)}\\s*</p>`, 'g');
      out = out.replace(re, () => entry.html);
    } else {
      out = out.split(token).join(entry.html);
    }
    panel = panel.split(token).join(escapeText(entry.plain || ''));
  }
  return panel ? out.replace('<!--QMD-SOURCE-PANEL-->', () => panel) : out;
}

module.exports = { sanitizeInline, sanitizeBlocks, toPlainText, registerRich, applyRich, BLOCK_TYPES };
