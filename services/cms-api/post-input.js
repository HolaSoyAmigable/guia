// Validación y normalización de los datos de una publicación (alta y edición).

const v = require('./validators');
const richtext = require('./richtext');

const FONTS = ['sans', 'serif', 'mono'];
const SIZES = ['compact', 'standard', 'large'];
const WIDTHS = ['narrow', 'normal', 'wide'];

function parseJsonSafe(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function normalizeSettings(raw, current = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : current;
  const typo = src.typography || {};
  const seo = src.seo || {};
  const idx = src.index || {};
  return {
    typography: {
      fontFamily: FONTS.includes(typo.fontFamily) ? typo.fontFamily : 'sans',
      fontSize: SIZES.includes(typo.fontSize) ? typo.fontSize : 'standard',
      contentWidth: WIDTHS.includes(typo.contentWidth) ? typo.contentWidth : 'normal',
    },
    seo: {
      metaTitle: v.str(seo.metaTitle, { field: 'metaTitle', max: 120 }),
      metaDescription: v.str(seo.metaDescription, { field: 'metaDescription', max: 320 }),
      keyword: v.str(seo.keyword, { field: 'keyword', max: 80 }),
    },
    index: {
      showToc: idx.showToc !== false,
      includeH3: idx.includeH3 !== false,
      showReadTime: idx.showReadTime !== false,
    },
  };
}

// ¿Tiene el artículo algo que mostrar? (texto, código, lista o imagen)
function hasContent(blocks) {
  return (blocks || []).some((b) => {
    if (b.type === 'image') return !!b.url;
    if (b.type === 'list') return (b.items || []).some((it) => richtext.toPlainText(it).trim());
    if (b.type === 'divider') return false;
    return !!richtext.toPlainText(b.html ?? b.content ?? '').trim() || (b.type === 'code' && !!String(b.content || '').trim());
  });
}

// body: lo que envía el cliente; existing: fila actual de la base (en edición) o null.
function parsePostInput(body, existing = null) {
  const cur = existing || {};
  const pick = (key, curVal, fallback = '') => (body[key] === undefined ? (existing ? curVal : fallback) : body[key]);

  const title = v.str(pick('title', cur.title), { field: 'title', required: true, max: 200 });
  const tags = v.stringList(body.tags === undefined ? parseJsonSafe(cur.tags_json, []) : body.tags, { field: 'tags', maxItems: 15, maxLength: 40 });
  const publishedAt = v.date(pick('publishedAt', cur.published_at, new Date().toISOString().slice(0, 10)), { field: 'publishedAt' });
  const status = body.status === 'published' ? 'published' : body.status === 'draft' ? 'draft' : existing ? cur.status : 'draft';
  const blocks = Array.isArray(body.blocks) ? richtext.sanitizeBlocks(body.blocks) : existing ? parseJsonSafe(cur.blocks_json, []) : [];

  if (status === 'published' && !hasContent(blocks)) {
    throw v.fail('Escribe algo de contenido antes de publicar el artículo.');
  }

  return {
    title,
    subtitle: v.str(pick('subtitle', cur.subtitle), { field: 'subtitle', max: 500 }),
    slugSource: body.slug !== undefined ? v.str(body.slug, { field: 'slug', max: 120 }) || title : existing ? cur.slug : title,
    coverImage: v.url(pick('coverImage', cur.cover_image), { field: 'coverImage', allowRelative: true }),
    category: v.str(pick('category', cur.category, 'General'), { field: 'category', max: 60 }) || 'General',
    tags,
    author: v.str(pick('author', cur.author, 'Administrador'), { field: 'author', max: 120 }) || 'Administrador',
    status,
    publishedAt: publishedAt || new Date().toISOString().slice(0, 10),
    blocks,
    settings: normalizeSettings(body.settings, parseJsonSafe(cur.settings_json, {})),
  };
}

module.exports = { parsePostInput, hasContent };
