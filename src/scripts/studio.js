#!/usr/bin/env node
// Cliente da API do painel (guia: docs/api.md). Lê HSS_API_URL e HSS_API_KEY do ambiente ou de .env.api.local.
//   npm run studio -- GET /convidados
//   npm run studio -- POST /convidados name="Ana" email=ana@x.com
//   opções: --project <sigla|id>  --html  --json '{...}'  --file <arquivo> (corpo cru)  --out <arquivo>
//   npm run studio -- routes [trecho]
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env.api.local'), quiet: true });

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', zip: 'application/zip' };

function build(argv) {
  const opts = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const flag = /^--(project|json|file|out)$/.exec(argv[i]);
    if (flag) opts[flag[1]] = argv[++i];
    else if (argv[i] === '--html') opts.html = true;
    else rest.push(argv[i]);
  }
  let [method = '', url = '', ...fields] = rest;
  let filter = null;
  if (method === 'routes') { filter = url; method = 'GET'; url = '/api/studio/rotas'; }
  method = method.toUpperCase();
  if (!url.startsWith('/')) throw new Error('Uso: studio <GET|POST|PUT|DELETE> /caminho [campo=valor…]');
  const headers = { accept: opts.html ? 'text/html' : 'application/json' };
  if (opts.project) headers['x-project'] = opts.project;
  let body;
  if (opts.file) {
    body = fs.readFileSync(opts.file);
    headers['content-type'] = TYPES[path.extname(opts.file).slice(1).toLowerCase()] || 'application/octet-stream';
  } else if (opts.json) {
    body = opts.json;
    headers['content-type'] = 'application/json';
  } else if (method !== 'GET') {
    body = new URLSearchParams(fields.map((f) => {
      const at = f.indexOf('=');
      if (at < 1) throw new Error(`Campo sem "=": ${f}`);
      return [f.slice(0, at), f.slice(at + 1)];
    }));
  }
  return { method, url, headers, body, out: opts.out, filter };
}

async function main(argv) {
  const { method, url, headers, body, out, filter } = build(argv);
  const { HSS_API_KEY: key, HSS_API_URL: base = 'http://localhost:3100' } = process.env;
  if (!key) throw new Error('Falta HSS_API_KEY (npm run api-key -- new).');
  // o caminho é sempre no painel: "//outro.site" não pode levar a chave para fora
  const target = new URL(url, base);
  if (target.origin !== new URL(base).origin) throw new Error('Use um caminho do painel.');
  const res = await fetch(target, { method, headers: { ...headers, authorization: `Bearer ${key}` }, body, redirect: 'manual' });
  if (out) {
    fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
    console.log(`${res.status} salvo em ${out}`);
  } else {
    let text = await res.text();
    if (filter !== null && res.ok) text = JSON.parse(text).routes.filter((r) => r.includes(filter)).join('\n');
    console.log(res.ok ? text : `HTTP ${res.status}\n${text}`);
  }
  if (!res.ok) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exitCode = 1; });
module.exports = { build };
