const test = require('node:test');
const assert = require('node:assert');
const { pending } = require('../src/services/episodePending');

test('pendência do cartão: diz o que falta em cada etapa', () => {
  assert.deepStrictEqual(pending({ status: 'pre_producao' }), { text: 'falta o roteiro', tone: 'warn' });
  assert.strictEqual(pending({ status: 'pre_producao', roteiro_state: 'aprovada' }).text, 'roteiro aprovado · falta gravar');
  assert.strictEqual(pending({ status: 'gravado', raw_files: 0 }).text, 'falta subir o material bruto');
  assert.strictEqual(pending({ status: 'gravado', raw_files: 2 }).text, 'falta liberar para edição');
  assert.deepStrictEqual(pending({ status: 'disponivel_edicao' }), { text: 'esperando editor', tone: 'warn' });
  assert.deepStrictEqual(pending({ status: 'disponivel_edicao', editor_name: 'Adriel Souza' }), { text: 'na fila de Adriel', tone: '' });
  assert.deepStrictEqual(pending({ status: 'em_edicao', editor_name: 'Adriel Souza', open_comments: 3 }), { text: '3 ajustes em aberto · Adriel', tone: 'bad' });
  assert.strictEqual(pending({ status: 'em_edicao', editor_name: 'Adriel', open_comments: 1 }).text, '1 ajuste em aberto · Adriel');
  assert.strictEqual(pending({ status: 'em_edicao', editor_name: 'Adriel' }).text, 'com Adriel');
  assert.strictEqual(pending({ status: 'em_revisao' }).text, 'esperando revisão');
  assert.strictEqual(pending({ status: 'em_finalizacao', has_texts: false }).text, 'faltam os textos');
  assert.strictEqual(pending({ status: 'em_finalizacao', has_texts: true, covers: 3, covers_ok: 0 }).text, 'falta aprovar a capa');
  assert.strictEqual(pending({ status: 'em_finalizacao', has_texts: true, covers: 3, covers_ok: 1 }).text, 'falta marcar como pronto');
  assert.strictEqual(pending({ status: 'pronto_publicar', aired_on: null }).text, 'sem data de veiculação');
  assert.strictEqual(pending({ status: 'pronto_publicar', aired_on: '2026-12-20' }).text, 'falta publicar');
  assert.strictEqual(pending({ status: 'publicado' }), null);
});
