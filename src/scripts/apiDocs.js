#!/usr/bin/env node
// Gera docs/api-referencia.md a partir das rotas do próprio app. Rodar depois de criar ou mudar rota: npm run docs:api
// (test/api-rotas.test.js recusa a referência desatualizada).
// Só lê as rotas: não abre banco, mas o app exige estas duas para carregar.
process.env.PODCAST_DATABASE_URL ||= 'postgresql://localhost:5432/sem_uso';
process.env.SESSION_SECRET ||= 'docs';
const fs = require('fs');
const path = require('path');
const { catalog } = require('../services/apiAccess');
const { PERM_LABELS } = require('../permissions');

const OUT = path.join(__dirname, '../../docs/api-referencia.md');

const read = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? read(path.join(dir, e.name))
  : [fs.readFileSync(path.join(dir, e.name), 'utf8')])).filter(Boolean);
const handlers = (route) => route.stack.filter((l) => !l.handle.perm).map((l) => String(l.handle.inner || l.handle));

// Comentário escrito logo acima da rota, achado pelo próprio código dela: vira a descrição.
function about(route, sources) {
  const code = handlers(route).pop();
  for (const src of code ? sources : []) {
    const at = src.indexOf(code);
    if (at < 0) continue;
    const before = src.slice(0, at);
    const start = [...before.matchAll(/^[ \t]*(?:router|r)\.(?:get|post|put)\(/gm)].pop();
    if (!start || at - start.index > 400) return '';
    const comment = /(?:^[ \t]*\/\/.*\n)+$/m.exec(before.slice(0, start.index));
    if (!comment || comment.index + comment[0].length !== start.index) return '';
    return comment[0].replace(/^[ \t]*\/\/[ \t]?/gm, '').replace(/-{3,}/g, '').replace(/\s+/g, ' ').trim();
  }
  return '';
}

// Formulários das telas: [{ action, names }]. Serve para nomear os campos quando a rota entrega o envio inteiro a um serviço.
const forms = (views) => views.flatMap((v) => [...v.matchAll(/<form\b([\s\S]*?)<\/form>/g)].filter(([, f]) => /\bmethod="post"/i.test(f)).map(([, f]) => ({
  action: (/\baction="((?:<%[\s\S]*?%>|[^"])+)"/.exec(f)?.[1] || '').replace(/<%[\s\S]*?%>/g, '*').split(/[?#]/)[0],
  names: [...f.matchAll(/\bname="([\w-]+(?:<%[\s\S]*?%>)?)(?:\[\])?"/g)].map((m) => m[1].replace(/<%[\s\S]*?%>/, '<id>')),
}))).filter((f) => f.action);
function formFields(r, all) {
  if (r.method !== 'POST') return [];
  const re = new RegExp(`^${r.path.replace(/:\w+(\([^)]*\))?/g, '[^/]+')}$`);
  return [...new Set(all.filter((f) => re.test(f.action)).flatMap((f) => f.names))].filter((n) => n !== '_csrf');
}

// Campos que o código da rota lê. "*" = o envio inteiro vai para um serviço.
function fields(route) {
  const code = handlers(route).join('\n');
  const pick = (kind) => [...new Set([...code.matchAll(new RegExp(`req\\.${kind}(?:\\.(\\w+)|\\[['"](\\w+))`, 'g'))].map((m) => m[1] || m[2]))].filter((f) => f !== '_csrf');
  const body = pick('body');
  return { query: pick('query'), body, whole: /req\.body\b(?![.[])/.test(code), more: /\bcan(?:[A-Z]\w*)?\(/.test(code) };
}

function render(app) {
  const sources = read(path.join(__dirname, '../routes'));
  const screens = forms(read(path.join(__dirname, '../views')));
  const groups = {};
  for (const r of catalog(app).filter((x) => x.kind !== 'publica')) (groups[r.path.split('/')[1] || 'inicio'] ||= []).push(r);
  const code = (list) => list.map((f) => `\`${f}\``).join(', ');
  const who = (r) => (r.perm ? `\`${r.perm}\` (${PERM_LABELS[r.perm] || r.perm})` : r.kind !== 'pessoal' ? 'conferida dentro da rota' : 'pessoal: só chave sem permissão desmarcada');
  const lines = ['# Referência da API', '', 'Gerada de `src/routes` por `npm run docs:api`. Não edite à mão. Como autenticar, responder e criar rota nova: [api.md](api.md).', ''];
  for (const name of Object.keys(groups).sort()) {
    lines.push(`## ${name}`, '');
    for (const r of groups[name].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
      const { query, body, whole, more } = fields(r.route);
      lines.push(`### ${r.method} ${r.path}`, '', `- Permissão: ${who(r)}${r.perm && more ? ', e a rota confere mais por dentro' : ''}`);
      const text = about(r.route, sources);
      if (text) lines.push(`- ${text}`);
      if (query.length) lines.push(`- Parâmetros na URL: ${code(query)}`);
      const sent = [...new Set([...body, ...formFields(r, screens)])];
      if (sent.length) lines.push(`- Campos do envio: ${code(sent)}${whole ? ' (e outros que a tela mandar: confira com --html)' : ''}`);
      else if (whole) lines.push('- Campos do envio: ver o formulário na tela (--html) ou o arquivo em src/routes');
      lines.push('');
    }
  }
  return lines.join('\n');
}

module.exports = { OUT, render };

if (require.main === module) {
  const text = render(require('../app').createApp());
  fs.writeFileSync(OUT, text);
  console.log(`${path.relative(process.cwd(), OUT)}: ${(text.match(/^### /gm) || []).length} rotas`);
  process.exit(0);
}
