const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, DATA_DIR, hashPassword, verifyPassword, isLegacyHash, rowToPost } = require('./db');
const siteRender = require('./site/render');
const richtext = require('./richtext');
const portfolioRoutes = require('./routes/portfolio');
const statsRoutes = require('./routes/stats');
const { parsePostInput } = require('./post-input');
const v = require('./validators');
const { fingerprint, createToken, verifyToken, getBearerToken, loginAllowed, recordLoginFailure, clearLoginFailures } = require('./auth');
const { setCorsHeaders, sendJson, readBody, serveStaticFile, slugify } = require('../../shared/http-utils');

const PORT = Number(process.env.CMS_API_PORT || 4001);
const GENERATOR_URL = process.env.GENERATOR_URL || 'http://localhost:8001';
const METRICS_URL = process.env.METRICS_URL || 'http://localhost:8000';
const METRICS_BEACON_KEY = process.env.METRICS_BEACON_KEY || 'pk_live_dev_00000000000000000000000000000000';
const VISITOR_URL = process.env.VISITOR_URL || 'http://localhost:4004';
const PUBLIC_API_URL = (process.env.PUBLIC_API_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const BEACON_DEBUG = process.env.BEACON_DEBUG === 'true';
const GENERATOR_WAKE_TIMEOUT_MS = Number(process.env.GENERATOR_WAKE_TIMEOUT_MS || 90000);
const METRICS_ADMIN_KEY = process.env.METRICS_ADMIN_KEY || '';
const GENERATOR_API_KEY = process.env.GENERATOR_API_KEY || '';

const METRICS_TIMEOUT_MS = Number(process.env.METRICS_TIMEOUT_MS || 60000);
const GENERATOR_TIMEOUT_MS = Number(process.env.GENERATOR_TIMEOUT_MS || 120000);

async function generatorFetch(url, options = {}, timeoutMs = GENERATOR_TIMEOUT_MS) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new Error(`Tiempo de espera agotado (${timeoutMs} ms) al contactar ${url}`);
    }
    throw new Error(`No se pudo conectar con ${url}: ${err.message}`);
  }
}

async function readJsonSafe(resp) {
  const text = await resp.text();
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text.slice(0, 200) || `Respuesta vacía (HTTP ${resp.status})` };
  }
}

function generatorHeaders(extra = {}) {
  return GENERATOR_API_KEY ? { ...extra, 'X-API-Key': GENERATOR_API_KEY } : extra;
}

// HTML compilado por el generador (sin decorar): permite reconstruir las páginas sin volver a compilar.
const COMPILED_DIR = path.join(DATA_DIR, 'compiled');
const UPLOADS_DIR = process.env.CMS_UPLOADS_DIR || path.join(__dirname, 'uploads');
const OUTPUT_DIR = process.env.CMS_OUTPUT_DIR || path.resolve(__dirname, '../../generated-site');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(COMPILED_DIR, { recursive: true });
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const TEMPLATES = [
  {
    id: 'clasico',
    name: 'Blog Clásico',
    description: 'Diseño editorial tradicional (Motor Quarto · tema journal) con cabecera centrada y lectura clásica.',
    accent: '#4f46e5',
    engine: 'quarto',
    themePreset: 'journal',
    themeConfig: {
      primary_color: '#4f46e5',
      background_color: '#f8fafc',
      card_background: '#ffffff',
      text_color: '#1e293b',
      font_family: "Georgia, 'Times New Roman', serif",
      max_width: '820px',
    },
  },
  {
    id: 'minimalista',
    name: 'Blog Minimalista',
    description: 'Tipografía limpia de lectura profunda (Motor Quarto · tema litera) con amplios márgenes.',
    accent: '#18181b',
    engine: 'quarto',
    themePreset: 'litera',
    themeConfig: {
      primary_color: '#18181b',
      background_color: '#ffffff',
      card_background: '#fafafa',
      text_color: '#18181b',
      font_family: "'Inter', system-ui, sans-serif",
      max_width: '760px',
    },
  },
  {
    id: 'creativo',
    name: 'Blog Creativo',
    description: 'Acentos violetas vibrantes y tarjetas estilizadas (Motor Quarto · tema cosmo creativo).',
    accent: '#9333ea',
    engine: 'quarto',
    themePreset: 'cosmo',
    themeConfig: {
      primary_color: '#9333ea',
      background_color: '#faf5ff',
      card_background: '#ffffff',
      text_color: '#1e1b4b',
      font_family: 'system-ui, -apple-system, sans-serif',
      max_width: '880px',
    },
  },
  {
    id: 'moderno',
    name: 'Blog Moderno',
    description: 'Layout contemporáneo con acentos azules e índice automático (Motor Quarto · tema cosmo moderno).',
    accent: '#2563eb',
    engine: 'quarto',
    themePreset: 'cosmo',
    themeConfig: {
      primary_color: '#2563eb',
      background_color: '#f3f6fb',
      card_background: '#ffffff',
      text_color: '#0f172a',
      font_family: 'system-ui, -apple-system, sans-serif',
      max_width: '880px',
    },
  },
];

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// Determina el tipo real por los primeros bytes (no confía en el prefijo data:image/...).
function detectImageType(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) return 'gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveVisitorImage(url) {
  if (!url) return '';
  const match = String(url).match(/\/uploads\/([^/?#]+)$/);
  if (match) return `/uploads/${match[1]}`;
  return url;
}

function currentBeaconKey() {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'beacon_key'").get();
  return row?.value || METRICS_BEACON_KEY;
}

// beacon.js (servicio de métricas) envía las visitas con navigator.sendBeacon, que usa credenciales
// CORS; el servicio no las permite y el navegador bloquea el envío en silencio. Este ajuste hace que,
// solo para /v1/collect, se use el plan B del propio beacon.js (fetch sin credenciales), que sí funciona.
const SEND_BEACON_FIX = "<script>(function(){var o=navigator.sendBeacon;if(o){navigator.sendBeacon=function(u){return String(u).indexOf('/v1/collect')>-1?false:o.apply(navigator,arguments)}}})()</script>";

function buildBeaconTag(siteSlug) {
  return `${SEND_BEACON_FIX}<script defer src="${METRICS_URL}/v1/beacon.js" data-key="${escapeHtml(currentBeaconKey())}" data-site="${escapeHtml(siteSlug)}" data-endpoint="${METRICS_URL}/v1/collect"${BEACON_DEBUG ? ' data-debug="true"' : ''}></script>`;
}

function mapPostToGeneratorPayload(post, blog, template, richMap = new Map()) {
  const settings = post.settings || {};
  const typography = settings.typography || {};
  const indexCfg = settings.index || {};

  const widthMap = { narrow: '680px', normal: '820px', wide: '960px' };
  const fontMap = {
    sans: 'system-ui, -apple-system, sans-serif',
    serif: "Georgia, 'Times New Roman', serif",
    mono: "'JetBrains Mono', ui-monospace, monospace",
  };

  const theme = {
    ...template.themeConfig,
    ...(typography.fontFamily ? { font_family: fontMap[typography.fontFamily] || template.themeConfig.font_family } : {}),
    ...(typography.contentWidth ? { max_width: widthMap[typography.contentWidth] || template.themeConfig.max_width } : {}),
  };

  const canvasBlocks = [];
  let order = 0;

  if (post.coverImage) {
    canvasBlocks.push({
      block_id: `cover-${post.id}`,
      block_type: 'IMAGE',
      order_index: order++,
      content_payload: { url: resolveVisitorImage(post.coverImage), caption: post.title },
    });
  }

  canvasBlocks.push({
    block_id: `title-${post.id}`,
    block_type: 'HEADING',
    order_index: order++,
    content_payload: { level: 1, text: post.title },
  });

  if (post.subtitle) {
    canvasBlocks.push({
      block_id: `subtitle-${post.id}`,
      block_type: 'PARAGRAPH',
      order_index: order++,
      content_payload: { text: post.subtitle },
    });
  }

  for (const blk of post.blocks || []) {
    const t = blk.type || 'paragraph';
    if (t === 'h2') {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'HEADING',
        order_index: order++,
        content_payload: { level: 2, text: blk.content || '' },
      });
    } else if (t === 'h3') {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'HEADING',
        order_index: order++,
        content_payload: { level: 3, text: blk.content || '' },
      });
    } else if (t === 'code') {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'CODE',
        order_index: order++,
        content_payload: { language: blk.language || 'text', code: blk.content || '' },
      });
    } else if (t === 'quote') {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'QUOTE',
        order_index: order++,
        content_payload: { text: richtext.registerRich(richMap, blk) || blk.content || '', author: blk.cite || blk.author || '' },
      });
    } else if (t === 'image') {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'IMAGE',
        order_index: order++,
        content_payload: { url: resolveVisitorImage(blk.url || blk.content || ''), caption: blk.caption || 'Imagen' },
      });
    } else if (t === 'note') {
      const label = blk.variant === 'warning' ? 'Importante' : blk.variant === 'tip' ? 'Consejo' : 'Nota';
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'SECTION',
        order_index: order++,
        content_payload: { title: label, text: richtext.registerRich(richMap, blk) || blk.content || '' },
      });
    } else if (t === 'list') {
      const items = Array.isArray(blk.items) ? blk.items : String(blk.content || '').split('\n').filter(Boolean);
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'PARAGRAPH',
        order_index: order++,
        content_payload: {
          text: richtext.registerRich(richMap, { ...blk, items: items.map((x) => richtext.sanitizeInline(x)) }) || items.map((x) => `• ${x}`).join('\n'),
        },
      });
    } else if (t === 'divider') {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'PARAGRAPH',
        order_index: order++,
        content_payload: { text: '———' },
      });
    } else {
      canvasBlocks.push({
        block_id: blk.id,
        block_type: 'PARAGRAPH',
        order_index: order++,
        content_payload: { text: richtext.registerRich(richMap, blk) || blk.content || '' },
      });
    }
  }

  return {
    document_id: `doc-${post.id}`,
    slug: post.slug,
    content_type: 'DEV_BLOG',
    engine_hint: template.engine || 'quarto',
    async_mode: false,
    frozen_template: {
      engine: template.engine || 'quarto',
      template_id: template.id,
      theme,
      layout_structure: {
        regions: indexCfg.showToc !== false ? ['header', 'toc', 'main', 'footer'] : ['header', 'main', 'footer'],
      },
    },
    canvas_blocks: canvasBlocks,
    metadata_values: {
      title: post.title,
      author: post.author || 'Administrador',
      category: post.category || 'General',
      published_at: post.publishedAt,
      theme: template.themePreset || 'cosmo',
      toc: indexCfg.showToc !== false,
    },
  };
}

function renderPausedHtml(blog) {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><title>${escapeHtml(blog.name)} · En pausa</title></head>
<body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;background:#f8fafc;margin:0;">
<div style="background:#fff;padding:36px;border-radius:16px;border:1px solid #e2e8f0;text-align:center;max-width:460px;">
  <h2>${escapeHtml(blog.name)}</h2>
  <p style="color:#64748b;">Este blog se encuentra pausado temporalmente.</p>
</div></body></html>`;
}

function copyUploadsToVisitorSite() {
  const targetDir = path.join(OUTPUT_DIR, 'uploads');
  fs.mkdirSync(targetDir, { recursive: true });
  let count = 0;
  for (const file of fs.readdirSync(UPLOADS_DIR)) {
    const src = path.join(UPLOADS_DIR, file);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(targetDir, file));
      count++;
    }
  }
  return count;
}

function logActivity(action, detail, actor = 'Administrador') {
  db.prepare(`
    INSERT INTO activity_log (action, detail, actor, created_at)
    VALUES (?, ?, ?, ?)
  `).run(action, detail, actor, new Date().toISOString());
}

// Cola: solo un build a la vez, para que numeración y archivos no se pisen.
let buildQueue = Promise.resolve();

function triggerBuild(triggeredBy = 'Administrador', options = {}) {
  const run = buildQueue.then(() => runBuild(triggeredBy, options));
  buildQueue = run.catch(() => {});
  return run;
}

function replaceDirAtomically(stagingDir, liveDir) {
  const oldDir = `${liveDir}.old-${Date.now()}`;
  const hadLive = fs.existsSync(liveDir);
  if (hadLive) fs.renameSync(liveDir, oldDir);
  try {
    fs.renameSync(stagingDir, liveDir);
  } catch (err) {
    if (hadLive) fs.renameSync(oldDir, liveDir);
    throw err;
  }
  if (hadLive) fs.rmSync(oldDir, { recursive: true, force: true });
}

async function runBuild(triggeredBy, options = {}) {
  const pagesOnly = options.pagesOnly === true;
  const blogRow = db.prepare('SELECT * FROM blog_settings WHERE id = 1').get();
  const publishedRows = db
    .prepare("SELECT * FROM posts WHERE status = 'published' ORDER BY published_at DESC, id DESC")
    .all();
  const posts = publishedRows.map(rowToPost);
  const template = TEMPLATES.find((t) => t.id === blogRow.template_id) || TEMPLATES[3];

  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  let buildId;
  let nextBuildNumber;
  try {
    const lastBuild = db.prepare('SELECT MAX(build_number) AS maxNum FROM builds').get();
    nextBuildNumber = (lastBuild?.maxNum || 0) + 1;
    const info = db
      .prepare(`
        INSERT INTO builds (build_number, template_id, status, published_posts_count, triggered_by, output_url, logs, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        nextBuildNumber,
        blogRow.template_id,
        'pending',
        posts.length,
        triggeredBy,
        VISITOR_URL,
        `[${now}] Iniciando Construcción #${nextBuildNumber}...`,
        now
      );
    buildId = info.lastInsertRowid;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const logs = [
    `[${now}] Iniciando Construcción #${nextBuildNumber}...`,
    `[${now}] Generador externo: ${GENERATOR_URL} (motor: ${template.engine}, plantilla: ${template.name})`,
    `[${now}] Baliza de métricas: ${METRICS_URL}/v1/beacon.js (sitio: ${blogRow.slug})`,
  ];

  const stagingDir = `${OUTPUT_DIR}.staging`;
  let status = 'success';

  try {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    const stagingPosts = path.join(stagingDir, 'posts');
    fs.mkdirSync(stagingPosts, { recursive: true });

    const copiedUploads = copyUploadsToVisitorSite();
    if (copiedUploads > 0) {
      logs.push(`[${new Date().toISOString()}] Copiados ${copiedUploads} archivos multimedia locales a /uploads.`);
    }

    const blogObj = {
      name: blogRow.name,
      description: blogRow.description,
      slug: blogRow.slug,
      templateId: blogRow.template_id,
      siteStatus: blogRow.site_status,
    };

    if (blogRow.site_status === 'paused') {
      fs.writeFileSync(path.join(stagingDir, 'index.html'), renderPausedHtml(blogObj), 'utf8');
      logs.push(`[${new Date().toISOString()}] Sitio en mantenimiento: generado index.html de pausa.`);
    } else {
      const siteData = portfolioRoutes.loadSiteData();
      const siteCtx = {
        blog: blogObj,
        profile: siteData.profile,
        projects: siteData.projects,
        education: siteData.education,
        posts: posts.map(portfolioRoutes.postSummary),
        beaconTag: buildBeaconTag(blogObj.slug),
      };

      // Los servicios gratuitos (Render) tardan hasta ~1 minuto en despertar: se avisa antes de compilar.
      if (posts.length > 0 && !pagesOnly) {
        try {
          await generatorFetch(`${GENERATOR_URL}/health`, { headers: generatorHeaders() }, GENERATOR_WAKE_TIMEOUT_MS);
        } catch (wakeErr) {
          logs.push(`[${new Date().toISOString()}] Aviso: el generador no respondió a /health (${wakeErr.message}). Se intentará compilar de todos modos.`);
        }
      }

      const failedPosts = [];
      const okPosts = [];
      const livePostsDir = path.join(OUTPUT_DIR, 'posts');

      for (const post of pagesOnly ? [] : posts) {
        try {
          const richMap = new Map();
          const genPayload = mapPostToGeneratorPayload(post, blogObj, template, richMap);
          const genResp = await generatorFetch(`${GENERATOR_URL}/api/v1/pages`, {
            method: 'POST',
            headers: generatorHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(genPayload),
          });
          const genData = await readJsonSafe(genResp);
          if (!genResp.ok) {
            throw new Error(
              (typeof genData.detail === 'string' ? genData.detail : JSON.stringify(genData.detail)) ||
                `Error HTTP ${genResp.status} en static-sites-generator`
            );
          }

          const contentResp = await generatorFetch(`${GENERATOR_URL}${genData.output_url}`, { headers: generatorHeaders() });
          if (!contentResp.ok) {
            throw new Error(`No se pudo descargar el contenido compilado de ${genData.page_id}`);
          }
          const compiledHtml = richtext.applyRich(await contentResp.text(), richMap);

          let verifyData = { status: 'UNKNOWN' };
          try {
            const verifyResp = await generatorFetch(`${GENERATOR_URL}/api/v1/pages/${genData.page_id}/verify?auto_repair=true`, {
              headers: generatorHeaders(),
            });
            if (verifyResp.ok) verifyData = await verifyResp.json();
          } catch {
            // La verificación es informativa; no bloquea la publicación.
          }

          fs.writeFileSync(path.join(COMPILED_DIR, `${post.slug}.html`), compiledHtml, 'utf8');
          const finalPostHtml = siteRender.decoratePost(compiledHtml, siteCtx, post);
          fs.writeFileSync(path.join(stagingPosts, `${post.slug}.html`), finalPostHtml, 'utf8');
          okPosts.push(post);

          logs.push(
            `[${new Date().toISOString()}] Compilado /posts/${post.slug}.html -> page_id=${genData.page_id}, build_id=${genData.build_id}, sha256=${(genData.checksum_sha256 || '').slice(0, 12)}..., integridad=${verifyData.status}`
          );
        } catch (postErr) {
          failedPosts.push(post);
          // Conserva la versión anterior de este post (compilada o publicada), si existe.
          const cachedRaw = path.join(COMPILED_DIR, `${post.slug}.html`);
          const previous = path.join(livePostsDir, `${post.slug}.html`);
          if (fs.existsSync(cachedRaw)) {
            fs.writeFileSync(path.join(stagingPosts, `${post.slug}.html`), siteRender.decoratePost(fs.readFileSync(cachedRaw, 'utf8'), siteCtx, post), 'utf8');
            logs.push(`[${new Date().toISOString()}] ERROR en "${post.slug}": ${postErr.message} (se conserva la versión anterior)`);
          } else if (fs.existsSync(previous)) {
            fs.copyFileSync(previous, path.join(stagingPosts, `${post.slug}.html`));
            logs.push(`[${new Date().toISOString()}] ERROR en "${post.slug}": ${postErr.message} (se conserva la versión anterior)`);
          } else {
            logs.push(`[${new Date().toISOString()}] ERROR en "${post.slug}": ${postErr.message} (omitido)`);
          }
        }
      }

      if (pagesOnly) {
        for (const post of posts) {
          const cachedRaw = path.join(COMPILED_DIR, `${post.slug}.html`);
          const previous = path.join(livePostsDir, `${post.slug}.html`);
          if (fs.existsSync(cachedRaw)) {
            fs.writeFileSync(path.join(stagingPosts, `${post.slug}.html`), siteRender.decoratePost(fs.readFileSync(cachedRaw, 'utf8'), siteCtx, post), 'utf8');
          } else if (fs.existsSync(previous)) {
            fs.copyFileSync(previous, path.join(stagingPosts, `${post.slug}.html`));
          } else {
            logs.push(`[${new Date().toISOString()}] Aviso: "${post.slug}" aún no está compilado; ejecuta una construcción completa.`);
          }
        }
      }

      if (failedPosts.length > 0 && okPosts.length === 0 && posts.length > 0) {
        throw new Error(`Falló la compilación de todas las publicaciones (${failedPosts.length}). Se mantiene el sitio anterior.`);
      }
      if (failedPosts.length > 0) status = 'failed';

      for (const [name, html] of Object.entries(siteRender.renderPages(siteCtx))) {
        fs.writeFileSync(path.join(stagingDir, name), html, 'utf8');
      }
      fs.mkdirSync(path.join(stagingDir, 'assets'), { recursive: true });
      for (const [name, content] of Object.entries(siteRender.readAssets())) {
        fs.writeFileSync(path.join(stagingDir, 'assets', name), content, 'utf8');
      }
      logs.push(`[${new Date().toISOString()}] Generadas las páginas del sitio (inicio, blog, proyectos, trayectoria, sobre mí) con ${posts.length} publicaciones${pagesOnly ? ' (solo páginas, sin recompilar artículos)' : ''}.`);
    }

    // Publicación: reemplazo atómico de posts/ e index.html.
    replaceDirAtomically(path.join(stagingDir, 'posts'), path.join(OUTPUT_DIR, 'posts'));
    if (fs.existsSync(path.join(stagingDir, 'assets'))) {
      replaceDirAtomically(path.join(stagingDir, 'assets'), path.join(OUTPUT_DIR, 'assets'));
    }
    for (const entry of fs.readdirSync(stagingDir, { withFileTypes: true })) {
      if (entry.isFile()) fs.renameSync(path.join(stagingDir, entry.name), path.join(OUTPUT_DIR, entry.name));
    }
    if (blogRow.site_status === 'paused') {
      for (const f of ['blog.html', 'proyectos.html', 'trayectoria.html', 'sobre-mi.html']) fs.rmSync(path.join(OUTPUT_DIR, f), { force: true });
    }
    // Limpia el caché de artículos que ya no están publicados.
    const publishedSlugs = new Set(posts.map((p) => `${p.slug}.html`));
    for (const f of fs.readdirSync(COMPILED_DIR)) if (!publishedSlugs.has(f)) fs.rmSync(path.join(COMPILED_DIR, f), { force: true });
    fs.rmSync(stagingDir, { recursive: true, force: true });

    if (status === 'success') {
      logs.push(`[${new Date().toISOString()}] Construcción #${nextBuildNumber} completada con éxito en ${VISITOR_URL}`);
    } else {
      logs.push(`[${new Date().toISOString()}] Construcción #${nextBuildNumber} publicada con errores en algunas publicaciones (ver arriba).`);
    }

    db.prepare(`UPDATE builds SET status = ?, logs = ?, output_url = ? WHERE id = ?`).run(
      status,
      logs.join('\n'),
      VISITOR_URL,
      buildId
    );

    logActivity(
      status === 'success' ? `Construcción #${nextBuildNumber} exitosa` : `Construcción #${nextBuildNumber} con errores`,
      `Compiladas ${posts.length} vistas vía static-sites-generator (${template.name}).`,
      triggeredBy
    );
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    logs.push(`[${new Date().toISOString()}] ERROR: ${err.message}`);
    db.prepare(`UPDATE builds SET status = 'failed', logs = ? WHERE id = ?`).run(logs.join('\n'), buildId);
    logActivity(`Construcción #${nextBuildNumber} fallida`, `Error del Generador: ${err.message}`, triggeredBy);
  }

  return db.prepare('SELECT * FROM builds WHERE id = ?').get(buildId);
}

function ensureUniqueSlug(desiredSlug, excludeId = null) {
  let base = slugify(desiredSlug);
  let candidate = base;
  let counter = 2;
  while (true) {
    const existing = excludeId
      ? db.prepare('SELECT id FROM posts WHERE slug = ? AND id != ?').get(candidate, excludeId)
      : db.prepare('SELECT id FROM posts WHERE slug = ?').get(candidate);
    if (!existing) return candidate;
    candidate = `${base}-${counter}`;
    counter++;
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const rel = pathname.slice('/uploads/'.length);
      serveStaticFile(res, UPLOADS_DIR, rel);
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { service: 'cms-api', status: 'ok', port: PORT, generatorUrl: GENERATOR_URL, metricsUrl: METRICS_URL });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const ip = req.socket.remoteAddress || 'unknown';
      if (!loginAllowed(ip)) {
        sendJson(res, 429, { error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' });
        return;
      }
      const body = await readBody(req);
      const account = db.prepare('SELECT * FROM admin_account WHERE id = 1').get();
      const emailOk = account && account.email === String(body.email || '').trim();
      const passOk = account && verifyPassword(body.password || '', account.password_hash);
      if (!emailOk || !passOk) {
        recordLoginFailure(ip);
        sendJson(res, 401, { error: 'Correo o contraseña incorrectos.' });
        return;
      }
      clearLoginFailures(ip);
      if (isLegacyHash(account.password_hash)) {
        account.password_hash = hashPassword(body.password);
        db.prepare('UPDATE admin_account SET password_hash = ? WHERE id = 1').run(account.password_hash);
      }
      sendJson(res, 200, {
        token: createToken(account.email, account.password_hash),
        user: { name: account.name, email: account.email, role: account.role },
      });
      return;
    }

    // Todo lo demas bajo /api/ requiere un token valido.
    const session = pathname.startsWith('/api/') ? verifyToken(getBearerToken(req)) : null;
    const owner = session ? db.prepare('SELECT password_hash FROM admin_account WHERE id = 1').get() : null;
    if (pathname.startsWith('/api/') && !(session && owner && session.fp === fingerprint(owner.password_hash))) {
      sendJson(res, 401, { error: 'No autorizado. Inicia sesión de nuevo.' });
      return;
    }

    const routeCtx = {
      req,
      res,
      urlObj,
      pathname,
      method: req.method,
      logActivity,
      rebuildPages: () => triggerBuild('Portafolio', { pagesOnly: true }).catch(() => null),
      config: {
        metricsUrl: METRICS_URL,
        metricsTimeoutMs: METRICS_TIMEOUT_MS,
        metricsAdminKey: METRICS_ADMIN_KEY,
        visitorUrl: VISITOR_URL,
      },
    };
    if (await portfolioRoutes.handle(routeCtx)) return;
    if (await statsRoutes.handle(routeCtx)) return;

    if (req.method === 'GET' && pathname === '/api/account') {
      const account = db.prepare('SELECT id, name, email, role, updated_at FROM admin_account WHERE id = 1').get();
      sendJson(res, 200, account);
      return;
    }

    if (req.method === 'PUT' && pathname === '/api/account') {
      const body = await readBody(req);
      const account = db.prepare('SELECT * FROM admin_account WHERE id = 1').get();
      const name = v.str(body.name === undefined ? account.name : body.name, { field: 'name', required: true, max: 120 });
      const email = (body.email === undefined ? account.email : v.email(body.email, { field: 'email' })).toLowerCase();
      if (!email) throw v.fail('El correo es obligatorio.');
      let newHash = account.password_hash;

      if (body.newPassword || email !== account.email) {
        if (!verifyPassword(body.currentPassword || '', account.password_hash)) {
          sendJson(res, 400, { error: 'La contraseña actual no coincide.' });
          return;
        }
      }
      if (body.newPassword) {
        if (String(body.newPassword).length < 8) {
          sendJson(res, 400, { error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
          return;
        }
        newHash = hashPassword(body.newPassword);
      }

      const now = new Date().toISOString();
      db.prepare('UPDATE admin_account SET name = ?, email = ?, password_hash = ?, updated_at = ? WHERE id = 1')
        .run(name, email, newHash, now);
      logActivity('Cuenta actualizada', `Se actualizó el perfil de ${name}.`, name);
      const changedCredentials = newHash !== account.password_hash || email !== account.email;
      sendJson(res, 200, {
        id: 1,
        name,
        email,
        role: account.role,
        updated_at: now,
        // Los tokens anteriores dejan de valer si cambió la contraseña: se entrega uno nuevo.
        ...(changedCredentials ? { token: createToken(email, newHash) } : {}),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/dashboard') {
      const blog = db.prepare('SELECT * FROM blog_settings WHERE id = 1').get();
      const totalPosts = db.prepare('SELECT COUNT(*) AS count FROM posts').get().count;
      const publishedPosts = db.prepare("SELECT COUNT(*) AS count FROM posts WHERE status = 'published'").get().count;
      const draftPosts = db.prepare("SELECT COUNT(*) AS count FROM posts WHERE status = 'draft'").get().count;
      const totalBuilds = db.prepare('SELECT COUNT(*) AS count FROM builds').get().count;
      const successBuilds = db.prepare("SELECT COUNT(*) AS count FROM builds WHERE status = 'success'").get().count;
      const recentBuilds = db.prepare('SELECT * FROM builds ORDER BY id DESC LIMIT 5').all();
      const recentActivity = db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT 6').all();
      const currentTemplate = TEMPLATES.find((t) => t.id === blog.template_id) || TEMPLATES[0];

      sendJson(res, 200, {
        stats: { totalPosts, publishedPosts, draftPosts, totalBuilds, successBuilds },
        blog: {
          name: blog.name,
          description: blog.description,
          slug: blog.slug,
          templateId: blog.template_id,
          siteStatus: blog.site_status,
          updatedAt: blog.updated_at,
        },
        currentTemplate,
        recentBuilds,
        recentActivity,
        visitorUrl: VISITOR_URL,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/blog') {
      const row = db.prepare('SELECT * FROM blog_settings WHERE id = 1').get();
      sendJson(res, 200, {
        name: row.name,
        description: row.description,
        slug: row.slug,
        templateId: row.template_id,
        siteStatus: row.site_status,
        updatedAt: row.updated_at,
        visitorUrl: VISITOR_URL,
      });
      return;
    }

    if (req.method === 'PUT' && pathname === '/api/blog') {
      const body = await readBody(req);
      const current = db.prepare('SELECT * FROM blog_settings WHERE id = 1').get();
      const name = String(body.name ?? current.name).trim() || current.name;
      const description = String(body.description ?? current.description).trim();
      const slug = slugify(body.slug ?? current.slug);
      const templateId = TEMPLATES.some((t) => t.id === body.templateId) ? body.templateId : current.template_id;
      const siteStatus =
        body.siteStatus === 'paused' ? 'paused' : body.siteStatus === 'published' ? 'published' : current.site_status;
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE blog_settings
        SET name = ?, description = ?, slug = ?, template_id = ?, site_status = ?, updated_at = ?
        WHERE id = 1
      `).run(name, description, slug, templateId, siteStatus, now);

      logActivity('Configuración del blog', `Se actualizó "${name}" (plantilla: ${templateId}).`);

      let build = null;
      if (body.rebuild !== false) {
        build = await triggerBuild('Administrador');
      }

      sendJson(res, 200, {
        blog: { name, description, slug, templateId, siteStatus, updatedAt: now, visitorUrl: VISITOR_URL },
        build,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/templates') {
      const blog = db.prepare('SELECT template_id FROM blog_settings WHERE id = 1').get();
      sendJson(res, 200, { selectedTemplateId: blog.template_id, templates: TEMPLATES });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/uploads') {
      const body = await readBody(req, 8 * 1024 * 1024);
      const dataUrl = String(body.dataUrl || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
      if (!match) {
        sendJson(res, 400, { error: 'Formato de imagen inválido. Usa PNG, JPG, WEBP o GIF.' });
        return;
      }
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(match[2])) {
        sendJson(res, 400, { error: 'La imagen no está codificada correctamente.' });
        return;
      }
      const buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > MAX_UPLOAD_BYTES) {
        sendJson(res, 413, { error: 'La imagen supera el tamaño máximo de 5 MB.' });
        return;
      }
      const ext = detectImageType(buffer);
      if (!ext) {
        sendJson(res, 400, { error: 'El archivo no es una imagen PNG, JPG, WEBP o GIF válida.' });
        return;
      }
      const filename = `img-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
      sendJson(res, 201, {
        filename,
        url: `${PUBLIC_API_URL}/uploads/${filename}`,
        visitorRelativeUrl: `/uploads/${filename}`,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/posts') {
      const status = urlObj.searchParams.get('status');
      const search = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
      let rows = db.prepare('SELECT * FROM posts ORDER BY published_at DESC, id DESC').all();
      if (status && status !== 'all') rows = rows.filter((r) => r.status === status);
      if (search) {
        rows = rows.filter(
          (r) =>
            r.title.toLowerCase().includes(search) ||
            r.category.toLowerCase().includes(search) ||
            r.slug.toLowerCase().includes(search)
        );
      }
      sendJson(res, 200, { posts: rows.map(rowToPost) });
      return;
    }

    const postMatch = pathname.match(/^\/api\/posts\/(\d+)$/);
    if (req.method === 'GET' && postMatch) {
      const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(Number(postMatch[1]));
      if (!row) {
        sendJson(res, 404, { error: 'Publicación no encontrada.' });
        return;
      }
      sendJson(res, 200, rowToPost(row));
      return;
    }

    if (req.method === 'POST' && pathname === '/api/posts') {
      const body = await readBody(req);
      const input = parsePostInput(body);
      const { title, subtitle, coverImage, category, tags, author, status, publishedAt, blocks, settings } = input;
      let slug = ensureUniqueSlug(input.slugSource);
      const now = new Date().toISOString();

      let info;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          info = db
        .prepare(`
          INSERT INTO posts (title, subtitle, slug, cover_image, category, tags_json, author, status, published_at, blocks_json, settings_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          title,
          subtitle,
          slug,
          coverImage,
          category,
          JSON.stringify(tags),
          author,
          status,
          publishedAt,
          JSON.stringify(blocks),
          JSON.stringify(settings),
          now,
          now
        );
          break;
        } catch (err) {
          if (!/UNIQUE/i.test(err.message) || attempt === 4) throw err;
          slug = ensureUniqueSlug(`${slug}-${attempt + 2}`);
        }
      }

      const created = rowToPost(db.prepare('SELECT * FROM posts WHERE id = ?').get(info.lastInsertRowid));
      logActivity(status === 'published' ? 'Nueva publicación' : 'Nuevo borrador', `Se guardó "${title}".`, author);

      let build = null;
      if (status === 'published' || body.rebuild === true) {
        build = await triggerBuild(author);
      }

      sendJson(res, 201, { post: created, build });
      return;
    }

    if (req.method === 'PUT' && postMatch) {
      const postId = Number(postMatch[1]);
      const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
      if (!existing) {
        sendJson(res, 404, { error: 'Publicación no encontrada.' });
        return;
      }

      const body = await readBody(req);
      const input = parsePostInput(body, existing);
      const { title, subtitle, coverImage, category, tags, author, status, publishedAt, blocks, settings } = input;
      const slug = ensureUniqueSlug(input.slugSource, postId);
      const now = new Date().toISOString();

      db.prepare(`
        UPDATE posts
        SET title = ?, subtitle = ?, slug = ?, cover_image = ?, category = ?, tags_json = ?, author = ?, status = ?, published_at = ?, blocks_json = ?, settings_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        title,
        subtitle,
        slug,
        coverImage,
        category,
        JSON.stringify(tags),
        author,
        status,
        publishedAt,
        JSON.stringify(blocks),
        JSON.stringify(settings),
        now,
        postId
      );

      const updated = rowToPost(db.prepare('SELECT * FROM posts WHERE id = ?').get(postId));
      logActivity(status === 'published' ? 'Publicación actualizada' : 'Borrador editado', `Se actualizó "${title}".`, author);

      let build = null;
      if (status === 'published' || existing.status === 'published' || body.rebuild === true) {
        build = await triggerBuild(author);
      }

      sendJson(res, 200, { post: updated, build });
      return;
    }

    if (req.method === 'DELETE' && postMatch) {
      const postId = Number(postMatch[1]);
      const existing = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
      if (!existing) {
        sendJson(res, 404, { error: 'Publicación no encontrada.' });
        return;
      }
      db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
      logActivity('Publicación eliminada', `Se eliminó "${existing.title}".`);
      let build = null;
      if (existing.status === 'published') {
        build = await triggerBuild('Administrador');
      }
      sendJson(res, 200, { deleted: true, build });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/builds') {
      const builds = db.prepare('SELECT * FROM builds ORDER BY id DESC').all();
      sendJson(res, 200, { builds });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/builds') {
      const body = await readBody(req);
      const build = await triggerBuild(body.triggeredBy || 'Administrador');
      sendJson(res, 201, { build });
      return;
    }

    sendJson(res, 404, { error: `Ruta no encontrada en API CMS: ${req.method} ${pathname}` });
  } catch (err) {
    console.error('[cms-api] Error:', err);
    const status = err.statusCode || 500;
    sendJson(res, status, { error: err.message || 'Error interno en API CMS' });
  }
});

// Construcción inicial (la activa start-all.js con CMS_INITIAL_BUILD=1): publica el sitio la primera
// vez, o cuando el sitio generado es de una versión anterior (sin las páginas del portafolio).
async function initialBuildIfNeeded() {
  if (fs.existsSync(path.join(OUTPUT_DIR, 'index.html')) && fs.existsSync(path.join(OUTPUT_DIR, 'sobre-mi.html'))) return;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${GENERATOR_URL}/health`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  const build = await triggerBuild('Sistema (construcción inicial)');
  console.log(`[API CMS] Construcción inicial #${build.build_number}: ${build.status}`);
}

server.listen(PORT, () => {
  console.log(`[API CMS] Escuchando en http://localhost:${PORT} (BD: cms.db)`);
  if (process.env.CMS_INITIAL_BUILD === '1') {
    initialBuildIfNeeded().catch((err) => console.error('[API CMS] Error en la construcción inicial:', err.message));
  }
});
