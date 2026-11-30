const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'metrics.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL UNIQUE,
    visitor_id TEXT NOT NULL,
    blog_slug TEXT NOT NULL DEFAULT 'mi-blog',
    page_path TEXT NOT NULL DEFAULT '/',
    post_slug TEXT NOT NULL DEFAULT '__index__',
    post_title TEXT NOT NULL DEFAULT 'Inicio del Blog',
    clicks INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 1,
    scroll_depth_pct INTEGER NOT NULL DEFAULT 0,
    referrer TEXT NOT NULL DEFAULT 'Directo',
    browser TEXT NOT NULL DEFAULT 'Chrome',
    device TEXT NOT NULL DEFAULT 'Escritorio',
    os TEXT NOT NULL DEFAULT 'Windows',
    timezone TEXT NOT NULL DEFAULT 'America/Mexico_City',
    visited_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_visits_visited_at ON visits(visited_at);
  CREATE INDEX IF NOT EXISTS idx_visits_post_slug ON visits(post_slug);
`);

function seedInitialMetrics() {
  const count = db.prepare('SELECT COUNT(*) AS count FROM visits').get().count;
  if (count > 0) return;

  const samplePosts = [
    { slug: 'caching-http-en-apis-modernas', title: 'Caching HTTP en APIs modernas: ETag, Cache-Control y validación condicional', baseSec: 360 },
    { slug: 'guia-de-jetpack-compose', title: 'Guía de Jetpack Compose: interfaces declarativas', baseSec: 310 },
    { slug: 'tips-de-android-studio', title: 'Tips de Android Studio para multiplicar tu productividad', baseSec: 255 },
    { slug: 'diseno-de-apps-modernas', title: 'Diseño de apps modernas y sistemas distribuidos', baseSec: 410 },
    { slug: '__index__', title: 'Inicio del Blog', baseSec: 95 },
  ];

  const browsers = ['Chrome', 'Chrome', 'Chrome', 'Edge', 'Firefox', 'Safari'];
  const devices = ['Escritorio', 'Escritorio', 'Móvil', 'Móvil', 'Tablet'];
  const osList = ['Windows', 'Android', 'macOS', 'iOS', 'Linux'];
  const referrers = ['Directo', 'Directo', 'https://google.com', 'https://github.com', 'https://linkedin.com'];
  const timezones = ['America/Mexico_City', 'America/Monterrey', 'America/Bogota', 'Europe/Madrid', 'America/New_York'];

  const insert = db.prepare(`
    INSERT INTO visits (
      session_id, visitor_id, blog_slug, page_path, post_slug, post_title,
      clicks, duration_seconds, scroll_depth_pct, referrer, browser, device, os, timezone, visited_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const now = Date.now();
  let seq = 1;
  // Seed last 28 days of visits
  for (let dayOffset = 27; dayOffset >= 0; dayOffset--) {
    const visitsThatDay = 3 + ((dayOffset * 7) % 6);
    for (let j = 0; j < visitsThatDay; j++) {
      const post = samplePosts[(seq + j) % samplePosts.length];
      const visitorNum = 1 + ((seq * 3 + j) % 42);
      const ts = new Date(now - dayOffset * 86400000 - j * 3600000).toISOString();
      const dur = Math.max(25, post.baseSec + ((seq * 19) % 180) - 60);
      const scroll = post.slug === '__index__' ? 45 + (seq % 45) : 60 + (seq % 40);
      insert.run(
        `seed_s_${seq}`,
        `seed_v_${visitorNum}`,
        'mi-blog',
        post.slug === '__index__' ? '/' : `/posts/${post.slug}.html`,
        post.slug,
        post.title,
        1 + (seq % 8),
        dur,
        Math.min(100, scroll),
        referrers[seq % referrers.length],
        browsers[seq % browsers.length],
        devices[seq % devices.length],
        osList[seq % osList.length],
        timezones[seq % timezones.length],
        ts
      );
      seq++;
    }
  }
}

seedInitialMetrics();

function upsertVisitEvent(evt) {
  const sessionId = String(evt.sessionId || `s_${Date.now()}`);
  const visitorId = String(evt.visitorId || 'anon');
  const blogSlug = String(evt.blogSlug || 'mi-blog');
  const pagePath = String(evt.pagePath || '/');
  const postSlug = String(evt.postSlug || '__index__');
  const postTitle = String(evt.postTitle || 'Inicio del Blog');
  const clicks = Math.max(0, Number(evt.clicks || 0));
  const durationSeconds = Math.max(1, Number(evt.durationSeconds || 1));
  const scrollDepthPct = Math.min(100, Math.max(0, Number(evt.scrollDepthPct || 0)));
  const referrer = String(evt.referrer || 'Directo').slice(0, 200);
  const browser = String(evt.browser || 'Otro');
  const device = String(evt.device || 'Escritorio');
  const os = String(evt.os || 'Otro');
  const timezone = String(evt.timezone || 'UTC');
  const visitedAt = String(evt.timestamp || new Date().toISOString());

  const existing = db.prepare('SELECT id, clicks, duration_seconds, scroll_depth_pct FROM visits WHERE session_id = ?').get(sessionId);
  if (existing) {
    db.prepare(`
      UPDATE visits
      SET clicks = MAX(clicks, ?),
          duration_seconds = MAX(duration_seconds, ?),
          scroll_depth_pct = MAX(scroll_depth_pct, ?)
      WHERE session_id = ?
    `).run(clicks, durationSeconds, scrollDepthPct, sessionId);
  } else {
    db.prepare(`
      INSERT INTO visits (
        session_id, visitor_id, blog_slug, page_path, post_slug, post_title,
        clicks, duration_seconds, scroll_depth_pct, referrer, browser, device, os, timezone, visited_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      visitorId,
      blogSlug,
      pagePath,
      postSlug,
      postTitle,
      clicks,
      durationSeconds,
      scrollDepthPct,
      referrer,
      browser,
      device,
      os,
      timezone,
      visitedAt
    );
  }
}

module.exports = {
  db,
  upsertVisitEvent,
};
