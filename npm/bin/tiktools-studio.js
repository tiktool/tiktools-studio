#!/usr/bin/env node
'use strict';

const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const VERSION = require('../package.json').version;
const HOMEPAGE = 'https://tiktool.github.io/tiktools-studio/';
const DEFAULT_BASE_URL = 'https://github.com/tiktool/tiktools-studio/releases/latest/download/';
const SUMS_FILE = 'SHA256SUMS';
const MAX_REDIRECTS = 5;
const MAX_SUMS_BYTES = 64 * 1024;
const IDLE_TIMEOUT_MS = 60 * 1000;

const ASSETS = {
  win32: { file: 'TikTools-Studio-Setup.exe', label: 'Windows' },
  darwin: { file: 'TikTools-Studio.dmg', label: 'Mac' },
};

const HELP = `TikTools Studio - AI, Lights, Videos, Powers, FX for TikTok Live

Usage: npx tiktools-studio [options]

Downloads the latest TikTools Studio installer for this computer,
checks it against the published SHA256SUMS, then opens it.

Options:
  --download-only  Download and check the installer, print its path, do not open it
  --help           Show this help
  --version        Show the launcher version

More: ${HOMEPAGE}`;

class NotFoundError extends Error {
  constructor(url) {
    super(`Not found: ${url}`);
    this.code = 'NOT_FOUND';
  }
}

function pickAsset(platform) {
  return ASSETS[platform] || null;
}

function parseSums(text) {
  const sums = new Map();
  for (const raw of String(text).split(/\r?\n/)) {
    const m = raw.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (m) sums.set(m[2].trim(), m[1].toLowerCase());
  }
  return sums;
}

function hashesMatch(expected, actual) {
  return typeof expected === 'string' && typeof actual === 'string' &&
    /^[0-9a-f]{64}$/i.test(expected) && expected.toLowerCase() === actual.toLowerCase();
}

function isLocalHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

// https everywhere; plain http is only accepted for a local test server.
function checkUrl(value) {
  const u = new URL(value);
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && isLocalHost(u.hostname)) return u;
  throw new Error(`Refusing non-https URL: ${u.origin}`);
}

function resolveBaseUrl(env) {
  const base = (env && env.TIKTOOLS_STUDIO_BASE_URL) || DEFAULT_BASE_URL;
  const u = checkUrl(base);
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.toString();
}

function assetUrl(base, file) {
  return new URL(encodeURIComponent(file), base).toString();
}

function request(url, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = checkUrl(url);
    } catch (e) {
      reject(e);
      return;
    }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { headers: { 'user-agent': `tiktools-studio/${VERSION}` } }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Too many redirects'));
          return;
        }
        const next = new URL(res.headers.location, u).toString();
        request(next, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (status === 404) {
        res.resume();
        reject(new NotFoundError(u.toString()));
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(`Download failed with HTTP ${status}`));
        return;
      }
      resolve(res);
    });
    req.setTimeout(IDLE_TIMEOUT_MS, () => req.destroy(new Error('Download timed out')));
    req.on('error', reject);
  });
}

async function fetchText(url, maxBytes) {
  const res = await request(url);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    res.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        res.destroy(new Error('Checksum file is too large'));
        return;
      }
      chunks.push(c);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

async function downloadTo(url, dest, onProgress) {
  const res = await request(url);
  const total = Number(res.headers['content-length']) || 0;
  const hash = crypto.createHash('sha256');
  const file = fs.createWriteStream(dest);
  let done = 0;
  return new Promise((resolve, reject) => {
    const fail = (err) => {
      res.destroy();
      file.destroy();
      reject(err);
    };
    res.on('data', (c) => {
      done += c.length;
      hash.update(c);
      if (onProgress) onProgress(done, total);
    });
    res.on('error', fail);
    file.on('error', fail);
    res.on('aborted', () => fail(new Error('Download was interrupted')));
    file.on('finish', () => {
      if (total && done !== total) {
        reject(new Error('Download was incomplete'));
        return;
      }
      resolve(hash.digest('hex'));
    });
    res.pipe(file);
  });
}

function removeQuietly(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch (_) {
    // best effort cleanup of our own temp folder
  }
}

function comingSoon(asset) {
  return `TikTools Studio for ${asset.label} is coming soon. Get updates at ${HOMEPAGE}`;
}

function launch(platform, file) {
  if (platform === 'win32') {
    spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('open', [file], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function run(argv, opts = {}) {
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const out = opts.out || process.stdout;
  const err = opts.err || process.stderr;
  const tmpRoot = opts.tmpDir || os.tmpdir();
  const say = (s) => out.write(`${s}\n`);
  const fail = (s) => err.write(`${s}\n`);

  if (argv.includes('--help') || argv.includes('-h')) {
    say(HELP);
    return 0;
  }
  if (argv.includes('--version') || argv.includes('-v')) {
    say(VERSION);
    return 0;
  }
  const unknown = argv.filter((a) => a !== '--download-only');
  if (unknown.length) {
    fail(`Unknown option: ${unknown[0]}. Try --help`);
    return 1;
  }
  const downloadOnly = argv.includes('--download-only');

  const asset = pickAsset(platform);
  if (!asset) {
    fail(`Studio runs on Windows and Mac, see ${HOMEPAGE}`);
    return 1;
  }

  let base;
  try {
    base = resolveBaseUrl(env);
  } catch (e) {
    fail(e.message);
    return 1;
  }

  let expected;
  try {
    const sums = parseSums(await fetchText(assetUrl(base, SUMS_FILE), MAX_SUMS_BYTES));
    expected = sums.get(asset.file);
  } catch (e) {
    if (e.code === 'NOT_FOUND') {
      fail(comingSoon(asset));
      return 1;
    }
    fail(`Could not reach the download server: ${e.message}`);
    return 1;
  }
  if (!expected) {
    fail(comingSoon(asset));
    return 1;
  }

  const dir = fs.mkdtempSync(path.join(tmpRoot, 'tiktools-studio-'));
  const dest = path.join(dir, asset.file);
  const tty = Boolean(err.isTTY);
  let lastPct = -1;
  const progress = (done, total) => {
    if (!tty) return;
    if (total) {
      const pct = Math.floor((done / total) * 100);
      if (pct === lastPct) return;
      lastPct = pct;
      err.write(`\rDownloading TikTools Studio... ${pct}%`);
    } else {
      err.write(`\rDownloading TikTools Studio... ${(done / 1048576).toFixed(1)} MB`);
    }
  };

  say(`Downloading TikTools Studio for ${asset.label}...`);
  let actual;
  try {
    actual = await downloadTo(assetUrl(base, asset.file), dest, progress);
    if (tty) err.write('\n');
  } catch (e) {
    if (tty) err.write('\n');
    removeQuietly(dir);
    if (e.code === 'NOT_FOUND') {
      fail(comingSoon(asset));
      return 1;
    }
    fail(`Download failed: ${e.message}`);
    return 1;
  }

  if (!hashesMatch(expected, actual)) {
    removeQuietly(dir);
    fail('The download did not pass its safety check and was deleted. Please try again.');
    return 1;
  }

  if (downloadOnly) {
    say(`Checked and saved: ${dest}`);
    return 0;
  }

  try {
    launch(platform, dest);
  } catch (e) {
    fail(`Could not open the installer: ${e.message}`);
    fail(`It is saved here: ${dest}`);
    return 1;
  }
  say(`Saved to ${dest}`);
  say(platform === 'win32'
    ? 'The installer is opening now. Follow its steps to finish.'
    : 'The disk image is opening now. Drag TikTools Studio into Applications.');
  return 0;
}

module.exports = {
  HOMEPAGE,
  DEFAULT_BASE_URL,
  ASSETS,
  pickAsset,
  parseSums,
  hashesMatch,
  checkUrl,
  resolveBaseUrl,
  assetUrl,
  run,
};

if (require.main === module) {
  run(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => {
      process.stderr.write(`Something went wrong: ${e.message}\n`);
      process.exitCode = 1;
    },
  );
}
