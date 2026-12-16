import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';

const packages = ['libfoo+extras.spkg', 'coreutils.tar.xz', '工具 docs.spkg'];
const channelObjects = ['index.meta', 'spk/rc4/index.meta', 'spk/rc4/index.meta.sig',
  'spk/rc4/coreutils.spkg', 'spk/ssincl/index.txt', 'spk/ssincl/boot0.public',
  'spk/ssincl/pkgs/xz/main/5.8.5-1/x86_64/x86_64-ssincl-linux-gnu/xz-main-5.8.5-1.x86_64.spkg'];
const uploaded = new Date('2026-01-01T00:00:00Z');
async function request(path, method = 'GET', truncated = false) {
  const calls = [];
  const metadata = { size: 3, httpEtag: '"abc"' };
  const response = await worker.fetch(new Request(`https://pkg.smech.xyz${path}`, { method }), {
    PKG_BUCKET: {
      async list({ prefix = '' } = {}) {
        calls.push(['list']);
        const keys = [...packages, 'inventory.json', ...channelObjects, ...packages.map(key => `spk/rc4/${key}`)]
          .filter(key => key.startsWith(prefix));
        const objects = keys.filter(key => !key.slice(prefix.length).includes('/')).map(key => ({ key, size: 3, uploaded }));
        const delimitedPrefixes = [...new Set(keys.filter(key => key.slice(prefix.length).includes('/')).map(key => prefix + key.slice(prefix.length).split('/')[0] + '/'))];
        return { objects, delimitedPrefixes, truncated };
      },
      async get(key) {
        calls.push(['get', key]);
        return [...packages, ...channelObjects].includes(key) ? { ...metadata, body: 'pkg', writeHttpMetadata(h) { h.set('content-type', 'text/plain'); } } : null;
      },
      async head(key) {
        calls.push(['head', key]);
        return [...packages, ...channelObjects].includes(key) ? metadata : null;
      },
    },
  });
  return { response, calls };
}

test('index uses the smech-pkg title and heading', async () => {
  const { response } = await request('/');
  const html = await response.text();
  assert.match(html, /<title>smech-pkg<\/title>/);
  assert.match(html, /<h1>smech-pkg<\/h1>/);
});

test('index shows packages only and restricts active content', async () => {
  const { response } = await request('/');
  const html = await response.text();
  assert.match(html, /\/libfoo%2Bextras\.spkg/);
  assert.doesNotMatch(html, /inventory\.json/);
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
});

test('encoded package links resolve and packages download as inert attachments', async () => {
  const { response, calls } = await request('/libfoo%2Bextras.spkg');
  assert.deepEqual(calls, [['get', packages[0]]]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.equal(response.headers.get('content-disposition'), 'attachment');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await response.text(), 'pkg');
});

test('HEAD returns matching package metadata without fetching the body', async () => {
  const { response, calls } = await request('/coreutils.tar.xz', 'HEAD');
  const { response: get } = await request('/coreutils.tar.xz');
  assert.deepEqual(calls, [['head', packages[1]]]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-length'), '3');
  assert.equal(response.headers.get('etag'), '"abc"');
  assert.equal(response.body, null);
  assert.deepEqual([...response.headers], [...get.headers]);
});

test('ordinary UTF-8 package names still resolve', async () => {
  const { response, calls } = await request('/' + encodeURIComponent(packages[2]));
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [['get', packages[2]]]);
});

test('a missing package has matching GET and HEAD status and headers', async () => {
  const { response: get } = await request('/missing.spkg');
  const { response: head } = await request('/missing.spkg', 'HEAD');
  assert.equal(get.status, 404);
  assert.equal(head.status, 404);
  assert.deepEqual([...get.headers], [...head.headers]);
  assert.equal(head.body, null);
});

test('index discloses a truncated listing', async () => {
  const { response } = await request('/', 'GET', true);
  assert.match(await response.text(), /listing incomplete/);
});

test('flat indexes and scoped RC4 and SSINCL artifacts resolve exactly', async () => {
  for (const key of channelObjects) {
    const { response, calls } = await request('/' + key);
    assert.equal(response.status, 200, key);
    assert.deepEqual(calls, [['get', key]]);
  }
});

test('channel routes do not open unrelated bucket paths', async () => {
  for (const path of ['/spk/rc4/notes.txt', '/spk/ssincl/keys/boot0.secret', '/spk/ssincl/pkgs/other.spkg']) {
    const { response, calls } = await request(path);
    assert.equal(response.status, 404, path);
    assert.deepEqual(calls, []);
  }
});

test('the browser index exposes channel folders and nested stage0 folders', async () => {
  for (const [url, links] of [
    ['/', ['/spk/']], ['/spk/', ['/spk/rc4/', '/spk/ssincl/']],
    ['/spk/rc4/', ['/spk/rc4/coreutils.spkg']],
    ['/spk/ssincl/', ['/spk/ssincl/pkgs/', '/spk/ssincl/index.txt']],
    ['/spk/ssincl/pkgs/', ['/spk/ssincl/pkgs/xz/']],
  ]) {
    const { response } = await request(url);
    assert.equal(response.status, 200, url);
    const html = await response.text();
    for (const link of links) assert.ok(html.includes(`href="${link}"`), link);
  }
});

test('the old flat download finds the relocated object', async () => {
  const { response, calls } = await request('/coreutils.spkg');
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [['get', 'coreutils.spkg'], ['get', 'spk/rc4/coreutils.spkg']]);
});

test('irrelevant requests do not reach R2', async () => {
  const unsupported = await request('/coreutils.tar.xz', 'POST');
  assert.equal(unsupported.response.status, 405);
  assert.equal(unsupported.response.headers.get('allow'), 'GET, HEAD');
  assert.deepEqual(unsupported.calls, []);
  const wrongType = await request('/inventory.json');
  assert.equal(wrongType.response.status, 404);
  assert.deepEqual(wrongType.calls, []);
  const indexHead = await request('/', 'HEAD');
  assert.equal(indexHead.response.status, 200);
  assert.equal(indexHead.response.body, null);
  assert.deepEqual(indexHead.calls, []);
});
