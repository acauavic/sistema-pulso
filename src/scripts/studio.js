#!/usr/bin/env node
// Cliente da API do painel (guia: docs/api.md). Lê HSS_API_URL e HSS_API_KEY do ambiente ou de .env.api.local.
//   npm run studio -- GET /convidados
//   npm run studio -- POST /convidados name="Ana" email=ana@x.com
//   opções: --project <sigla|id>  --html  --json '{...}'  --file <arquivo> (corpo cru)  --out <arquivo>
//   npm run studio -- upload /…/iniciar <arquivo> [campo=valor…]
//   npm run studio -- routes [trecho]
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env.api.local'), quiet: true });

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', zip: 'application/zip', webm: 'audio/webm', ogg: 'audio/ogg', wav: 'audio/wav', html: 'text/html', mov: 'video/quicktime', csv: 'text/csv' };

function request({ method, url, headers, body }) {
  const { HSS_API_KEY: key, HSS_API_URL: base = 'http://localhost:3100' } = process.env;
  if (!key) throw new Error('Falta HSS_API_KEY: crie em Gestão > Sistema > Chaves de API e cole em .env.api.local.');
  // o caminho é sempre no painel: "//outro.site" não pode levar a chave para fora; fora desta máquina, só https
  const target = new URL(url, base);
  if (target.origin !== new URL(base).origin) throw new Error('Use um caminho do painel.');
  if (target.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(target.hostname)) throw new Error('HSS_API_URL precisa ser https.');
  return fetch(target, { method, headers: { ...headers, authorization: `Bearer ${key}` }, body, redirect: 'manual' });
}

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
    headers['x-filename'] = encodeURIComponent(path.basename(opts.file)); // anexos: nome e tipo aceito
  } else if (opts.json) {
    body = opts.json;
    headers['content-type'] = 'application/json';
  } else if (fields.length || method !== 'GET') {
    const form = new URLSearchParams(fields.map((f) => {
      const at = f.indexOf('=');
      if (at < 1) throw new Error(`Campo sem "=": ${f}`);
      return [f.slice(0, at), f.slice(at + 1)];
    }));
    if (method === 'GET') url += `${url.includes('?') ? '&' : '?'}${form}`; else body = form;
  }
  return { method, url, headers, body, out: opts.out, filter };
}

// Envio em partes (vídeo, material, corte): abre em …/iniciar, manda cada parte e conclui. Os campos vão no iniciar.
async function upload([start, file, ...rest], send) {
  if (!/\/iniciar$/.test(start || '') || !file) throw new Error('Uso: studio upload /…/iniciar <arquivo> [campo=valor…]');
  const { size } = fs.statSync(file);
  const type = TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
  const opened = await send(build(['POST', start, `nome=${path.basename(file)}`, `tamanho=${size}`, `tipo=${type}`, ...rest]));
  if (!opened.ok) throw new Error(opened.error || 'O envio não abriu.');
  const root = start.replace(/\/iniciar$/, '');
  const base = `${root}/${opened.id}`;
  const fd = fs.openSync(file, 'r');
  try {
    for (let n = 1; n <= opened.totalParts; n += 1) {
      const buf = Buffer.alloc(Math.min(opened.partSize, size - opened.partSize * (n - 1)));
      fs.readSync(fd, buf, 0, buf.length, opened.partSize * (n - 1));
      const req = build(['PUT', `${base}/parte/${n}`]);
      const part = await send({ ...req, headers: { ...req.headers, 'content-type': 'application/octet-stream' }, body: buf });
      if (!part.ok) throw new Error(part.error || `A parte ${n} falhou.`);
      console.error(`parte ${n}/${opened.totalParts}`);
    }
  } finally { fs.closeSync(fd); }
  return send(build(['POST', `${base}/concluir`]));
}

async function main(argv) {
  if (argv[0] === 'upload') {
    const done = await upload(argv.slice(1), async (r) => (await request(r)).json());
    console.log(JSON.stringify(done));
    if (!done.ok) process.exitCode = 1;
    return;
  }
  const built = build(argv);
  const { method, url, headers, body, out, filter } = built;
  let res = await request({ method, url, headers, body });
  if (out) {
    // download de arquivo do armazenamento: a resposta traz o endereço assinado; busca direto, sem a chave
    if (res.ok && /json/.test(res.headers.get('content-type') || '')) {
      const { location } = await res.clone().json();
      if (/^https?:\/\//.test(location || '')) res = await fetch(location);
    }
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
