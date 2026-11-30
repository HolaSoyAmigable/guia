const APP_CONFIG = window.APP_CONFIG || {};
const CMS_API = APP_CONFIG.CMS_API || 'http://localhost:4001';
const GENERATOR_API = APP_CONFIG.GENERATOR_API || 'http://localhost:8001';
const METRICS_API = APP_CONFIG.METRICS_API || 'http://localhost:8000';
const VISITOR_URL = APP_CONFIG.VISITOR_URL || 'http://localhost:4004';

const state = {
  loggedIn: !!localStorage.getItem('cms_studio_token'),
  user: JSON.parse(localStorage.getItem('cms_studio_user') || '{"name":"Administrador","email":"admin@cmsstudio.com","role":"Cuenta privada"}'),
  view: 'dashboard', // dashboard | my-blog | posts | editor | templates | builds | analytics | account
  searchQuery: '',
  serviceHealth: { cms: null, generator: null, metrics: null, visitor: null },
  dashboard: null,
  blog: null,
  posts: [],
  postsFilter: 'all',
  postsPage: 1,
  templates: [],
  selectedTemplateId: 'moderno',
  builds: [],
  analyticsPeriod: '30d',
  analyticsData: null,
  analyticsPieMode: 'posts', // posts | device | browser
  editor: {
    post: null,
    viewMode: 'split', // split | preview
    showInspector: true,
    inspectorTab: 'publication', // publication | typography | seo | index
    focusedBlockId: null,
    saving: false,
    lastSavedAt: null,
    dirty: false,
  },
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyClient(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'articulo';
}

function toast(msg, type = 'info') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function apiJson(url, options = {}) {
  const token = localStorage.getItem('cms_studio_token');
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token && url.startsWith(CMS_API) ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/api/auth/login')) {
    localStorage.removeItem('cms_studio_token');
    state.loggedIn = false;
    render();
    throw new Error(data.error || 'Sesión expirada.');
  }
  if (!res.ok) {
    throw new Error(data.error || `Error HTTP ${res.status}`);
  }
  return data;
}

async function checkAllServicesHealth() {
  const checks = [
    ['cms', `${CMS_API}/health`],
    ['generator', `${GENERATOR_API}/health`],
    ['metrics', `${METRICS_API}/health`],
    ['visitor', `${VISITOR_URL}/health`],
  ];
  await Promise.all(
    checks.map(async ([key, url]) => {
      try {
        const res = await fetch(url);
        state.serviceHealth[key] = res.ok;
      } catch {
        state.serviceHealth[key] = false;
      }
    })
  );
  const el = document.getElementById('service-pills-box');
  if (el) el.innerHTML = renderServicePillsInner();
}

function renderServicePillsInner() {
  const row = (label, port, ok) => `
    <div class="service-row">
      <span><span class="dot ${ok ? 'ok' : 'err'}"></span>${label}</span>
      <span>:${port}</span>
    </div>`;
  return [
    row('API CMS', 4001, state.serviceHealth.cms),
    row('Generador', 8001, state.serviceHealth.generator),
    row('Métricas', 8000, state.serviceHealth.metrics),
    row('Visitante', 4004, state.serviceHealth.visitor),
  ].join('');
}

async function loadDashboard() {
  state.dashboard = await apiJson(`${CMS_API}/api/dashboard`);
  state.blog = state.dashboard.blog;
  state.selectedTemplateId = state.blog.templateId;
}

async function loadBlog() {
  state.blog = await apiJson(`${CMS_API}/api/blog`);
  state.selectedTemplateId = state.blog.templateId;
}

async function loadPosts() {
  const data = await apiJson(`${CMS_API}/api/posts`);
  state.posts = data.posts || [];
}

async function loadTemplates() {
  const data = await apiJson(`${CMS_API}/api/templates`);
  state.templates = data.templates || [];
  state.selectedTemplateId = data.selectedTemplateId || 'moderno';
}

async function loadBuilds() {
  const data = await apiJson(`${CMS_API}/api/builds`);
  state.builds = data.builds || [];
}

async function loadAnalytics(period = state.analyticsPeriod) {
  state.analyticsPeriod = period;
  const resp = await apiJson(`${CMS_API}/api/stats?period=${encodeURIComponent(period)}`);
  const hourly = resp.granularity === 'HORA';

  state.analyticsData = {
    period,
    sitioSlug: resp.siteSlug,
    summary: {
      totalVisits: resp.summary.pageviews || 0,
      sessions: resp.summary.sessions || 0,
      uniqueVisitors: resp.summary.uniqueVisitors || 0,
    },
    timeline: (resp.timeline || []).map((p) => ({
      date: String(p.bucket).slice(0, hourly ? 16 : 10).replace('T', ' '),
      visits: p.pageviews,
      uniqueVisitors: p.sessions,
    })),
    byRoute: resp.byRoute || [],
    byHost: resp.byHost || [],
    byReferrer: resp.byReferrer || [],
    procedencia: resp.provenance,
    cobertura: resp.coverage || [],
  };
}

async function navigate(view) {
  if (state.view === 'editor' && view !== 'editor' && !confirmDiscardChanges()) return;
  if (state.view === 'editor' && view !== 'editor') state.editor.dirty = false;
  state.view = view;
  render();
  try {
    if (view === 'dashboard') {
      await Promise.all([loadDashboard(), loadAnalytics('30d').catch(() => {})]);
    } else if (view === 'my-blog') {
      await Promise.all([loadBlog(), loadTemplates()]);
    } else if (view === 'posts') {
      await loadPosts();
    } else if (view === 'templates') {
      await loadTemplates();
    } else if (view === 'builds') {
      await loadBuilds();
    } else if (view === 'analytics') {
      await Promise.all([loadAnalytics(state.analyticsPeriod), loadDashboard().catch(() => {})]);
    } else if (window.PortfolioViews.VIEWS.includes(view)) {
      await window.PortfolioViews.load(view);
    } else if (view === 'account') {
      const acc = await apiJson(`${CMS_API}/api/account`);
      state.user = acc;
      localStorage.setItem('cms_studio_user', JSON.stringify(acc));
    }
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ---------- Autoguardado y estado del editor ----------
const DRAFT_PREFIX = 'cms_draft_';
const CATEGORY_SUGGESTIONS = ['Aprendizaje', 'Proyectos', 'Tutoriales', 'Reflexiones', 'Herramientas', 'Carrera'];
let autosaveTimer = null;

function draftKey(post) {
  return DRAFT_PREFIX + ((post && post.id) || 'new');
}

function clearDraft(post) {
  try {
    localStorage.removeItem(draftKey(post));
  } catch {
    /* sin almacenamiento */
  }
}

function updateSaveState() {
  const el = document.getElementById('save-state');
  if (!el) return;
  const e = state.editor;
  el.textContent = e.saving ? 'Guardando…' : e.dirty ? '● Cambios sin guardar' : e.lastSavedAt ? `✓ Guardado ${e.lastSavedAt}` : 'Sin cambios';
  el.className = `save-state ${e.dirty ? 'dirty' : 'saved'}`;
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const p = state.editor.post;
    if (!p || !state.editor.dirty) return;
    try {
      localStorage.setItem(draftKey(p), JSON.stringify({ savedAt: Date.now(), post: p }));
    } catch {
      /* sin almacenamiento */
    }
  }, 1200);
}

function markDirty() {
  state.editor.dirty = true;
  updateSaveState();
  scheduleAutosave();
}

function confirmDiscardChanges() {
  return !state.editor.dirty || window.confirm('Tienes cambios sin guardar. ¿Salir de todos modos?');
}

function createBlankPost() {
  return {
    id: null,
    title: '',
    subtitle: '',
    slug: '',
    coverImage: '',
    category: 'Aprendizaje',
    tags: [],
    author: state.user.name || 'Administrador',
    status: 'draft',
    publishedAt: new Date().toISOString().slice(0, 10),
    blocks: [{ id: 'blk_' + Date.now(), type: 'paragraph', html: '', content: '' }],
    settings: {
      typography: { fontFamily: 'sans', fontSize: 'standard', contentWidth: 'normal' },
      seo: { metaTitle: '', metaDescription: '', keyword: '' },
      index: { showToc: true, includeH3: true, showReadTime: true },
    },
  };
}

function createSamplePost() {
  return {
    id: null,
    title: 'Arquitectura distribuida en CMS Studio',
    subtitle: 'Cómo el administrador, la API del CMS, el generador estático y las métricas trabajan de forma desacoplada.',
    slug: 'arquitectura-distribuida-cms-studio',
    coverImage: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=1200&q=80',
    category: 'Arquitectura',
    tags: ['cms', 'graphql', 'microservicios'],
    author: state.user.name || 'Administrador',
    status: 'draft',
    publishedAt: new Date().toISOString().slice(0, 10),
    blocks: [
      {
        id: 's1',
        type: 'paragraph',
        content: 'Cuando el administrador pulsa Publicar, la API del CMS guarda el contenido en SQLite y solicita al Generador construir las vistas HTML.',
      },
      { id: 's2', type: 'h2', content: '1. Inyección automática de métricas' },
      {
        id: 's3',
        type: 'code',
        language: 'javascript',
        content: "fetch('http://localhost:4003/api/events', {\n  method: 'POST',\n  body: JSON.stringify({ eventType: 'pageview', scrollDepthPct: 85 })\n});",
      },
      {
        id: 's4',
        type: 'note',
        variant: 'tip',
        content: 'El visitante solo interactúa con el HTML estático generado y nunca toca la base de datos del CMS.',
      },
    ],
    settings: {
      typography: { fontFamily: 'sans', fontSize: 'standard', contentWidth: 'normal' },
      seo: { metaTitle: '', metaDescription: '', keyword: 'sistemas distribuidos' },
      index: { showToc: true, includeH3: true, showReadTime: true },
    },
  };
}

async function openEditor(postId = null) {
  try {
    await loadBlog().catch(() => {});
    if (postId) {
      const post = await apiJson(`${CMS_API}/api/posts/${postId}`);
      state.editor.post = JSON.parse(JSON.stringify(post));
    } else {
      state.editor.post = createBlankPost();
    }
    state.editor.dirty = false;
    // ¿Quedaron cambios sin guardar de una sesión anterior?
    try {
      const raw = localStorage.getItem(draftKey(state.editor.post));
      if (raw) {
        const draft = JSON.parse(raw);
        const base = Date.parse(state.editor.post.updatedAt || 0) || 0;
        const hasText = (draft.post.blocks || []).some((b) => (b.html || b.content || '').replace(/<[^>]*>/g, '').trim()) || draft.post.title;
        if (hasText && draft.savedAt > base && window.confirm(`Hay cambios sin guardar de ${new Date(draft.savedAt).toLocaleString('es-MX')}. ¿Quieres recuperarlos?`)) {
          state.editor.post = draft.post;
          state.editor.dirty = true;
        } else {
          clearDraft(state.editor.post);
        }
      }
    } catch {
      /* borrador ilegible: se ignora */
    }
    state.editor.focusedBlockId = state.editor.post.blocks[0]?.id || null;
    state.editor.lastSavedAt = null;
    state.view = 'editor';
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function countPostWords(post) {
  if (!post) return { words: 0, minutes: 1 };
  const parts = [post.title, post.subtitle];
  for (const b of post.blocks || []) {
    if (b.content) parts.push(b.content);
    if (Array.isArray(b.items)) parts.push(b.items.join(' '));
  }
  const words = parts.join(' ').trim().split(/\s+/).filter(Boolean).length;
  return { words, minutes: Math.max(1, Math.ceil(words / 180)) };
}

function renderStatusBadge(status) {
  if (status === 'published' || status === 'success') {
    const label = status === 'published' ? '✓ Publicado' : '✓ Exitoso';
    return `<span class="badge badge-success">${label}</span>`;
  }
  if (status === 'pending') return `<span class="badge badge-pending">◔ Pendiente</span>`;
  if (status === 'failed') return `<span class="badge badge-failed">✕ Fallido</span>`;
  if (status === 'paused') return `<span class="badge badge-pending">⏸ Pausado</span>`;
  return `<span class="badge badge-failed">✎ Borrador</span>`;
}

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function renderLogin() {
  return `
  <div class="login-wrap">
    <form id="login-form" class="login-card">
      <div class="brand-box" style="padding:0 0 18px;">
        <div class="brand-icon">CS</div>
        <div>
          <div class="brand-title">CMS Studio</div>
          <div style="font-size:0.78rem;color:var(--muted);">Acceso de Administrador</div>
        </div>
      </div>
      <h2 style="margin:0 0 6px;">Iniciar sesión</h2>
      <p style="margin:0 0 20px;color:var(--muted);font-size:0.88rem;">Administra tu blog, proyectos, estudios y métricas.</p>
      <div class="form-group">
        <label>Correo electrónico</label>
        <input class="input" type="email" id="login-email" autocomplete="username" placeholder="tu@correo.com" required />
      </div>
      <div class="form-group">
        <label>Contraseña</label>
        <input class="input" type="password" id="login-password" autocomplete="current-password" placeholder="Tu contraseña" required />
      </div>
      <button class="btn btn-primary" style="width:100%;" type="submit">Entrar a CMS Studio</button>
    </form>
  </div>`;
}

const ICONS = {
  dashboard: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  posts: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
  projects: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  education: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/>',
  analytics: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  'my-blog': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  templates: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  builds: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.4 2.4-2.6-.6-.6-2.6z"/>',
  account: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
};

function navIcon(name) {
  return `<svg class="nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function renderSidebar() {
  const groups = [
    {
      label: 'Mi portafolio',
      items: [
        { id: 'dashboard', label: 'Panel principal' },
        { id: 'profile', label: 'Mi perfil' },
        { id: 'posts', label: 'Publicaciones' },
        { id: 'projects', label: 'Proyectos' },
        { id: 'education', label: 'Estudios' },
        { id: 'analytics', label: 'Estadísticas' },
      ],
    },
    {
      label: 'Sitio',
      items: [
        { id: 'my-blog', label: 'Mi blog' },
        { id: 'templates', label: 'Plantillas' },
        { id: 'builds', label: 'Construcciones' },
      ],
    },
  ];

  return `
  <aside class="sidebar">
    <div>
      <div class="brand-box">
        <div class="brand-icon">CS</div>
        <div class="brand-title">CMS Studio</div>
      </div>
      ${groups
        .map(
          (g) => `
      <div class="nav-section-label">${g.label}</div>
      <nav class="nav-list" style="margin-bottom:14px;">
        ${g.items
          .map(
            (it) => `
          <button class="nav-item ${state.view === it.id || (state.view === 'editor' && it.id === 'posts') ? 'active' : ''}" data-nav="${it.id}">
            ${navIcon(it.id)}
            <span>${it.label}</span>
          </button>`
          )
          .join('')}
      </nav>`
        )
        .join('')}
    </div>

    <div>
      <div class="nav-footer">
        <button class="nav-item ${state.view === 'account' ? 'active' : ''}" data-nav="account">
          ${navIcon('account')}<span>Mi cuenta</span>
        </button>
        <button class="nav-item" id="btn-open-logout">
          ${navIcon('logout')}<span>Cerrar sesión</span>
        </button>
      </div>
      <div id="service-pills-box" class="service-pills">
        ${renderServicePillsInner()}
      </div>
    </div>
  </aside>`;
}

function renderTopbar() {
  const initials = (state.user.name || 'A').slice(0, 2).toUpperCase();
  return `
  <header class="topbar">
    <div class="search-box">
      <span class="search-icon">🔍</span>
      <input id="global-search" type="text" placeholder="Buscar en CMS Studio..." value="${esc(state.searchQuery)}" />
    </div>
    <div class="topbar-right">
      <a class="visitor-link-btn" href="${VISITOR_URL}" target="_blank" rel="noopener">
        👁 Ver blog del visitante ↗
      </a>
      <button class="user-chip" data-nav="account">
        <div class="avatar">${esc(initials)}</div>
        <div class="user-meta">
          <strong>${esc(state.user.name || 'Administrador')}</strong>
          <span>${esc(state.user.role || 'Cuenta privada')}</span>
        </div>
      </button>
    </div>
  </header>`;
}

function renderDashboardView() {
  const d = state.dashboard;
  if (!d) return `<p>Cargando panel principal...</p>`;
  const stats = d.stats;
  const totalVisits = state.analyticsData?.summary?.totalVisits ?? '—';

  return `
  <div class="page-header">
    <div>
      <h1>Panel principal</h1>
      <p class="page-subtitle">Arquitectura distribuida: Administrador → API CMS → Base de datos / Generador → Visitante → Métricas</p>
    </div>
    <div style="display:flex;gap:10px;">
      <button class="btn btn-outline" id="btn-quick-build">⚒ Reconstruir sitio</button>
      <button class="btn btn-primary" id="btn-quick-new-post">+ Nueva publicación</button>
    </div>
  </div>

  <div class="dashboard-grid">
    <div>
      <div class="welcome-banner">
        <div class="welcome-tag">Tu espacio de creación</div>
        <h2>¡Bienvenido!</h2>
        <p>Un espacio para poder crear, compartir ideas y conocimiento desde un solo lugar. Cada publicación actualiza la base de datos y construye la vista estática del visitante.</p>
      </div>

      <div class="section-heading">
        <h3>Resumen del sistema</h3>
        <button class="btn btn-outline btn-sm" data-nav="analytics">Ver analíticas →</button>
      </div>

      <div class="stats-grid-4">
        <div class="stat-card" data-nav="posts">
          <div class="stat-icon">📄</div>
          <div>
            <div class="stat-value">${String(stats.totalPosts).padStart(2, '0')}</div>
            <div class="stat-label">Total de publicaciones</div>
          </div>
        </div>
        <div class="stat-card" data-nav="posts">
          <div class="stat-icon" style="background:#d1fae5;color:#059669;">✓</div>
          <div>
            <div class="stat-value">${String(stats.publishedPosts).padStart(2, '0')}</div>
            <div class="stat-label">Publicadas</div>
          </div>
        </div>
        <div class="stat-card" data-nav="posts">
          <div class="stat-icon" style="background:#fef3c7;color:#d97706;">✎</div>
          <div>
            <div class="stat-value">${String(stats.draftPosts).padStart(2, '0')}</div>
            <div class="stat-label">Borradores</div>
          </div>
        </div>
        <div class="stat-card" data-nav="templates">
          <div class="stat-icon">🎨</div>
          <div>
            <div class="stat-value" style="font-size:1.2rem;">${esc(d.currentTemplate.name)}</div>
            <div class="stat-label">Plantilla actual · ${totalVisits} visitas</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="section-heading" style="margin-top:0;">
          <h3>Actividad reciente</h3>
          <button class="btn btn-outline btn-sm" data-nav="builds">Ver historial</button>
        </div>
        ${
          d.recentActivity.length
            ? d.recentActivity
                .map(
                  (a) => `
            <div style="display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #f2eefb;font-size:0.88rem;">
              <div>
                <strong>${esc(a.action)}</strong>
                <div style="color:var(--muted);font-size:0.82rem;">${esc(a.detail)}</div>
              </div>
              <span style="color:var(--muted);font-size:0.78rem;white-space:nowrap;">${formatDateTime(a.created_at)}</span>
            </div>`
                )
                .join('')
            : '<p style="color:var(--muted);">Sin actividad reciente.</p>'
        }
      </div>
    </div>

    <div>
      <div class="card">
        <div class="section-heading" style="margin-top:0;">
          <h3>Últimas construcciones</h3>
          <button class="btn btn-outline btn-sm" data-nav="builds">Ver todas</button>
        </div>
        ${
          d.recentBuilds.length
            ? d.recentBuilds
                .slice(0, 3)
                .map(
                  (b) => `
            <div class="build-mini-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Construcción #${b.build_number}</strong>
                ${renderStatusBadge(b.status)}
              </div>
              <div style="font-size:0.78rem;color:var(--muted);margin-top:4px;">
                Plantilla: ${esc(b.template_id)} · ${b.published_posts_count} posts
              </div>
              <div style="margin-top:8px;">
                <button class="btn btn-outline btn-sm" data-view-build="${b.id}">Ver logs</button>
              </div>
            </div>`
                )
                .join('')
            : '<p style="color:var(--muted);font-size:0.86rem;">Aún no hay construcciones registradas.</p>'
        }
      </div>

      <div class="cta-dark-card">
        <div style="width:36px;height:36px;border-radius:10px;background:rgba(255,255,255,0.12);display:grid;place-items:center;">+</div>
        <h4>Da forma a tu próxima idea.</h4>
        <p>Abre el editor visual dividido para rellenar tu plantilla y publicar directo al sitio del visitante.</p>
        <button class="btn btn-accent" style="width:100%;" id="btn-cta-new-post">Nueva publicación</button>
      </div>
    </div>
  </div>`;
}

function renderMyBlogView() {
  const b = state.blog;
  if (!b) return '<p>Cargando configuración del blog...</p>';
  return `
  <div class="page-header">
    <div>
      <h1>Mi blog</h1>
      <p class="page-subtitle">Configura la información principal de tu blog. Al guardar cambios, la API CMS actualiza la base de datos y reconstruye el sitio.</p>
    </div>
    <a class="btn btn-outline" href="${VISITOR_URL}" target="_blank" rel="noopener">Abrir blog público ↗</a>
  </div>

  <form id="my-blog-form" class="card" style="max-width:720px;">
    <div class="form-group">
      <label>Nombre del blog</label>
      <input class="input" id="blog-name" value="${esc(b.name)}" required />
    </div>
    <div class="form-group">
      <label>Descripción</label>
      <textarea class="textarea" id="blog-description">${esc(b.description)}</textarea>
    </div>
    <div class="form-group">
      <label>Slug del blog</label>
      <input class="input" id="blog-slug" value="${esc(b.slug)}" required />
    </div>
    <div class="form-group">
      <label>Plantilla asignada</label>
      <select class="select" id="blog-template">
        ${(state.templates || [])
          .map((t) => `<option value="${t.id}" ${b.templateId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`)
          .join('')}
      </select>
    </div>
    <div class="form-group">
      <label>Estado del sitio</label>
      <select class="select" id="blog-status">
        <option value="published" ${b.siteStatus === 'published' ? 'selected' : ''}>Publicado (visible para visitantes)</option>
        <option value="paused" ${b.siteStatus === 'paused' ? 'selected' : ''}>Pausado (página de mantenimiento)</option>
      </select>
    </div>
    <div style="display:flex;gap:12px;align-items:center;">
      <button class="btn btn-primary" type="submit">💾 Guardar cambios y reconstruir</button>
      <span style="font-size:0.82rem;color:var(--muted);">URL pública: <code>${VISITOR_URL}</code></span>
    </div>
  </form>`;
}

function renderPostsView() {
  const q = state.searchQuery.trim().toLowerCase();
  let list = state.posts.filter((p) => {
    if (state.postsFilter !== 'all' && p.status !== state.postsFilter) return false;
    if (q) {
      return (
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pageSize = 6;
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  if (state.postsPage > totalPages) state.postsPage = totalPages;
  const sliced = list.slice((state.postsPage - 1) * pageSize, state.postsPage * pageSize);

  return `
  <div class="page-header">
    <div>
      <h1>Publicaciones</h1>
      <p class="page-subtitle">Escribe, edita y publica los artículos de tu blog.</p>
    </div>
    <button class="btn btn-primary" id="btn-new-post">+ Nueva publicación</button>
  </div>

  <div class="card">
    <div class="tabs-row">
      <button class="tab-pill ${state.postsFilter === 'all' ? 'active' : ''}" data-posts-filter="all">Todas (${state.posts.length})</button>
      <button class="tab-pill ${state.postsFilter === 'published' ? 'active' : ''}" data-posts-filter="published">Publicadas (${state.posts.filter((p) => p.status === 'published').length})</button>
      <button class="tab-pill ${state.postsFilter === 'draft' ? 'active' : ''}" data-posts-filter="draft">Borradores (${state.posts.filter((p) => p.status === 'draft').length})</button>
    </div>

    <div class="table-wrap">
      <table class="studio-table">
        <thead>
          <tr>
            <th>Título</th>
            <th>Categoría</th>
            <th>Fecha</th>
            <th>Estado</th>
            <th style="text-align:right;">Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${
            sliced.length
              ? sliced
                  .map(
                    (p) => `
            <tr>
              <td>
                <div class="post-cell">
                  ${p.coverImage ? `<img class="post-thumb" src="${esc(p.coverImage)}" alt="" loading="lazy" />` : '<div class="post-thumb empty" aria-hidden="true">✍️</div>'}
                  <div>
                    <strong style="cursor:pointer;color:var(--primary);" data-edit-post="${p.id}">${esc(p.title)}</strong>
                    <div style="font-size:0.78rem;color:var(--muted);">/posts/${esc(p.slug)}.html · ${countPostWords(p).minutes} min de lectura</div>
                  </div>
                </div>
              </td>
              <td><span class="badge badge-neutral">${esc(p.category)}</span></td>
              <td>${esc(p.publishedAt)}</td>
              <td>${renderStatusBadge(p.status)}</td>
              <td style="text-align:right;white-space:nowrap;">
                <button class="btn btn-outline btn-sm" data-edit-post="${p.id}">✎ Editar</button>
                ${
                  p.status === 'published'
                    ? `<a class="btn btn-outline btn-sm" href="${VISITOR_URL}/posts/${esc(p.slug)}.html" target="_blank" rel="noopener">👁 Ver</a>`
                    : ''
                }
                <button class="btn btn-outline btn-sm" data-dup-post="${p.id}" title="Duplicar como borrador" aria-label="Duplicar">⧉</button>
                <button class="btn btn-outline btn-sm" style="color:var(--danger);" data-delete-post="${p.id}" title="Eliminar" aria-label="Eliminar">🗑</button>
              </td>
            </tr>`
                  )
                  .join('')
              : `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:32px;">${state.posts.length ? 'No hay publicaciones que coincidan con el filtro o la búsqueda.' : 'Aún no has escrito nada. Pulsa “+ Nueva publicación” para empezar.'}</td></tr>`
          }
        </tbody>
      </table>
    </div>

    <div style="display:flex;justify-content:center;gap:8px;margin-top:16px;">
      ${Array.from({ length: totalPages }, (_, i) => i + 1)
        .map(
          (pg) =>
            `<button class="tab-pill ${state.postsPage === pg ? 'active' : ''}" data-posts-page="${pg}">${pg}</button>`
        )
        .join('')}
    </div>
  </div>`;
}

function renderPreviewArticleInner(post) {
  const settings = post.settings || {};
  const typography = settings.typography || {};
  const indexCfg = settings.index || {};
  const { words, minutes } = countPostWords(post);

  const fontMap = {
    sans: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    mono: "'JetBrains Mono', monospace",
  };
  const sizeMap = { compact: '0.92rem', standard: '1rem', large: '1.12rem' };

  const tocItems = [];
  const blocksHtml = (post.blocks || [])
    .map((b, idx) => {
      if (b.type === 'h2') {
        tocItems.push({ level: 2, text: b.content || 'Sección', id: b.id });
        return `<h2 class="preview-clickable" data-focus-block="${esc(b.id)}" style="margin:22px 0 8px;font-size:1.38rem;">${esc(b.content || 'Título H2')}</h2>`;
      }
      if (b.type === 'h3') {
        tocItems.push({ level: 3, text: b.content || 'Subsección', id: b.id });
        return `<h3 class="preview-clickable" data-focus-block="${esc(b.id)}" style="margin:16px 0 6px;font-size:1.12rem;">${esc(b.content || 'Subtítulo H3')}</h3>`;
      }
      if (b.type === 'code') {
        return `<pre class="preview-clickable" data-focus-block="${esc(b.id)}" style="background:#0f172a;color:#e2e8f0;padding:14px;border-radius:10px;overflow:auto;font-size:0.84rem;"><code>${esc(b.content || '// código')}</code></pre>`;
      }
      const rich = (html, fallback) => (typeof html === 'string' ? window.RichEditor.sanitizeHtml(html) : esc(fallback || ''));
      if (b.type === 'note') {
        const bg = b.variant === 'warning' ? '#fef3c7' : b.variant === 'tip' ? '#d1fae5' : '#ede9fe';
        const border = b.variant === 'warning' ? '#d97706' : b.variant === 'tip' ? '#059669' : '#5b46e5';
        return `<div class="preview-clickable" data-focus-block="${esc(b.id)}" style="background:${bg};border-left:4px solid ${border};padding:12px 14px;border-radius:8px;margin:12px 0;">${rich(b.html, b.content)}</div>`;
      }
      if (b.type === 'list') {
        const items = Array.isArray(b.items) ? b.items : String(b.content || '').split('\n').filter(Boolean);
        const lt = b.ordered ? 'ol' : 'ul';
        return `<${lt} class="preview-clickable" data-focus-block="${esc(b.id)}" style="padding-left:20px;margin:12px 0;">${items.map((it) => `<li style="margin:4px 0;">${b.rich ? window.RichEditor.sanitizeHtml(it) : esc(it)}</li>`).join('')}</${lt}>`;
      }
      if (b.type === 'quote') {
        return `<blockquote class="preview-clickable" data-focus-block="${esc(b.id)}" style="border-left:4px solid var(--primary);padding:10px 16px;margin:14px 0;background:#f8f7fc;font-style:italic;">${rich(b.html, b.content)}${b.author ? `<div style="font-style:normal;font-size:0.8rem;color:var(--muted);margin-top:4px;">— ${esc(b.author)}</div>` : ''}</blockquote>`;
      }
      if (b.type === 'image') {
        return b.url
          ? `<figure class="preview-clickable" data-focus-block="${esc(b.id)}" style="margin:14px 0;"><img src="${esc(b.url)}" style="width:100%;border-radius:10px;" />${b.caption ? `<figcaption style="text-align:center;font-size:0.8rem;color:var(--muted);margin-top:4px;">${esc(b.caption)}</figcaption>` : ''}</figure>`
          : `<div class="preview-clickable" data-focus-block="${esc(b.id)}" style="padding:18px;border:1px dashed var(--border);border-radius:10px;text-align:center;color:var(--muted);">[Bloque de imagen sin URL]</div>`;
      }
      return `<p class="preview-clickable" data-focus-block="${esc(b.id)}" style="margin:0 0 14px;line-height:1.68;">${rich(b.html, b.content)}</p>`;
    })
    .join('');

  const filteredToc = tocItems.filter((t) => indexCfg.includeH3 !== false || t.level === 2);

  return `
  <div style="font-family:${fontMap[typography.fontFamily] || fontMap.sans};font-size:${sizeMap[typography.fontSize] || '1rem'};max-width:740px;margin:0 auto;">
    ${post.coverImage ? `<img class="preview-cover" src="${esc(post.coverImage)}" alt="Portada" />` : ''}
    <div class="preview-article-meta">
      <span class="badge badge-neutral" style="background:var(--primary-soft);color:var(--primary);">${esc(post.category || 'General')}</span>
      <span>${esc(post.publishedAt || '')}</span>
      ${indexCfg.showReadTime !== false ? `<span>${minutes} min de lectura (${words} palabras)</span>` : ''}
    </div>
    <h1 style="margin:6px 0 10px;font-size:1.95rem;line-height:1.2;">${esc(post.title || 'Título del artículo')}</h1>
    <p style="color:var(--muted);font-size:1.05rem;margin:0 0 16px;">${esc(post.subtitle || 'Subtítulo o resumen introductorio del artículo...')}</p>

    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 0;border-top:1px solid var(--border);border-bottom:1px solid var(--border);margin-bottom:16px;">
      <span style="font-size:0.85rem;"><strong>${esc(post.author || 'Administrador')}</strong></span>
      ${(post.tags || []).map((t) => `<span class="tag-chip">#${esc(t)}</span>`).join('')}
    </div>

    ${
      indexCfg.showToc !== false && filteredToc.length
        ? `<div class="preview-toc">
            <h4>Contenido del artículo</h4>
            <ol style="margin:0;padding-left:18px;font-size:0.88rem;">
              ${filteredToc
                .map((t) => `<li style="margin:4px 0;${t.level === 3 ? 'margin-left:14px;' : ''}">${esc(t.text)}</li>`)
                .join('')}
            </ol>
          </div>`
        : ''
    }

    <div>${blocksHtml}</div>
  </div>`;
}

function renderEditorView() {
  const post = state.editor.post;
  if (!post) return '<p>Cargando editor...</p>';
  const { words, minutes } = countPostWords(post);
  const s = post.settings || { typography: {}, seo: {}, index: {} };
  const typo = s.typography || {};
  const seo = s.seo || {};
  const idx = s.index || {};

  const wsClasses = [
    'editor-workspace',
    state.editor.viewMode === 'preview' ? 'mode-preview' : '',
    !state.editor.showInspector ? 'no-inspector' : '',
  ]
    .filter(Boolean)
    .join(' ');

  let inspectorBody = '';
  if (state.editor.inspectorTab === 'publication') {
    inspectorBody = `
      <div class="form-group">
        <label>Estado editorial</label>
        <select class="select" id="ed-status">
          <option value="published" ${post.status === 'published' ? 'selected' : ''}>Publicado</option>
          <option value="draft" ${post.status === 'draft' ? 'selected' : ''}>Borrador</option>
        </select>
      </div>
      <div class="form-group">
        <label style="display:flex;justify-content:space-between;">
          <span>Slug URL</span>
          <button type="button" id="ed-regen-slug" style="border:none;background:none;color:var(--primary);font-size:0.76rem;font-weight:700;">Regenerar</button>
        </label>
        <input class="input" id="ed-slug" value="${esc(post.slug)}" placeholder="slug-del-articulo" />
        <div style="font-size:0.73rem;color:var(--muted);margin-top:4px;word-break:break-all;">
          ${VISITOR_URL}/posts/${esc(post.slug || slugifyClient(post.title))}.html
        </div>
      </div>
      <div class="form-group">
        <label>Categoría</label>
        <input class="input" id="ed-category" list="ed-category-list" maxlength="60" value="${esc(post.category || '')}" placeholder="Ej. Aprendizaje" />
        <datalist id="ed-category-list">
          ${[...new Set([...CATEGORY_SUGGESTIONS, ...state.posts.map((p) => p.category)])].filter(Boolean).map((c) => `<option value="${esc(c)}"></option>`).join('')}
        </datalist>
      </div>
      <div class="form-group">
        <label>Etiquetas</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          ${(post.tags || [])
            .map(
              (t, i) =>
                `<span class="tag-chip">${esc(t)} <button type="button" data-remove-tag="${i}">×</button></span>`
            )
            .join('')}
        </div>
        <div style="display:flex;gap:6px;">
          <input class="input" id="ed-new-tag" placeholder="Nueva etiqueta..." />
          <button type="button" class="btn btn-outline btn-sm" id="ed-add-tag">+</button>
        </div>
      </div>
      <div class="form-group">
        <label>Autor</label>
        <input class="input" id="ed-author" value="${esc(post.author)}" />
      </div>
      <div class="form-group">
        <label>Fecha de publicación</label>
        <input class="input" type="date" id="ed-date" value="${esc(post.publishedAt)}" />
      </div>
`;
  } else if (state.editor.inspectorTab === 'typography') {
    inspectorBody = `
      <div class="form-group">
        <label>Familia tipográfica</label>
        <select class="select" id="ed-typo-font">
          <option value="sans" ${typo.fontFamily === 'sans' ? 'selected' : ''}>Inter / Sans-serif</option>
          <option value="serif" ${typo.fontFamily === 'serif' ? 'selected' : ''}>Editorial / Serif</option>
          <option value="mono" ${typo.fontFamily === 'mono' ? 'selected' : ''}>Técnica / Monospace</option>
        </select>
      </div>
      <div class="form-group">
        <label>Tamaño de lectura</label>
        <select class="select" id="ed-typo-size">
          <option value="compact" ${typo.fontSize === 'compact' ? 'selected' : ''}>Compacto</option>
          <option value="standard" ${typo.fontSize === 'standard' || !typo.fontSize ? 'selected' : ''}>Estándar</option>
          <option value="large" ${typo.fontSize === 'large' ? 'selected' : ''}>Amplio</option>
        </select>
      </div>
      <div class="form-group">
        <label>Ancho del contenido</label>
        <select class="select" id="ed-typo-width">
          <option value="narrow" ${typo.contentWidth === 'narrow' ? 'selected' : ''}>Estrecho (660px)</option>
          <option value="normal" ${typo.contentWidth === 'normal' || !typo.contentWidth ? 'selected' : ''}>Normal (780px)</option>
          <option value="wide" ${typo.contentWidth === 'wide' ? 'selected' : ''}>Ancho (920px)</option>
        </select>
      </div>`;
  } else if (state.editor.inspectorTab === 'seo') {
    inspectorBody = `
      <div class="form-group">
        <label>Meta título SEO <span class="field-hint" style="display:inline;"><span id="seo-title-count">${(seo.metaTitle || '').length}</span>/70</span></label>
        <input class="input" id="ed-seo-title" value="${esc(seo.metaTitle || '')}" placeholder="${esc(post.title || 'Título SEO')}" />
      </div>
      <div class="form-group">
        <label>Meta descripción <span class="field-hint" style="display:inline;"><span id="seo-desc-count">${(seo.metaDescription || '').length}</span>/160</span></label>
        <textarea class="textarea" id="ed-seo-desc" placeholder="${esc(post.subtitle || 'Descripción en buscadores...')}">${esc(seo.metaDescription || '')}</textarea>
      </div>
      <div class="form-group">
        <label>Palabra clave principal</label>
        <input class="input" id="ed-seo-kw" value="${esc(seo.keyword || '')}" placeholder="ej. sistemas distribuidos" />
      </div>
      <div style="padding:12px;border:1px solid var(--border);border-radius:10px;background:#fff;">
        <div style="font-size:0.7rem;color:var(--muted);margin-bottom:4px;">Vista previa en buscador</div>
        <div style="color:#1a0dab;font-weight:600;font-size:0.9rem;">${esc(seo.metaTitle || post.title || 'Título del artículo')}</div>
        <div style="color:#006621;font-size:0.74rem;">${VISITOR_URL}/posts/${esc(post.slug || 'articulo')}.html</div>
        <div style="color:#545454;font-size:0.78rem;margin-top:3px;">${esc(seo.metaDescription || post.subtitle || 'Resumen del artículo...')}</div>
      </div>`;
  } else {
    inspectorBody = `
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" id="ed-idx-toc" ${idx.showToc !== false ? 'checked' : ''} />
          Mostrar tabla de contenidos automática
        </label>
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" id="ed-idx-h3" ${idx.includeH3 !== false ? 'checked' : ''} />
          Incluir encabezados H3 en el índice
        </label>
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" id="ed-idx-time" ${idx.showReadTime !== false ? 'checked' : ''} />
          Mostrar tiempo estimado de lectura
        </label>
      </div>`;
  }

  return `
  <div class="editor-fullscreen">
    <div class="editor-topbar">
      <div class="editor-topbar-left">
        <button class="btn btn-outline btn-sm" id="ed-back-btn">← Publicaciones</button>
        <strong>CMS Studio · Editor</strong>
        ${renderStatusBadge(post.status)}
        <span id="save-state" class="save-state ${state.editor.dirty ? 'dirty' : 'saved'}">${
          state.editor.saving ? 'Guardando…' : state.editor.dirty ? '● Cambios sin guardar' : state.editor.lastSavedAt ? `✓ Guardado ${state.editor.lastSavedAt}` : 'Sin cambios'
        }</span>
      </div>

      <div class="editor-topbar-center">
        <div class="segmented">
          <button class="${state.editor.viewMode === 'split' ? 'active' : ''}" data-ed-mode="split">Dividida</button>
          <button class="${state.editor.viewMode === 'preview' ? 'active' : ''}" data-ed-mode="preview">Vista Previa</button>
        </div>
        <span id="word-count-badge" style="font-size:0.78rem;color:var(--muted);">${words} palabras · ${minutes} min</span>
      </div>

      <div class="editor-topbar-right">
        <button class="btn btn-outline btn-sm" id="ed-export-html">Exportar</button>
        <button class="btn btn-outline btn-sm" id="ed-toggle-inspector">${state.editor.showInspector ? 'Ocultar panel' : 'Mostrar panel'}</button>
        ${post.id && post.slug && post.status === 'published' ? `<a class="btn btn-outline btn-sm" href="${VISITOR_URL}/posts/${esc(post.slug)}.html" target="_blank" rel="noopener">Ver publicado ↗</a>` : ''}
        <button class="btn btn-outline btn-sm" id="ed-save-draft" ${state.editor.saving ? 'disabled' : ''}>${post.status === 'published' ? 'Pasar a borrador' : 'Guardar borrador'}</button>
        <button class="btn btn-accent btn-sm" id="ed-publish-btn" ${state.editor.saving ? 'disabled' : ''}>${state.editor.saving ? 'Guardando…' : post.status === 'published' ? 'Guardar cambios' : 'Publicar'}</button>
      </div>
    </div>

    <div class="${wsClasses}">
      ${
        state.editor.viewMode === 'split'
          ? `
      <div class="pane pane-editor">
        <div class="pane-banner blue">
          <span>✎ VISTA DE DISEÑO / EDICIÓN</span>
          <span style="font-weight:500;">Ctrl+S guarda · Ctrl+K enlace · “## ” título · “- ” lista</span>
        </div>

        <div class="block-card">
          <div class="block-card-head">
            <strong>🖼 Portada del artículo</strong>
            <div class="block-actions">
              <label class="icon-btn" style="cursor:pointer;">
                Subir / Cambiar
                <input type="file" id="ed-cover-file" accept="image/*" style="display:none;" />
              </label>
              <button type="button" class="icon-btn" id="ed-cover-clear">Eliminar portada</button>
            </div>
          </div>
          <input class="input" id="ed-cover-url" placeholder="Pega una URL de imagen y presiona Enter..." value="${esc(post.coverImage || '')}" />
          ${post.coverImage ? `<img class="cover-thumb" src="${esc(post.coverImage)}" alt="Vista previa de la portada" />` : '<div class="field-hint">Opcional. Se muestra en la tarjeta del blog y al inicio del artículo.</div>'}
        </div>

        <div class="block-card">
          <div class="block-card-head"><strong>Título y resumen del artículo</strong></div>
          <input class="input" id="ed-title" maxlength="200" placeholder="Título principal del artículo..." value="${esc(post.title || '')}" style="font-weight:700;font-size:1.15rem;margin-bottom:8px;" />
          <textarea class="textarea" id="ed-subtitle" maxlength="500" placeholder="Resumen o subtítulo introductorio (aparece en las tarjetas del blog)..." style="min-height:64px;">${esc(post.subtitle || '')}</textarea>
          <div class="field-hint"><span id="ed-subtitle-count">${(post.subtitle || '').length}</span>/500 · Un buen resumen tiene entre 80 y 160 caracteres.</div>
        </div>

        <div class="rt-ribbon" id="rt-ribbon" role="toolbar" aria-label="Formato de texto">
          <div class="rt-group" aria-label="Formato">
            <button type="button" class="rt-btn" data-rt-cmd="bold" title="Negrita (Ctrl+B)" aria-label="Negrita"><b>B</b></button>
            <button type="button" class="rt-btn" data-rt-cmd="italic" title="Cursiva (Ctrl+I)" aria-label="Cursiva"><i>I</i></button>
            <button type="button" class="rt-btn" data-rt-cmd="underline" title="Subrayado (Ctrl+U)" aria-label="Subrayado"><u>U</u></button>
            <button type="button" class="rt-btn" data-rt-cmd="strikeThrough" title="Tachado (Ctrl+Mayús+X)" aria-label="Tachado"><s>S</s></button>
            <button type="button" class="rt-btn rt-mono" data-rt-cmd="code" title="Código en línea (Ctrl+E)" aria-label="Código en línea">&lt;/&gt;</button>
            <button type="button" class="rt-btn" data-rt-cmd="link" title="Enlace (Ctrl+K)" aria-label="Enlace">🔗</button>
            <button type="button" class="rt-btn" data-rt-cmd="clear" title="Quitar formato" aria-label="Quitar formato">Tx</button>
          </div>
          <span class="rt-sep"></span>
          <div class="rt-group rt-insert" aria-label="Insertar">
            <span class="rt-label">Insertar</span>
            <button type="button" class="rt-btn rt-wide" data-add-block="paragraph">¶ Párrafo</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="h2">Título</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="h3">Subtítulo</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="list">• Lista</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="ordered">1. Lista</button>
            <button type="button" class="rt-btn rt-wide rt-mono" data-add-block="code">Código</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="note">Nota</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="quote">Cita</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="image">Imagen</button>
            <button type="button" class="rt-btn rt-wide" data-add-block="divider">Separador</button>
          </div>
        </div>

        <div class="rt-paper">
          <div id="blocks-editor-list" class="rt-doc"></div>
        </div>
      </div>`
          : ''
      }

      <div class="pane pane-preview">
        <div class="pane-banner green">
          <span>👁 VISTA PREVIA · Plantilla: ${esc(state.blog?.templateId || state.selectedTemplateId)}</span>
          <span style="font-weight:500;">Haz clic en los textos para enfocar su sección</span>
        </div>
        <div id="preview-pane-body">
          ${renderPreviewArticleInner(post)}
        </div>
      </div>

      ${
        state.editor.showInspector
          ? `
      <div class="pane pane-inspector">
        <strong style="font-size:0.95rem;margin-bottom:10px;">Configuración del artículo</strong>
        <div class="segmented" style="margin-bottom:14px;width:100%;justify-content:space-between;">
          <button class="${state.editor.inspectorTab === 'publication' ? 'active' : ''}" data-insp-tab="publication">Publicación</button>
          <button class="${state.editor.inspectorTab === 'typography' ? 'active' : ''}" data-insp-tab="typography">Tipografía</button>
          <button class="${state.editor.inspectorTab === 'seo' ? 'active' : ''}" data-insp-tab="seo">SEO</button>
          <button class="${state.editor.inspectorTab === 'index' ? 'active' : ''}" data-insp-tab="index">Índice</button>
        </div>
        ${inspectorBody}
      </div>`
          : ''
      }
    </div>
  </div>`;
}

function renderTemplatesView() {
  return `
  <div class="page-header">
    <div>
      <h1>Plantillas</h1>
      <p class="page-subtitle">Elige el diseño visual de tu blog. El Generador utilizará esta plantilla al construir las vistas del visitante.</p>
    </div>
    <a class="btn btn-outline" href="${VISITOR_URL}" target="_blank" rel="noopener">Ver plantilla en vivo ↗</a>
  </div>

  <div class="templates-grid">
    ${state.templates
      .map((t) => {
        const selected = t.id === state.selectedTemplateId;
        return `
      <div class="template-card ${selected ? 'selected' : ''}">
        <div class="template-thumb thumb-${t.id}">
          <span style="font-size:0.7rem;font-weight:700;opacity:0.85;">${esc(t.name.toUpperCase())}</span>
          <div>
            <div style="font-weight:800;font-size:0.95rem;">Mi Blog</div>
            <div style="font-size:0.74rem;opacity:0.8;">Vista previa del diseño</div>
          </div>
        </div>
        <div>
          <strong style="font-size:1.02rem;">${esc(t.name)}</strong>
          <p style="font-size:0.84rem;color:var(--muted);margin:6px 0 0;">${esc(t.description)}</p>
        </div>
        <button class="btn ${selected ? 'btn-accent' : 'btn-outline'}" data-select-template="${t.id}">
          ${selected ? '✓ Seleccionada' : 'Seleccionar plantilla'}
        </button>
      </div>`;
      })
      .join('')}
  </div>`;
}

function renderBuildsView() {
  return `
  <div class="page-header">
    <div>
      <h1>Construcciones</h1>
      <p class="page-subtitle">Historial de ejecuciones del Generador estático. Cada construcción compila HTML + CSS + script de métricas.</p>
    </div>
    <button class="btn btn-primary" id="btn-trigger-build">+ Nueva construcción</button>
  </div>

  <div class="card">
    <div class="table-wrap">
      <table class="studio-table">
        <thead>
          <tr>
            <th>Construcción</th>
            <th>Fecha</th>
            <th>Plantilla</th>
            <th>Publicaciones</th>
            <th>Estado</th>
            <th style="text-align:right;">Logs</th>
          </tr>
        </thead>
        <tbody>
          ${
            state.builds.length
              ? state.builds
                  .map(
                    (b) => `
            <tr>
              <td><strong>Construcción #${b.build_number}</strong></td>
              <td>${formatDateTime(b.created_at)}</td>
              <td><span class="badge badge-neutral">${esc(b.template_id)}</span></td>
              <td>${b.published_posts_count} artículos</td>
              <td>${renderStatusBadge(b.status)}</td>
              <td style="text-align:right;">
                <button class="btn btn-outline btn-sm" data-view-build="${b.id}">Ver logs</button>
              </td>
            </tr>`
                  )
                  .join('')
              : `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:32px;">Aún no hay construcciones.</td></tr>`
          }
        </tbody>
      </table>
    </div>
  </div>`;
}

function renderLineChartSvg(timeline) {
  if (!timeline || !timeline.length) return '<p style="color:var(--muted);">Sin datos en el período.</p>';
  const w = 640;
  const h = 210;
  const pad = 28;
  const maxVal = Math.max(4, ...timeline.map((d) => d.visits));
  const stepX = timeline.length > 1 ? (w - pad * 2) / (timeline.length - 1) : 0;

  const pts = timeline.map((d, i) => {
    const x = pad + i * stepX;
    const y = h - pad - (d.visits / maxVal) * (h - pad * 2);
    return { x, y, ...d };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${h - pad} L ${pts[0].x.toFixed(1)} ${h - pad} Z`;

  return `
  <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;overflow:visible;">
    <defs>
      <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#5b46e5" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#5b46e5" stop-opacity="0.01"/>
      </linearGradient>
    </defs>
    ${[0, 0.5, 1]
      .map((f) => {
        const y = h - pad - f * (h - pad * 2);
        const val = Math.round(f * maxVal);
        return `<line x1="${pad}" y1="${y}" x2="${w - pad}" y2="${y}" stroke="#ece8f8" stroke-dasharray="4 4"/>
                <text x="4" y="${y + 4}" font-size="10" fill="#6c6784">${val}</text>`;
      })
      .join('')}
    <path d="${areaPath}" fill="url(#areaGrad)" />
    <path d="${linePath}" fill="none" stroke="#5b46e5" stroke-width="2.6" stroke-linecap="round" />
    ${pts
      .map(
        (p, i) => `
      <circle cx="${p.x}" cy="${p.y}" r="3.5" fill="#5b46e5">
        <title>${p.date}: ${p.visits} visitas (${p.uniqueVisitors} únicos)</title>
      </circle>
      ${
        i === 0 || i === pts.length - 1 || i === Math.floor(pts.length / 2)
          ? `<text x="${p.x}" y="${h - 6}" font-size="10" text-anchor="middle" fill="#6c6784">${p.date.slice(5)}</text>`
          : ''
      }`
      )
      .join('')}
  </svg>`;
}

function renderRoutesBarSvg(routes) {
  if (!routes || !routes.length) return '<p style="color:var(--muted);">Sin tráfico por ruta registrado aún. Abre el blog del visitante para generar eventos.</p>';
  const items = routes.slice(0, 5);
  const w = 520;
  const h = 210;
  const pad = 32;
  const maxVal = Math.max(4, ...items.map((r) => r.count));
  const barW = 54;
  const gap = (w - pad * 2) / items.length;
  const colors = ['#3b82f6', '#7c3aed', '#10b981', '#f97316', '#ec4899'];

  return `
  <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;">
    ${items
      .map((r, i) => {
        const barH = Math.max(6, (r.count / maxVal) * (h - pad * 2));
        const x = pad + i * gap + (gap - barW) / 2;
        const y = h - pad - barH;
        const label = r.label.length > 16 ? '…' + r.label.slice(-15) : r.label;
        return `
        <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="8" fill="${colors[i % colors.length]}" />
        <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" font-size="11" font-weight="700" fill="#161229">${r.count}</text>
        <text x="${x + barW / 2}" y="${h - 10}" text-anchor="middle" font-size="10" fill="#6c6784">${esc(label)}</text>`;
      })
      .join('')}
  </svg>`;
}

function renderDonutSvg(items) {
  if (!items || !items.length) return '<p style="color:var(--muted);">Sin datos.</p>';
  const colors = ['#3b82f6', '#7c3aed', '#10b981', '#f97316', '#ec4899', '#64748b'];
  const total = items.reduce((s, x) => s + x.count, 0) || 1;
  const r = 64;
  const cx = 86;
  const cy = 86;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const slices = items.slice(0, 6).map((item, idx) => {
    const frac = item.count / total;
    const len = frac * circ;
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="${colors[idx % colors.length]}" stroke-width="26" stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})" />`;
    offset += len;
    return { seg, color: colors[idx % colors.length], item };
  });

  return `
  <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
    <svg width="172" height="172" viewBox="0 0 172 172">
      ${slices.map((s) => s.seg).join('')}
      <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="15" font-weight="800" fill="#161229">${total}</text>
    </svg>
    <div style="flex:1;min-width:160px;display:flex;flex-direction:column;gap:8px;">
      ${slices
        .map(
          (s) => `
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.84rem;">
          <span style="display:flex;align-items:center;gap:8px;">
            <span style="width:10px;height:10px;border-radius:999px;background:${s.color};display:inline-block;"></span>
            ${esc(s.item.label)}
          </span>
          <strong>${s.item.count} (${s.item.percentage}%)</strong>
        </div>`
        )
        .join('')}
    </div>
  </div>`;
}

function renderAnalyticsView() {
  const data = state.analyticsData;
  const periods = [
    ['1d', '1 día'],
    ['7d', '1 semana'],
    ['14d', '2 semanas'],
    ['30d', '1 mes'],
    ['90d', '3 meses'],
    ['365d', '1 año'],
  ];

  if (!data) {
    return `<div class="page-header"><h1>Estadísticas</h1></div><div class="card">Consultando API de Métricas (GraphQL ${METRICS_API}/v1/query)...</div>`;
  }

  const s = data.summary;
  const publishedCount = state.dashboard?.stats?.publishedPosts ?? state.posts.filter((p) => p.status === 'published').length;
  const pieItems =
    state.analyticsPieMode === 'referrer'
      ? data.byReferrer
      : state.analyticsPieMode === 'host'
      ? data.byHost
      : data.byRoute;

  return `
  <div class="page-header">
    <div>
      <h1>Estadísticas · metrics-navigation</h1>
      <p class="page-subtitle">Consultas GraphQL en vivo desde <code>${METRICS_API}/v1/query</code> (sitio: <code>${esc(data.sitioSlug)}</code>)</p>
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;">
      <a class="btn btn-outline" href="${METRICS_API}/v1/query" target="_blank" rel="noopener">⚡ GraphiQL</a>
      <button class="btn btn-outline" id="btn-refresh-analytics">↻ Actualizar</button>
      <button class="btn btn-accent" id="btn-export-csv">⬇ Exportar CSV</button>
    </div>
  </div>

  <div class="period-bar">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <span style="font-size:0.76rem;font-weight:700;color:var(--muted);margin-right:4px;">PERIODO DE TIEMPO:</span>
      ${periods
        .map(
          ([k, label]) =>
            `<button class="tab-pill ${state.analyticsPeriod === k ? 'active' : ''}" data-analytics-period="${k}">${label}</button>`
        )
        .join('')}
    </div>
    <span style="font-size:0.8rem;color:var(--muted);">
      Fuente: ${esc(data.procedencia?.fuente || 'beacon')} · Completitud: ${esc(data.procedencia?.completitud || 'PARCIAL')}
    </span>
  </div>

  <div class="analytics-kpis">
    <div class="kpi-box">
      <div class="kpi-label">Pageviews totales</div>
      <div class="kpi-num">${s.totalVisits.toLocaleString('es-MX')}</div>
      <div class="kpi-sub">Capturados por beacon.js</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Sesiones</div>
      <div class="kpi-num">${s.sessions.toLocaleString('es-MX')}</div>
      <div class="kpi-sub">Sesiones de navegación</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Visitantes únicos estimados</div>
      <div class="kpi-num">${s.uniqueVisitors.toLocaleString('es-MX')}</div>
      <div class="kpi-sub">Hash anónimo con salt</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Artículos publicados</div>
      <div class="kpi-num">${publishedCount}</div>
      <div class="kpi-sub">${data.byRoute.length} rutas con visitas</div>
    </div>
  </div>

  <div class="card" style="margin-bottom:20px;">
    <div class="section-heading" style="margin-top:0;">
      <h3>Visitas en el tiempo (serie)</h3>
      <span style="font-size:0.8rem;color:var(--muted);">Grano: ${esc(data.procedencia?.grano || 'DIA')}</span>
    </div>
    ${renderLineChartSvg(data.timeline)}
  </div>

  <div class="charts-grid">
    <div class="card">
      <div class="section-heading" style="margin-top:0;">
        <h3>Visitas por ruta</h3>
      </div>
      ${renderRoutesBarSvg(data.byRoute)}
    </div>

    <div class="card">
      <div class="section-heading" style="margin-top:0;">
        <h3>Proporción de tráfico</h3>
        <div class="segmented">
          <button class="${state.analyticsPieMode !== 'referrer' && state.analyticsPieMode !== 'host' ? 'active' : ''}" data-pie-mode="routes">Rutas</button>
          <button class="${state.analyticsPieMode === 'referrer' ? 'active' : ''}" data-pie-mode="referrer">Referrer</button>
          <button class="${state.analyticsPieMode === 'host' ? 'active' : ''}" data-pie-mode="host">Host</button>
        </div>
      </div>
      ${renderDonutSvg(pieItems)}
    </div>
  </div>

  <div class="charts-grid">
    <div class="card">
      <h3 style="margin-top:0;">Rutas más visitadas</h3>
      <div class="table-wrap">
        <table class="studio-table">
          <thead>
            <tr><th>Ruta</th><th>Pageviews</th><th>Proporción</th></tr>
          </thead>
          <tbody>
            ${
              data.byRoute.length
                ? data.byRoute
                    .map(
                      (r) => `
              <tr>
                <td><code>${esc(r.label)}</code></td>
                <td><strong>${r.count}</strong></td>
                <td>${r.percentage}%</td>
              </tr>`
                    )
                    .join('')
                : `<tr><td colspan="3" style="color:var(--muted);">Aún no hay visitas registradas. <a href="${VISITOR_URL}" target="_blank" rel="noopener">Abre el blog del visitante ↗</a> para generar tráfico real.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h3 style="margin-top:0;">Cobertura y procedencia (metrics-navigation)</h3>
      <div class="table-wrap">
        <table class="studio-table">
          <thead>
            <tr><th>Métrica</th><th>Observable</th><th>Detalle</th></tr>
          </thead>
          <tbody>
            ${
              data.cobertura.length
                ? data.cobertura
                    .map(
                      (c) => `
              <tr>
                <td><strong>${esc(c.metrica)}</strong></td>
                <td>${c.observable ? '<span class="badge badge-success">Sí</span>' : '<span class="badge badge-pending">No</span>'}</td>
                <td style="font-size:0.82rem;color:var(--muted);">${esc(c.motivo || 'Canal BEACON activo')}</td>
              </tr>`
                    )
                    .join('')
                : '<tr><td colspan="3" style="color:var(--muted);">Sin reporte de cobertura.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
  </div>`;
}

function renderAccountView() {
  return `
  <div class="page-header">
    <div>
      <h1>Mi cuenta</h1>
      <p class="page-subtitle">Administra tu perfil y seguridad de acceso a CMS Studio.</p>
    </div>
  </div>

  <form id="account-form" class="card" style="max-width:540px;">
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:20px;">
      <div class="avatar" style="width:54px;height:54px;font-size:1.2rem;">${esc((state.user.name || 'A').slice(0, 2).toUpperCase())}</div>
      <div>
        <strong>${esc(state.user.name)}</strong>
        <div style="font-size:0.82rem;color:var(--muted);">${esc(state.user.email)}</div>
      </div>
    </div>
    <div class="form-group">
      <label>Nombre</label>
      <input class="input" id="acc-name" value="${esc(state.user.name)}" required />
    </div>
    <div class="form-group">
      <label>Correo electrónico</label>
      <input class="input" type="email" id="acc-email" value="${esc(state.user.email)}" required />
    </div>
    <hr style="border:none;border-top:1px solid var(--border);margin:18px 0;" />
    <div class="form-group">
      <label>Contraseña actual (solo si deseas cambiarla)</label>
      <input class="input" type="password" id="acc-cur-pass" placeholder="••••••••" />
    </div>
    <div class="form-group">
      <label>Nueva contraseña</label>
      <input class="input" type="password" id="acc-new-pass" placeholder="••••••••" />
    </div>
    <button class="btn btn-primary" type="submit">💾 Guardar cambios</button>
  </form>`;
}

function showLogoutModal() {
  const modalRoot = document.getElementById('modal-root');
  modalRoot.innerHTML = `
  <div class="modal-backdrop" id="modal-close-area">
    <div class="modal-card" style="text-align:center;">
      <div class="avatar" style="width:52px;height:52px;margin:0 auto 12px;font-size:1.3rem;">⏻</div>
      <h2 style="margin:0 0 8px;">¿Cerrar sesión?</h2>
      <p style="margin:0 0 22px;color:var(--muted);font-size:0.9rem;">¿Estás seguro de que deseas cerrar sesión en CMS Studio?</p>
      <div style="display:flex;gap:10px;justify-content:center;">
        <button class="btn btn-outline" id="modal-cancel">Cancelar</button>
        <button class="btn btn-primary" id="modal-confirm-logout">Cerrar sesión</button>
      </div>
    </div>
  </div>`;
  document.getElementById('modal-cancel').onclick = () => (modalRoot.innerHTML = '');
  document.getElementById('modal-confirm-logout').onclick = () => {
    modalRoot.innerHTML = '';
    localStorage.removeItem('cms_studio_token');
    state.loggedIn = false;
    render();
  };
}

function showBuildLogsModal(build) {
  const modalRoot = document.getElementById('modal-root');
  modalRoot.innerHTML = `
  <div class="modal-backdrop">
    <div class="modal-card wide">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <div>
          <h3 style="margin:0;">Construcción #${build.build_number}</h3>
          <div style="font-size:0.8rem;color:var(--muted);">${formatDateTime(build.created_at)} · Plantilla: ${esc(build.template_id)}</div>
        </div>
        ${renderStatusBadge(build.status)}
      </div>
      <pre class="logs-pre">${esc(build.logs || 'Sin logs disponibles.')}</pre>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px;">
        <a class="btn btn-outline" href="${VISITOR_URL}" target="_blank" rel="noopener">Abrir blog generado ↗</a>
        <button class="btn btn-primary" id="close-logs-modal">Cerrar</button>
      </div>
    </div>
  </div>`;
  document.getElementById('close-logs-modal').onclick = () => (modalRoot.innerHTML = '');
}

function updateLivePreviewOnly() {
  const post = state.editor.post;
  if (!post) return;
  markDirty();
  const previewEl = document.getElementById('preview-pane-body');
  if (previewEl) {
    previewEl.innerHTML = renderPreviewArticleInner(post);
    bindPreviewClicks();
  }
  const wcEl = document.getElementById('word-count-badge');
  if (wcEl) {
    const { words, minutes } = countPostWords(post);
    wcEl.textContent = `${words} palabras · ${minutes} min`;
  }
}

function bindPreviewClicks() {
  document.querySelectorAll('[data-focus-block]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-focus-block');
      state.editor.focusedBlockId = id;
      const card = document.getElementById(`block-card-${id}`);
      if (card) {
        document.querySelectorAll('.rt-block.is-focused').forEach((c) => c.classList.remove('is-focused'));
        card.classList.add('is-focused');
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (window.currentRichEditor) window.currentRichEditor.focus(id, true);
      }
    });
  });
}

async function saveEditorPost(targetStatus = null) {
  const post = state.editor.post;
  if (!post) return;
  if (targetStatus) post.status = targetStatus;
  if (!post.title.trim()) {
    toast('Escribe un título antes de guardar o publicar.', 'error');
    return;
  }
  if (!post.slug.trim()) {
    post.slug = slugifyClient(post.title);
  }

  state.editor.saving = true;
  render();
  try {
    const payload = { ...post, rebuild: post.status === 'published' };
    const resp = post.id
      ? await apiJson(`${CMS_API}/api/posts/${post.id}`, { method: 'PUT', body: JSON.stringify(payload) })
      : await apiJson(`${CMS_API}/api/posts`, { method: 'POST', body: JSON.stringify(payload) });

    clearDraft(post);
    state.editor.post = resp.post;
    state.editor.dirty = false;
    state.editor.lastSavedAt = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    state.editor.saving = false;
    await loadPosts();
    render();

    if (post.status === 'published') {
      toast(
        resp.build?.status === 'success'
          ? '¡Publicado! Ya puedes verlo en el sitio.'
          : 'Artículo guardado, pero la publicación del sitio falló. Revisa Construcciones para ver el detalle.',
        resp.build?.status === 'success' ? 'success' : 'error'
      );
    } else {
      toast('Borrador guardado.', 'success');
    }
  } catch (err) {
    state.editor.saving = false;
    render();
    toast(err.message, 'error');
  }
}

function bindEvents() {
  if (!state.loggedIn) {
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const email = document.getElementById('login-email').value;
          const password = document.getElementById('login-password').value;
          const res = await apiJson(`${CMS_API}/api/auth/login`, {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          });
          localStorage.setItem('cms_studio_token', res.token);
          localStorage.setItem('cms_studio_user', JSON.stringify(res.user));
          state.loggedIn = true;
          state.user = res.user;
          await navigate('dashboard');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }
    return;
  }

  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.onclick = () => navigate(el.getAttribute('data-nav'));
  });

  const logoutBtn = document.getElementById('btn-open-logout');
  if (logoutBtn) logoutBtn.onclick = showLogoutModal;

  const searchInput = document.getElementById('global-search');
  if (searchInput) {
    searchInput.oninput = (e) => {
      state.searchQuery = e.target.value;
      if (state.view === 'posts') {
        state.postsPage = 1;
        render();
        const inp = document.getElementById('global-search');
        if (inp) {
          inp.focus();
          inp.setSelectionRange(inp.value.length, inp.value.length);
        }
      }
    };
    searchInput.onkeydown = (e) => {
      if (e.key === 'Enter' && state.view !== 'posts') {
        navigate('posts');
      }
    };
  }

  // Dashboard buttons
  const quickNew = document.getElementById('btn-quick-new-post');
  if (quickNew) quickNew.onclick = () => openEditor(null);
  const ctaNew = document.getElementById('btn-cta-new-post');
  if (ctaNew) ctaNew.onclick = () => openEditor(null);
  const quickBuild = document.getElementById('btn-quick-build');
  if (quickBuild) {
    quickBuild.onclick = async () => {
      try {
        const res = await apiJson(`${CMS_API}/api/builds`, { method: 'POST', body: JSON.stringify({}) });
        toast(`Construcción #${res.build.build_number}: ${res.build.status}`, 'success');
        await navigate('dashboard');
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // Build logs modal triggers
  document.querySelectorAll('[data-view-build]').forEach((btn) => {
    btn.onclick = () => {
      const id = Number(btn.getAttribute('data-view-build'));
      const pool = state.builds.length ? state.builds : state.dashboard?.recentBuilds || [];
      const b = pool.find((x) => x.id === id);
      if (b) showBuildLogsModal(b);
    };
  });

  // My blog form
  const blogForm = document.getElementById('my-blog-form');
  if (blogForm) {
    blogForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiJson(`${CMS_API}/api/blog`, {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('blog-name').value,
            description: document.getElementById('blog-description').value,
            slug: document.getElementById('blog-slug').value,
            templateId: document.getElementById('blog-template').value,
            siteStatus: document.getElementById('blog-status').value,
            rebuild: true,
          }),
        });
        toast('Configuración guardada y sitio reconstruido.', 'success');
        await loadBlog();
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // Posts view events
  const btnNewPost = document.getElementById('btn-new-post');
  if (btnNewPost) btnNewPost.onclick = () => openEditor(null);

  document.querySelectorAll('[data-posts-filter]').forEach((btn) => {
    btn.onclick = () => {
      state.postsFilter = btn.getAttribute('data-posts-filter');
      state.postsPage = 1;
      render();
    };
  });

  document.querySelectorAll('[data-posts-page]').forEach((btn) => {
    btn.onclick = () => {
      state.postsPage = Number(btn.getAttribute('data-posts-page'));
      render();
    };
  });

  document.querySelectorAll('[data-edit-post]').forEach((el) => {
    el.onclick = () => openEditor(Number(el.getAttribute('data-edit-post')));
  });

  document.querySelectorAll('[data-delete-post]').forEach((btn) => {
    btn.onclick = async () => {
      const id = Number(btn.getAttribute('data-delete-post'));
      const target = state.posts.find((p) => p.id === id);
      if (!confirm(`¿Eliminar “${target ? target.title : 'esta publicación'}” permanentemente? Esta acción no se puede deshacer.`)) return;
      try {
        await apiJson(`${CMS_API}/api/posts/${id}`, { method: 'DELETE' });
        toast('Publicación eliminada.', 'success');
        await loadPosts();
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  document.querySelectorAll('[data-dup-post]').forEach((btn) => {
    btn.onclick = async () => {
      const src = state.posts.find((p) => p.id === Number(btn.getAttribute('data-dup-post')));
      if (!src) return;
      try {
        await apiJson(`${CMS_API}/api/posts`, {
          method: 'POST',
          body: JSON.stringify({ ...src, id: undefined, slug: '', title: `Copia de ${src.title}`.slice(0, 200), status: 'draft' }),
        });
        toast('Copia creada como borrador.', 'success');
        await loadPosts();
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  // Templates selection
  document.querySelectorAll('[data-select-template]').forEach((btn) => {
    btn.onclick = async () => {
      const tpl = btn.getAttribute('data-select-template');
      try {
        await apiJson(`${CMS_API}/api/blog`, {
          method: 'PUT',
          body: JSON.stringify({ templateId: tpl, rebuild: true }),
        });
        state.selectedTemplateId = tpl;
        toast(`Plantilla "${tpl}" aplicada y sitio reconstruido.`, 'success');
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });

  // Builds page
  const btnTriggerBuild = document.getElementById('btn-trigger-build');
  if (btnTriggerBuild) {
    btnTriggerBuild.onclick = async () => {
      try {
        const res = await apiJson(`${CMS_API}/api/builds`, { method: 'POST', body: JSON.stringify({}) });
        toast(`Construcción #${res.build.build_number} completada (${res.build.status}).`, 'success');
        await loadBuilds();
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // Analytics controls
  document.querySelectorAll('[data-analytics-period]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await loadAnalytics(btn.getAttribute('data-analytics-period'));
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  });
  document.querySelectorAll('[data-pie-mode]').forEach((btn) => {
    btn.onclick = () => {
      state.analyticsPieMode = btn.getAttribute('data-pie-mode');
      render();
    };
  });
  const refreshAnalytics = document.getElementById('btn-refresh-analytics');
  if (refreshAnalytics) {
    refreshAnalytics.onclick = async () => {
      await loadAnalytics(state.analyticsPeriod);
      toast('Métricas actualizadas desde metrics-navigation (GraphQL).', 'success');
      render();
    };
  }
  const exportCsvBtn = document.getElementById('btn-export-csv');
  if (exportCsvBtn) {
    exportCsvBtn.onclick = () => {
      const d = state.analyticsData;
      if (!d) return;
      const lines = ['ruta,pageviews,proporcion_pct'];
      for (const r of d.byRoute) {
        lines.push(`"${String(r.label).replace(/"/g, '""')}",${r.count},${r.percentage}`);
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `metrics-navigation-${d.sitioSlug}-${d.period}.csv`;
      a.click();
    };
  }

  // Account form
  const accForm = document.getElementById('account-form');
  if (accForm) {
    accForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const updated = await apiJson(`${CMS_API}/api/account`, {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('acc-name').value,
            email: document.getElementById('acc-email').value,
            currentPassword: document.getElementById('acc-cur-pass').value,
            newPassword: document.getElementById('acc-new-pass').value,
          }),
        });
        // Si cambió la contraseña o el correo, el servidor entrega un token nuevo (el anterior deja de valer).
        if (updated.token) {
          localStorage.setItem('cms_studio_token', updated.token);
          delete updated.token;
        }
        state.user = updated;
        localStorage.setItem('cms_studio_user', JSON.stringify(updated));
        document.getElementById('acc-cur-pass').value = '';
        document.getElementById('acc-new-pass').value = '';
        toast('Cuenta actualizada correctamente.', 'success');
        render();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // Editor events
  if (state.view === 'editor' && state.editor.post) {
    const post = state.editor.post;
    document.getElementById('ed-back-btn').onclick = () => navigate('posts');
    updateSaveState();
    document.getElementById('ed-toggle-inspector').onclick = () => {
      state.editor.showInspector = !state.editor.showInspector;
      render();
    };
    document.querySelectorAll('[data-ed-mode]').forEach((btn) => {
      btn.onclick = () => {
        state.editor.viewMode = btn.getAttribute('data-ed-mode');
        render();
      };
    });
    document.querySelectorAll('[data-insp-tab]').forEach((btn) => {
      btn.onclick = () => {
        state.editor.inspectorTab = btn.getAttribute('data-insp-tab');
        render();
      };
    });

    document.getElementById('ed-save-draft').onclick = () => {
      if (post.status === 'published' && !window.confirm('El artículo dejará de verse en el sitio y pasará a borrador. ¿Continuar?')) return;
      saveEditorPost('draft');
    };
    document.getElementById('ed-publish-btn').onclick = () => saveEditorPost('published');
    document.getElementById('ed-export-html').onclick = () => {
      const html = document.getElementById('preview-pane-body')?.innerHTML || '';
      const blob = new Blob([`<!DOCTYPE html><html lang="es"><meta charset="UTF-8"><title>${esc(post.title)}</title><body style="font-family:system-ui;max-width:780px;margin:40px auto;padding:0 20px;">${html}</body></html>`], { type: 'text/html' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${post.slug || 'articulo'}.html`;
      a.click();
    };

    const titleInp = document.getElementById('ed-title');
    if (titleInp) {
      titleInp.oninput = (e) => {
        post.title = e.target.value;
        if (!post.id && (!post.slug || post.slug === slugifyClient(post.title.slice(0, -1)))) {
          post.slug = slugifyClient(post.title);
          const slugEl = document.getElementById('ed-slug');
          if (slugEl) slugEl.value = post.slug;
        }
        updateLivePreviewOnly();
      };
      titleInp.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (window.currentRichEditor && post.blocks[0]) window.currentRichEditor.focus(post.blocks[0].id, false);
        }
      };
    }

    const subInp = document.getElementById('ed-subtitle');
    if (subInp) {
      subInp.oninput = (e) => {
        post.subtitle = e.target.value;
        const sc = document.getElementById('ed-subtitle-count');
        if (sc) sc.textContent = post.subtitle.length;
        updateLivePreviewOnly();
      };
    }

    const coverUrl = document.getElementById('ed-cover-url');
    if (coverUrl) {
      coverUrl.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          post.coverImage = e.target.value.trim();
          updateLivePreviewOnly();
        }
      };
      coverUrl.onblur = (e) => {
        post.coverImage = e.target.value.trim();
        updateLivePreviewOnly();
      };
    }

    const coverClear = document.getElementById('ed-cover-clear');
    if (coverClear) {
      coverClear.onclick = () => {
        post.coverImage = '';
        if (coverUrl) coverUrl.value = '';
        updateLivePreviewOnly();
      };
    }

    const coverFile = document.getElementById('ed-cover-file');
    if (coverFile) {
      coverFile.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          toast('Subiendo portada…', 'info');
          const dataUrl = await window.ImageUtils.fileToDataUrl(file);
          const up = await apiJson(`${CMS_API}/api/uploads`, { method: 'POST', body: JSON.stringify({ dataUrl }) });
          post.coverImage = up.url;
          if (coverUrl) coverUrl.value = up.url;
          updateLivePreviewOnly();
          render();
          toast('Portada subida correctamente.', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
        coverFile.value = '';
      };
    }

    // Editor de bloques con texto enriquecido (editor.js)
    if (window.currentRichEditor) window.currentRichEditor.destroy();
    const blocksMount = document.getElementById('blocks-editor-list');
    window.currentRichEditor = null;
    if (blocksMount) {
      window.currentRichEditor = window.RichEditor.mount(blocksMount, post, {
        ribbon: document.getElementById('rt-ribbon'),
        focusedId: state.editor.focusedBlockId,
        onChange: updateLivePreviewOnly,
        onFocus: (id) => {
          state.editor.focusedBlockId = id;
        },
        onError: (err) => toast(err.message, 'error'),
        uploadImage: async (file) => {
          const dataUrl = await window.ImageUtils.fileToDataUrl(file);
          const up = await apiJson(`${CMS_API}/api/uploads`, { method: 'POST', body: JSON.stringify({ dataUrl }) });
          return up.url;
        },
      });
    }

    // Inspector fields
    const bindVal = (id, setter, rerenderAll = false) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.oninput = (e) => {
        setter(e.target.type === 'checkbox' ? e.target.checked : e.target.value);
        updateLivePreviewOnly();
        if (rerenderAll) render();
      };
    };

    post.settings = post.settings || { typography: {}, seo: {}, index: {} };
    post.settings.typography = post.settings.typography || {};
    post.settings.seo = post.settings.seo || {};
    post.settings.index = post.settings.index || {};

    bindVal('ed-status', (v) => (post.status = v), true);
    bindVal('ed-slug', (v) => (post.slug = slugifyClient(v)));
    bindVal('ed-category', (v) => (post.category = v));
    bindVal('ed-author', (v) => (post.author = v));
    bindVal('ed-date', (v) => (post.publishedAt = v));
    bindVal('ed-typo-font', (v) => (post.settings.typography.fontFamily = v));
    bindVal('ed-typo-size', (v) => (post.settings.typography.fontSize = v));
    bindVal('ed-typo-width', (v) => (post.settings.typography.contentWidth = v));
    bindVal('ed-seo-title', (v) => {
      post.settings.seo.metaTitle = v;
      const c = document.getElementById('seo-title-count');
      if (c) c.textContent = v.length;
    });
    bindVal('ed-seo-desc', (v) => {
      post.settings.seo.metaDescription = v;
      const c = document.getElementById('seo-desc-count');
      if (c) c.textContent = v.length;
    });
    bindVal('ed-seo-kw', (v) => (post.settings.seo.keyword = v));
    bindVal('ed-idx-toc', (v) => (post.settings.index.showToc = v));
    bindVal('ed-idx-h3', (v) => (post.settings.index.includeH3 = v));
    bindVal('ed-idx-time', (v) => (post.settings.index.showReadTime = v));

    const regenBtn = document.getElementById('ed-regen-slug');
    if (regenBtn) {
      regenBtn.onclick = () => {
        post.slug = slugifyClient(post.title);
        markDirty();
        render();
      };
    }

    const addTagBtn = document.getElementById('ed-add-tag');
    const newTagInp = document.getElementById('ed-new-tag');
    if (addTagBtn && newTagInp) {
      const addTag = () => {
        const val = newTagInp.value.trim().toLowerCase();
        if (val && !post.tags.includes(val)) {
          post.tags.push(val);
          markDirty();
          render();
        }
      };
      addTagBtn.onclick = addTag;
      newTagInp.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addTag();
        }
      };
    }

    document.querySelectorAll('[data-remove-tag]').forEach((btn) => {
      btn.onclick = () => {
        post.tags.splice(Number(btn.getAttribute('data-remove-tag')), 1);
        markDirty();
        render();
      };
    });

    bindPreviewClicks();
  }
}

function render() {
  const app = document.getElementById('app');
  if (!state.loggedIn) {
    app.innerHTML = renderLogin();
    bindEvents();
    return;
  }

  let bodyHtml = '';
  if (state.view === 'dashboard') bodyHtml = renderDashboardView();
  else if (state.view === 'my-blog') bodyHtml = renderMyBlogView();
  else if (state.view === 'posts') bodyHtml = renderPostsView();
  else if (state.view === 'editor') bodyHtml = renderEditorView();
  else if (state.view === 'templates') bodyHtml = renderTemplatesView();
  else if (state.view === 'builds') bodyHtml = renderBuildsView();
  else if (state.view === 'analytics') bodyHtml = renderAnalyticsView();
  else if (state.view === 'account') bodyHtml = renderAccountView();
  else if (window.PortfolioViews.VIEWS.includes(state.view)) bodyHtml = window.PortfolioViews.render(state.view);

  app.innerHTML = `
  <div class="studio-frame ${state.view === 'editor' ? 'editor-mode' : ''}">
    ${renderSidebar()}
    <div class="main-area">
      ${renderTopbar()}
      <main class="${state.view === 'editor' ? '' : 'content-body'}">
        ${bodyHtml}
      </main>
    </div>
  </div>`;

  bindEvents();
  if (window.PortfolioViews.VIEWS.includes(state.view)) window.PortfolioViews.bind();
}

window.addEventListener('beforeunload', (e) => {
  if (state.view === 'editor' && state.editor.dirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.view === 'editor' && state.editor.post) {
    e.preventDefault();
    saveEditorPost(state.editor.post.status === 'published' ? 'published' : 'draft');
  }
});

(async function init() {
  render();
  checkAllServicesHealth();
  setInterval(checkAllServicesHealth, 12000);
  if (state.loggedIn) {
    await navigate('dashboard');
  }
})();
