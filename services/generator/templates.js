const { slugify } = require('../../shared/http-utils');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function estimateReadTime(post) {
  const textParts = [post.title, post.subtitle];
  for (const b of post.blocks || []) {
    if (b.content) textParts.push(b.content);
    if (Array.isArray(b.items)) textParts.push(b.items.join(' '));
  }
  const words = textParts.join(' ').trim().split(/\s+/).filter(Boolean).length;
  return {
    words,
    minutes: Math.max(1, Math.ceil(words / 180)),
  };
}

function resolveVisitorImage(url) {
  if (!url) return '';
  const match = String(url).match(/\/uploads\/([^/?#]+)$/);
  if (match) {
    return `/uploads/${match[1]}`;
  }
  return url;
}

function buildThemeCss(templateId) {
  const base = `
    * { box-sizing: border-box; }
    body { margin: 0; line-height: 1.7; color: var(--text); background: var(--bg); font-family: var(--font-body); }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container { max-width: var(--container-w, 1080px); margin: 0 auto; padding: 0 24px; }
    .site-header { border-bottom: 1px solid var(--border); background: var(--surface); }
    .site-header-inner { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 0; flex-wrap: wrap; }
    .brand { display: flex; align-items: center; gap: 12px; font-weight: 800; font-size: 1.25rem; color: var(--text); }
    .brand-dot { width: 12px; height: 12px; border-radius: 999px; background: var(--accent); display: inline-block; }
    .nav-links { display: flex; gap: 18px; align-items: center; font-size: 0.92rem; color: var(--muted); }
    .hero { padding: 48px 0 36px; }
    .hero-card { background: var(--hero-bg); color: var(--hero-text); border-radius: var(--radius); padding: 40px; border: 1px solid var(--border); }
    .hero-badge { display: inline-block; font-size: 0.78rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; padding: 4px 12px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); margin-bottom: 14px; }
    .hero h1 { margin: 0 0 12px; font-size: clamp(1.9rem, 3.2vw, 2.75rem); line-height: 1.18; font-family: var(--font-heading); }
    .hero p { margin: 0; max-width: 680px; opacity: 0.88; font-size: 1.06rem; }
    .posts-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 24px; padding: 20px 0 64px; }
    .post-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; display: flex; flex-direction: column; transition: transform 0.18s ease, box-shadow 0.18s ease; }
    .post-card:hover { transform: translateY(-3px); box-shadow: 0 14px 30px rgba(15, 23, 42, 0.08); }
    .post-cover { width: 100%; height: 185px; object-fit: cover; display: block; background: var(--accent-soft); }
    .post-card-body { padding: 22px; display: flex; flex-direction: column; flex: 1; }
    .post-meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 0.8rem; color: var(--muted); margin-bottom: 10px; align-items: center; }
    .cat-pill { background: var(--accent-soft); color: var(--accent); font-weight: 600; padding: 2px 10px; border-radius: 999px; }
    .post-card h2 { margin: 0 0 10px; font-size: 1.25rem; line-height: 1.3; font-family: var(--font-heading); color: var(--text); }
    .post-card p { margin: 0 0 16px; color: var(--muted); font-size: 0.94rem; flex: 1; }
    .read-more { font-weight: 600; font-size: 0.9rem; color: var(--accent); display: inline-flex; align-items: center; gap: 6px; }
    .article-shell { padding: 36px 0 72px; }
    .article-container { max-width: var(--article-w, 780px); margin: 0 auto; padding: 0 24px; }
    .article-cover { width: 100%; max-height: 380px; object-fit: cover; border-radius: var(--radius); margin-bottom: 28px; border: 1px solid var(--border); }
    .article-title { font-family: var(--font-heading); font-size: clamp(2rem, 3.6vw, 2.75rem); line-height: 1.18; margin: 12px 0 14px; }
    .article-subtitle { font-size: 1.15rem; color: var(--muted); margin: 0 0 22px; }
    .author-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); margin-bottom: 26px; font-size: 0.9rem; }
    .tags-list { display: flex; flex-wrap: wrap; gap: 8px; }
    .tag { font-size: 0.78rem; padding: 3px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); }
    .toc-box { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 18px 22px; margin-bottom: 28px; }
    .toc-title { font-size: 0.76rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); margin: 0 0 10px; }
    .toc-list { margin: 0; padding-left: 18px; }
    .toc-list li { margin: 5px 0; font-size: 0.94rem; }
    .toc-h3 { margin-left: 16px; list-style-type: circle; }
    .article-content { font-size: var(--article-font-size, 1.04rem); }
    .article-content h2 { font-family: var(--font-heading); font-size: 1.55rem; margin: 34px 0 12px; line-height: 1.28; }
    .article-content h3 { font-family: var(--font-heading); font-size: 1.22rem; margin: 24px 0 10px; }
    .article-content p { margin: 0 0 18px; }
    .article-content pre { background: #0f172a; color: #e2e8f0; padding: 18px; border-radius: 12px; overflow-x: auto; font-size: 0.9rem; line-height: 1.55; margin: 20px 0; }
    .note-box { padding: 16px 18px; border-radius: 12px; margin: 20px 0; border-left: 4px solid var(--accent); background: var(--accent-soft); }
    .note-box.warning { border-left-color: #d97706; background: #fef3c7; color: #78350f; }
    .note-box.tip { border-left-color: #059669; background: #d1fae5; color: #064e3b; }
    .quote-box { margin: 24px 0; padding: 18px 24px; border-left: 4px solid var(--accent); background: var(--surface); border-radius: 0 12px 12px 0; font-style: italic; }
    .quote-box footer { margin-top: 8px; font-style: normal; font-size: 0.85rem; color: var(--muted); }
    .figure-box { margin: 24px 0; }
    .figure-box img { width: 100%; border-radius: 12px; border: 1px solid var(--border); }
    .figure-box figcaption { text-align: center; font-size: 0.85rem; color: var(--muted); margin-top: 8px; }
    .site-footer { border-top: 1px solid var(--border); padding: 28px 0; text-align: center; color: var(--muted); font-size: 0.88rem; background: var(--surface); }
  `;

  const themes = {
    clasico: `
      :root {
        --bg: #f8fafc;
        --surface: #ffffff;
        --text: #1e293b;
        --muted: #64748b;
        --accent: #4f46e5;
        --accent-soft: #eef2ff;
        --border: #e2e8f0;
        --hero-bg: #ffffff;
        --hero-text: #1e293b;
        --radius: 12px;
        --font-heading: Georgia, 'Times New Roman', serif;
        --font-body: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      }
      .site-header-inner { justify-content: center; flex-direction: column; text-align: center; }
    `,
    minimalista: `
      :root {
        --bg: #ffffff;
        --surface: #fafafa;
        --text: #18181b;
        --muted: #71717a;
        --accent: #18181b;
        --accent-soft: #f4f4f5;
        --border: #e4e4e7;
        --hero-bg: #fafafa;
        --hero-text: #18181b;
        --radius: 6px;
        --container-w: 880px;
        --font-heading: 'Inter', system-ui, sans-serif;
        --font-body: 'Inter', system-ui, sans-serif;
      }
      .posts-grid { grid-template-columns: 1fr; }
      .post-card { flex-direction: row; }
      .post-cover { width: 260px; height: auto; min-height: 190px; }
      @media (max-width: 720px) { .post-card { flex-direction: column; } .post-cover { width: 100%; } }
    `,
    creativo: `
      :root {
        --bg: #faf5ff;
        --surface: #ffffff;
        --text: #1e1b4b;
        --muted: #6b7280;
        --accent: #9333ea;
        --accent-soft: #f3e8ff;
        --border: #e9d5ff;
        --hero-bg: linear-gradient(135deg, #312e81 0%, #7e22ce 55%, #ec4899 100%);
        --hero-text: #ffffff;
        --radius: 20px;
        --font-heading: 'Poppins', system-ui, sans-serif;
        --font-body: system-ui, -apple-system, sans-serif;
      }
      .hero-card .hero-badge { background: rgba(255,255,255,0.2); color: #ffffff; }
    `,
    moderno: `
      :root {
        --bg: #f3f6fb;
        --surface: #ffffff;
        --text: #0f172a;
        --muted: #475569;
        --accent: #2563eb;
        --accent-soft: #eff6ff;
        --border: #e2e8f0;
        --hero-bg: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
        --hero-text: #f8fafc;
        --radius: 16px;
        --font-heading: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
        --font-body: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      }
      .hero-card .hero-badge { background: rgba(59,130,246,0.25); color: #93c5fd; }
    `,
  };

  return base + (themes[templateId] || themes.moderno);
}

function renderBlocksHtml(blocks = []) {
  const tocItems = [];
  const htmlParts = [];

  blocks.forEach((block, idx) => {
    const type = block.type || 'paragraph';
    if (type === 'h2') {
      const anchor = `sec-${idx}-${slugify(block.content)}`;
      tocItems.push({ level: 2, text: block.content, anchor });
      htmlParts.push(`<h2 id="${anchor}">${escapeHtml(block.content)}</h2>`);
    } else if (type === 'h3') {
      const anchor = `sec-${idx}-${slugify(block.content)}`;
      tocItems.push({ level: 3, text: block.content, anchor });
      htmlParts.push(`<h3 id="${anchor}">${escapeHtml(block.content)}</h3>`);
    } else if (type === 'code') {
      const lang = escapeHtml(block.language || 'text');
      htmlParts.push(`<pre><code class="language-${lang}">${escapeHtml(block.content)}</code></pre>`);
    } else if (type === 'note') {
      const variant = block.variant === 'warning' ? 'warning' : block.variant === 'tip' ? 'tip' : 'info';
      const label = variant === 'warning' ? 'Importante' : variant === 'tip' ? 'Consejo' : 'Nota';
      htmlParts.push(`<div class="note-box ${variant}"><strong>${label}:</strong> ${escapeHtml(block.content)}</div>`);
    } else if (type === 'list') {
      const items = Array.isArray(block.items) ? block.items : String(block.content || '').split('\n').filter(Boolean);
      htmlParts.push(`<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
    } else if (type === 'quote') {
      htmlParts.push(
        `<blockquote class="quote-box"><p>${escapeHtml(block.content)}</p>${
          block.author ? `<footer>— ${escapeHtml(block.author)}</footer>` : ''
        }</blockquote>`
      );
    } else if (type === 'image') {
      const src = resolveVisitorImage(block.url || block.content);
      if (src) {
        htmlParts.push(
          `<figure class="figure-box"><img src="${escapeHtml(src)}" alt="${escapeHtml(block.caption || 'Imagen del artículo')}" />${
            block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''
          }</figure>`
        );
      }
    } else {
      htmlParts.push(`<p>${escapeHtml(block.content)}</p>`);
    }
  });

  return { html: htmlParts.join('\n'), tocItems };
}

function renderPausedPage(blog) {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(blog.name)} · Sitio en pausa</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; min-height: 100vh; display: grid; place-items: center; }
    .box { max-width: 480px; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 36px; text-align: center; box-shadow: 0 10px 30px rgba(15,23,42,0.06); }
    h1 { margin: 0 0 10px; font-size: 1.5rem; }
    p { margin: 0; color: #64748b; }
  </style>
</head>
<body>
  <div class="box">
    <h1>${escapeHtml(blog.name)}</h1>
    <p>Este blog se encuentra temporalmente en mantenimiento. Vuelve pronto.</p>
  </div>
</body>
</html>`;
}

function renderBlogIndex(blog, posts) {
  const pageMeta = {
    blogSlug: blog.slug,
    blogName: blog.name,
    postSlug: '__index__',
    postTitle: `${blog.name} · Inicio`,
  };

  const cardsHtml = posts.length
    ? posts
        .map((post) => {
          const read = estimateReadTime(post);
          const cover = resolveVisitorImage(post.coverImage);
          return `
        <article class="post-card">
          ${cover ? `<img class="post-cover" src="${escapeHtml(cover)}" alt="${escapeHtml(post.title)}" />` : ''}
          <div class="post-card-body">
            <div class="post-meta">
              <span class="cat-pill">${escapeHtml(post.category || 'General')}</span>
              <span>${escapeHtml(post.publishedAt)}</span>
              <span>${read.minutes} min lectura</span>
            </div>
            <h2><a href="/posts/${escapeHtml(post.slug)}.html">${escapeHtml(post.title)}</a></h2>
            <p>${escapeHtml(post.subtitle || '')}</p>
            <a class="read-more" href="/posts/${escapeHtml(post.slug)}.html">Leer artículo →</a>
          </div>
        </article>`;
        })
        .join('\n')
    : `<p style="color: var(--muted); padding: 32px 0;">Aún no hay publicaciones disponibles en este blog.</p>`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(blog.name)}</title>
  <meta name="description" content="${escapeHtml(blog.description)}" />
  <link rel="stylesheet" href="/theme.css" />
</head>
<body>
  <header class="site-header">
    <div class="container site-header-inner">
      <a href="/" class="brand"><span class="brand-dot"></span><span>${escapeHtml(blog.name)}</span></a>
      <nav class="nav-links">
        <a href="/">Artículos (${posts.length})</a>
        <span>Plantilla: ${escapeHtml(blog.templateId)}</span>
      </nav>
    </div>
  </header>

  <main class="container">
    <section class="hero">
      <div class="hero-card">
        <span class="hero-badge">Blog Público</span>
        <h1>${escapeHtml(blog.name)}</h1>
        <p>${escapeHtml(blog.description)}</p>
      </div>
    </section>

    <section class="posts-grid">
      ${cardsHtml}
    </section>
  </main>

  <footer class="site-footer">
    <div class="container">
      ${escapeHtml(blog.name)} · Sitio estático generado por CMS Studio
    </div>
  </footer>

  <script id="cms-page-meta" type="application/json">${JSON.stringify(pageMeta)}</script>
  <script src="/tracker.js" defer></script>
</body>
</html>`;
}

function renderPostPage(blog, post, allPosts) {
  const settings = post.settings || {};
  const typography = settings.typography || {};
  const indexCfg = settings.index || {};
  const seo = settings.seo || {};
  const read = estimateReadTime(post);
  const { html: bodyHtml, tocItems } = renderBlocksHtml(post.blocks || []);

  const filteredToc = tocItems.filter((item) => indexCfg.includeH3 !== false || item.level === 2);
  const showToc = indexCfg.showToc !== false && filteredToc.length > 0;
  const showReadTime = indexCfg.showReadTime !== false;

  const fontMap = {
    sans: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    mono: "'JetBrains Mono', 'Fira Code', monospace",
  };
  const sizeMap = { compact: '0.96rem', standard: '1.05rem', large: '1.16rem' };
  const widthMap = { narrow: '660px', normal: '780px', wide: '920px' };

  const customVars = `
    --article-font-size: ${sizeMap[typography.fontSize] || '1.05rem'};
    --article-w: ${widthMap[typography.contentWidth] || '780px'};
    ${typography.fontFamily ? `--font-body: ${fontMap[typography.fontFamily] || fontMap.sans};` : ''}
  `;

  const cover = resolveVisitorImage(post.coverImage);
  const pageMeta = {
    blogSlug: blog.slug,
    blogName: blog.name,
    postSlug: post.slug,
    postTitle: post.title,
  };

  const related = allPosts.filter((p) => p.slug !== post.slug).slice(0, 3);

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(seo.metaTitle || post.title)} · ${escapeHtml(blog.name)}</title>
  <meta name="description" content="${escapeHtml(seo.metaDescription || post.subtitle || '')}" />
  <link rel="stylesheet" href="/theme.css" />
  <style>.article-shell { ${customVars} }</style>
</head>
<body>
  <header class="site-header">
    <div class="container site-header-inner">
      <a href="/" class="brand"><span class="brand-dot"></span><span>${escapeHtml(blog.name)}</span></a>
      <nav class="nav-links">
        <a href="/">← Volver al blog</a>
      </nav>
    </div>
  </header>

  <main class="article-shell">
    <article class="article-container">
      ${cover ? `<img class="article-cover" src="${escapeHtml(cover)}" alt="${escapeHtml(post.title)}" />` : ''}
      <div class="post-meta">
        <span class="cat-pill">${escapeHtml(post.category || 'General')}</span>
        <span>${escapeHtml(post.publishedAt)}</span>
        ${showReadTime ? `<span>${read.minutes} min de lectura (${read.words} palabras)</span>` : ''}
      </div>

      <h1 class="article-title">${escapeHtml(post.title)}</h1>
      ${post.subtitle ? `<p class="article-subtitle">${escapeHtml(post.subtitle)}</p>` : ''}

      <div class="author-bar">
        <span>Por <strong>${escapeHtml(post.author || 'Administrador')}</strong></span>
        <div class="tags-list">
          ${(post.tags || []).map((t) => `<span class="tag">#${escapeHtml(t)}</span>`).join('')}
        </div>
      </div>

      ${
        showToc
          ? `<nav class="toc-box" aria-label="Contenido del artículo">
              <p class="toc-title">Contenido del artículo</p>
              <ol class="toc-list">
                ${filteredToc
                  .map(
                    (t) =>
                      `<li class="${t.level === 3 ? 'toc-h3' : ''}"><a href="#${escapeHtml(t.anchor)}">${escapeHtml(
                        t.text
                      )}</a></li>`
                  )
                  .join('')}
              </ol>
            </nav>`
          : ''
      }

      <div class="article-content">
        ${bodyHtml}
      </div>

      ${
        related.length
          ? `<section style="margin-top: 52px; padding-top: 28px; border-top: 1px solid var(--border);">
              <h3 style="margin-bottom: 16px;">Más artículos en ${escapeHtml(blog.name)}</h3>
              <ul style="padding-left: 18px; margin: 0;">
                ${related
                  .map(
                    (r) =>
                      `<li style="margin: 8px 0;"><a href="/posts/${escapeHtml(r.slug)}.html">${escapeHtml(
                        r.title
                      )}</a> <span style="color:var(--muted);font-size:0.85rem;">(${escapeHtml(r.publishedAt)})</span></li>`
                  )
                  .join('')}
              </ul>
            </section>`
          : ''
      }
    </article>
  </main>

  <footer class="site-footer">
    <div class="container">
      ${escapeHtml(blog.name)} · Vista pública del visitante
    </div>
  </footer>

  <script id="cms-page-meta" type="application/json">${JSON.stringify(pageMeta)}</script>
  <script src="/tracker.js" defer></script>
</body>
</html>`;
}

module.exports = {
  buildThemeCss,
  renderBlogIndex,
  renderPostPage,
  renderPausedPage,
};
