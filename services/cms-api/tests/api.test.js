const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const API_PORT = 4290;
const GEN_PORT = 4291;
const METRICS_PORT = 4292;
const API = `http://localhost:${API_PORT}`;
const PASSWORD = 'Test-pass-123';
const ONE_PX_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let tmp;
let server;
let generator;
let metrics;
const generatedPages = new Map();
const metricsMutations = [];
let token;
const generatorCalls = [];

function startFakeGenerator() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/api/v1/pages') {
          const payload = JSON.parse(body);
          generatorCalls.push({ slug: payload.slug, apiKey: req.headers['x-api-key'] });
          generatedPages.set(payload.slug, payload);
          if (payload.slug.includes('boom')) {
            res.writeHead(500, { 'Content-Type': 'text/html' });
            res.end('<h1>Internal Server Error</h1>');
            return;
          }
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ page_id: `p-${payload.slug}`, build_id: 'b1', checksum_sha256: 'abc', output_url: `/c/${payload.slug}` }));
          return;
        }
        if (req.url.startsWith('/c/')) {
          const page = generatedPages.get(req.url.slice(3));
          const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const inner = (page?.canvas_blocks || [])
            .map((b) => `<p class="b">${esc(b.content_payload.text ?? b.content_payload.code ?? '')}</p>`)
            .join('');
          res.writeHead(200);
          res.end(`<html><body class="q">${inner || 'contenido'}</body></html>`);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"status":"HEALTHY"}');
      });
    });
    srv.listen(GEN_PORT, () => resolve(srv));
  });
}

function startFakeMetrics() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        let query = '';
        try {
          query = JSON.parse(body).query || '';
        } catch {}
        if (query.includes('mutation')) {
          metricsMutations.push({ query, adminKey: req.headers['x-admin-key'] });
          const data = query.includes('crearCanal')
            ? { crearCanal: { clavePublica: 'pk_test_12345678' } }
            : query.includes('crearSitio')
              ? { crearSitio: { slug: 'mi-blog' } }
              : { registrarDominio: { id: 'd1' } };
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: {
              trafico: {
                pageviews: 10,
                sesiones: 6,
                visitantesUnicosEstimados: 4,
                porRuta: [{ clave: '/posts/publicado-ok.html', valor: 5 }, { clave: '/', valor: 5 }],
                porHost: [{ clave: 'localhost', valor: 10 }],
                porReferrer: [],
                serie: [{ cubo: '2026-01-01', pageviews: 10, sesiones: 6 }],
                procedencia: null,
                cobertura: [],
              },
            },
          })
        );
      });
    });
    srv.listen(METRICS_PORT, () => resolve(srv));
  });
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${API}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('La API CMS no arrancó a tiempo');
}

async function call(method, route, body, { auth = true, headers = {} } = {}) {
  const res = await fetch(`${API}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cms-test-'));
  generator = await startFakeGenerator();
  metrics = await startFakeMetrics();
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      CMS_API_PORT: String(API_PORT),
      CMS_DATA_DIR: path.join(tmp, 'data'),
      CMS_UPLOADS_DIR: path.join(tmp, 'uploads'),
      CMS_OUTPUT_DIR: path.join(tmp, 'site'),
      GENERATOR_URL: `http://localhost:${GEN_PORT}`,
      GENERATOR_API_KEY: 'clave-prueba',
      METRICS_URL: `http://localhost:${METRICS_PORT}`,
      ADMIN_EMAIL: 'duena@ejemplo.com',
      METRICS_ADMIN_KEY: 'admin-prueba',
      ADMIN_PASSWORD: PASSWORD,
    },
    stdio: 'ignore',
  });
  await waitForServer();
  const login = await call('POST', '/api/auth/login', { email: 'duena@ejemplo.com', password: PASSWORD }, { auth: false });
  token = login.data.token;
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await exited;
  }
  generator?.close();
  metrics?.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('login: credenciales incorrectas dan 401, correctas devuelven token', async () => {
  const bad = await call('POST', '/api/auth/login', { email: 'duena@ejemplo.com', password: 'mala' }, { auth: false });
  assert.equal(bad.status, 401);
  assert.ok(token && token.includes('.'));
});

test('auth: /api/* exige token válido', async () => {
  assert.equal((await call('GET', '/api/posts', undefined, { auth: false })).status, 401);
  assert.equal((await call('GET', '/api/posts', undefined, { auth: false, headers: { Authorization: 'Bearer abc.def' } })).status, 401);
  assert.equal((await call('GET', '/api/posts')).status, 200);
  assert.equal((await call('GET', '/health', undefined, { auth: false })).status, 200);
});

test('cuenta: cambiar correo o contraseña exige la contraseña actual', async () => {
  const noPass = await call('PUT', '/api/account', { email: 'otro@x.com' });
  assert.equal(noPass.status, 400);
  const short = await call('PUT', '/api/account', { currentPassword: PASSWORD, newPassword: '123' });
  assert.equal(short.status, 400);
});

test('CORS: solo se refleja un origen permitido', async () => {
  const ok = await fetch(`${API}/health`, { headers: { Origin: 'http://localhost:4000' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:4000');
  const bad = await fetch(`${API}/health`, { headers: { Origin: 'http://evil.com' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});

test('JSON inválido devuelve 400', async () => {
  const r = await call('POST', '/api/posts', '{"title":');
  assert.equal(r.status, 400);
});

test('posts: CRUD, slugs únicos y borrador sin build', async () => {
  const a = await call('POST', '/api/posts', { title: 'Mi Artículo', status: 'draft' });
  const b = await call('POST', '/api/posts', { title: 'Mi Artículo', status: 'draft' });
  assert.equal(a.status, 201);
  assert.equal(a.data.build, null);
  assert.notEqual(a.data.post.slug, b.data.post.slug);

  const upd = await call('PUT', `/api/posts/${a.data.post.id}`, { subtitle: 'nuevo' });
  assert.equal(upd.data.post.subtitle, 'nuevo');

  assert.equal((await call('DELETE', `/api/posts/${a.data.post.id}`)).status, 200);
  assert.equal((await call('GET', `/api/posts/${a.data.post.id}`)).status, 404);
});

test('build: publicar compila vía generador con API key e inyecta la baliza', async () => {
  const r = await call('POST', '/api/posts', { title: 'Publicado Ok', status: 'published', blocks: [{ id: 'p1', type: 'paragraph', content: 'hola' }] });
  assert.equal(r.data.build.status, 'success');
  const html = fs.readFileSync(path.join(tmp, 'site', 'posts', `${r.data.post.slug}.html`), 'utf8');
  assert.match(html, /beacon\.js/);
  assert.match(html, /<body class="post-page">/);
  assert.match(html, /<nav id="nav-links"/);
  assert.match(html, /navigator\.sendBeacon/, 'incluye el ajuste del envío de visitas');
  assert.match(html, /\/assets\/site\.css/);
  assert.ok(generatorCalls.some((c) => c.slug === r.data.post.slug && c.apiKey === 'clave-prueba'));
  assert.ok(fs.existsSync(path.join(tmp, 'site', 'index.html')));
});

test('build: un post que falla no impide publicar los demás', async () => {
  const r = await call('POST', '/api/posts', { title: 'boom roto', status: 'published', blocks: [{ id: 'b', type: 'paragraph', content: 'texto' }] });
  assert.equal(r.data.build.status, 'failed');
  assert.match(r.data.build.logs, /ERROR en "boom-roto"/);
  const good = fs.readdirSync(path.join(tmp, 'site', 'posts')).filter((f) => f.startsWith('publicado-ok'));
  assert.equal(good.length, 1);
  // Limpieza: el artículo roto fallaría en los builds de las pruebas siguientes.
  assert.equal((await call('DELETE', `/api/posts/${r.data.post.id}`)).status, 200);
});

test('build: dos construcciones simultáneas tienen números distintos', async () => {
  const [x, y] = await Promise.all([call('POST', '/api/builds', {}), call('POST', '/api/builds', {})]);
  assert.notEqual(x.data.build.build_number, y.data.build.build_number);
});

test('blog: PUT sin siteStatus conserva el estado pausado', async () => {
  await call('PUT', '/api/blog', { siteStatus: 'paused', rebuild: false });
  const r = await call('PUT', '/api/blog', { name: 'Otro nombre', rebuild: false });
  assert.equal(r.data.blog.siteStatus, 'paused');
  await call('PUT', '/api/blog', { siteStatus: 'published', rebuild: false });
});

test('uploads: valida el contenido real de la imagen', async () => {
  const ok = await call('POST', '/api/uploads', { dataUrl: `data:image/png;base64,${ONE_PX_PNG}` });
  assert.equal(ok.status, 201);
  assert.match(ok.data.filename, /\.png$/);

  const fake = Buffer.from('<script>alert(1)</script>').toString('base64');
  assert.equal((await call('POST', '/api/uploads', { dataUrl: `data:image/png;base64,${fake}` })).status, 400);
  assert.equal((await call('POST', '/api/uploads', { dataUrl: 'data:image/png;base64,@@@@' })).status, 400);
});

test('archivos estáticos: no se puede salir de la carpeta de uploads', async () => {
  const res = await fetch(`${API}/uploads/..%2f..%2fserver.js`);
  assert.ok([400, 403, 404].includes(res.status));
});

// ---------- Portafolio ----------

test('perfil: se edita, valida enlaces y acepta el usuario de GitHub', async () => {
  assert.equal((await call('PUT', '/api/profile', { githubUrl: 'https://evil.com/x' })).status, 400);
  assert.equal((await call('PUT', '/api/profile', { websiteUrl: 'javascript:alert(1)' })).status, 400);

  const ok = await call('PUT', '/api/profile', {
    name: 'Ana Pérez',
    headline: 'Estudiante de Ingeniería en Software',
    bio: 'Aprendiendo desarrollo web.',
    githubUrl: 'ana-dev',
    skills: ['JavaScript', 'Python', 'javascript'],
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.githubUrl, 'https://github.com/ana-dev');
  assert.deepEqual(ok.data.skills, ['JavaScript', 'Python']);
});

test('proyectos: CRUD, slug único, validación y orden', async () => {
  assert.equal((await call('POST', '/api/projects', { summary: 'sin título' })).status, 400);
  assert.equal((await call('POST', '/api/projects', { title: 'X', status: 'raro' })).status, 400);
  assert.equal((await call('POST', '/api/projects', { title: 'X', repoUrl: 'ftp://x' })).status, 400);

  const a = await call('POST', '/api/projects', { title: 'Mi Portafolio', tech: ['HTML', 'CSS'], status: 'completed', featured: true });
  const b = await call('POST', '/api/projects', { title: 'Mi Portafolio', visible: false });
  assert.equal(a.status, 201);
  assert.notEqual(a.data.slug, b.data.slug);
  assert.deepEqual(a.data.tech, ['HTML', 'CSS']);

  const upd = await call('PUT', `/api/projects/${a.data.id}`, { summary: 'Hecho con cariño', repoUrl: 'https://github.com/ana-dev/portafolio' });
  assert.equal(upd.data.summary, 'Hecho con cariño');
  assert.equal(upd.data.title, 'Mi Portafolio');

  const date = await call('PUT', `/api/projects/${a.data.id}`, { startedAt: '2026-05-01', finishedAt: '2026-01-01' });
  assert.equal(date.status, 400);

  assert.equal((await call('POST', '/api/projects/reorder', { ids: [b.data.id, a.data.id] })).status, 200);
  const list = await call('GET', '/api/projects');
  assert.deepEqual(list.data.projects.map((p) => p.id), [b.data.id, a.data.id]);

  assert.equal((await call('DELETE', `/api/projects/${b.data.id}`)).status, 200);
  assert.equal((await call('GET', `/api/projects/${b.data.id}`)).status, 404);
});

test('estudios: CRUD y reglas de fechas', async () => {
  assert.equal((await call('POST', '/api/education', { title: 'Curso', kind: 'otro' })).status, 400);
  const a = await call('POST', '/api/education', {
    kind: 'degree',
    title: 'Ingeniería en Desarrollo de Software',
    institution: 'Universidad',
    startDate: '2025-09-01',
    endDate: '2026-01-01',
    inProgress: true,
  });
  assert.equal(a.status, 201);
  assert.equal(a.data.inProgress, true);
  assert.equal(a.data.endDate, '');

  const c = await call('POST', '/api/education', { kind: 'course', title: 'Curso de Git', startDate: '2026-03-01', endDate: '2026-02-01' });
  assert.equal(c.status, 400);
  assert.equal((await call('PUT', `/api/education/${a.data.id}`, { institution: 'UPCH' })).data.institution, 'UPCH');
});

test('API pública: solo lectura, sin token, y sin datos ocultos', async () => {
  await call('POST', '/api/projects', { title: 'Proyecto Oculto', visible: false });
  await call('POST', '/api/education', { title: 'Estudio Oculto', visible: false });

  const profile = await call('GET', '/public/profile', undefined, { auth: false });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.name, 'Ana Pérez');

  const projects = await call('GET', '/public/projects', undefined, { auth: false });
  assert.ok(projects.data.projects.length >= 1);
  assert.ok(projects.data.projects.every((p) => p.visible));
  const education = await call('GET', '/public/education', undefined, { auth: false });
  assert.ok(education.data.education.every((e) => e.title !== 'Estudio Oculto'));

  const posts = await call('GET', '/public/posts', undefined, { auth: false });
  assert.ok(posts.data.posts.length > 0);
  assert.ok(posts.data.posts.every((p) => p.blocks === undefined));
  const one = await call('GET', `/public/posts/${posts.data.posts[0].slug}`, undefined, { auth: false });
  assert.ok(Array.isArray(one.data.blocks));
  assert.equal((await call('POST', '/public/projects', {}, { auth: false })).status, 404);
  assert.equal((await call('GET', '/api/profile', undefined, { auth: false })).status, 401);
});

// ---------- Contenido enriquecido ----------

test('publicaciones: el HTML de los bloques se sanea al guardar', async () => {
  const r = await call('POST', '/api/posts', {
    title: 'Saneado',
    status: 'draft',
    blocks: [
      { id: 'a', type: 'paragraph', html: 'Hola <strong>mundo</strong><script>alert(1)</script> <a href="javascript:alert(1)">x</a> <a href="https://ok.dev" onclick="x()">ok</a>' },
      { id: 'b', type: 'image', url: 'javascript:alert(1)', caption: 'c' },
      { id: 'c', type: 'desconocido', content: 'x' },
    ],
  });
  assert.equal(r.data.post.blocks.length, 2);
  const [p, img] = r.data.post.blocks;
  assert.ok(!p.html.includes('<script'));
  assert.ok(!p.html.includes('javascript:'));
  assert.ok(!p.html.includes('onclick'));
  assert.match(p.html, /<strong>mundo<\/strong>/);
  assert.match(p.html, /<a href="https:\/\/ok\.dev\/?" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.equal(img.url, '');
});

test('publicaciones: el formato (negritas, listas, código) llega al HTML publicado', async () => {
  const r = await call('POST', '/api/posts', {
    title: 'Con Formato',
    status: 'published',
    blocks: [
      { id: 'p', type: 'paragraph', html: 'Texto con <strong>negrita</strong> y <code>x &lt; y</code>' },
      { id: 'l', type: 'list', ordered: true, items: ['uno <em>dos</em>', 'tres'] },
      { id: 'c', type: 'code', language: 'js', content: 'const a = "<b>no html</b>";' },
    ],
  });
  assert.equal(r.data.build.status, 'success');
  const html = fs.readFileSync(path.join(tmp, 'site', 'posts', `${r.data.post.slug}.html`), 'utf8');
  assert.match(html, /<p class="b">Texto con <strong>negrita<\/strong> y <code>x &lt; y<\/code><\/p>/);
  assert.match(html, /<ol class="rich-list"><li>uno <em>dos<\/em><\/li><li>tres<\/li><\/ol>/);
  assert.ok(html.includes('&lt;b&gt;no html&lt;/b&gt;'));
  assert.ok(!html.includes('RICHTOKEN'));
});

// ---------- Métricas ----------

test('estadísticas: la API consulta las métricas y etiqueta rutas con el título', async () => {
  assert.equal((await call('GET', '/api/stats', undefined, { auth: false })).status, 401);
  assert.equal((await call('GET', '/api/stats?period=7x')).status, 400);
  const r = await call('GET', '/api/stats?period=7d');
  assert.equal(r.status, 200);
  assert.equal(r.data.summary.pageviews, 10);
  assert.equal(r.data.byRoute[0].label, 'Publicado Ok');
  assert.equal(r.data.byRoute[1].label, 'Inicio');
  assert.equal(r.data.byRoute[0].percentage, 50);
});

test('richtext: los marcadores no se inyectan dentro del panel de código fuente', () => {
  const rich = require('../richtext');
  const map = new Map();
  const t1 = rich.registerRich(map, { type: 'paragraph', html: 'a <strong>b</strong> &lt; c' });
  const t2 = rich.registerRich(map, { type: 'list', items: ['x <em>y</em>', 'z'] });
  const html = `<p class="p">${t1}</p><p>${t2}</p><details class="qmd-source"><pre>${t1}\n\n${t2}</pre></details>`;
  const out = rich.applyRich(html, map);
  assert.match(out, /<p class="p">a <strong>b<\/strong> &lt; c<\/p>/);
  assert.match(out, /<ul class="rich-list"><li>x <em>y<\/em><\/li><li>z<\/li><\/ul>/);
  const panel = out.slice(out.indexOf('<details'));
  assert.ok(!panel.includes('<strong>') && !panel.includes('<ul'));
  assert.ok(panel.includes('a b &lt; c') && panel.includes('- x y'));
  assert.ok(!out.includes('RICHTOKEN'));
});

test('métricas: registrar el sitio usa la clave de admin y la baliza usa la clave nueva', async () => {
  const status = await call('GET', '/api/metrics/status');
  assert.equal(status.data.configured, true);
  assert.equal(status.data.registered, false);

  const reg = await call('POST', '/api/metrics/register', {});
  assert.equal(reg.status, 200);
  assert.equal(reg.data.registered, true);
  assert.equal(metricsMutations.length, 3);
  assert.ok(metricsMutations.every((m) => m.adminKey === 'admin-prueba'));

  const again = await call('POST', '/api/metrics/register', {});
  assert.equal(again.data.alreadyRegistered, true);
  assert.equal(metricsMutations.length, 3);

  const r = await call('POST', '/api/posts', { title: 'Con clave', status: 'published', blocks: [{ id: 'x', type: 'paragraph', content: 'hola' }] });
  const html = fs.readFileSync(path.join(tmp, 'site', 'posts', `${r.data.post.slug}.html`), 'utf8');
  assert.match(html, /data-key="pk_test_12345678"/);
  assert.ok(!html.includes('data-debug'));
});

// ---------- Sitio público (páginas estáticas) ----------

test('sitio: el build genera inicio, blog, proyectos, trayectoria, sobre mí y assets', async () => {
  const r = await call('POST', '/api/builds', {});
  assert.equal(r.data.build.status, 'success');
  const site = path.join(tmp, 'site');
  for (const f of ['index.html', 'blog.html', 'proyectos.html', 'trayectoria.html', 'sobre-mi.html', 'assets/site.css', 'assets/site.js']) {
    assert.ok(fs.existsSync(path.join(site, f)), `falta ${f}`);
  }
  const about = fs.readFileSync(path.join(site, 'sobre-mi.html'), 'utf8');
  assert.match(about, /Ana Pérez/);
  assert.match(about, /https:\/\/github\.com\/ana-dev/);
  assert.match(about, /rel="noopener noreferrer"/);
  const projects = fs.readFileSync(path.join(site, 'proyectos.html'), 'utf8');
  assert.match(projects, /Mi Portafolio/);
  assert.ok(!projects.includes('Proyecto Oculto'));
  const edu = fs.readFileSync(path.join(site, 'trayectoria.html'), 'utf8');
  assert.match(edu, /Ingeniería en Desarrollo de Software/);
  assert.ok(!edu.includes('Estudio Oculto'));
});

test('sitio: los datos del perfil se escapan (sin inyección de HTML)', async () => {
  await call('PUT', '/api/profile', { bio: '<script>alert(1)</script> Hola & adiós' });
  const about = fs.readFileSync(path.join(tmp, 'site', 'sobre-mi.html'), 'utf8');
  assert.ok(!about.includes('<script>alert(1)'));
  assert.match(about, /&lt;script&gt;alert\(1\)&lt;\/script&gt; Hola &amp; adiós/);
  await call('PUT', '/api/profile', { bio: 'Aprendiendo desarrollo web.' });
});

test('sitio: editar el portafolio actualiza las páginas sin recompilar artículos', async () => {
  const before = generatorCalls.length;
  const p = await call('POST', '/api/projects', { title: 'Proyecto Nuevo Visible', summary: 'recién agregado' });
  assert.equal(p.status, 201);
  assert.equal(generatorCalls.length, before, 'no debe llamar al generador');
  const projects = fs.readFileSync(path.join(tmp, 'site', 'proyectos.html'), 'utf8');
  assert.match(projects, /Proyecto Nuevo Visible/);
  const idx = fs.readFileSync(path.join(tmp, 'site', 'index.html'), 'utf8');
  assert.match(idx, /Ana Pérez/);
  assert.equal((await call('DELETE', `/api/projects/${p.data.id}`)).status, 200);
});

test('sitio: pausar elimina las páginas internas y deja solo la de pausa', async () => {
  await call('PUT', '/api/blog', { siteStatus: 'paused', rebuild: true });
  assert.ok(!fs.existsSync(path.join(tmp, 'site', 'proyectos.html')));
  assert.match(fs.readFileSync(path.join(tmp, 'site', 'index.html'), 'utf8'), /pausado/i);
  await call('PUT', '/api/blog', { siteStatus: 'published', rebuild: true });
  assert.ok(fs.existsSync(path.join(tmp, 'site', 'proyectos.html')));
});

// ---------- Endurecimiento y validación de publicaciones ----------

test('publicaciones: validan título, longitudes, fecha, portada y contenido al publicar', async () => {
  assert.equal((await call('POST', '/api/posts', { status: 'draft' })).status, 400);
  assert.equal((await call('POST', '/api/posts', { title: 'x'.repeat(201) })).status, 400);
  assert.equal((await call('POST', '/api/posts', { title: 'Ok', publishedAt: '30/11/2026' })).status, 400);
  assert.equal((await call('POST', '/api/posts', { title: 'Ok', coverImage: 'javascript:alert(1)' })).status, 400);
  assert.equal((await call('POST', '/api/posts', { title: 'Ok', tags: Array.from({ length: 16 }, (_, i) => `t${i}`) })).status, 400);
  const empty = await call('POST', '/api/posts', { title: 'Vacío', status: 'published', blocks: [{ id: 'a', type: 'paragraph', html: '' }] });
  assert.equal(empty.status, 400);
  assert.match(empty.data.error, /contenido/i);
  const draft = await call('POST', '/api/posts', { title: 'Borrador vacío', status: 'draft' });
  assert.equal(draft.status, 201);
  assert.equal(draft.data.post.settings.typography.fontFamily, 'sans');
  const bad = await call('PUT', `/api/posts/${draft.data.post.id}`, { settings: { typography: { fontFamily: 'comic' }, seo: { metaTitle: 'T' } } });
  assert.equal(bad.data.post.settings.typography.fontFamily, 'sans');
  assert.equal(bad.data.post.settings.seo.metaTitle, 'T');
});

test('cuenta: el token anterior deja de valer al cambiar la contraseña', async () => {
  const oldToken = token;
  const r = await call('PUT', '/api/account', { currentPassword: PASSWORD, newPassword: 'Nueva-clave-456' });
  assert.equal(r.status, 200);
  assert.ok(r.data.token, 'devuelve un token nuevo');
  assert.equal((await call('GET', '/api/posts', undefined, { auth: false, headers: { Authorization: `Bearer ${oldToken}` } })).status, 401);
  token = r.data.token;
  assert.equal((await call('GET', '/api/posts')).status, 200);
  const back = await call('PUT', '/api/account', { currentPassword: 'Nueva-clave-456', newPassword: PASSWORD });
  token = back.data.token;
  assert.equal((await call('GET', '/api/posts')).status, 200);
});

test('seguridad: cabeceras básicas y correo validado', async () => {
  const res = await fetch(`${API}/health`);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await call('PUT', '/api/account', { email: 'no-es-correo' })).status, 400);
});
