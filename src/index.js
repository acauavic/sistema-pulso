const http = require('http');
const config = require('./config');
config.assertConfig();

const db = require('./db/pool');
const { migrate } = require('./db/migrate');
const { purgeExpired } = require('./auth/sessions');
const { createApp } = require('./app');

// Papel do processo (ROLE): "web" atende o painel; "worker" roda a fila (FFmpeg, IA, e-mails) e as rotinas do sistema;
// "all" (padrão, bom para desenvolvimento e para uma máquina só) faz os dois. Em produção: um serviço web (pode ter réplicas)
// e um worker. WORKER=false (antigo) equivale a ROLE=web.
const ROLE = ['web', 'worker', 'all'].includes(process.env.ROLE) ? process.env.ROLE : (process.env.WORKER === 'false' ? 'web' : 'all');
const runsWeb = ROLE !== 'worker';
const runsWorker = ROLE !== 'web';

// Rotinas do sistema: cada uma roda em uma réplica por vez (trava no Postgres).
function registerRoutines() {
  const scheduler = require('./services/scheduler');
  scheduler.every('publicacoes', 30_000, () => require('./services/publishing').tick());
  scheduler.every('blog', 30_000, () => require('./services/blog').tick(), { delayMs: 15_000 }); // o post da notícia saiu: a matéria entra no blog
  scheduler.every('contas-redes', 15 * 60_000, () => require('./services/socialHealth').tick(), { delayMs: 60_000 }); // vigia contas desconectadas e avisa a gestão
  scheduler.every('fila-travada', 60_000, () => require('./services/jobs').recoverStuck());
  scheduler.every('link-do-estudio', 10 * 60_000, () => require('./services/studioLinks').autoFinishTick(), { delayMs: 95_000 }); // estúdio que esqueceu o "Terminei o envio": 2 horas parado com tudo pronto = material recebido
  scheduler.every('rotinas-recorrentes', 15 * 60_000, () => require('./services/recurring').tick(), { delayMs: 25_000 }); // rotinas que se repetem: a tarefa ou o pedido do dia
  scheduler.every('tarefas-vencendo', 15 * 60_000, () => require('./services/tasks').dueTick(), { delayMs: 20_000 });
  scheduler.every('lembretes', 5 * 60_000, () => require('./services/reminders').tick(), { delayMs: 30_000 });
  scheduler.every('newsletter-gatilho', 30_000, () => require('./services/newsletterSend').triggerTick(), { delayMs: 65_000 }); // edição pronta: sai quando o episódio é finalizado, ou na hora marcada
  scheduler.every('newsletter-fila', 5_000, () => require('./services/newsletterSend').sendTick(), { delayMs: 70_000 }); // um lote da edição que está saindo
  scheduler.every('newsletter-rotina', 15 * 60_000, async () => { await require('./services/newsletter').tick(); await require('./services/newsletterIssues').autoTick(); await require('./services/newsletterSend').summaryTick(); }, { delayMs: 130_000 }); // lembrete de confirmação, montagem da quinta e resumo de 48 h
  scheduler.every('aviso-da-estreia', 60_000, () => require('./services/premiereNotice').tick(), { delayMs: 55_000 }); // dia da estreia, 30 min depois da hora: faltam os links ou a finalização
  scheduler.every('google-agenda', 60_000, () => require('./services/googleCalendar').tick(), { delayMs: 40_000 });
  scheduler.every('reunioes', 15 * 60_000, () => require('./services/sponsorMeetings').tick(), { delayMs: 100_000 }); // reuniões com patrocinador: reenvia ao Google e lê o que mudou lá
  scheduler.every('convite-agenda', 60_000, () => require('./services/calendarInvites').tick(), { delayMs: 50_000 });
  scheduler.every('plateia-lembrete', 30 * 60_000, () => require('./services/audience').reminderTick(), { delayMs: 75_000 });
  scheduler.every('portal-convidado', 10 * 60_000, () => require('./services/guestPortal').tick(), { delayMs: 80_000 }); // posts novos em collab: avisa o convidado
  scheduler.every('cadencia', 30 * 60_000, () => require('./services/outreach').dailyNotice(), { delayMs: 70_000 });
  scheduler.every('insights', 3 * 3600_000, () => require('./services/socialInsights').refresh(), { delayMs: 120_000 });
  scheduler.every('insights-fim-do-dia', 10 * 60_000, () => require('./services/socialInsights').endOfDay(), { delayMs: 125_000 }); // perto da meia-noite: seguidores do dia fecham certo
  scheduler.every('piloto-semana', 3600_000, () => require('./services/bulkPublish').weeklyNotice(), { delayMs: 160_000 }); // segunda de manhã: "a agenda da semana está pronta para conferir"
  scheduler.every('metricas-posts', 6 * 3600_000, () => require('./services/postMetrics').refresh(), { delayMs: 150_000 }); // números de cada post (views, curtidas) para o cartão do corte e a IA de copy // foto do dia das redes mesmo sem ninguém abrir Insights (TikTok e Facebook não têm histórico no provedor)
  scheduler.every('comentarios-envio', 15_000, () => require('./services/commentReplies').sendTickAll(), { delayMs: 35_000 }); // respostas por IA: uma por vez, no ritmo escolhido
  scheduler.every('comentarios-direct', 60_000, () => require('./services/commentReplies').dmTickAll(), { delayMs: 45_000 }); // direct com o link da comunidade, no ritmo do dia
  scheduler.every('comentarios-varredura', 30 * 60_000, () => require('./services/commentReplies').sweep({ days: 3 }), { delayMs: 140_000 }); // comentários que o aviso da Outstand não trouxe: posts de até 3 dias, de 30 em 30 minutos
  scheduler.every('comentarios-cliques', 30 * 60_000, () => require('./services/commentStats').snapshotClicks(), { delayMs: 200_000 }); // cliques no link do direct (Números)
  scheduler.every('comentarios-varredura-longa', 6 * 3600_000, () => require('./services/commentReplies').sweep({ days: 14 }), { delayMs: 170_000 }); // e os de até 14 dias, de 6 em 6 horas
  scheduler.every('noticias', 10 * 60_000, () => require('./services/news').tick(), { delayMs: 110_000 }); // notícias da saúde: uma busca por dia, a partir da hora marcada (NEWS_HOUR)
  scheduler.every('automacoes', 5 * 60_000, () => require('./services/social').runRules(), { delayMs: 60_000 });
  scheduler.every('versao-redes', 5 * 60_000, () => require('./services/socialRendition').tick(), { delayMs: 100_000 }); // cortes pesados com post na fila: a cópia em 1080p antes da hora
  scheduler.every('versao-leve', 5 * 60_000, () => require('./services/videoViews').tick(), { delayMs: 90_000 }); // vídeos sem versão leve (os mais novos primeiro) e limpeza
  scheduler.every('financeiro', 3600_000, () => require('./services/finance').tick(), { delayMs: 45_000 });
  scheduler.every('limpeza', 6 * 3600_000, async () => {
    await purgeExpired();
    await require('./services/sponsorSessions').purgeExpired();
    await require('./auth/rateLimit').purge();
    await require('./services/attachments').purge();
    await require('./services/linkPreview').purge();
    await require('./services/webImage').purge();
    await require('./services/earlyAudio').purge(); // trilha de som de envio abandonado (2 dias)
    await require('./services/aiUsage').purge(); // consumo da IA (400 dias)
    await require('./services/perf').purge(); // requisições lentas (30 dias) e velocidade real (60 dias) // WebP de visualização sem uso há 90 dias (refeito se alguém pedir)
    await require('./services/apiKeys').purge(); // chamadas da API (90 dias)
    await require('./services/trash').purge(); // lixeira: o que passou de 15 dias sai de vez (com os arquivos)
    await db.query("DELETE FROM jobs WHERE status = 'done' AND finished_at < now() - interval '30 days'");
    await db.query("DELETE FROM worker_heartbeats WHERE seen_at < now() - interval '1 day'");
    await db.query("DELETE FROM chat_outbox WHERE published_at < now() - interval '7 days'");
    await require('./services/chatAlerts').purge(); // avisos de mensagem já entregues (30 dias)
  }, { delayMs: 120_000 });
  return scheduler;
}

async function main() {
  if (config.autoMigrate) {
    const applied = await migrate();
    if (applied.length) console.log(`Migrations aplicadas: ${applied.join(', ')}`);
  }

  // executores da fila (registrar em todo processo: o web também enfileira, e no "all" ele mesmo roda)
  require('./services/finalizationJob');
  require('./services/transcriptionJob'); // transcrição do vídeo editado, logo depois do envio
  require('./services/clips');
  require('./services/social');
  require('./services/commentAutomation'); // registra 'comentario_recebido' (automação de comentário → direct pela Outstand)
  require('./services/commentReplies'); // registra 'comentarios_ia' e 'comentarios_varredura' (sem isto, o que chega logo depois de subir falha)
  require('./services/notify');
  require('./services/push'); // registra o trabalho 'push_notificacao'
  require('./services/videoViews'); // registra 'video_leve' (versão leve para assistir)
  require('./services/socialRendition'); // registra 'video_redes' (versão em 1080p para as redes)
  require('./services/news'); // registra 'noticia_carrossel' e 'noticia_imagens' (notícias da saúde)
  require('./services/blog'); // idem: a matéria do blog
  require('./services/guestVideos'); // registra 'video_convidado' (story de lançamento e teaser)
  const chat = require('./services/chat'); // registra 'chat_tarefa'

  let server = null;
  let scheduler = null;
  if (runsWorker) {
    await require('./services/jobs').startWorker();
    scheduler = registerRoutines();
    scheduler.start({ role: ROLE });
  }
  if (runsWeb) {
    await require('./services/realtime').listen();
    const app = createApp();
    server = app.listen(config.port, () => {
      console.log(`Health Scale Studio (${ROLE}) no ar em ${config.appBaseUrl} (porta ${config.port})`);
      if (!config.mailConfigured) console.warn('AVISO: SMTP da Brevo não configurado — e-mails não serão enviados.');
      if (!config.yourlsConfigured) console.warn('AVISO: YOURLS não configurado — links curtos desativados.');
    });
  } else {
    // worker sozinho: só o /healthz (para o HEALTHCHECK do Docker), sem o painel
    server = http.createServer(async (req, res) => {
      if (req.url !== '/healthz') { res.writeHead(404); return res.end(); }
      try { await db.query('SELECT 1'); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"role":"worker"}'); } catch { res.writeHead(503); res.end('{"ok":false}'); }
    }).listen(config.port, () => console.log(`Health Scale Studio (worker) rodando a fila e as rotinas; saúde em :${config.port}/healthz`));
  }

  await chat.start({ web: runsWeb, worker: runsWorker }); // mensagens: RabbitMQ (ou Postgres, se ele faltar) e o publicador da chat_outbox

  // Vigia: o painel avisa a gestão se o worker parar ou um agendado atrasar; o worker se reinicia se o banco parar de responder.
  require('./services/watchdog').start({ web: runsWeb, worker: runsWorker });

  // Encerramento: para de pegar trabalho novo, espera o atual (até 8 s) e fecha as conexões.
  const shutdown = async (signal) => {
    console.log(`${signal} recebido, encerrando...`);
    setTimeout(() => process.exit(1), 15_000).unref();
    if (scheduler) await scheduler.stop();
    if (runsWorker) await require('./services/jobs').stopWorker();
    await chat.stop();
    if (runsWeb) require('./services/realtime').stop();
    server.close(() => db.close().finally(() => process.exit(0)));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Falha ao iniciar:', err.message);
  process.exit(1);
});
