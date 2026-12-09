#!/usr/bin/env node
/**
 * Local direct uploader for `dist/` (and optional Worker bundle staging) to Cloudflare R2
 * via https://book.558848.xyz/api/admin/web-asset using an independent X-Deploy-Token.
 *
 * Zero Base64 in LLM/MCP, zero dependency on admin password!
 * Usage:
 *   node scripts/deploy-web.mjs
 *   node scripts/deploy-web.mjs --stage-worker .worker-dist/index.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

const fileEnv = loadEnvFile(path.join(rootDir, '.deploy.env'));
const deployUrl = (process.env.DEPLOY_URL || fileEnv.DEPLOY_URL || 'https://book.558848.xyz').replace(
  /\/+$/,
  ''
);
const deployToken = (process.env.DEPLOY_TOKEN || fileEnv.DEPLOY_TOKEN || '').trim();
const deployJwt = (process.env.DEPLOY_JWT || '').trim();

if (!deployToken && !deployJwt) {
  console.error('ERROR: Missing DEPLOY_TOKEN in .deploy.env (or DEPLOY_TOKEN / DEPLOY_JWT env var).');
  process.exit(1);
}

function getContentType(filePath) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html')) return 'text/html; charset=utf-8';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'application/javascript; charset=utf-8';
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8';
  if (lower.endsWith('.svg')) return 'image/svg+xml; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.woff2')) return 'font/woff2';
  return 'application/octet-stream';
}

function walkFiles(dir, base = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, base));
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      results.push({ full, rel });
    }
  }
  return results;
}

async function uploadFile(remoteRelPath, localFilePath) {
  const buf = fs.readFileSync(localFilePath);
  const headers = {
    'Content-Type': getContentType(localFilePath),
  };
  if (deployJwt) {
    headers['Authorization'] = `Bearer ${deployJwt}`;
  } else {
    headers['X-Deploy-Token'] = deployToken;
  }
  const url = `${deployUrl}/api/admin/web-asset?path=${encodeURIComponent(remoteRelPath)}`;
  const resp = await fetch(url, { method: 'PUT', headers, body: buf });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Upload failed for ${remoteRelPath} (${resp.status}): ${text.slice(0, 200)}`);
  }
  const json = await resp.json();
  console.log(`  OK  ${remoteRelPath} (${buf.length} bytes) -> ${json.key || 'uploaded'}`);
}

async function main() {
  const args = process.argv.slice(2);
  const stageIdx = args.indexOf('--stage-worker');
  const stageWorkerPath = stageIdx !== -1 ? args[stageIdx + 1] : null;
  const skipWeb = args.includes('--only-worker');

  if (stageWorkerPath) {
    const resolved = path.resolve(rootDir, stageWorkerPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Worker bundle not found: ${resolved}`);
    }
    console.log(`Staging Worker bundle -> ${deployUrl}`);
    await uploadFile('_deploy/worker.mjs', resolved);
  }

  if (!skipWeb) {
    const distDir = path.join(rootDir, 'dist');
    if (!fs.existsSync(distDir)) {
      throw new Error(`dist/ not found at ${distDir}. Run npm run build first.`);
    }
    const files = walkFiles(distDir);
    // Upload non-HTML assets first, then index.html last so clients never see stale HTML references
    const nonHtml = files.filter((f) => f.rel !== 'index.html');
    const html = files.filter((f) => f.rel === 'index.html');

    console.log(`Uploading ${files.length} files from dist/ -> ${deployUrl}`);
    for (const f of [...nonHtml, ...html]) {
      await uploadFile(f.rel, f.full);
    }
  }

  console.log('Done!');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
