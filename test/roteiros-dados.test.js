// Roteiros: a migração cria o que o módulo usa (Shorts, aprovações, link pessoal, produção e falantes por projeto).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

const cols = async (table) => (await h.db.query(
  'SELECT column_name FROM information_schema.columns WHERE table_name = $1', [table])).rows.map((r) => r.column_name);

describe('roteiros: dados', () => {
  before(async () => { await h.resetDb(); });
  after(async () => { await h.db.close(); });

  it('migração cria tabelas e colunas do módulo', async () => {
    assert.ok((await cols('projects')).includes('speakers'));
    for (const c of ['title_options', 'thumb_briefs', 'keyword', 'pinned_comment', 'telao']) assert.ok((await cols('episode_metadata')).includes(c), c);
    for (const c of ['origem', 'trecho', 'titulo', 'descricao', 'state', 'session_id', 'session_position', 'clip_id']) assert.ok((await cols('roteiro_shorts')).includes(c), c);
    for (const c of ['answer', 'link_id', 'user_id', 'pauta_id', 'short_id']) assert.ok((await cols('roteiro_approvals')).includes(c), c);
    for (const c of ['role', 'token_hash', 'revoked_at', 'last_seen_at']) assert.ok((await cols('project_access_links')).includes(c), c);
    assert.ok((await cols('access_sessions')).includes('token_hash'));
    assert.ok((await cols('comments')).includes('external_link_id'));
    assert.ok((await cols('pauta_events')).includes('external_link_id'));
    assert.ok((await cols('pauta_versions')).includes('saved_by_link_id'));
  });

  it('pauta aceita descartada; Short recusa origem desconhecida; comentário aceita pauta e Short', async () => {
    const ep = (await h.db.query("INSERT INTO episodes (title, number, project_id, status, format) VALUES ('X', 1, 2, 'pre_producao', 'video') RETURNING id")).rows[0];
    const p = (await h.db.query("INSERT INTO pautas (project_id, episode_id, kind, state) VALUES (2, $1, 'roteiro', 'descartada') RETURNING id", [ep.id])).rows[0];
    assert.ok(p.id);
    await assert.rejects(h.db.query("INSERT INTO roteiro_shorts (project_id, episode_id, origem, trecho) VALUES (2, $1, 'outro', 't')", [ep.id]));
    await h.db.query("INSERT INTO comments (entity_type, entity_id, body) VALUES ('pauta', $1, 'oi'), ('roteiro_short', 1, 'oi')", [p.id]);
  });

  it('Projeto 100 vem com os falantes', async () => {
    const { rows: [pr] } = await h.db.query("SELECT speakers FROM projects WHERE slug = 'projeto-100'");
    assert.deepEqual(pr.speakers.map((s) => s.tag), ['BENTO', 'SANG', 'OS DOIS']);
  });
});
