const { db } = require('./db');

const PERIOD_DAYS = {
  '1d': 1,
  '7d': 7,
  '14d': 14,
  '30d': 30,
  '90d': 90,
  '365d': 365,
};

function getPeriodCutoff(period = '30d') {
  const days = PERIOD_DAYS[period] || 30;
  return {
    days,
    sinceIso: new Date(Date.now() - days * 86400000).toISOString(),
  };
}

function groupBreakdown(rows, key) {
  const counts = new Map();
  for (const r of rows) {
    const label = r[key] || 'Otro';
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const total = rows.length || 1;
  return Array.from(counts.entries())
    .map(([label, count]) => ({
      label,
      count,
      percentage: Number(((count / total) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.count - a.count);
}

function computeAnalytics(period = '30d') {
  const { days, sinceIso } = getPeriodCutoff(period);
  const rows = db
    .prepare('SELECT * FROM visits WHERE visited_at >= ? ORDER BY visited_at DESC')
    .all(sinceIso);

  const totalVisits = rows.length;
  const uniqueVisitors = new Set(rows.map((r) => r.visitor_id)).size;
  const totalDurationSec = rows.reduce((sum, r) => sum + Number(r.duration_seconds || 0), 0);
  const totalClicks = rows.reduce((sum, r) => sum + Number(r.clicks || 0), 0);
  const avgRetentionMinutes = totalVisits
    ? Number((totalDurationSec / totalVisits / 60).toFixed(2))
    : 0;
  const avgScrollPct = totalVisits
    ? Number((rows.reduce((sum, r) => sum + Number(r.scroll_depth_pct || 0), 0) / totalVisits).toFixed(1))
    : 0;

  // Timeline grouped by YYYY-MM-DD
  const timelineMap = new Map();
  for (let i = Math.min(days - 1, 29); i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    timelineMap.set(d, { date: d, visits: 0, visitors: new Set() });
  }
  for (const r of rows) {
    const d = String(r.visited_at).slice(0, 10);
    if (!timelineMap.has(d)) {
      timelineMap.set(d, { date: d, visits: 0, visitors: new Set() });
    }
    const entry = timelineMap.get(d);
    entry.visits += 1;
    entry.visitors.add(r.visitor_id);
  }
  const timeline = Array.from(timelineMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => ({
      date: e.date,
      visits: e.visits,
      uniqueVisitors: e.visitors.size,
    }));

  // Top posts (excluding __index__ for article breakdown, or keeping separately)
  const postMap = new Map();
  for (const r of rows) {
    const slug = r.post_slug || '__index__';
    if (!postMap.has(slug)) {
      postMap.set(slug, {
        postSlug: slug,
        postTitle: r.post_title || slug,
        visits: 0,
        totalSec: 0,
        totalScroll: 0,
        totalClicks: 0,
      });
    }
    const p = postMap.get(slug);
    p.visits += 1;
    p.totalSec += Number(r.duration_seconds || 0);
    p.totalScroll += Number(r.scroll_depth_pct || 0);
    p.totalClicks += Number(r.clicks || 0);
  }

  const topPosts = Array.from(postMap.values())
    .filter((p) => p.postSlug !== '__index__')
    .map((p) => ({
      postSlug: p.postSlug,
      postTitle: p.postTitle,
      visits: p.visits,
      avgRetentionMinutes: Number((p.totalSec / p.visits / 60).toFixed(2)),
      avgScrollPct: Number((p.totalScroll / p.visits).toFixed(1)),
      totalClicks: p.totalClicks,
      percentage: totalVisits ? Number(((p.visits / totalVisits) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.visits - a.visits);

  const recentVisits = rows.slice(0, 15).map((r) => ({
    sessionId: r.session_id,
    visitorId: r.visitor_id,
    postSlug: r.post_slug,
    postTitle: r.post_title,
    clicks: r.clicks,
    durationSeconds: r.duration_seconds,
    scrollDepthPct: r.scroll_depth_pct,
    referrer: r.referrer,
    browser: r.browser,
    device: r.device,
    os: r.os,
    timezone: r.timezone,
    visitedAt: r.visited_at,
  }));

  return {
    period,
    summary: {
      totalVisits,
      uniqueVisitors,
      avgRetentionMinutes,
      avgScrollPct,
      totalClicks,
    },
    timeline,
    topPosts,
    byDevice: groupBreakdown(rows, 'device'),
    byBrowser: groupBreakdown(rows, 'browser'),
    byReferrer: groupBreakdown(rows, 'referrer'),
    recentVisits,
  };
}

/**
 * Lightweight GraphQL selection-set parser & executor for analytics queries.
 * Supports queries like:
 *   query Analytics($period: String) {
 *     analytics(period: $period) {
 *       summary { totalVisits uniqueVisitors avgRetentionMinutes avgScrollPct totalClicks }
 *       timeline { date visits uniqueVisitors }
 *       topPosts { postSlug postTitle visits avgRetentionMinutes avgScrollPct }
 *     }
 *   }
 */
function tokenizeGraphQL(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s|,/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '#') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if ('{}():$='.includes(ch)) {
      tokens.push({ type: ch, value: ch });
      i++;
      continue;
    }
    if (ch === '"') {
      let str = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) {
          str += src[i + 1];
          i += 2;
        } else {
          str += src[i];
          i++;
        }
      }
      i++;
      tokens.push({ type: 'STRING', value: str });
      continue;
    }
    if (/[A-Za-z_0-9.-]/.test(ch)) {
      let word = '';
      while (i < src.length && /[A-Za-z_0-9.-]/.test(src[i])) {
        word += src[i];
        i++;
      }
      tokens.push({ type: 'NAME', value: word });
      continue;
    }
    i++;
  }
  return tokens;
}

function parseSelectionSet(tokens, pos, variables) {
  const fields = [];
  if (tokens[pos]?.type !== '{') return { fields, pos };
  pos++; // skip '{'

  while (pos < tokens.length && tokens[pos].type !== '}') {
    const nameTok = tokens[pos];
    if (!nameTok) break;
    let alias = null;
    let fieldName = nameTok.value;
    pos++;

    if (tokens[pos]?.type === ':') {
      alias = fieldName;
      pos++;
      fieldName = tokens[pos]?.value || fieldName;
      pos++;
    }

    const args = {};
    if (tokens[pos]?.type === '(') {
      pos++; // skip '('
      while (pos < tokens.length && tokens[pos].type !== ')') {
        const argName = tokens[pos].value;
        pos++;
        if (tokens[pos]?.type === ':') pos++;
        let argVal;
        if (tokens[pos]?.type === '$') {
          pos++;
          argVal = variables[tokens[pos]?.value];
          pos++;
        } else {
          argVal = tokens[pos]?.value;
          pos++;
        }
        args[argName] = argVal;
      }
      if (tokens[pos]?.type === ')') pos++;
    }

    let subFields = null;
    if (tokens[pos]?.type === '{') {
      const sub = parseSelectionSet(tokens, pos, variables);
      subFields = sub.fields;
      pos = sub.pos;
    }

    fields.push({ key: alias || fieldName, name: fieldName, args, subFields });
  }

  if (tokens[pos]?.type === '}') pos++;
  return { fields, pos };
}

function projectValue(data, subFields) {
  if (!subFields || data == null) return data;
  if (Array.isArray(data)) {
    return data.map((item) => projectValue(item, subFields));
  }
  if (typeof data !== 'object') return data;
  const out = {};
  for (const f of subFields) {
    out[f.key] = projectValue(data[f.name], f.subFields);
  }
  return out;
}

function executeGraphQL(query, variables = {}) {
  const tokens = tokenizeGraphQL(String(query || ''));
  let pos = 0;

  // Optional `query OpName($var: Type)` header
  if (tokens[pos]?.value === 'query') {
    pos++;
    if (tokens[pos]?.type === 'NAME') pos++;
    if (tokens[pos]?.type === '(') {
      let depth = 1;
      pos++;
      while (pos < tokens.length && depth > 0) {
        if (tokens[pos].type === '(') depth++;
        else if (tokens[pos].type === ')') depth--;
        pos++;
      }
    }
  }

  const { fields } = parseSelectionSet(tokens, pos, variables || {});
  const data = {};

  for (const field of fields) {
    const period = field.args.period || variables?.period || '30d';
    const analytics = computeAnalytics(period);
    if (field.name === 'analytics') {
      data[field.key] = projectValue(analytics, field.subFields);
    } else if (field.name in analytics) {
      data[field.key] = projectValue(analytics[field.name], field.subFields);
    } else {
      data[field.key] = null;
    }
  }

  return { data };
}

module.exports = {
  computeAnalytics,
  executeGraphQL,
};
