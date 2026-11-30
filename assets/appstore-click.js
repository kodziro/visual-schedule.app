/*
  TelemetryDeck "appstore-click" signal for visual-schedule.app.

  Loads the TelemetryDeck JavaScript SDK (@telemetrydeck/sdk, ES module, no
  dependencies) from jsDelivr at runtime and sends one signal per click on an
  own App Store link (app id 1508150689; competitor App Store links on the
  comparison page are ignored):  type "appstore-click",
  payload { page, position, source, path, referrer }.

  - source mirrors the Web SDK's "combinedSource" so clicks can be compared
    with pageviews by source: the utm_source query parameter if present (e.g.
    "chatgpt.com"), else the host of an external referrer (e.g.
    "www.google.com"), else "none". path is the page path, referrer the raw
    referrer host (may be visual-schedule.app for internal navigation). No
    query strings, no full URLs, nothing personal.

  - Second signal, "crosslink-click": one per click on a link to one of our
    other sites. Such a link carries data-out (first-then | token-board |
    kidstimer) and data-td-position. Payload { page, position, target, source,
    path, referrer }. It never changes "appstore-click": App Store links have
    no data-out, and a data-out link is never an App Store link.

  - Third signal, "section-view" (added 2026-11-29): only on a page whose
    <body> has data-td-sections (the home page). One signal per section per
    page load, when a part of the section is inside the top 60% of the window.
    Payload { page, section, source, path, referrer }; section is the id of
    the <section> in <main>. It goes through the same SDK instance as
    "appstore-click", so both carry the same per-page-load user and can be
    joined in a funnel. Sections the visitor jumps over are not counted.

  - Pageviews are still sent by the separate Web SDK tag in <head>; this file
    does not touch them.
  - This site has no Umami; "position" is read from the data-td-position
    attribute on each own App Store link (nav, hero, cta, footer, guide-cta…;
    new home page: nav, hero, features, pricing, final-cta).
    data-umami-event-position is checked first only for parity with the
    kidstimer.app script, so both sites report the same position names if
    Umami is ever added here.
  - Navigation is never blocked or delayed: the click handler only fires a
    keepalive POST and returns. If the SDK fails to load, nothing is sent and
    the links keep working as plain links.
  - Cookieless: clientUser is a random value per page load, never stored.
*/
(function () {
  var APP_ID = 'EF659EF7-F3C4-46A8-A840-161956870590';
  var SDK_URL = 'https://cdn.jsdelivr.net/npm/@telemetrydeck/sdk@2.0.4/dist/telemetrydeck.js';
  var CROSSLINK_TARGETS = { 'first-then': 1, 'token-board': 1, 'kidstimer': 1 };
  var td = null;

  function pageSlug() {
    var explicit = document.body && document.body.getAttribute('data-td-page');
    if (explicit) return explicit;
    var path = location.pathname.replace(/\/index\.html$/, '/');
    if (path === '' || path === '/') return 'home';
    var guide = path.match(/\/guides\/([^\/]+)\.html$/);
    if (guide) return 'guide-' + guide[1];
    var name = path.replace(/^.*\//, '').replace(/\.html$/, '');
    return name || 'home';
  }

  function referrerHost() {
    try {
      return document.referrer ? new URL(document.referrer).hostname : '';
    } catch (e) { return ''; }
  }

  function source() {
    var utm = '';
    try { utm = new URLSearchParams(location.search).get('utm_source') || ''; } catch (e) {}
    if (utm) return utm.toLowerCase().slice(0, 100);
    var host = referrerHost();
    if (host && host !== location.hostname) return host;
    return 'none';
  }

  function randomId() {
    try {
      if (crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) {}
    return String(Date.now()) + '-' + Math.random().toString(36).slice(2);
  }

  function isTestMode() {
    return /^localhost$|^127(\.\d+){0,2}\.\d+$|^\[::1?]$/.test(location.hostname) ||
      location.protocol === 'file:';
  }

  try {
    import(SDK_URL).then(function (mod) {
      var TelemetryDeck = mod.default;
      var instance = new TelemetryDeck({
        appID: APP_ID,
        clientUser: randomId(),
        testMode: isTestMode()
      });
      // Same request as the SDK's own _post (pinned 2.0.4), plus keepalive so
      // the browser finishes the POST even while it navigates to the App Store.
      instance._post = function (body) {
        return fetch(instance.target, {
          method: 'POST',
          mode: 'cors',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
      };
      td = instance;
      flushSections();
    }).catch(function () { /* SDK unavailable: links still work, no signal */ });
  } catch (e) { /* dynamic import unsupported: same fallback */ }

  // "section-view": sections seen before the SDK is ready wait in this list.
  var seenSections = [];

  function flushSections() {
    while (td && seenSections.length) {
      var id = seenSections.shift();
      try {
        td.signal('section-view', {
          page: pageSlug(),
          section: id,
          source: source(),
          path: location.pathname,
          referrer: referrerHost() || 'none'
        }).catch(function () {});
      } catch (e) {}
    }
  }

  try {
    if (document.body && document.body.hasAttribute('data-td-sections') &&
        'IntersectionObserver' in window) {
      var sectionObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          sectionObserver.unobserve(entry.target);
          seenSections.push(entry.target.id);
        });
        flushSections();
      }, { rootMargin: '0px 0px -40% 0px', threshold: 0 });
      Array.prototype.forEach.call(document.querySelectorAll('main section[id]'), function (el) {
        sectionObserver.observe(el);
      });
    }
  } catch (e) { /* no section signals: clicks still work */ }

  document.addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || !target.closest || !td) return;
    var cross = target.closest('a[data-out]');
    if (cross) {
      var out = cross.getAttribute('data-out');
      if (!CROSSLINK_TARGETS[out]) return;
      try {
        td.signal('crosslink-click', {
          page: pageSlug(),
          position: cross.getAttribute('data-td-position') || 'other',
          target: out,
          source: source(),
          path: location.pathname,
          referrer: referrerHost() || 'none'
        }).catch(function () {});
      } catch (e) {}
      return;
    }
    var link = target.closest('a[href*="id1508150689"]');
    if (!link) return;
    var position = link.getAttribute('data-umami-event-position') ||
      link.getAttribute('data-td-position') || 'other';
    try {
      td.signal('appstore-click', {
        page: pageSlug(),
        position: position,
        source: source(),
        path: location.pathname,
        referrer: referrerHost() || 'none'
      }).catch(function () {});
    } catch (e) {}
  });
})();
