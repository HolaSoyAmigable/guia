// Portafolio: perfil, proyectos y estudios.
//   Admin (requieren token):  /api/profile, /api/projects, /api/education
//   Público (solo lectura):   /public/profile, /public/projects, /public/education, /public/posts

const { db, rowToPost } = require('../db');
const { sendJson, readBody, slugify } = require('../../../shared/http-utils');
const v = require('../validators');
const { toPlainText } = require('../richtext');

const PROJECT_STATUSES = ['in_progress', 'completed', 'planned'];
const EDUCATION_KINDS = ['degree', 'course', 'certification', 'workshop'];

const now = () => new Date().toISOString();
const parseJson = (text, fallback) => {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

// ---------- Perfil ----------

function profileRow() {
  return db.prepare('SELECT * FROM profile WHERE id = 1').get();
}

function profileToApi(row) {
  return {
    name: row.name,
    headline: row.headline,
    bio: row.bio,
    location: row.location,
    publicEmail: row.public_email,
    avatarUrl: row.avatar_url,
    githubUrl: row.github_url,
    linkedinUrl: row.linkedin_url,
    websiteUrl: row.website_url,
    skills: parseJson(row.skills_json, []),
    updatedAt: row.updated_at,
  };
}

function updateProfile(body) {
  const cur = profileRow();
  const pick = (key, current) => (body[key] === undefined ? current : body[key]);
  const data = {
    name: v.str(pick('name', cur.name), { field: 'name', required: true, max: 120 }),
    headline: v.str(pick('headline', cur.headline), { field: 'headline', max: 200 }),
    bio: v.str(pick('bio', cur.bio), { field: 'bio', max: 5000 }),
    location: v.str(pick('location', cur.location), { field: 'location', max: 120 }),
    publicEmail: v.email(pick('publicEmail', cur.public_email), { field: 'publicEmail' }),
    avatarUrl: v.url(pick('avatarUrl', cur.avatar_url), { field: 'avatarUrl', allowRelative: true }),
    githubUrl: v.githubUrl(pick('githubUrl', cur.github_url)),
    linkedinUrl: v.url(pick('linkedinUrl', cur.linkedin_url), { field: 'linkedinUrl' }),
    websiteUrl: v.url(pick('websiteUrl', cur.website_url), { field: 'websiteUrl' }),
    skills: v.stringList(body.skills === undefined ? parseJson(cur.skills_json, []) : body.skills, { field: 'skills' }),
  };
  db.prepare(`
    UPDATE profile SET name=?, headline=?, bio=?, location=?, public_email=?, avatar_url=?, github_url=?,
      linkedin_url=?, website_url=?, skills_json=?, updated_at=? WHERE id = 1
  `).run(
    data.name, data.headline, data.bio, data.location, data.publicEmail, data.avatarUrl, data.githubUrl,
    data.linkedinUrl, data.websiteUrl, JSON.stringify(data.skills), now()
  );
  return profileToApi(profileRow());
}

// ---------- Proyectos ----------

function projectToApi(row) {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    summary: row.summary,
    description: row.description,
    coverImage: row.cover_image,
    repoUrl: row.repo_url,
    demoUrl: row.demo_url,
    tech: parseJson(row.tech_json, []),
    status: row.status,
    featured: !!row.featured,
    visible: !!row.visible,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function uniqueProjectSlug(desired, excludeId = null) {
  const base = slugify(desired);
  let candidate = base;
  let n = 2;
  for (;;) {
    const hit = excludeId
      ? db.prepare('SELECT id FROM projects WHERE slug = ? AND id != ?').get(candidate, excludeId)
      : db.prepare('SELECT id FROM projects WHERE slug = ?').get(candidate);
    if (!hit) return candidate;
    candidate = `${base}-${n++}`;
  }
}

function projectFields(body, cur = null) {
  const pick = (key, curKey, fallback) => (body[key] === undefined ? (cur ? cur[curKey] : fallback) : body[key]);
  const startedAt = v.date(pick('startedAt', 'started_at', ''), { field: 'startedAt' });
  const finishedAt = v.date(pick('finishedAt', 'finished_at', ''), { field: 'finishedAt' });
  if (startedAt && finishedAt && finishedAt < startedAt) throw v.fail('"finishedAt" no puede ser anterior a "startedAt".');
  return {
    title: v.str(pick('title', 'title', ''), { field: 'title', required: true, max: 140 }),
    summary: v.str(pick('summary', 'summary', ''), { field: 'summary', max: 300 }),
    description: v.str(pick('description', 'description', ''), { field: 'description', max: 20000 }),
    coverImage: v.url(pick('coverImage', 'cover_image', ''), { field: 'coverImage', allowRelative: true }),
    repoUrl: v.url(pick('repoUrl', 'repo_url', ''), { field: 'repoUrl' }),
    demoUrl: v.url(pick('demoUrl', 'demo_url', ''), { field: 'demoUrl' }),
    tech: v.stringList(body.tech === undefined ? parseJson(cur?.tech_json, []) : body.tech, { field: 'tech' }),
    status: v.oneOf(pick('status', 'status', 'in_progress'), PROJECT_STATUSES, { field: 'status', fallback: 'in_progress' }),
    featured: v.bool(body.featured === undefined ? !!cur?.featured : body.featured),
    visible: v.bool(body.visible === undefined ? (cur ? !!cur.visible : true) : body.visible, true),
    startedAt,
    finishedAt,
    sortOrder: v.int(pick('sortOrder', 'sort_order', 0), { field: 'sortOrder', max: 100000, fallback: 0 }),
  };
}

// ---------- Estudios ----------

function educationToApi(row) {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    institution: row.institution,
    description: row.description,
    startDate: row.start_date,
    endDate: row.end_date,
    inProgress: !!row.in_progress,
    credentialUrl: row.credential_url,
    visible: !!row.visible,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function educationFields(body, cur = null) {
  const pick = (key, curKey, fallback) => (body[key] === undefined ? (cur ? cur[curKey] : fallback) : body[key]);
  const startDate = v.date(pick('startDate', 'start_date', ''), { field: 'startDate' });
  const inProgress = v.bool(body.inProgress === undefined ? !!cur?.in_progress : body.inProgress);
  const endDate = inProgress ? '' : v.date(pick('endDate', 'end_date', ''), { field: 'endDate' });
  if (startDate && endDate && endDate < startDate) throw v.fail('"endDate" no puede ser anterior a "startDate".');
  return {
    kind: v.oneOf(pick('kind', 'kind', 'course'), EDUCATION_KINDS, { field: 'kind', fallback: 'course' }),
    title: v.str(pick('title', 'title', ''), { field: 'title', required: true, max: 160 }),
    institution: v.str(pick('institution', 'institution', ''), { field: 'institution', max: 160 }),
    description: v.str(pick('description', 'description', ''), { field: 'description', max: 3000 }),
    startDate,
    endDate,
    inProgress,
    credentialUrl: v.url(pick('credentialUrl', 'credential_url', ''), { field: 'credentialUrl' }),
    visible: v.bool(body.visible === undefined ? (cur ? !!cur.visible : true) : body.visible, true),
    sortOrder: v.int(pick('sortOrder', 'sort_order', 0), { field: 'sortOrder', max: 100000, fallback: 0 }),
  };
}

// ---------- Publicaciones (vista pública) ----------

function postSummary(post) {
  const firstText = (post.blocks || []).find((b) => b.type === 'paragraph');
  const text = firstText ? toPlainText(firstText.html || firstText.content || '') : '';
  const words = (post.blocks || []).reduce(
    (n, b) => n + toPlainText(b.html || b.content || (b.items || []).join(' ')).split(/\s+/).filter(Boolean).length,
    0
  );
  return {
    id: post.id,
    title: post.title,
    subtitle: post.subtitle,
    slug: post.slug,
    coverImage: post.coverImage,
    category: post.category,
    tags: post.tags,
    author: post.author,
    publishedAt: post.publishedAt,
    excerpt: post.subtitle || text.slice(0, 200),
    readingMinutes: Math.max(1, Math.round(words / 200)),
  };
}

// ---------- Rutas ----------

function reorder(table, ids) {
  if (!Array.isArray(ids) || ids.some((id) => !Number.isInteger(id))) throw v.fail('"ids" debe ser una lista de enteros.');
  db.exec('BEGIN');
  try {
    const stmt = db.prepare(`UPDATE ${table} SET sort_order = ?, updated_at = ? WHERE id = ?`);
    ids.forEach((id, index) => stmt.run(index, now(), id));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ctx: { req, res, method, pathname, logActivity }. Devuelve true si atendió la ruta.
async function handle(ctx) {
  const { req, res, method, pathname, logActivity } = ctx;
  const rebuild = ctx.rebuildPages || (async () => {});
  let m;

  // ----- Público -----
  if (method === 'GET' && pathname.startsWith('/public/')) {
    if (pathname === '/public/profile') {
      sendJson(res, 200, profileToApi(profileRow()));
      return true;
    }
    if (pathname === '/public/projects') {
      const rows = db.prepare('SELECT * FROM projects WHERE visible = 1 ORDER BY featured DESC, sort_order ASC, id DESC').all();
      sendJson(res, 200, { projects: rows.map(projectToApi) });
      return true;
    }
    if ((m = pathname.match(/^\/public\/projects\/([a-z0-9-]+)$/))) {
      const row = db.prepare('SELECT * FROM projects WHERE slug = ? AND visible = 1').get(m[1]);
      if (!row) sendJson(res, 404, { error: 'Proyecto no encontrado.' });
      else sendJson(res, 200, projectToApi(row));
      return true;
    }
    if (pathname === '/public/education') {
      const rows = db.prepare('SELECT * FROM education WHERE visible = 1 ORDER BY sort_order ASC, in_progress DESC, start_date DESC, id DESC').all();
      sendJson(res, 200, { education: rows.map(educationToApi) });
      return true;
    }
    if (pathname === '/public/posts') {
      const rows = db.prepare("SELECT * FROM posts WHERE status = 'published' ORDER BY published_at DESC, id DESC").all();
      sendJson(res, 200, { posts: rows.map(rowToPost).map(postSummary) });
      return true;
    }
    if ((m = pathname.match(/^\/public\/posts\/([a-z0-9-]+)$/))) {
      const row = db.prepare("SELECT * FROM posts WHERE slug = ? AND status = 'published'").get(m[1]);
      if (!row) {
        sendJson(res, 404, { error: 'Publicación no encontrada.' });
      } else {
        const post = rowToPost(row);
        sendJson(res, 200, { ...postSummary(post), blocks: post.blocks });
      }
      return true;
    }
    return false;
  }

  // ----- Admin: perfil -----
  if (pathname === '/api/profile') {
    if (method === 'GET') {
      sendJson(res, 200, profileToApi(profileRow()));
      return true;
    }
    if (method === 'PUT') {
      const profile = updateProfile(await readBody(req));
      logActivity('Perfil actualizado', `Se actualizó el perfil de ${profile.name}.`);
      await rebuild();
      sendJson(res, 200, profile);
      return true;
    }
  }

  // ----- Admin: proyectos -----
  if (pathname === '/api/projects') {
    if (method === 'GET') {
      const rows = db.prepare('SELECT * FROM projects ORDER BY sort_order ASC, id DESC').all();
      sendJson(res, 200, { projects: rows.map(projectToApi) });
      return true;
    }
    if (method === 'POST') {
      const body = await readBody(req);
      const f = projectFields(body);
      const slug = uniqueProjectSlug(body.slug || f.title);
      const ts = now();
      const info = db.prepare(`
        INSERT INTO projects (title, slug, summary, description, cover_image, repo_url, demo_url, tech_json, status,
          featured, visible, started_at, finished_at, sort_order, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        f.title, slug, f.summary, f.description, f.coverImage, f.repoUrl, f.demoUrl, JSON.stringify(f.tech), f.status,
        f.featured ? 1 : 0, f.visible ? 1 : 0, f.startedAt, f.finishedAt, f.sortOrder, ts, ts
      );
      logActivity('Nuevo proyecto', `Se agregó el proyecto "${f.title}".`);
      await rebuild();
      sendJson(res, 201, projectToApi(db.prepare('SELECT * FROM projects WHERE id = ?').get(info.lastInsertRowid)));
      return true;
    }
  }
  if (pathname === '/api/projects/reorder' && method === 'POST') {
    reorder('projects', (await readBody(req)).ids);
    await rebuild();
    sendJson(res, 200, { ok: true });
    return true;
  }
  if ((m = pathname.match(/^\/api\/projects\/(\d+)$/))) {
    const id = Number(m[1]);
    const cur = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    if (!cur) {
      sendJson(res, 404, { error: 'Proyecto no encontrado.' });
      return true;
    }
    if (method === 'GET') {
      sendJson(res, 200, projectToApi(cur));
      return true;
    }
    if (method === 'PUT') {
      const body = await readBody(req);
      const f = projectFields(body, cur);
      const slug = body.slug !== undefined ? uniqueProjectSlug(body.slug, id) : cur.slug;
      db.prepare(`
        UPDATE projects SET title=?, slug=?, summary=?, description=?, cover_image=?, repo_url=?, demo_url=?, tech_json=?,
          status=?, featured=?, visible=?, started_at=?, finished_at=?, sort_order=?, updated_at=? WHERE id = ?
      `).run(
        f.title, slug, f.summary, f.description, f.coverImage, f.repoUrl, f.demoUrl, JSON.stringify(f.tech), f.status,
        f.featured ? 1 : 0, f.visible ? 1 : 0, f.startedAt, f.finishedAt, f.sortOrder, now(), id
      );
      logActivity('Proyecto actualizado', `Se actualizó "${f.title}".`);
      await rebuild();
      sendJson(res, 200, projectToApi(db.prepare('SELECT * FROM projects WHERE id = ?').get(id)));
      return true;
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM projects WHERE id = ?').run(id);
      logActivity('Proyecto eliminado', `Se eliminó "${cur.title}".`);
      await rebuild();
      sendJson(res, 200, { deleted: true });
      return true;
    }
  }

  // ----- Admin: estudios -----
  if (pathname === '/api/education') {
    if (method === 'GET') {
      const rows = db.prepare('SELECT * FROM education ORDER BY sort_order ASC, in_progress DESC, start_date DESC, id DESC').all();
      sendJson(res, 200, { education: rows.map(educationToApi) });
      return true;
    }
    if (method === 'POST') {
      const f = educationFields(await readBody(req));
      const ts = now();
      const info = db.prepare(`
        INSERT INTO education (kind, title, institution, description, start_date, end_date, in_progress, credential_url,
          visible, sort_order, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        f.kind, f.title, f.institution, f.description, f.startDate, f.endDate, f.inProgress ? 1 : 0, f.credentialUrl,
        f.visible ? 1 : 0, f.sortOrder, ts, ts
      );
      logActivity('Nuevo estudio', `Se agregó "${f.title}".`);
      await rebuild();
      sendJson(res, 201, educationToApi(db.prepare('SELECT * FROM education WHERE id = ?').get(info.lastInsertRowid)));
      return true;
    }
  }
  if (pathname === '/api/education/reorder' && method === 'POST') {
    reorder('education', (await readBody(req)).ids);
    await rebuild();
    sendJson(res, 200, { ok: true });
    return true;
  }
  if ((m = pathname.match(/^\/api\/education\/(\d+)$/))) {
    const id = Number(m[1]);
    const cur = db.prepare('SELECT * FROM education WHERE id = ?').get(id);
    if (!cur) {
      sendJson(res, 404, { error: 'Estudio no encontrado.' });
      return true;
    }
    if (method === 'GET') {
      sendJson(res, 200, educationToApi(cur));
      return true;
    }
    if (method === 'PUT') {
      const f = educationFields(await readBody(req), cur);
      db.prepare(`
        UPDATE education SET kind=?, title=?, institution=?, description=?, start_date=?, end_date=?, in_progress=?,
          credential_url=?, visible=?, sort_order=?, updated_at=? WHERE id = ?
      `).run(
        f.kind, f.title, f.institution, f.description, f.startDate, f.endDate, f.inProgress ? 1 : 0, f.credentialUrl,
        f.visible ? 1 : 0, f.sortOrder, now(), id
      );
      logActivity('Estudio actualizado', `Se actualizó "${f.title}".`);
      await rebuild();
      sendJson(res, 200, educationToApi(db.prepare('SELECT * FROM education WHERE id = ?').get(id)));
      return true;
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM education WHERE id = ?').run(id);
      logActivity('Estudio eliminado', `Se eliminó "${cur.title}".`);
      await rebuild();
      sendJson(res, 200, { deleted: true });
      return true;
    }
  }

  return false;
}

// Datos públicos (solo lo visible) para generar las páginas estáticas del sitio.
function loadSiteData() {
  return {
    profile: profileToApi(profileRow()),
    projects: db.prepare('SELECT * FROM projects WHERE visible = 1 ORDER BY featured DESC, sort_order ASC, id DESC').all().map(projectToApi),
    education: db
      .prepare('SELECT * FROM education WHERE visible = 1 ORDER BY sort_order ASC, in_progress DESC, start_date DESC, id DESC')
      .all()
      .map(educationToApi),
  };
}

module.exports = { handle, postSummary, loadSiteData };
