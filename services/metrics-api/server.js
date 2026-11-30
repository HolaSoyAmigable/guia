const http = require('node:http');
const { setCorsHeaders, sendJson, sendText, readBody } = require('../../shared/http-utils');
const { upsertVisitEvent } = require('./db');
const { computeAnalytics, executeGraphQL } = require('./graphql');

const PORT = Number(process.env.METRICS_API_PORT || 4003);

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
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { service: 'metrics-api', status: 'ok', port: PORT });
      return;
    }

    // Ingest visitor events from injected script
    if (req.method === 'POST' && pathname === '/api/events') {
      const body = await readBody(req);
      if (body && body.sessionId) {
        upsertVisitEvent(body);
      }
      sendJson(res, 202, { accepted: true });
      return;
    }

    // GraphQL endpoint for Admin Analytics view
    if (req.method === 'POST' && pathname === '/graphql') {
      const body = await readBody(req);
      if (!body.query) {
        sendJson(res, 400, { errors: [{ message: 'Falta el campo "query" en la petición GraphQL.' }] });
        return;
      }
      const result = executeGraphQL(body.query, body.variables || {});
      sendJson(res, 200, result);
      return;
    }

    // CSV export
    if (req.method === 'GET' && pathname === '/api/export.csv') {
      const period = urlObj.searchParams.get('period') || '30d';
      const analytics = computeAnalytics(period);
      const header = 'session_id,post_slug,post_title,duration_seconds,clicks,scroll_depth_pct,device,browser,referrer,visited_at\n';
      const lines = analytics.recentVisits.map((v) =>
        [
          v.sessionId,
          v.postSlug,
          `"${String(v.postTitle || '').replace(/"/g, '""')}"`,
          v.durationSeconds,
          v.clicks,
          v.scrollDepthPct,
          v.device,
          v.browser,
          `"${String(v.referrer || '').replace(/"/g, '""')}"`,
          v.visitedAt,
        ].join(',')
      );
      setCorsHeaders(res);
      res.setHeader('Content-Disposition', `attachment; filename="cms-studio-metrics-${period}.csv"`);
      sendText(res, 200, header + lines.join('\n'), 'text/csv; charset=utf-8');
      return;
    }

    sendJson(res, 404, { error: `Ruta no encontrada en API de Métricas: ${req.method} ${pathname}` });
  } catch (err) {
    console.error('[metrics-api] Error:', err);
    sendJson(res, 500, { error: err.message || 'Error en API de Métricas' });
  }
});

server.listen(PORT, () => {
  console.log(`[API Métricas] Escuchando en http://localhost:${PORT} (GraphQL en /graphql, BD: metrics.db)`);
});
