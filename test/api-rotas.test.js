const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
require('./helpers');
const { createApp } = require('../src/app');
const { catalog } = require('../src/services/apiAccess');
const { render, OUT } = require('../src/scripts/apiDocs');
const { can } = require('../src/permissions');

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('toda funcionalidade sai com API', () => {
  const app = createApp();

  it('toda rota se encaixa numa regra de acesso', () => {
    const loose = catalog(app).filter((r) => r.kind === 'sem-regra').map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(loose, [], 'Rota nova: use requirePerm, ou classifique em services/apiAccess.js (docs/api.md, "Rota nova")');
  });

  it('rota com permissão nunca fica fora da referência', () => {
    assert.deepEqual(catalog(app).filter((r) => r.kind === 'publica' && r.route.stack.some((l) => l.handle.perm)), []);
  });

  it('a referência está em dia', () => {
    assert.ok(fs.readFileSync(OUT, 'utf8') === render(app), 'docs/api-referencia.md desatualizada: rode npm run docs:api');
  });

  // Passar o "trabalha como" em texto ignora a função ajustada e o que foi desmarcado na chave.
  it('permissão se pergunta à pessoa, nunca ao texto do perfil', () => {
    const bad = files(path.join(__dirname, '../src')).filter((f) => /\.(js|ejs)$/.test(f)).flatMap((f) => fs.readFileSync(f, 'utf8').split('\n')
      .map((line, i) => (/\b(?!canManageUser)can\w*\([^()]*\b(user|author|currentUser)\.role\b/.test(line) ? `${path.relative(process.cwd(), f)}:${i + 1}` : null)).filter(Boolean));
    assert.deepEqual(bad, []);
  });

  it('chave tira só o que foi desmarcado; permissão nova entra sozinha', () => {
    const key = { role: 'superadmin', keyDenied: new Set(['guests.read']) };
    assert.equal(can(key, 'guests.read'), false);
    assert.equal(can(key, 'sponsors.read'), true);
  });
});
