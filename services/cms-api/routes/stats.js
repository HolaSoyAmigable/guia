// Estadísticas del sitio: la API CMS consulta a `metrics-navigation` (GraphQL) en nombre
// del administrador, así el navegador no necesita hablar con el servicio de métricas.

const { db, rowToPost } = require('../db');
const { sendJson } = require('../../../shared/http-utils');

const PERIOD_DAYS = { '1d': 1, '7d': 7, '1w': 7, '14d': 14, '2w': 14, '30d': 30, '1m': 30, '90d': 90, '3m': 90, '365d': 365, '1y': 365 };

const QUERY = `
  query Trafico($sitioSlug: String!, $desde: DateTime!, $hasta: DateTime!, $grano: Grano!) {
    trafico(sitioSlug: $sitioSlug, desde: $desde, hasta: $hasta, grano: $grano) {
      pageviews sesiones visitantesUnicosEstimados
      porRuta { clave valor }
      porHost { clave valor }
      porReferrer { clave valor }
      serie { cubo pageviews sesiones }
      procedencia { fuente canal grano completitud datosHasta muestreo zonaHoraria }
      cobertura { metrica observable motivo }
    }
  }`;

function breakdown(rows, total, labelFor = (x) => x) {
  return (rows || []).map((r) => ({
    label: labelFor(r.clave),
    key: r.clave,
    count: r.valor,
    percentage: total ? Number(((r.valor / total) * 100).toFixed(1)) : 0,
  }));
}

async function fetchTraffic({ metricsUrl, timeoutMs, siteSlug, days }) {
  const hasta = new Date();
  const desde = new Date(hasta.getTime() - days * 86400000);
  const grano = days <= 1 ? 'HORA' : 'DIA';
  let resp;
  try {
    resp = await fetch(`${metricsUrl}/v1/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { sitioSlug: siteSlug, desde: desde.toISOString(), hasta: hasta.toISOString(), grano } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const e = new Error(
      err.name === 'TimeoutError' ? 'El servicio de métricas tardó demasiado en responder.' : `No se pudo conectar con el servicio de métricas: ${err.message}`
    );
    e.statusCode = 502;
    throw e;
  }
  const payload = await resp.json().catch(() => null);
  if (!resp.ok || !payload || payload.errors?.length) {
    const e = new Error(payload?.errors?.[0]?.message || `El servicio de métricas respondió HTTP ${resp.status}.`);
    e.statusCode = 502;
    throw e;
  }
  return { traffic: payload.data.trafico, grano };
}

async function gql({ metricsUrl, timeoutMs, adminKey }, query, variables) {
  let resp;
  try {
    resp = await fetch(`${metricsUrl}/v1/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(adminKey ? { 'X-Admin-Key': adminKey } : {}) },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return { error: `No se pudo conectar con métricas: ${err.message}` };
  }
  const payload = await resp.json().catch(() => null);
  if (!payload) return { error: `Respuesta no válida de métricas (HTTP ${resp.status}).` };
  if (payload.errors?.length) return { error: payload.errors[0].message };
  return { data: payload.data };
}

const getSetting = (key) => db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value || '';
const setSetting = (key, value) =>
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

// Registra el sitio en metrics-navigation (sitio, dominio y canal de baliza) y guarda la clave pública.
// Es idempotente: si el sitio o el dominio ya existen, continúa con los pasos siguientes.
async function registerSite(config) {
  const blog = db.prepare('SELECT name, slug FROM blog_settings WHERE id = 1').get();
  const origin = new URL(config.visitorUrl);
  const cfg = { metricsUrl: config.metricsUrl, timeoutMs: config.metricsTimeoutMs, adminKey: config.metricsAdminKey };
  const steps = [];
  // En desarrollo (localhost) el canal debe aceptar el entorno LOCAL; en producción se usan los valores por defecto.
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(origin.hostname);

  const site = await gql(cfg, 'mutation($i: CrearSitioInput!){ crearSitio(input:$i){ slug } }', {
    i: { slug: blog.slug, nombre: blog.name },
  });
  steps.push({ step: 'sitio', ok: !site.error, note: site.error || 'creado' });

  const domain = await gql(cfg, 'mutation($i: RegistrarDominioInput!){ registrarDominio(input:$i){ id } }', {
    i: { sitioSlug: blog.slug, host: origin.host, esCanonico: true, ...(isLocal ? { entorno: 'LOCAL' } : {}) },
  });
  steps.push({ step: 'dominio', ok: !domain.error, note: domain.error || 'registrado' });

  const channel = await gql(cfg, 'mutation($i: CrearCanalInput!){ crearCanal(input:$i){ clavePublica } }', {
    i: { sitioSlug: blog.slug, origenes: [origin.origin], ...(isLocal ? { entornos: ['LOCAL'] } : {}) },
  });
  const key = channel.data?.crearCanal?.clavePublica || '';
  steps.push({ step: 'canal', ok: !!key, note: channel.error || (key ? 'creado' : 'sin clave') });
  if (key) setSetting('beacon_key', key);
  return { registered: !!key, siteSlug: blog.slug, host: origin.host, steps };
}

// ctx: { res, method, pathname, urlObj, config }
async function handle(ctx) {
  const { res, method, pathname, urlObj, config } = ctx;

  if (pathname === '/api/metrics/status' && method === 'GET') {
    sendJson(res, 200, {
      configured: !!config.metricsAdminKey,
      registered: !!getSetting('beacon_key'),
      siteSlug: db.prepare('SELECT slug FROM blog_settings WHERE id = 1').get().slug,
    });
    return true;
  }
  if (pathname === '/api/metrics/register' && method === 'POST') {
    if (!config.metricsAdminKey) {
      sendJson(res, 400, { error: 'Define METRICS_ADMIN_KEY para poder registrar el sitio en métricas.' });
      return true;
    }
    if (getSetting('beacon_key')) {
      sendJson(res, 200, { registered: true, alreadyRegistered: true, steps: [] });
      return true;
    }
    const result = await registerSite(config);
    sendJson(res, result.registered ? 200 : 502, result);
    return true;
  }

  if (method !== 'GET' || pathname !== '/api/stats') return false;

  const period = urlObj.searchParams.get('period') || '30d';
  const days = PERIOD_DAYS[period];
  if (!days) {
    sendJson(res, 400, { error: `Periodo inválido. Usa: ${Object.keys(PERIOD_DAYS).join(', ')}.` });
    return true;
  }

  const blog = db.prepare('SELECT slug FROM blog_settings WHERE id = 1').get();
  const { traffic: t, grano } = await fetchTraffic({
    metricsUrl: config.metricsUrl,
    timeoutMs: config.metricsTimeoutMs,
    siteSlug: blog.slug,
    days,
  });

  const titles = new Map(
    db.prepare("SELECT * FROM posts WHERE status = 'published'").all().map(rowToPost).map((p) => [p.slug, p.title])
  );
  const PAGE_LABELS = { '/': 'Inicio', '/index.html': 'Inicio', '/blog.html': 'Blog', '/proyectos.html': 'Proyectos', '/trayectoria.html': 'Trayectoria', '/sobre-mi.html': 'Sobre mí' };
  const routeLabel = (route) => {
    if (PAGE_LABELS[route]) return PAGE_LABELS[route];
    const m = /^\/posts\/([a-z0-9-]+)\.html$/.exec(route || '');
    return m && titles.has(m[1]) ? titles.get(m[1]) : route;
  };
  const total = t.pageviews || 0;

  sendJson(res, 200, {
    period,
    siteSlug: blog.slug,
    granularity: grano,
    summary: { pageviews: total, sessions: t.sesiones || 0, uniqueVisitors: t.visitantesUnicosEstimados || 0 },
    timeline: (t.serie || []).map((p) => ({ bucket: p.cubo, pageviews: p.pageviews, sessions: p.sesiones })),
    byRoute: breakdown(t.porRuta, total, routeLabel),
    byHost: breakdown(t.porHost, total),
    byReferrer: breakdown(t.porReferrer, total),
    provenance: t.procedencia,
    coverage: t.cobertura || [],
  });
  return true;
}

module.exports = { handle, PERIOD_DAYS };
