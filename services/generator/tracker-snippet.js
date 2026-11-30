function buildTrackerScript(metricsApiUrl) {
  return `(function () {
  var METRICS_ENDPOINT = ${JSON.stringify(metricsApiUrl + '/api/events')};
  var metaEl = document.getElementById('cms-page-meta');
  if (!metaEl) return;

  var pageMeta;
  try {
    pageMeta = JSON.parse(metaEl.textContent || '{}');
  } catch (e) {
    return;
  }

  function getVisitorId() {
    try {
      var key = 'cms_studio_anon_visitor';
      var existing = localStorage.getItem(key);
      if (existing) return existing;
      var created = 'v_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(key, created);
      return created;
    } catch (e) {
      return 'v_' + Math.random().toString(36).slice(2);
    }
  }

  function detectBrowser(ua) {
    if (/Edg\\//.test(ua)) return 'Edge';
    if (/OPR\\/|Opera/.test(ua)) return 'Opera';
    if (/Chrome\\//.test(ua) && !/Edg\\//.test(ua)) return 'Chrome';
    if (/Firefox\\//.test(ua)) return 'Firefox';
    if (/Safari\\//.test(ua) && !/Chrome\\//.test(ua)) return 'Safari';
    return 'Otro';
  }

  function detectDevice(ua) {
    if (/Tablet|iPad/i.test(ua)) return 'Tablet';
    if (/Mobi|Android|iPhone/i.test(ua)) return 'Móvil';
    return 'Escritorio';
  }

  function detectOS(ua) {
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Android/i.test(ua)) return 'Android';
    if (/iPhone|iPad|iOS/i.test(ua)) return 'iOS';
    if (/Mac OS X/i.test(ua)) return 'macOS';
    if (/Linux/i.test(ua)) return 'Linux';
    return 'Otro';
  }

  var ua = navigator.userAgent || '';
  var visitorId = getVisitorId();
  var sessionId = 's_' + Math.random().toString(36).slice(2) + '_' + Date.now().toString(36);
  var browser = detectBrowser(ua);
  var device = detectDevice(ua);
  var os = detectOS(ua);
  var referrer = document.referrer ? document.referrer : 'Directo';
  var timezone = (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

  var clicks = 0;
  var maxScrollPct = 0;
  var activeMs = 0;
  var lastTick = Date.now();
  var isVisible = !document.hidden;

  function computeScrollPct() {
    var docHeight = Math.max(
      document.documentElement.scrollHeight - window.innerHeight,
      1
    );
    var pct = Math.min(100, Math.max(0, Math.round((window.scrollY / docHeight) * 100)));
    if (pct > maxScrollPct) maxScrollPct = pct;
  }

  function buildPayload(eventType) {
    if (isVisible) {
      var now = Date.now();
      activeMs += Math.max(0, now - lastTick);
      lastTick = now;
    }
    return {
      eventType: eventType,
      sessionId: sessionId,
      visitorId: visitorId,
      blogSlug: pageMeta.blogSlug || 'mi-blog',
      pagePath: window.location.pathname,
      postSlug: pageMeta.postSlug || '__index__',
      postTitle: pageMeta.postTitle || pageMeta.blogName || 'Inicio del Blog',
      clicks: clicks,
      durationSeconds: Math.max(1, Math.round(activeMs / 1000)),
      scrollDepthPct: maxScrollPct,
      referrer: referrer,
      browser: browser,
      device: device,
      os: os,
      timezone: timezone,
      timestamp: new Date().toISOString()
    };
  }

  function sendEvent(eventType, useBeacon) {
    var payload = JSON.stringify(buildPayload(eventType));
    if (useBeacon && navigator.sendBeacon) {
      var blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon(METRICS_ENDPOINT, blob);
      return;
    }
    fetch(METRICS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(function () {});
  }

  computeScrollPct();
  sendEvent('pageview', false);

  document.addEventListener('click', function () {
    clicks += 1;
  });

  window.addEventListener('scroll', computeScrollPct, { passive: true });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      activeMs += Math.max(0, Date.now() - lastTick);
      isVisible = false;
      sendEvent('engagement', true);
    } else {
      lastTick = Date.now();
      isVisible = true;
    }
  });

  setInterval(function () {
    if (isVisible) {
      sendEvent('engagement', false);
    }
  }, 5000);

  window.addEventListener('pagehide', function () {
    sendEvent('engagement', true);
  });
})();`;
}

module.exports = { buildTrackerScript };
