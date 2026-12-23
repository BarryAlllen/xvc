import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const core = await readFile(new URL('../extension/media-core.js', import.meta.url), 'utf8');
const observer = await readFile(new URL('../extension/page-observer.js', import.meta.url), 'utf8');
const mp4 = 'https://video.twimg.com/amplify_video/33/vid/avc1/720x1280/sample.mp4';
const payload = {rest_id: '300', media_entities2: [{id_str: '33', type: 'video',
  media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/33/img/poster.jpg',
  video_info: {variants: [{content_type: 'video/mp4', bitrate: 2000000, url: mp4}]}}]};
const script = () => ({nodeType: 1, tagName: 'SCRIPT', parentElement: null,
  textContent: `$R[47] = {value: ${JSON.stringify(JSON.stringify({data: {post: payload}}))}}; document.currentScript.remove();`});

function setup(initial = []) {
  const messages = [], listeners = new Map();
  let onMutations, observedDocument;
  const response = Promise.resolve({ok: true, clone: () => ({json: async () => payload})});
  const document = {querySelectorAll: () => initial};
  const context = {URL, console, document, location: {origin: 'https://x.com', href: 'https://x.com/home'},
    fetch: () => response,
    postMessage: message => messages.push(message), addEventListener: (type, fn) => listeners.set(type, fn),
    MutationObserver: class {
      constructor(fn) { onMutations = fn; }
      observe(target) { observedDocument = target; }
    }, XMLHttpRequest: function () {}};
  context.XMLHttpRequest.prototype.open = () => {};
  context.window = context;
  vm.createContext(context);
  vm.runInContext(core + '\n;\n' + observer, context);
  context.requestListener = listeners.get('message');
  return {context, messages, response, mutate: records => onMutations(records),
    requestCache: () => vm.runInContext('requestListener({source: window, origin: location.origin, data: {source: "XVC_MEDIA_V1", type: "request"}})', context),
    watchesDocument: () => observedDocument === document};
}

test('streamed scripts removed before MutationObserver delivery still populate the cache', () => {
  const {messages, mutate, requestCache, watchesDocument} = setup();
  assert.equal(watchesDocument(), true);
  mutate([{target: {}, addedNodes: [script()]}]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].tweets[0].media[0].variants[0].url, mp4);
  requestCache();
  assert.equal(messages.length, 2, 'late content scripts can request the earlier hydration data');
  assert.equal(messages[1].tweets[0].id, '300');
});

test('existing scripts and later script text are observed without duplicate messages', () => {
  const present = script();
  const {messages, mutate} = setup([present]);
  assert.equal(messages.length, 1);
  mutate([{target: present, addedNodes: []}]);
  assert.equal(messages.length, 1);
  const later = {...script(), textContent: ''};
  mutate([{target: {}, addedNodes: [later]}]);
  assert.equal(messages.length, 1);
  later.textContent = script().textContent;
  mutate([{target: later, addedNodes: []}]);
  assert.equal(messages.length, 2);
});

test('API GraphQL media is observed without replacing the original fetch promise', async () => {
  const {context, messages, response} = setup();
  const result = context.fetch('https://api.x.com/graphql/query/PostDetailQuery');
  assert.equal(result, response);
  await result;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages[0].tweets[0].media[0].variants[0].url, mp4);
  messages.length = 0;
  await context.fetch('https://api.x.com.evil.test/graphql/query/PostDetailQuery');
  await context.fetch('https://api.x.com/1.1/flow/timeline.json');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.length, 0, 'unrelated responses and lookalike origins must be ignored');
});
