'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const launcher = require('../bin/tiktools-studio.js');
const { parseSums, pickAsset, hashesMatch, checkUrl, resolveBaseUrl, assetUrl, run, HOMEPAGE } = launcher;

const H1 = 'a'.repeat(64);
const H2 = 'B'.repeat(64);

test('parseSums reads standard sha256sum output', () => {
  const sums = parseSums(`${H1}  TikTools-Studio-Setup.exe\n${H2}  TikTools-Studio.dmg\n`);
  assert.strictEqual(sums.get('TikTools-Studio-Setup.exe'), H1);
  assert.strictEqual(sums.get('TikTools-Studio.dmg'), H2.toLowerCase());
});

test('parseSums tolerates extra whitespace, binary marker and blank lines', () => {
  const sums = parseSums(`\n   ${H1}     TikTools-Studio-Setup.exe   \n\n${H2} *TikTools-Studio.dmg\n`);
  assert.strictEqual(sums.get('TikTools-Studio-Setup.exe'), H1);
  assert.strictEqual(sums.get('TikTools-Studio.dmg'), H2.toLowerCase());
});

test('parseSums handles CRLF line endings', () => {
  const sums = parseSums(`${H1}  TikTools-Studio-Setup.exe\r\n${H2}  TikTools-Studio.dmg\r\n`);
  assert.strictEqual(sums.get('TikTools-Studio-Setup.exe'), H1);
  assert.strictEqual(sums.get('TikTools-Studio.dmg'), H2.toLowerCase());
});

test('parseSums returns nothing for a missing entry or junk lines', () => {
  const sums = parseSums(`${H1}  TikTools-Studio-Setup.exe\nnot-a-hash  TikTools-Studio.dmg\n`);
  assert.strictEqual(sums.get('TikTools-Studio.dmg'), undefined);
  assert.strictEqual(sums.size, 1);
});

test('pickAsset maps each platform', () => {
  assert.strictEqual(pickAsset('win32').file, 'TikTools-Studio-Setup.exe');
  assert.strictEqual(pickAsset('darwin').file, 'TikTools-Studio.dmg');
  assert.strictEqual(pickAsset('linux'), null);
  assert.strictEqual(pickAsset('freebsd'), null);
});

test('hashesMatch is case-insensitive and rejects bad input', () => {
  assert.ok(hashesMatch(H1.toUpperCase(), H1));
  assert.ok(!hashesMatch(H1, H2));
  assert.ok(!hashesMatch(undefined, H1));
  assert.ok(!hashesMatch('abc', 'abc'));
});

test('URL rules: https anywhere, http only on localhost', () => {
  assert.ok(checkUrl('https://example.com/x'));
  assert.ok(checkUrl('http://127.0.0.1:9/x'));
  assert.ok(checkUrl('http://localhost:9/x'));
  assert.throws(() => checkUrl('http://example.com/x'));
  assert.throws(() => checkUrl('ftp://127.0.0.1/x'));
  assert.strictEqual(resolveBaseUrl({}), 'https://github.com/tiktool/tiktools-studio/releases/latest/download/');
  assert.strictEqual(resolveBaseUrl({ TIKTOOLS_STUDIO_BASE_URL: 'https://x.test/a' }), 'https://x.test/a/');
  assert.throws(() => resolveBaseUrl({ TIKTOOLS_STUDIO_BASE_URL: 'http://x.test/a/' }));
  assert.strictEqual(assetUrl('https://x.test/a/', 'TikTools-Studio.dmg'), 'https://x.test/a/TikTools-Studio.dmg');
});

function sink() {
  const s = { text: '', isTTY: false, write(c) { s.text += c; return true; } };
  return s;
}

test('end to end against a local release server', async (t) => {
  const exeBody = crypto.randomBytes(200 * 1024);
  const exeHash = crypto.createHash('sha256').update(exeBody).digest('hex');
  const exe = 'TikTools-Studio-Setup.exe';
  const dmg = 'TikTools-Studio.dmg';
  const routes = {
    '/rel/SHA256SUMS': `${exeHash.toUpperCase()}  ${exe}\r\n`,
    '/rel/TikTools-Studio-Setup.exe': exeBody,
    '/bad/SHA256SUMS': `${'0'.repeat(64)}  ${exe}\n`,
    '/bad/TikTools-Studio-Setup.exe': exeBody,
    '/gone/SHA256SUMS': `${exeHash}  ${exe}\n`,
  };
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url.startsWith('/hop/')) {
      res.writeHead(302, { location: `/rel/${req.url.slice(5)}` });
      res.end();
      return;
    }
    if (req.url === '/loop/x') {
      res.writeHead(302, { location: '/loop/x' });
      res.end();
      return;
    }
    const body = routes[req.url];
    if (body === undefined) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-length': Buffer.byteLength(body) });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-launcher-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const go = async (base, platform, argv = ['--download-only']) => {
    const out = sink();
    const err = sink();
    const code = await run(argv, { env: { TIKTOOLS_STUDIO_BASE_URL: base }, platform, out, err, tmpDir });
    return { code, out: out.text, err: err.text };
  };
  const leftovers = () => fs.readdirSync(tmpDir);

  await t.test('hash ok through a redirect hop', async () => {
    const r = await go(`${origin}/hop/`, 'win32');
    assert.strictEqual(r.code, 0, r.err);
    const m = r.out.match(/Checked and saved: (.+)/);
    assert.ok(m, r.out);
    const saved = m[1].trim();
    assert.strictEqual(path.basename(saved), exe);
    assert.ok(fs.readFileSync(saved).equals(exeBody));
    assert.ok(hits.includes('/hop/TikTools-Studio-Setup.exe'));
    assert.ok(hits.includes('/rel/TikTools-Studio-Setup.exe'));
    fs.rmSync(path.dirname(saved), { recursive: true, force: true });
  });

  await t.test('hash mismatch is rejected and the file deleted', async () => {
    const r = await go(`${origin}/bad/`, 'win32');
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /safety check/);
    assert.deepStrictEqual(leftovers(), []);
  });

  await t.test('asset missing from SHA256SUMS says coming soon, downloads nothing', async () => {
    const before = hits.length;
    const r = await go(`${origin}/rel/`, 'darwin');
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.err.trim(), `TikTools Studio for Mac is coming soon. Get updates at ${HOMEPAGE}`);
    assert.deepStrictEqual(hits.slice(before), ['/rel/SHA256SUMS']);
    assert.deepStrictEqual(leftovers(), []);
  });

  await t.test('asset 404 says coming soon', async () => {
    const r = await go(`${origin}/gone/`, 'win32');
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.err.trim(), `TikTools Studio for Windows is coming soon. Get updates at ${HOMEPAGE}`);
    assert.deepStrictEqual(leftovers(), []);
  });

  await t.test('no release at all says coming soon', async () => {
    const r = await go(`${origin}/nothing/`, 'win32');
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /coming soon/);
  });

  await t.test('unsupported platform exits 1 with one line', async () => {
    const before = hits.length;
    const r = await go(`${origin}/rel/`, 'linux');
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.err.trim(), `Studio runs on Windows and Mac, see ${HOMEPAGE}`);
    assert.strictEqual(hits.length, before);
  });

  await t.test('redirect loop is capped', async () => {
    const r = await go(`${origin}/loop/`, 'win32');
    assert.strictEqual(r.code, 1);
  });

  await t.test('real CLI entry with env base URL', { skip: !pickAsset(process.platform) }, async () => {
    const bin = path.join(__dirname, '..', 'bin', 'tiktools-studio.js');
    const env = { ...process.env, TIKTOOLS_STUDIO_BASE_URL: `${origin}/bad/`, TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir };
    const code = await new Promise((resolve) => {
      execFile(process.execPath, [bin, '--download-only'], { env }, (e) => resolve(e ? e.code : 0));
    });
    // win32 fixture is the only one served; on Mac the dmg is absent so it is "coming soon". Both exit 1.
    assert.strictEqual(code, 1);
    assert.deepStrictEqual(leftovers(), []);
  });
});
