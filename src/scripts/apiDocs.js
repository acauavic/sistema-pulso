#!/usr/bin/env node
// Gera docs/api-referencia.md a partir das rotas do próprio app. Rodar depois de criar ou mudar rota: npm run docs:api
// (test/api-rotas.test.js recusa a referência desatualizada).
const fs = require('fs');
const path = require('path');
const { catalog } = require('../services/apiAccess');
const { PERM_LABELS } = require('../permissions');

const OUT = path.join(__dirname, '../../docs/api-referencia.md');

// Comentário escrito logo acima da rota no arquivo dela: vira a descrição.
function comments() {
  const found = {};
  const dir = path.join(__dirname, '../routes');
  for (const file of fs.readdirSync(dir).sort()) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const m of src.matchAll(/((?:^[ \t]*\/\/.*\n)+)[ \t]*(?:router|r)\.(get|post|put)\(\s*'([^']+)'/gm)) {
      const text = m[1].replace(/^[ \t]*\/\/[ \t]?/gm, '').replace(/-{3,}/g, '').replace(/\s+/g, ' ').trim();
      if (text) found[`${m[2].toUpperCase()} ${m[3]}`] ??= text;
    }
  }
  return found;
}

// Campos que o código da rota lê. "*" = o formulário inteiro vai para um serviço.
function fields(route) {
  const code = route.stack.map((l) => String(l.handle.inner || l.handle)).join('\n');
  const pick = (kind) => [...new Set([...code.matchAll(new RegExp(`req\\.${kind}(?:\\.(\\w+)|\\[['"](\\w+))`, 'g'))].map((m) => m[1] || m[2]))].filter((f) => f !== '_csrf');
  const body = pick('body');
  if (/req\.body\b(?![.[])/.test(code)) body.push('*');
  return { query: pick('query'), body, more: /\b(?:R\.)?can[A-Z]?\w*\(/.test(code) };
}

function render(app) {
  const desc = comments();
  const groups = {};
  for (const r of catalog(app).filter((x) => x.kind !== 'publica')) (groups[r.path.split('/')[1] || 'inicio'] ||= []).push(r);
  const code = (list) => list.map((f) => (f === '*' ? 'formulário inteiro (ver a tela com --html)' : `\`${f}\``)).join(', ');
  const who = (r) => (r.perm ? `\`${r.perm}\` (${PERM_LABELS[r.perm] || r.perm})` : r.kind === 'codigo' ? 'conferida dentro da rota' : 'pessoal: só chave sem permissão desmarcada');
  const lines = ['# Referência da API', '', 'Gerada de `src/routes` por `npm run docs:api`. Não edite à mão. Como autenticar, responder e criar rota nova: [api.md](api.md).', ''];
  for (const name of Object.keys(groups).sort()) {
    lines.push(`## ${name}`, '');
    for (const r of groups[name].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
      const { query, body, more } = fields(r.route);
      lines.push(`### ${r.method} ${r.path}`, '', `- Permissão: ${who(r)}${r.perm && more ? ', e a rota confere mais por dentro' : ''}`);
      const about = desc[`${r.method} ${r.path}`];
      if (about) lines.push(`- ${about}`);
      if (query.length) lines.push(`- Parâmetros na URL: ${code(query)}`);
      if (body.length) lines.push(`- Campos do envio: ${code(body)}`);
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
