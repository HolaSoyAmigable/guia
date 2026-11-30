const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { setCorsHeaders, sendJson, readBody } = require('../../shared/http-utils');
const { buildTrackerScript } = require('./tracker-snippet');
const { buildThemeCss, renderBlogIndex, renderPostPage, renderPausedPage } = require('./templates');

const PORT = Number(process.env.GENERATOR_PORT || 4002);
const METRICS_API_URL = process.env.METRICS_API_URL || 'http://localhost:4003';
const OUTPUT_DIR = path.resolve(__dirname, '../../generated-site');

function cleanGeneratedPosts(postsDir) {
  fs.mkdirSync(postsDir, { recursive: true });
  for (const file of fs.readdirSync(postsDir)) {
    fs.unlinkSync(path.join(postsDir, file));
  }
}

function copyUploads(sourceDir, targetDir) {
  if (!sourceDir || !fs.existsSync(sourceDir)) return 0;
  fs.mkdirSync(targetDir, { recursive: true });
  let count = 0;
  for (const file of fs.readdirSync(sourceDir)) {
    const src = path.join(sourceDir, file);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(targetDir, file));
      count++;
    }
  }
  return count;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    sendJson(res, 200, { service: 'generator', status: 'ok', port: PORT, outputDir: OUTPUT_DIR });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/generate') {
    try {
      const body = await readBody(req, 15 * 1024 * 1024);
      const blog = body.blog || {};
      const posts = Array.isArray(body.posts) ? body.posts : [];
      const uploadsDir = body.uploadsDir;
      const logs = [];
      const ts = () => new Date().toISOString();

      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
      const postsDir = path.join(OUTPUT_DIR, 'posts');
      cleanGeneratedPosts(postsDir);

      // Copy local uploaded media
      const copiedImages = copyUploads(uploadsDir, path.join(OUTPUT_DIR, 'uploads'));
      if (copiedImages > 0) {
        logs.push(`[${ts()}] Copiados ${copiedImages} archivos multimedia locales a /uploads.`);
      }

      // Generate CSS for active template
      const themeCss = buildThemeCss(blog.templateId || 'moderno');
      fs.writeFileSync(path.join(OUTPUT_DIR, 'theme.css'), themeCss, 'utf8');
      logs.push(`[${ts()}] Compilado theme.css para plantilla "${blog.templateId || 'moderno'}".`);

      // Inject metrics tracker script
      const trackerJs = buildTrackerScript(METRICS_API_URL);
      fs.writeFileSync(path.join(OUTPUT_DIR, 'tracker.js'), trackerJs, 'utf8');
      logs.push(`[${ts()}] Script de rastreo de métricas inyectado (destino: ${METRICS_API_URL}/api/events).`);

      if (blog.siteStatus === 'paused') {
        fs.writeFileSync(path.join(OUTPUT_DIR, 'index.html'), renderPausedPage(blog), 'utf8');
        logs.push(`[${ts()}] Sitio en estado "pausado": generada página de mantenimiento.`);
      } else {
        fs.writeFileSync(path.join(OUTPUT_DIR, 'index.html'), renderBlogIndex(blog, posts), 'utf8');
        logs.push(`[${ts()}] Generado index.html con ${posts.length} publicaciones.`);

        for (const post of posts) {
          const html = renderPostPage(blog, post, posts);
          fs.writeFileSync(path.join(postsDir, `${post.slug}.html`), html, 'utf8');
          logs.push(`[${ts()}] Generada vista estática /posts/${post.slug}.html`);
        }
      }

      sendJson(res, 200, {
        ok: true,
        generatedCount: blog.siteStatus === 'paused' ? 1 : posts.length + 1,
        outputDir: OUTPUT_DIR,
        logs,
      });
    } catch (err) {
      console.error('[generator] Error:', err);
      sendJson(res, 500, { ok: false, error: err.message || 'Error en el Generador' });
    }
    return;
  }

  sendJson(res, 404, { error: 'Ruta no encontrada en Generador' });
});

server.listen(PORT, () => {
  console.log(`[Generador] Escuchando en http://localhost:${PORT} (salida: ${OUTPUT_DIR})`);
});
