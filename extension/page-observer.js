(() => {
  'use strict';
  const core = globalThis.XVCMedia;
  const cached = new Map();
  const CHANNEL = 'XVC_MEDIA_V1';
  function send(tweets) {
    if (tweets.length) window.postMessage({source: CHANNEL, type: 'media', tweets}, location.origin);
  }
  function remember(tweets) {
    for (const tweet of tweets) { cached.delete(tweet.id); cached.set(tweet.id, tweet); }
    while (cached.size > 500) cached.delete(cached.keys().next().value);
    send(tweets);
  }
  function inspect(body) {
    try { remember(core.extractTweets(body)); }
    catch { /* Media observation must never interrupt X. */ }
  }
  function graphql(value) {
    try {
      const url = new URL(value, location.href);
      return url.protocol === 'https:' && [location.origin, 'https://api.x.com', 'https://api.twitter.com'].includes(url.origin) &&
        /^\/(?:i\/api\/)?graphql\//.test(url.pathname);
    }
    catch { return false; }
  }
  const scannedScripts = new WeakMap();
  function inspectScript(node) {
    if (node?.nodeType !== 1 || node.tagName !== 'SCRIPT') return;
    const text = node.textContent || '';
    if (!text || scannedScripts.get(node) === text.length) return;
    scannedScripts.set(node, text.length);
    try { remember(core.extractScriptTweets(text)); }
    catch { /* Hydration data is optional; page execution must stay untouched. */ }
  }
  // Initial X data now arrives in streamed inline scripts. They can remove
  // themselves immediately, so inspect MutationRecord nodes even when detached.
  new MutationObserver(records => {
    for (const record of records) {
      inspectScript(record.target?.parentElement);
      inspectScript(record.target);
      for (const node of record.addedNodes || []) {
        inspectScript(node);
        for (const script of node.querySelectorAll?.('script') || []) inspectScript(script);
      }
    }
  }).observe(document, {childList: true, subtree: true, characterData: true});
  for (const script of document.querySelectorAll('script')) inspectScript(script);
  const originalFetch = window.fetch;
  window.fetch = function (...args) {
    const promise = Reflect.apply(originalFetch, this, args);
    const url = typeof args[0] === 'string' || args[0] instanceof URL ? String(args[0]) : args[0]?.url;
    if (graphql(url)) promise.then(response => {
      if (response.ok) response.clone().json().then(inspect).catch(() => {});
    }).catch(() => {});
    return promise;
  };
  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    const observed = graphql(url);
    if (observed) this.addEventListener('load', () => {
      try {
        if (this.status >= 200 && this.status < 300) inspect(this.responseType === 'json' ? this.response : JSON.parse(this.responseText));
      } catch { /* Other response types are irrelevant. */ }
    }, {once: true});
    return Reflect.apply(originalOpen, this, [method, url, ...rest]);
  };
  window.addEventListener('message', event => {
    if (event.source === window && event.origin === location.origin && event.data?.source === CHANNEL && event.data.type === 'request') {
      send([...cached.values()]);
    }
  });
})();
