// Primeira busca de verdade das notícias da saúde, para conferir com a chave do Claude antes de ligar a rotina.
// Uso: node src/scripts/noticiasTeste.js [id do projeto, padrão 1]
// Custa uma busca (cerca de US$ 0,50). Grava as notícias do dia no banco de PODCAST_DATABASE_URL e mostra o consumo registrado.
require('dotenv').config();
const db = require('../db/pool');
const news = require('../services/news');

(async () => {
  const pid = Number(process.argv[2] || 1);
  const t0 = Date.now();
  const r = await news.fetchDay(pid, { trigger: 'manual', force: true });
  const { rows: items } = await db.query('SELECT source, title, url FROM news_items WHERE project_id = $1 AND day = $2 ORDER BY id', [pid, news.dayBR()]);
  const { rows: [u] } = await db.query("SELECT sum(input_tokens)::int AS input, sum(output_tokens)::int AS output, sum(searches)::int AS searches FROM ai_usage WHERE feature = 'noticias_busca' AND created_at > now() - interval '15 minutes'");
  console.log(`Notícias novas: ${r.found} em ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const n of items) console.log(`- [${n.source}] ${n.title}\n  ${n.url}`);
  console.log(`Consumo: ${u.input} tokens de entrada, ${u.output} de saída, ${u.searches} buscas`);
  await db.close();
})().catch(async (err) => { console.error('Falhou:', err.message); await db.close(); process.exit(1); });
