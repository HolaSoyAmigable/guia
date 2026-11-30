// Generación de las páginas públicas del portafolio (HTML estático).
// Recibe datos ya cargados (sin acceso a la base de datos) para poder probarse con facilidad.

const fs = require('node:fs');
const path = require('node:path');

const KIND_LABEL = { degree: 'Carrera', course: 'Curso', certification: 'Certificación', workshop: 'Taller' };
const STATUS_LABEL = { in_progress: 'En desarrollo', completed: 'Terminado', planned: 'Planeado' };

const NAV = [
  { href: '/', label: 'Inicio', id: 'home' },
  { href: '/blog.html', label: 'Blog', id: 'blog' },
  { href: '/proyectos.html', label: 'Proyectos', id: 'projects' },
  { href: '/trayectoria.html', label: 'Trayectoria', id: 'education' },
  { href: '/sobre-mi.html', label: 'Sobre mí', id: 'about' },
];

const ICON = {
  github: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.4-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z"/></svg>',
  moon: '<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  sun: '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>',
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return esc(iso);
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

function formatMonth(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return esc(iso);
  return new Intl.DateTimeFormat('es-MX', { month: 'short', year: 'numeric' }).format(d);
}

const initials = (name) =>
  String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

const excerpt = (text, max) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

// ---------- Piezas compartidas ----------

function themeBootstrap() {
  return `<script>(function(){try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}})()</script>`;
}

function renderNav(ctx, current) {
  const { profile, blog } = ctx;
  const brand = profile.name || blog.name;
  return `
  <a class="skip-link" href="#contenido">Saltar al contenido</a>
  <header class="site-nav">
    <div class="nav-inner glass">
      <a class="brand" href="/" aria-label="${esc(brand)} · Inicio"><span class="brand-mark" aria-hidden="true">${esc(initials(brand))}</span><span>${esc(brand)}</span></a>
      <nav id="nav-links" class="nav-links" aria-label="Principal">
        ${NAV.map((n) => `<a href="${n.href}"${n.id === current ? ' aria-current="page"' : ''}>${n.label}</a>`).join('')}
        ${profile.githubUrl ? `<a href="${esc(profile.githubUrl)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>` : ''}
      </nav>
      <button id="theme-toggle" class="icon-btn" type="button" aria-label="Cambiar tema claro u oscuro">${ICON.moon}${ICON.sun}</button>
      <button id="menu-toggle" class="icon-btn menu-btn" type="button" aria-label="Abrir menú" aria-controls="nav-links" aria-expanded="false">${ICON.menu}</button>
    </div>
  </header>`;
}

function renderFooter(ctx) {
  const { profile, blog } = ctx;
  return `
  <footer class="site-footer">
    <div class="container">
      <div class="footer-inner glass">
        <span>© ${new Date().getFullYear()} ${esc(profile.name || blog.name)} · Hecho con curiosidad y mucho código.</span>
        <span style="display:flex;gap:10px;flex-wrap:wrap;">
          ${profile.githubUrl ? `<a class="btn btn-sm" href="${esc(profile.githubUrl)}" target="_blank" rel="noopener noreferrer">${ICON.github} GitHub</a>` : ''}
          ${profile.publicEmail ? `<a class="btn btn-sm" href="mailto:${esc(profile.publicEmail)}">${ICON.mail} Contacto</a>` : ''}
        </span>
      </div>
    </div>
  </footer>`;
}

function page(ctx, { id, title, description, body }) {
  const { blog, profile, beaconTag } = ctx;
  const fullTitle = id === 'home' ? `${profile.name || blog.name} · ${profile.headline || blog.name}` : `${title} · ${profile.name || blog.name}`;
  return `<!DOCTYPE html>
<html lang="es" class="no-js">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(fullTitle)}</title>
  <meta name="description" content="${esc(excerpt(description || profile.headline || blog.description, 160))}" />
  <meta property="og:title" content="${esc(fullTitle)}" />
  <meta property="og:description" content="${esc(excerpt(description || profile.headline, 160))}" />
  <meta property="og:type" content="website" />
  <meta name="theme-color" content="#0a0a1f" />
  ${themeBootstrap()}
  <link rel="stylesheet" href="/assets/site.css" />
  <script src="/assets/site.js" defer></script>
</head>
<body>
  ${renderNav(ctx, id)}
  <main id="contenido" class="container">
    ${body}
  </main>
  ${renderFooter(ctx)}
  ${beaconTag || ''}
</body>
</html>`;
}

function postCard(p) {
  const cover = p.coverImage ? `<img class="card-cover" src="${esc(p.coverImage)}" alt="" loading="lazy" />` : '<div class="card-cover placeholder" aria-hidden="true">✍️</div>';
  return `
    <article class="card glass reveal" data-post data-category="${esc(p.category)}" data-text="${esc(`${p.title} ${p.excerpt} ${(p.tags || []).join(' ')} ${p.category}`.toLowerCase())}">
      ${cover}
      <div class="card-body">
        <div class="meta"><span class="chip">${esc(p.category)}</span><span>${formatDate(p.publishedAt)}</span><span>${p.readingMinutes} min de lectura</span></div>
        <h3><a href="/posts/${esc(p.slug)}.html">${esc(p.title)}</a></h3>
        <p>${esc(excerpt(p.excerpt, 160))}</p>
      </div>
    </article>`;
}

function projectCard(p) {
  const cover = p.coverImage ? `<img class="card-cover" src="${esc(p.coverImage)}" alt="" loading="lazy" />` : '<div class="card-cover placeholder" aria-hidden="true">🚀</div>';
  const links = [
    p.repoUrl ? `<a class="btn btn-sm" href="${esc(p.repoUrl)}" target="_blank" rel="noopener noreferrer">${ICON.github} Código</a>` : '',
    p.demoUrl ? `<a class="btn btn-sm btn-primary" href="${esc(p.demoUrl)}" target="_blank" rel="noopener noreferrer">${ICON.link} Demo</a>` : '',
  ].join('');
  return `
    <article class="card glass reveal">
      ${cover}
      <div class="card-body">
        <div class="chips"><span class="chip status-${esc(p.status)}">${STATUS_LABEL[p.status] || esc(p.status)}</span>${p.featured ? '<span class="chip">★ Destacado</span>' : ''}</div>
        <h3>${esc(p.title)}</h3>
        <p>${esc(p.summary || excerpt(p.description, 140))}</p>
        ${p.description && p.summary ? `<p>${esc(excerpt(p.description, 200))}</p>` : ''}
        <div class="chips">${(p.tech || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>
        <div class="card-links">${links}</div>
      </div>
    </article>`;
}

function timelineItem(e) {
  const range = `${formatMonth(e.startDate) || '—'} — ${e.inProgress ? 'Actualidad' : formatMonth(e.endDate) || '—'}`;
  return `
    <article class="t-item glass reveal${e.inProgress ? ' current' : ''}">
      <div class="meta"><span class="chip">${KIND_LABEL[e.kind] || esc(e.kind)}</span><span>${range}</span>${e.inProgress ? '<span class="chip status-in_progress">En curso</span>' : ''}</div>
      <h3>${esc(e.title)}</h3>
      ${e.institution ? `<p><strong>${esc(e.institution)}</strong></p>` : ''}
      ${e.description ? `<p>${esc(e.description)}</p>` : ''}
      ${e.credentialUrl ? `<a class="link-more" href="${esc(e.credentialUrl)}" target="_blank" rel="noopener noreferrer">Ver constancia ↗</a>` : ''}
    </article>`;
}

// ---------- Páginas ----------

function homePage(ctx) {
  const { profile, projects, posts, education } = ctx;
  const featured = projects.slice(0, 3);
  const latest = posts.slice(0, 3);
  const recentEdu = education.slice(0, 3);
  const avatar = profile.avatarUrl
    ? `<img class="avatar" src="${esc(profile.avatarUrl)}" alt="Foto de ${esc(profile.name)}" />`
    : `<div class="avatar" aria-hidden="true">${esc(initials(profile.name))}</div>`;

  return page(ctx, {
    id: 'home',
    title: 'Inicio',
    description: profile.bio || profile.headline,
    body: `
    <section class="hero">
      <div class="reveal">
        <p class="eyebrow">Portafolio · Desarrollo de software</p>
        <h1><span class="gradient-text">${esc(profile.name)}</span></h1>
        <p class="lead">${esc(profile.headline)}</p>
        ${profile.bio ? `<p style="color:var(--muted);max-width:60ch;">${esc(excerpt(profile.bio, 240))}</p>` : ''}
        <div class="hero-actions">
          <a class="btn btn-primary" href="/proyectos.html">Ver proyectos</a>
          <a class="btn" href="/blog.html">Leer el blog</a>
          ${profile.githubUrl ? `<a class="btn" href="${esc(profile.githubUrl)}" target="_blank" rel="noopener noreferrer">${ICON.github} GitHub</a>` : ''}
        </div>
      </div>
      <aside class="hero-card glass reveal" aria-label="Resumen">
        ${avatar}
        ${profile.location ? `<p style="margin:0 0 12px;color:var(--muted);">📍 ${esc(profile.location)}</p>` : ''}
        <div class="chips">${(profile.skills || []).slice(0, 8).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      </aside>
    </section>

    <section class="section" aria-labelledby="h-proyectos">
      <div class="section-head"><div><p class="eyebrow">Lo que construyo</p><h2 id="h-proyectos">Proyectos destacados</h2></div><a class="link-more" href="/proyectos.html">Ver todos →</a></div>
      ${featured.length ? `<div class="grid">${featured.map(projectCard).join('')}</div>` : '<div class="glass empty">Pronto compartiré aquí mis proyectos.</div>'}
    </section>

    <section class="section" aria-labelledby="h-blog">
      <div class="section-head"><div><p class="eyebrow">Lo que aprendo</p><h2 id="h-blog">Últimas publicaciones</h2></div><a class="link-more" href="/blog.html">Ir al blog →</a></div>
      ${latest.length ? `<div class="grid">${latest.map(postCard).join('')}</div>` : '<div class="glass empty">Todavía no hay publicaciones.</div>'}
    </section>

    <section class="section" aria-labelledby="h-trayectoria">
      <div class="section-head"><div><p class="eyebrow">Mi camino</p><h2 id="h-trayectoria">Trayectoria</h2></div><a class="link-more" href="/trayectoria.html">Ver completa →</a></div>
      ${recentEdu.length ? `<div class="timeline">${recentEdu.map(timelineItem).join('')}</div>` : '<div class="glass empty">Mi trayectoria aparecerá aquí.</div>'}
    </section>`,
  });
}

function blogPage(ctx) {
  const { posts } = ctx;
  const categories = [...new Set(posts.map((p) => p.category))].sort();
  return page(ctx, {
    id: 'blog',
    title: 'Blog',
    description: 'Notas sobre lo que voy aprendiendo como desarrolladora de software.',
    body: `
    <div class="page-title reveal"><p class="eyebrow">Blog</p><h1>Lo que voy <span class="gradient-text">aprendiendo</span></h1><p class="lead">Notas, tutoriales y reflexiones de mi camino como desarrolladora.</p></div>
    <div class="toolbar">
      <input id="post-search" class="search" type="search" placeholder="Buscar publicaciones…" aria-label="Buscar publicaciones" />
      <button type="button" class="btn btn-sm filter" data-filter="" aria-pressed="true">Todas</button>
      ${categories.map((c) => `<button type="button" class="btn btn-sm filter" data-filter="${esc(c)}" aria-pressed="false">${esc(c)}</button>`).join('')}
    </div>
    <div class="grid" style="margin-top:22px;">${posts.map(postCard).join('')}</div>
    <div id="posts-empty" class="glass empty" ${posts.length ? 'hidden' : ''}>No encontré publicaciones con ese filtro.</div>`,
  });
}

function projectsPage(ctx) {
  const { projects } = ctx;
  return page(ctx, {
    id: 'projects',
    title: 'Proyectos',
    description: 'Proyectos en los que estoy trabajando.',
    body: `
    <div class="page-title reveal"><p class="eyebrow">Proyectos</p><h1>Cosas que <span class="gradient-text">construyo</span></h1><p class="lead">Proyectos terminados y en desarrollo, con su código en GitHub.</p></div>
    <div class="grid" style="margin-top:28px;">${projects.length ? projects.map(projectCard).join('') : '<div class="glass empty" style="grid-column:1/-1;">Aún no hay proyectos publicados.</div>'}</div>`,
  });
}

function educationPage(ctx) {
  const { education } = ctx;
  return page(ctx, {
    id: 'education',
    title: 'Trayectoria',
    description: 'Estudios, cursos y certificaciones.',
    body: `
    <div class="page-title reveal"><p class="eyebrow">Trayectoria</p><h1>Mi camino <span class="gradient-text">académico</span></h1><p class="lead">Carrera, cursos y todo lo que he estudiado hasta ahora.</p></div>
    <div class="timeline" style="margin-top:32px;">${education.length ? education.map(timelineItem).join('') : '<div class="glass empty">Aún no hay estudios publicados.</div>'}</div>`,
  });
}

function aboutPage(ctx) {
  const { profile } = ctx;
  const avatar = profile.avatarUrl
    ? `<img class="avatar" src="${esc(profile.avatarUrl)}" alt="Foto de ${esc(profile.name)}" />`
    : `<div class="avatar" aria-hidden="true">${esc(initials(profile.name))}</div>`;
  const links = [
    profile.githubUrl ? `<a class="btn btn-primary" href="${esc(profile.githubUrl)}" target="_blank" rel="noopener noreferrer">${ICON.github} Mi GitHub</a>` : '',
    profile.linkedinUrl ? `<a class="btn" href="${esc(profile.linkedinUrl)}" target="_blank" rel="noopener noreferrer">${ICON.link} LinkedIn</a>` : '',
    profile.websiteUrl ? `<a class="btn" href="${esc(profile.websiteUrl)}" target="_blank" rel="noopener noreferrer">${ICON.link} Sitio web</a>` : '',
    profile.publicEmail ? `<a class="btn" href="mailto:${esc(profile.publicEmail)}">${ICON.mail} Escríbeme</a>` : '',
  ].join('');
  return page(ctx, {
    id: 'about',
    title: 'Sobre mí',
    description: profile.bio || profile.headline,
    body: `
    <div class="page-title reveal"><p class="eyebrow">Sobre mí</p><h1>Hola, soy <span class="gradient-text">${esc(profile.name)}</span></h1></div>
    <div class="about">
      <aside class="about-card glass reveal">
        ${avatar}
        <h2>${esc(profile.name)}</h2>
        <p style="color:var(--muted);margin:6px 0 0;">${esc(profile.headline)}</p>
        ${profile.location ? `<p style="margin:10px 0 0;">📍 ${esc(profile.location)}</p>` : ''}
        <div class="links">${links}</div>
      </aside>
      <article class="about-body glass reveal">
        ${profile.bio ? `<p>${esc(profile.bio)}</p>` : '<p>Pronto escribiré aquí un poco más sobre mí.</p>'}
        ${(profile.skills || []).length ? `<h3>Habilidades</h3><div class="chips">${profile.skills.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : ''}
      </article>
    </div>`,
  });
}

// ---------- API del módulo ----------

function renderPages(ctx) {
  return {
    'index.html': homePage(ctx),
    'blog.html': blogPage(ctx),
    'proyectos.html': projectsPage(ctx),
    'trayectoria.html': educationPage(ctx),
    'sobre-mi.html': aboutPage(ctx),
  };
}

const ASSET_DIR = __dirname;
function readAssets() {
  return {
    'site.css': fs.readFileSync(path.join(ASSET_DIR, 'site.css'), 'utf8'),
    'site.js': fs.readFileSync(path.join(ASSET_DIR, 'site.js'), 'utf8'),
  };
}

// Convierte el HTML compilado por el generador en una página del sitio:
// quita lo interno (fuente .qmd, etiquetas del motor), añade navegación, tema, pie y baliza.
function decoratePost(compiledHtml, ctx, post) {
  let out = compiledHtml;
  const brand = ctx.profile.name || ctx.blog.name;

  out = out.replace(/<details class="qmd-source">[\s\S]*?<\/details>/g, '');
  out = out.replace(/<span class="badge">[^<]*<\/span>/g, '');
  out = out.replace(/<span class="meta-pill">(?:Motor|ID):[^<]*<\/span>/g, '');
  out = out.replace(/<footer class="doc-footer">[\s\S]*?<\/footer>/g, '');

  // Cabecera propia (el generador muestra el slug y datos internos)
  const meta = (ctx.posts || []).find((p) => p.slug === post.slug) || {};
  const header = `<header class="doc-header"><p class="eyebrow" style="margin:0 0 10px;">${esc(meta.category || 'Blog')}</p><div class="meta-row">
      ${meta.publishedAt ? `<span class="meta-pill">${formatDate(meta.publishedAt)}</span>` : ''}
      ${meta.author ? `<span class="meta-pill">Por ${esc(meta.author)}</span>` : ''}
      ${meta.readingMinutes ? `<span class="meta-pill">${meta.readingMinutes} min de lectura</span>` : ''}
    </div></header>`;
  out = out.replace(/<header class="doc-header">[\s\S]*?<\/header>/, () => header);
  out = out.replace(/<\/article>/, () => '<p style="margin-top:32px;"><a href="/blog.html">← Volver al blog</a></p></article>');
  out = out.replace(/ · Quarto<\/title>/, ` · ${esc(brand)}</title>`);

  const head = `
  ${themeBootstrap()}
  <link rel="stylesheet" href="/assets/site.css" />
  <script src="/assets/site.js" defer></script>
  <meta name="description" content="${esc(excerpt(post.subtitle || post.title, 160))}" />`;
  out = /<\/head>/i.test(out) ? out.replace(/<\/head>/i, () => `${head}\n</head>`) : head + out;

  const chrome = renderNav(ctx, 'blog');
  if (/<body[^>]*>/i.test(out)) {
    out = out.replace(/<body[^>]*>/i, () => `<body class="post-page">\n${chrome}`);
  } else {
    out = `<body class="post-page">${chrome}${out}`;
  }

  const tail = `${renderFooter(ctx)}\n${ctx.beaconTag || ''}`;
  out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, () => `${tail}\n</body>`) : out + tail;
  return out;
}

module.exports = { renderPages, readAssets, decoratePost, esc };
