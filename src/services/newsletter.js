// Newsletter do pulso.news: a configuração, os endereços assinados e quem assina (pedir, confirmar, preferências, sair), mais os
// números de crescimento. O envio fica em newsletterSend.js e as edições em newsletterIssues.js.
// Regra da lista: ninguém entra sem pedir. Toda linha nasce de um formulário, com a origem e o texto aceito, e só recebe depois de
// confirmar pelo e-mail.
const db = require('../db/pool');
const settings = require('./settings');
const box = require('./secretBox');
const blog = require('./blog');
const fmt = require('../utils/format');
const { createLimiter } = require('../auth/rateLimit');
const appConfig = require('../config');

// Chave de verdade do dicionário ("constructor" e parecidos não passam).
const has = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);

const KEY = 'newsletter';
const PROFILES = { medico: 'Médico ou médica', profissional: 'Outro profissional da saúde', gestor: 'Gestor ou dono de clínica', estudante: 'Estudante', fora: 'Não sou da área' };
const SOURCES = { pagina: 'Página de assinatura', topo: 'Topo do blog', meio: 'Bloco no meio da matéria', fim: 'Fim da matéria', faixa: 'Faixa no celular', news: 'NEWS no Instagram',
  'pos-gravacao': 'Página pós-gravação', youtube: 'Descrição do YouTube', qr: 'QR Code', painel: 'Cadastro pelo painel' };
const STATUS = { pendente: ['falta confirmar', 'b-amber'], ativo: ['ativo', 'b-green'], pausado: ['pausado', 'b-gray'], saiu: ['saiu', 'b-gray'], devolvido: ['devolvido', 'b-red'], reclamou: ['marcou como spam', 'b-red'] };
const REASONS = { demais: 'Recebo e-mails demais', conteudo: 'O conteúdo não é para mim', 'nao-lembro': 'Não lembro de ter assinado', outro: 'Outro motivo' };
const CONSENT = 'Quero receber a newsletter do pulso.news por e-mail. Posso sair quando quiser.';
const CONSENT_TEAM = 'Incluído pela equipe do pulso.news. A pessoa aceitou ao confirmar pelo link enviado ao e-mail dela.';
// Os blocos de inscrição do blog: onde aparecem e o texto de cada um (a gestão edita em Blog > Crescimento).
const FORMS = {
  topo: { label: 'Topo da página inicial', where: 'Logo abaixo do título do blog.', title: 'A semana da saúde no seu e-mail', text: 'Toda sexta, o episódio novo do Pulso e as notícias que mudam o trabalho de quem cuida.' },
  meio: { label: 'Meio da matéria', where: 'Depois do terceiro parágrafo. A frase cita o tema da matéria.', title: 'Notícias como esta, toda sexta', text: 'Na newsletter ela vem resumida com as outras da semana, junto com o episódio novo do Pulso.' },
  fim: { label: 'Fim da matéria', where: 'Depois do texto, com o link para ver a última edição.', title: 'Chegou até aqui? A newsletter é para você', text: 'O episódio da semana e as notícias da saúde, toda sexta, em cinco minutos.' },
  faixa: { label: 'Faixa no celular', where: 'Aparece depois de metade da leitura, some com um toque e não volta por 30 dias.', title: 'A semana da saúde no seu e-mail', text: '' },
};
const AFTER = { origem: 'A matéria que a pessoa estava lendo', edicao: 'A última edição', episodio: 'O episódio da semana', comunidade: 'A comunidade no WhatsApp', url: 'Um endereço' };
const DEFAULTS = {
  from_name: 'pulso.news', from_email: '', reply_to: '', smtp_host: 'email-smtp.us-east-2.amazonaws.com', smtp_port: 587, smtp_user: '', smtp_pass: '', config_set: '', sns_topic: '', live: false, per_second: 8,
  after: 'origem', after_url: '', after_seconds: 5, welcome: true, welcome_text: 'Toda sexta, logo depois do episódio novo do Pulso, você recebe o que mudou na saúde naquela semana: o episódio, a notícia principal e um resumão das outras.',
  assemble_dow: 4, assemble_time: '14:00', cutoff_time: '12:00', forms: {},
};
const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const timeOk = (s) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || '')) ? s : null);

// ---------------------------------------------------------------- configuração (por projeto)
async function config(projectId = null) {
  const v = parse(await settings.getFor(KEY, projectId));
  const forms = Object.fromEntries(Object.entries(FORMS).map(([k, f]) => [k, { ...f, on: v.forms?.[k]?.on !== false, title: v.forms?.[k]?.title || f.title, text: v.forms?.[k]?.text ?? f.text }]));
  // "pronto" é a senha abrir de verdade: se o SESSION_SECRET mudou, a senha guardada não serve mais e precisa ser colada de novo.
  const opens = Boolean(v.smtp_pass && box.open('newsletter-smtp', v.smtp_pass));
  return { ...DEFAULTS, ...v, forms, smtp_pass: undefined, hasPassword: Boolean(v.smtp_pass), passwordLost: Boolean(v.smtp_pass) && !opens, ready: Boolean(v.smtp_user && opens && v.from_email) };
}
// As inscrições estão abertas? Só quando o e-mail de confirmação sai de verdade (ou no modo de teste do servidor, onde nada sai).
const accepting = (cfg) => appConfig.mailDryRun || Boolean(cfg.ready && cfg.live);
// Só para o envio: a senha aberta. Nunca vai para a tela.
async function smtp(projectId = null) {
  const v = { ...DEFAULTS, ...parse(await settings.getFor(KEY, projectId)) };
  return { host: v.smtp_host, port: Number(v.smtp_port) || 587, user: v.smtp_user, pass: v.smtp_pass ? box.open('newsletter-smtp', v.smtp_pass) : null, fromName: v.from_name, fromEmail: v.from_email, replyTo: v.reply_to,
    configSet: v.config_set, live: v.live === true, perSecond: Math.min(14, Math.max(1, Number(v.per_second) || 8)) };
}
async function setConfig(projectId, patch) {
  const cur = parse(await settings.getFor(KEY, projectId)); const next = { ...cur };
  const text = (k, n) => { if (patch[k] !== undefined) next[k] = String(patch[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, n); };
  // Trocar o servidor pede a senha de novo: senão, quem gerencia poderia apontar para outro servidor e receber a senha guardada.
  const newHost = patch.smtp_host !== undefined ? String(patch.smtp_host || '').trim() : '';
  if (newHost && newHost !== (cur.smtp_host || DEFAULTS.smtp_host) && cur.smtp_pass && !patch.smtp_pass) return { error: 'Para trocar o servidor de envio, digite a senha de novo. Nada mudou.' };
  text('from_name', 60); text('config_set', 64); text('smtp_user', 120); text('smtp_host', 120);
  if (patch.sns_topic !== undefined) { const t = String(patch.sns_topic || '').trim(); if (t && !/^arn:aws[a-z-]*:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]{1,256}$/.test(t)) return { error: 'O tópico do aviso não parece um ARN do SNS (arn:aws:sns:região:conta:nome). Nada mudou.' }; next.sns_topic = t; }
  for (const k of ['from_email', 'reply_to']) if (patch[k] !== undefined) { const e = String(patch[k] || '').trim().toLowerCase(); if (e && !fmt.isEmail(e)) return { error: 'O e-mail não parece válido. Nada mudou.' }; next[k] = e; }
  if (patch.smtp_port !== undefined) next.smtp_port = [25, 465, 587, 2465, 2587].includes(Number(patch.smtp_port)) ? Number(patch.smtp_port) : 587;
  if (patch.smtp_pass) { const p = String(patch.smtp_pass).trim(); if (!/^[\x21-\x7e]{16,200}$/.test(p)) return { error: 'A senha de envio está incompleta ou tem um caractere a mais. Copie de novo e cole. Nada mudou.' }; next.smtp_pass = box.seal('newsletter-smtp', p); }
  if (patch.clear_pass) delete next.smtp_pass;
  if (patch.live !== undefined) next.live = patch.live === true || patch.live === 'true' || patch.live === '1' || patch.live === 'on';
  if (patch.per_second !== undefined) next.per_second = Math.min(14, Math.max(1, Number(patch.per_second) || 8));
  if (patch.after !== undefined) next.after = has(AFTER, patch.after) ? patch.after : 'origem';
  if (patch.after_url !== undefined) { const u = String(patch.after_url || '').trim(); if (u && !/^https:\/\/\S+$/.test(u)) return { error: 'Use um endereço completo, começando com https://.' }; next.after_url = u.slice(0, 500); }
  if (patch.after_seconds !== undefined) next.after_seconds = Math.min(30, Math.max(0, Number(patch.after_seconds) || 0));
  if (patch.welcome !== undefined) next.welcome = patch.welcome === true || patch.welcome === 'true' || patch.welcome === '1' || patch.welcome === 'on';
  if (patch.welcome_text !== undefined) next.welcome_text = String(patch.welcome_text || '').replace(/\r/g, '').trim().slice(0, 800) || DEFAULTS.welcome_text;
  if (patch.assemble_time !== undefined) next.assemble_time = timeOk(patch.assemble_time) || DEFAULTS.assemble_time;
  if (patch.cutoff_time !== undefined) next.cutoff_time = timeOk(patch.cutoff_time) || DEFAULTS.cutoff_time;
  if (patch.assemble_dow !== undefined) next.assemble_dow = Math.min(6, Math.max(0, Number(patch.assemble_dow) || 0));
  if (patch.form && has(FORMS, patch.form.key)) {
    const f = { ...(cur.forms?.[patch.form.key] || {}) };
    if (patch.form.on !== undefined) f.on = patch.form.on === true || patch.form.on === 'true' || patch.form.on === '1' || patch.form.on === 'on';
    if (patch.form.title !== undefined) f.title = String(patch.form.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (patch.form.text !== undefined) f.text = String(patch.form.text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    next.forms = { ...(cur.forms || {}), [patch.form.key]: f };
  }
  await settings.setFor(KEY, projectId, JSON.stringify(next));
  return { ok: true };
}

// ---------------------------------------------------------------- endereços assinados
// "tipo.parte.parte.assinatura", com números em base 36. Tipos: s (assinante: confirmar, preferências, sair), t (página de obrigado: só
// mostra o e-mail e guarda o perfil de quem ainda não confirmou), k (página de confirmado: só nasce depois da confirmação), e (envio: abertura, enquete, ver no navegador), c (clique), i (capa).
const sign = (kind, ...parts) => { const body = parts.map((n) => Number(n).toString(36)).join('.'); return `${body}.${box.mac('newsletter-link', `${kind}:${body}`)}`; };
function verify(kind, token) {
  const parts = String(token || '').split('.'); const sig = parts.pop();
  if (!parts.length || parts.length > 4 || !parts.every((p) => /^[0-9a-z]{1,12}$/.test(p))) return null;
  return sig && box.same(sig, box.mac('newsletter-link', `${kind}:${parts.join('.')}`)) ? parts.map((p) => parseInt(p, 36)) : null;
}
const base = () => blog.base();
const url = (path) => `${base()}${path}`;
const links = (sub) => ({ confirm: url(`/newsletter/confirmar/${sign('s', sub.id)}`), prefs: url(`/newsletter/preferencias/${sign('s', sub.id)}`), unsub: url(`/newsletter/sair/${sign('s', sub.id)}`), thanks: `/newsletter/obrigado/${sign('t', sub.id)}` });

// ---------------------------------------------------------------- quem assina
const get = async (id) => (await db.query('SELECT * FROM newsletter_subscribers WHERE id = $1', [id])).rows[0] || null;
const byEmail = async (pid, email) => (await db.query('SELECT * FROM newsletter_subscribers WHERE project_id = $1 AND lower(email) = lower($2)', [pid, email])).rows[0] || null;
const byToken = async (kind, token) => { const p = verify(kind, token); return p ? get(p[0]) : null; };
const shortIp = (ip) => { const s = String(ip || ''); return s.includes(':') ? `${s.split(':').slice(0, 3).join(':')}::` : s.replace(/\.\d+$/, '.0'); };
const ipLimit = createLimiter({ name: 'newsletter-assinar', max: 8, windowMs: 3600_000 });
const mailLimit = createLimiter({ name: 'newsletter-confirmacao', max: 3, windowMs: 3600_000 });

// Pedido de inscrição. Devolve sempre o assinante (a página de obrigado é a mesma para todo mundo: não revela quem já assina).
// O e-mail de confirmação sai para quem é novo, para quem ainda não confirmou e para quem tinha saído e pediu de novo.
async function subscribe({ projectId, email, source = 'pagina', postId = null, ref = null, ip = '' }) {
  const e = String(email || '').trim().toLowerCase();
  if (!fmt.isEmail(e)) return { error: 'Confira o e-mail: ele parece incompleto.' };
  if (!accepting(await config(projectId))) return { error: source === 'painel' ? 'O envio está em modo de teste: o pedido de confirmação não sairia. Ligue "Enviar de verdade" em Blog > Envio antes de incluir alguém.' : 'As inscrições ainda não abriram. Volte em alguns dias.' };
  if (ip && !await ipLimit.hit(ip)) return { error: 'Muitos pedidos seguidos. Tente de novo em alguns minutos.' };
  const src = has(SOURCES, source) ? source : 'pagina'; const byTeam = src === 'painel';
  const post = Number.isInteger(Number(postId)) && Number(postId) > 0 ? Number(postId) : null;
  let sub = await byEmail(projectId, e); let action = 'ja';
  if (!sub) {
    ({ rows: [sub] } = await db.query(
      `INSERT INTO newsletter_subscribers (project_id, email, source, source_post_id, source_ref, consent_text, consent_at, consent_ip)
       VALUES ($1, $2, $3, (SELECT id FROM blog_posts WHERE id = $4 AND project_id = $1), $5, $6, CASE WHEN $8 THEN NULL ELSE now() END, $7)
       ON CONFLICT (project_id, lower(email)) DO UPDATE SET updated_at = now() RETURNING *`, [projectId, e, src, post, ref ? String(ref).slice(0, 120) : null, byTeam ? CONSENT_TEAM : CONSENT, shortIp(ip), byTeam]));
    action = 'novo';
  } else if (sub.status === 'saiu') { // quem só pausou continua como está: digitar o e-mail de novo não muda nada
    ({ rows: [sub] } = await db.query(`UPDATE newsletter_subscribers SET status = 'pendente', consent_text = $2, consent_at = CASE WHEN $4 THEN NULL ELSE now() END, consent_ip = $3, unsubscribed_at = NULL, unsub_reason = NULL, paused_until = NULL, reminded_at = NULL, updated_at = now() WHERE id = $1 RETURNING *`, [sub.id, byTeam ? CONSENT_TEAM : CONSENT, shortIp(ip), byTeam]));
    action = 'voltou';
  } else if (sub.status === 'pendente') action = 'reenviado';
  if (['novo', 'voltou', 'reenviado'].includes(action) && await mailLimit.hit(e)) await require('./newsletterSend').sendConfirm(sub);
  return { sub, action };
}

// Confirmou pelo link do e-mail. Devolve o assinante e se foi agora (para as boas-vindas saírem uma vez só).
async function confirm(sub) {
  if (!sub || ['devolvido', 'reclamou'].includes(sub.status)) return { sub, now: false };
  if (sub.status !== 'pendente') return { sub, now: false };
  const { rows: [next] } = await db.query("UPDATE newsletter_subscribers SET status = 'ativo', confirmed_at = now(), consent_at = coalesce(consent_at, now()), updated_at = now() WHERE id = $1 AND status = 'pendente' RETURNING *", [sub.id]);
  if (!next) return { sub: await get(sub.id), now: false };
  const cfg = await config(next.project_id);
  if (cfg.welcome) await require('./newsletterSend').sendWelcome(next).catch((err) => console.error('[newsletter] boas-vindas:', err.message));
  return { sub: next, now: true };
}
const unsubscribe = async (sub, reason = null) => (await db.query(
  "UPDATE newsletter_subscribers SET status = 'saiu', unsubscribed_at = coalesce(unsubscribed_at, now()), unsub_reason = coalesce($2, unsub_reason), paused_until = NULL, updated_at = now() WHERE id = $1 AND status NOT IN ('devolvido', 'reclamou') RETURNING *",
  [sub.id, has(REASONS, reason) ? reason : null])).rows[0] || sub;
const setProfile = async (sub, profile) => (has(PROFILES, profile) ? (await db.query('UPDATE newsletter_subscribers SET profile = $2, updated_at = now() WHERE id = $1 RETURNING *', [sub.id, profile])).rows[0] : get(sub.id));
const pause = async (sub, days = 30) => (await db.query("UPDATE newsletter_subscribers SET status = 'pausado', paused_until = (now() AT TIME ZONE 'America/Sao_Paulo')::date + $2::int, updated_at = now() WHERE id = $1 AND status = 'ativo' RETURNING *", [sub.id, days])).rows[0] || sub;
const resume = async (sub) => (await db.query("UPDATE newsletter_subscribers SET status = 'ativo', paused_until = NULL, updated_at = now() WHERE id = $1 AND status = 'pausado' RETURNING *", [sub.id])).rows[0] || sub;
// O motor avisou: endereço não existe (devolvido) ou a pessoa marcou como spam (reclamou). Nunca mais recebe.
const block = (subId, status, note = null) => db.query('UPDATE newsletter_subscribers SET status = $2, bounce_note = $3, updated_at = now() WHERE id = $1', [subId, status, note ? String(note).slice(0, 300) : null]);
// Pedido de exclusão (LGPD): some tudo o que identifica; fica só a linha, para o endereço não voltar por engano.
// Pedido de exclusão (LGPD): some tudo o que identifica a pessoa. A linha fica, sem nome, só para os números das edições continuarem certos.
const erase = (sub) => db.query(`UPDATE newsletter_subscribers SET email = 'apagado-' || id || '@apagado.invalid', status = CASE WHEN status IN ('devolvido', 'reclamou') THEN status ELSE 'saiu' END, profile = NULL, source_ref = NULL,
  source_post_id = NULL, consent_ip = NULL, consent_text = NULL, unsub_reason = NULL, bounce_note = 'dados apagados a pedido', unsubscribed_at = coalesce(unsubscribed_at, now()), updated_at = now() WHERE id = $1`, [sub.id]);

// Para onde a pessoa vai depois de confirmar. Só endereços nossos, ou o que a gestão escolheu.
async function afterUrl(sub) {
  const cfg = await config(sub.project_id); const home = `${base()}/`;
  const lastIssue = async () => { const { rows: [i] } = await db.query("SELECT slug FROM newsletter_issues WHERE project_id = $1 AND status = 'enviada' AND slug IS NOT NULL ORDER BY sent_at DESC LIMIT 1", [sub.project_id]); return i ? url(`/newsletter/edicao/${i.slug}`) : null; };
  const origin = async () => { if (!sub.source_post_id) return null; const p = await blog.get(sub.source_post_id); return p && p.status === 'no_ar' ? blog.urlOf(p) : null; };
  let to = null; let label = 'o blog';
  if (cfg.after === 'origem') { to = await origin(); label = 'a matéria que você estava lendo'; }
  if (cfg.after === 'url' && cfg.after_url) { to = cfg.after_url; label = 'a próxima página'; }
  if (cfg.after === 'comunidade') { to = (await require('./commentAutomation').links(sub.project_id)).whatsapp_community || null; label = 'a comunidade do Pulso'; }
  if (cfg.after === 'episodio') { const { rows: [e] } = await db.query("SELECT youtube_url FROM episodes WHERE project_id = $1 AND status = 'publicado' AND youtube_url ~ '^https://' ORDER BY coalesce(aired_on, published_at::date) DESC NULLS LAST LIMIT 1", [sub.project_id]); to = e ? e.youtube_url : null; label = 'o episódio da semana'; }
  if (!to) { to = await lastIssue(); label = 'a última edição'; }
  if (!to) { to = home; label = 'o blog'; }
  return { url: to, label, seconds: cfg.after_seconds };
}

// O bloco apareceu na tela de alguém (o navegador avisa). Robô não conta.
// Só conta bloco que existe e matéria que existe (0 = página sem matéria): o endereço é público e não pode criar linhas à vontade.
function noteView(projectId, form, postId = 0) {
  const post = Number(postId); if (!(has(FORMS, form) || form === 'pagina') || !Number.isInteger(post) || post < 0 || post > 2147483647) return null;
  return db.query(
    `INSERT INTO newsletter_form_views (project_id, form, post_id, day, views) SELECT $1, $2, $3, (now() AT TIME ZONE 'America/Sao_Paulo')::date, 1
      WHERE $3 = 0 OR EXISTS (SELECT 1 FROM blog_posts WHERE id = $3 AND project_id = $1)
     ON CONFLICT (project_id, form, post_id, day) DO UPDATE SET views = newsletter_form_views.views + 1`, [projectId, form, post]);
}

// Rotina: lembrete único para quem pediu há um dia e não confirmou; e quem pausou volta na data.
async function tick() {
  const { rows } = await db.query("SELECT * FROM newsletter_subscribers WHERE status = 'pendente' AND reminded_at IS NULL AND created_at < now() - interval '24 hours' AND created_at > now() - interval '5 days' ORDER BY id LIMIT 50");
  for (const sub of rows) {
    const { rowCount } = await db.query('UPDATE newsletter_subscribers SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL', [sub.id]);
    if (rowCount) await require('./newsletterSend').sendConfirm(sub, { reminder: true }).catch((err) => console.error('[newsletter] lembrete:', err.message));
  }
  await db.query("UPDATE newsletter_subscribers SET status = 'ativo', paused_until = NULL, updated_at = now() WHERE status = 'pausado' AND paused_until <= (now() AT TIME ZONE 'America/Sao_Paulo')::date");
  return rows.length;
}

// ---------------------------------------------------------------- números
// "Lê": abriu ou clicou nos últimos 60 dias, ou confirmou há menos de 30. "Parou de abrir": recebeu 8 edições seguidas sem abrir nem clicar.
const READS = "(s.confirmed_at > now() - interval '30 days' OR greatest(s.last_open_at, s.last_click_at) > now() - interval '60 days')";
const QUIET = `(SELECT count(*) FROM newsletter_sends d WHERE d.subscriber_id = s.id AND d.status IN ('aceito', 'entregue') AND d.sent_at > coalesce(greatest(s.last_open_at, s.last_click_at), s.confirmed_at, s.created_at)) >= 8`;
async function counts(pid) {
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'ativo')::int AS active, count(*) FILTER (WHERE status = 'pendente')::int AS pending, count(*) FILTER (WHERE status = 'pausado')::int AS paused,
            count(*) FILTER (WHERE confirmed_at > now() - interval '7 days')::int AS week_in, count(*) FILTER (WHERE status = 'saiu' AND unsubscribed_at > now() - interval '7 days')::int AS week_out,
            count(*) FILTER (WHERE created_at > now() - interval '60 days')::int AS asked, count(*) FILTER (WHERE created_at > now() - interval '60 days' AND confirmed_at IS NOT NULL)::int AS asked_ok,
            count(*) FILTER (WHERE status = 'ativo' AND ${READS})::int AS readers, count(*) FILTER (WHERE status = 'ativo' AND ${QUIET})::int AS quiet
       FROM newsletter_subscribers s WHERE project_id = $1`, [pid]);
  return { ...r, confirm_rate: r.asked ? Math.round((r.asked_ok / r.asked) * 100) : null, read_rate: r.active ? Math.round((r.readers / r.active) * 100) : null };
}
async function profiles(pid) {
  const { rows } = await db.query("SELECT profile, count(*)::int AS n FROM newsletter_subscribers WHERE project_id = $1 AND status = 'ativo' GROUP BY profile", [pid]);
  const total = rows.reduce((a, r) => a + r.n, 0); const known = rows.filter((r) => r.profile).reduce((a, r) => a + r.n, 0);
  return { total, known, answered: total ? Math.round((known / total) * 100) : 0, rows: Object.keys(PROFILES).map((k) => { const n = rows.find((r) => r.profile === k)?.n || 0; return { key: k, label: PROFILES[k], n, pct: known ? Math.round((n / known) * 100) : 0 }; }) };
}
// De onde vêm: quantos viram o bloco, pediram, confirmaram e seguem lendo, por origem, nos últimos `days` dias.
async function growth(pid, days = 30) {
  const d = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const [{ rows: subs }, { rows: views }] = await Promise.all([
    db.query(`SELECT source, count(*)::int AS asked, count(*) FILTER (WHERE confirmed_at IS NOT NULL)::int AS confirmed, count(*) FILTER (WHERE status = 'ativo' AND ${READS})::int AS reading
                FROM newsletter_subscribers s WHERE project_id = $1 AND created_at > now() - ($2 || ' days')::interval GROUP BY source`, [pid, String(d)]),
    db.query("SELECT form, sum(views)::int AS views FROM newsletter_form_views WHERE project_id = $1 AND day > (now() AT TIME ZONE 'America/Sao_Paulo')::date - $2::int GROUP BY form", [pid, d]),
  ]);
  const keys = [...new Set([...Object.keys(SOURCES).filter((k) => FORMS[k] || k === 'pagina'), ...subs.map((r) => r.source), ...views.map((r) => r.form)])];
  return keys.map((k) => { const s = subs.find((r) => r.source === k) || { asked: 0, confirmed: 0, reading: 0 }; const v = views.find((r) => r.form === k);
    return { key: k, label: SOURCES[k] || k, views: v ? v.views : null, asked: s.asked, confirmed: s.confirmed, reading: s.reading, ask_rate: v && v.views ? (s.asked / v.views) * 100 : null, confirm_rate: s.asked ? Math.round((s.confirmed / s.asked) * 100) : null, read_rate: s.confirmed ? Math.round((s.reading / s.confirmed) * 100) : null };
  }).filter((r) => r.asked || r.views || FORMS[r.key] || r.key === 'pagina').sort((a, b) => b.confirmed - a.confirmed || b.asked - a.asked);
}
const topPosts = async (pid, days = 90) => (await db.query(
  `SELECT b.id, b.title, count(*)::int AS n FROM newsletter_subscribers s JOIN blog_posts b ON b.id = s.source_post_id
    WHERE s.project_id = $1 AND s.confirmed_at IS NOT NULL AND s.created_at > now() - ($2 || ' days')::interval GROUP BY b.id, b.title ORDER BY n DESC, b.id DESC LIMIT 6`, [pid, String(days)])).rows;
const topRefs = async (pid, days = 90) => (await db.query(
  `SELECT source_ref AS ref, count(*)::int AS n FROM newsletter_subscribers WHERE project_id = $1 AND source = 'news' AND source_ref IS NOT NULL AND confirmed_at IS NOT NULL AND created_at > now() - ($2 || ' days')::interval
    GROUP BY source_ref ORDER BY n DESC LIMIT 6`, [pid, String(days)])).rows;
// Quem entrou em cada mês ainda abre ou clica depois de receber 4, 8 e 12 edições? (% de quem já recebeu essa quantidade)
async function cohorts(pid) {
  const { rows } = await db.query(
    `WITH seq AS (SELECT d.subscriber_id, row_number() OVER (PARTITION BY d.subscriber_id ORDER BY d.sent_at, d.id) AS rn, (d.opened_at IS NOT NULL AND d.open_auto IS NOT TRUE) OR d.clicked_at IS NOT NULL AS hit
                    FROM newsletter_sends d JOIN newsletter_subscribers s ON s.id = d.subscriber_id WHERE s.project_id = $1 AND d.status IN ('aceito', 'entregue')),
          per AS (SELECT subscriber_id, max(rn) AS got, bool_or(hit AND rn >= 4) AS h4, bool_or(hit AND rn >= 8) AS h8, bool_or(hit AND rn >= 12) AS h12 FROM seq GROUP BY subscriber_id)
     SELECT to_char(date_trunc('month', s.confirmed_at AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM') AS month, count(*)::int AS people,
            count(*) FILTER (WHERE p.got >= 4)::int AS g4, count(*) FILTER (WHERE p.h4)::int AS k4, count(*) FILTER (WHERE p.got >= 8)::int AS g8, count(*) FILTER (WHERE p.h8)::int AS k8,
            count(*) FILTER (WHERE p.got >= 12)::int AS g12, count(*) FILTER (WHERE p.h12)::int AS k12
       FROM newsletter_subscribers s LEFT JOIN per p ON p.subscriber_id = s.id WHERE s.project_id = $1 AND s.confirmed_at IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 6`, [pid]);
  const pct = (k, g) => (g ? Math.round((k / g) * 100) : null);
  return rows.map((r) => ({ month: r.month, people: r.people, after4: pct(r.k4, r.g4), after8: pct(r.k8, r.g8), after12: pct(r.k12, r.g12) }));
}
const FILTERS = { todos: '', ativos: "AND s.status = 'ativo'", pendentes: "AND s.status = 'pendente'", quietos: `AND s.status = 'ativo' AND ${QUIET}`, sairam: "AND s.status IN ('saiu', 'devolvido', 'reclamou')" };
async function list(pid, { filter = 'todos', q = '', page = 1, size = 50 } = {}) {
  const where = FILTERS[filter] ?? ''; const term = String(q || '').trim().toLowerCase().slice(0, 80);
  const params = [pid]; let search = '';
  if (term) { params.push(`%${term.replace(/[\\%_]/g, '\\$&')}%`); search = `AND lower(s.email) LIKE $${params.length}`; }
  params.push(size + 1, (Math.max(1, page) - 1) * size);
  const { rows } = await db.query(
    `SELECT s.*, ${READS} AS reads, ${QUIET} AS quiet, b.title AS post_title FROM newsletter_subscribers s LEFT JOIN blog_posts b ON b.id = s.source_post_id
      WHERE s.project_id = $1 ${where} ${search} ORDER BY s.created_at DESC, s.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { rows: rows.slice(0, size), more: rows.length > size };
}
const reading = (s) => (s.status !== 'ativo' ? null : s.quiet ? ['parou de abrir', 'b-amber'] : s.reads ? ['lê', 'b-gray'] : ['lê pouco', 'b-gray']);
// A linha do tempo de uma pessoa: o pedido, a confirmação e o que aconteceu com cada edição que ela recebeu.
async function timeline(sub) {
  const { rows } = await db.query(
    `SELECT d.sent_at, d.status, d.opened_at, d.open_auto, d.clicked_at, d.poll, i.subject, i.send_on, i.id AS issue_id,
            (SELECT string_agg(DISTINCT l.label, ' · ') FROM newsletter_events e JOIN newsletter_links l ON l.id = e.link_id WHERE e.send_id = d.id AND e.type = 'click' AND NOT e.auto) AS clicked
       FROM newsletter_sends d JOIN newsletter_issues i ON i.id = d.issue_id WHERE d.subscriber_id = $1 ORDER BY d.sent_at DESC NULLS LAST, d.id DESC LIMIT 30`, [sub.id]);
  return rows;
}
const exportRows = async (pid, filter = 'todos') => (await db.query(
  `SELECT s.email, s.status, s.source, s.profile, s.created_at, s.confirmed_at, s.unsubscribed_at, s.last_open_at, s.last_click_at FROM newsletter_subscribers s WHERE s.project_id = $1 ${FILTERS[filter] ?? ''} ORDER BY s.created_at DESC`, [pid])).rows;

module.exports = {
  KEY, PROFILES, SOURCES, STATUS, REASONS, CONSENT, FORMS, AFTER, DEFAULTS, READS, QUIET,
  config, accepting, has, smtp, setConfig, sign, verify, base, url, links, get, byEmail, byToken, subscribe, confirm, unsubscribe, setProfile, pause, resume, block, erase, afterUrl, noteView, tick,
  counts, profiles, growth, topPosts, topRefs, cohorts, list, reading, timeline, exportRows,
};
