// Importa roteiros em markdown para o módulo Roteiros de um projeto (vídeo, roteiro em revisão, produção, Shorts e a sessão).
// Uso: node src/scripts/importRoteiros.js --dir <pasta> --project projeto-100 [--session-date 2026-12-14] [--dry-run]
// Rodar de novo não duplica: vídeo é achado pelo número; roteiro e Shorts que já existem ficam como estão.
const fs = require('fs');
const path = require('path');
const db = require('../db/pool');
const richText = require('../services/richText');
const roteiros = require('../services/roteiros');
const { parseRoteiro } = require('../services/roteiroParse');

const COLEGA = '<h3>Para o colega (opcional)</h3>';
// "Quadro: Tem estudo? · Duração: cerca de 11 min · Abre o canal" → "Tem estudo? · 11 min · Abre o canal" (sem base e veredito).
const formatoDe = (meta) => String(meta || '').replace(/Quadro: /g, '').replace(/Duração: cerca de /g, '').split(' · ')
  .filter((x) => x && !/^(Base|Veredito):/.test(x)).join(' · ');

async function importDir({ dir, project, sessionDate = null, dryRun = false, log = () => {} }) {
  const { rows: [proj] } = await db.query('SELECT * FROM projects WHERE slug = $1', [project]);
  if (!proj) throw new Error(`Projeto não encontrado: ${project}`);
  const files = fs.readdirSync(dir).filter((f) => /^\d\d-.*\.md$/.test(f) && !f.startsWith('00')).sort();
  const parsed = files.map((f) => ({ file: f, ...parseRoteiro(fs.readFileSync(path.join(dir, f), 'utf8')) }));
  const report = { videos: 0, created: 0, pautas: 0, shorts: 0, session: null };
  if (dryRun) { parsed.forEach((p) => log(`${p.num} · ${p.nome}: ${p.shorts.length} Shorts, ${p.producao.titulos.length} títulos`)); return { ...report, videos: parsed.length, dryRun: true }; }
  let session = null;
  if (sessionDate) {
    session = (await db.query("SELECT * FROM recording_sessions WHERE project_id = $1 AND starts_at::date = $2::date AND status <> 'cancelada' LIMIT 1", [proj.id, sessionDate])).rows[0];
    if (!session) session = (await db.query("INSERT INTO recording_sessions (project_id, starts_at, planned_minutes, notes) VALUES ($1, ($2::date + time '09:00') AT TIME ZONE 'America/Sao_Paulo', 240, 'Importada dos roteiros') RETURNING *", [proj.id, sessionDate])).rows[0];
    report.session = session.id;
  }
  for (const [i, p] of parsed.entries()) {
    const number = parseInt(p.num, 10);
    let ep = (await db.query('SELECT * FROM episodes WHERE project_id = $1 AND number = $2', [proj.id, number])).rows[0];
    if (!ep) {
      ep = (await db.query("INSERT INTO episodes (project_id, number, title, status, format) VALUES ($1, $2, $3, 'pre_producao', 'video') RETURNING *", [proj.id, number, p.nome])).rows[0];
      report.created += 1;
    }
    report.videos += 1;
    if (session) await db.query('UPDATE episodes SET session_id = $2, session_position = $3 WHERE id = $1', [ep.id, session.id, i + 1]);
    const has = (await db.query("SELECT id FROM pautas WHERE episode_id = $1 AND kind = 'roteiro'", [ep.id])).rows[0];
    if (!has) {
      const rich = richText.sanitize(p.roteiroHtml + (p.colegaHtml ? COLEGA + p.colegaHtml : ''));
      await db.query("INSERT INTO pautas (project_id, episode_id, kind, state, body_html, body, sent_at) VALUES ($1, $2, 'roteiro', 'aprovacao', $3, $4, now())",
        [proj.id, ep.id, rich.html, rich.text]);
      report.pautas += 1;
      await roteiros.saveProduction({ episodeId: ep.id, fields: {
        title_options: p.producao.titulos, thumb_briefs: p.producao.miniaturas, yt_description: p.producao.descricao,
        keyword: p.producao.palavra, chapters: p.producao.capitulos, pinned_comment: p.producao.fixado, telao: p.telao, formato: formatoDe(p.meta) } });
    }
    const nShorts = (await db.query('SELECT count(*)::int AS n FROM roteiro_shorts WHERE episode_id = $1', [ep.id])).rows[0].n;
    if (!nShorts) {
      for (const [k, trecho] of p.shorts.entries()) {
        await db.query("INSERT INTO roteiro_shorts (project_id, episode_id, position, origem, trecho) VALUES ($1, $2, $3, 'corte', $4)", [proj.id, ep.id, k, trecho]);
        report.shorts += 1;
      }
    }
    log(`${p.num} · ${p.nome}`);
  }
  return report;
}

if (require.main === module) {
  const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
  importDir({ dir: arg('dir'), project: arg('project'), sessionDate: arg('session-date'), dryRun: process.argv.includes('--dry-run'), log: console.log })
    .then((r) => { console.log(JSON.stringify(r)); return db.close(); })
    .catch((e) => { console.error(e.message); process.exitCode = 1; return db.close(); });
}

module.exports = { importDir, COLEGA, formatoDe };
