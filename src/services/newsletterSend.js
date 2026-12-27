// Envio da newsletter: os e-mails avulsos (confirmar, boas-vindas, teste), a fila de uma edição e a medição (abertura, clique,
// resposta da enquete, devolução e reclamação avisadas pelo SES).
// Garantias da fila: uma linha por edição e assinante (não manda duas vezes); a linha vira "enviando" ANTES da chamada ao motor, e
// uma queda no meio deixa "incerto", que não é repetido; quem saiu, devolveu ou reclamou não entra; devolução ou reclamação demais
// pausa o envio e avisa.
const db = require('../db/pool');
const nl = require('./newsletter');
const issues = require('./newsletterIssues');
const R = require('./newsletterRender');
const engine = require('./mailEngines/ses');

const BOUNCE_LIMIT = 5; const COMPLAINT_LIMIT = 0.1; const SAFETY_MIN = 50; // % e o mínimo de envios para a trava valer
const BOT = /bot|crawler|spider|preview|scan|proofpoint|mimecast|barracuda|symantec|urldefense|safelinks|headless|python|curl|wget|go-http/i;
const approvers = async (pid, perm = 'newsletter.approve') => { const { can } = require('../permissions'); const { rows } = await db.query('SELECT id, role FROM users WHERE active'); return rows.filter((u) => can(u, perm, pid)).map((u) => u.id); };
const warn = (issue, title, body, key) => approvers(issue.project_id).then((users) => require('./notify').notify({ type: 'newsletter', users, projectId: issue.project_id, title, body, url: `/blog/newsletter/${issue.id}?aba=enviar`, dedupe: `newsletter-${key}-${issue.id}`, merge: 'reopen' }));

// ---------------------------------------------------------------- e-mails avulsos
const unsubHeaders = (sub) => ({ 'List-Unsubscribe': `<${nl.links(sub).unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
const footer = (sub, why) => `${R.footNote(why)}${R.footLinks([[nl.links(sub).prefs, 'Preferências'], [nl.links(sub).unsub, 'Sair da lista']])}`;
async function sendConfirm(sub, { reminder = false } = {}) {
  const L = nl.links(sub);
  const m = R.simple({ title: reminder ? 'Ainda dá tempo de confirmar' : 'Falta um toque para começar', preheader: 'Confirme o seu e-mail para receber a newsletter do pulso.news.',
    paragraphs: [reminder ? 'Você pediu para receber a newsletter do pulso.news e ainda não confirmou. É só tocar no botão. Este é o único lembrete.' : 'Você pediu para receber a newsletter do pulso.news: toda sexta, o episódio novo do Pulso e as notícias da saúde que importam.', 'Confirme o seu e-mail para a gente saber que foi você.'],
    button: { url: L.confirm, label: 'Confirmar meu e-mail' }, after: ['Não foi você? É só ignorar este e-mail: sem a confirmação, nada mais chega.'],
    footer: R.footNote('Você recebeu este e-mail porque alguém informou este endereço em blog.podcastpulso.com.') });
  return engine.send(await nl.smtp(sub.project_id), { to: sub.email, subject: reminder ? 'Lembrete: confirme o seu e-mail no pulso.news' : 'Confirme o seu e-mail no pulso.news', ...m, tags: { kind: reminder ? 'lembrete' : 'confirmar', sub: sub.id } });
}
async function sendWelcome(sub) {
  const cfg = await nl.config(sub.project_id);
  const [{ rows: [last] }, { rows: eps }] = await Promise.all([
    db.query("SELECT slug, subject FROM newsletter_issues WHERE project_id = $1 AND status = 'enviada' AND slug IS NOT NULL ORDER BY sent_at DESC LIMIT 1", [sub.project_id]),
    db.query("SELECT coalesce(nullif(btrim(m.yt_title), ''), e.title) AS title, e.youtube_url FROM episodes e LEFT JOIN episode_metadata m ON m.episode_id = e.id WHERE e.project_id = $1 AND e.status = 'publicado' AND e.youtube_url ~ '^https://' ORDER BY coalesce(e.aired_on, e.published_at::date) DESC NULLS LAST LIMIT 3", [sub.project_id]),
  ]);
  const a = (href, t) => `<a href="${R.X(href)}" style="color:#0A0A0A;font-weight:600;text-decoration:underline">${R.X(t)}</a>`;
  const after = [last ? `Para não esperar até sexta: ${a(nl.url(`/newsletter/edicao/${last.slug}`), 'leia a última edição')}.` : '', ...(eps.length ? [`Os episódios mais recentes do Pulso:<br>${eps.map((e) => a(e.youtube_url, e.title)).join('<br>')}`] : [])].filter(Boolean);
  const m = R.simple({ title: 'Assinatura confirmada', preheader: 'A próxima edição chega na sexta, logo depois do episódio.', paragraphs: [cfg.welcome_text], after, footer: footer(sub, 'Você recebe este e-mail porque assinou a newsletter em blog.podcastpulso.com.') });
  const out = await engine.send(await nl.smtp(sub.project_id), { to: sub.email, subject: 'Você está na lista do pulso.news', ...m, headers: unsubHeaders(sub), tags: { kind: 'boas-vindas', sub: sub.id } });
  await db.query('UPDATE newsletter_subscribers SET welcomed_at = now() WHERE id = $1', [sub.id]);
  return out;
}
// Teste: o e-mail como vai sair, para um endereço. Não conta clique nem abertura e leva [TESTE] no assunto.
async function sendTest(issue, to) {
  const b = await issues.build(issue);
  const fill = (body, esc) => R.personalize(body, { link: (n) => (esc ? R.X(b.links[n - 1]?.url || '#') : b.links[n - 1]?.url || ''), web: nl.url('/newsletter'), prefs: nl.url('/newsletter'), unsub: nl.url('/newsletter'), pollYes: nl.url('/newsletter'), pollNo: nl.url('/newsletter') });
  const out = await engine.send(await nl.smtp(issue.project_id), { to, subject: `[TESTE] ${issue.subject || issues.titleOf(issue)}`, html: fill(b.html, true), text: fill(b.text, false), tags: { kind: 'teste', issue: issue.id } });
  await db.query('UPDATE newsletter_issues SET tested_at = now() WHERE id = $1', [issue.id]);
  return out;
}

// ---------------------------------------------------------------- a fila de uma edição
// Começa o envio: congela o e-mail (com os links de agora, inclusive o do episódio), grava os links e uma linha por destinatário.
async function start(issue) {
  const built = await issues.build(issue, { live: true });
  const slug = issue.slug || await issues.freeSlug(issue);
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query("UPDATE newsletter_issues SET status = 'enviando', html = $2, text = $3, slug = $4, started_at = now(), updated_at = now() WHERE id = $1 AND status = 'pronta'", [issue.id, built.html, built.text, slug]);
    if (!rowCount) { await client.query('ROLLBACK'); return null; }
    for (const l of built.links) await client.query('INSERT INTO newsletter_links (issue_id, n, block_id, block_type, label, url) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (issue_id, n) DO NOTHING', [issue.id, l.n, l.block_id, l.block_type, l.label, l.url]);
    const { rowCount: n } = await client.query(
      `INSERT INTO newsletter_sends (issue_id, subscriber_id) SELECT $1, s.id FROM newsletter_subscribers s WHERE s.project_id = $2 AND s.status = 'ativo' ${issues.audienceSql(issue.audience)} ON CONFLICT (issue_id, subscriber_id) DO NOTHING`, [issue.id, issue.project_id]);
    await client.query('UPDATE newsletter_issues SET recipients = $2 WHERE id = $1', [issue.id, n]);
    await client.query('COMMIT');
    return n;
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}
// A edição pronta espera o gatilho. Episódio: alguém marcou como publicado, com o link do YouTube. O sistema não adivinha a estreia.
async function triggerTick(now = new Date()) {
  const { rows } = await db.query("SELECT id FROM newsletter_issues WHERE status = 'pronta' ORDER BY id");
  let started = 0;
  for (const { id } of rows) {
    const issue = await issues.get(id);
    let go = issue.trigger === 'agora' || (issue.trigger === 'hora' && issue.scheduled_at && issue.scheduled_at <= now);
    if (issue.trigger === 'episodio') {
      go = issue.ep_status === 'publicado' && /^https:\/\//.test(issue.ep_youtube || '');
      const cfg = await nl.config(issue.project_id);
      if (!go && !issue.late_notified && issue.ep_day && now >= new Date(`${issue.ep_day}T${cfg.cutoff_time}:00-03:00`)) {
        await db.query('UPDATE newsletter_issues SET late_notified = true WHERE id = $1', [issue.id]);
        await warn(issue, `A ${issues.titleOf(issue).toLowerCase()} não saiu: o episódio não foi finalizado`, 'Ela continua pronta e sai assim que alguém finalizar o episódio com os links. Se preferir, troque para dia e hora, ou cancele.', 'atrasada');
      }
    }
    if (!go) continue;
    // Envio desligado ou sem senha: a edição não começa (começar aqui marcaria como enviado o que não saiu). Volta para "aprovada" e avisa.
    if (!engine.can(await nl.smtp(issue.project_id))) {
      await issues.disarm(issue);
      await warn(issue, `A ${issues.titleOf(issue).toLowerCase()} não saiu: o envio está desligado`, 'Ligue "Enviar de verdade" em Blog > Envio (com o usuário e a senha do SES) e marque de novo quando ela sai. A edição continua aprovada.', 'desligado');
      continue;
    }
    if (await start(issue) != null) started += 1;
  }
  return started;
}
// Um lote da fila. Roda a cada poucos segundos; no máximo `perSecond` × 5 mensagens por volta, reservadas de 4 em 4 (uma queda no
// meio deixa no máximo 4 linhas sem resposta). Nenhuma linha vira "aceito" sem o motor ter entregado de verdade.
const WHY = {
  desligado: 'O envio está desligado ou sem a senha em Blog > Envio. Quem faltava não recebeu e ninguém foi pulado: ligue o envio e retome.',
  conta: 'O Amazon SES recusou o envio: usuário ou senha, conta pausada, remetente não verificado ou cota do dia. Ninguém foi pulado: confira em Blog > Envio e retome.',
  rede: 'O servidor de envio não respondeu. Ninguém foi pulado: retome em alguns minutos.',
};
async function sendTick() {
  // linha "enviando" há mais de 10 minutos: o processo caiu no meio. Não dá para saber se saiu, então não repete sozinho.
  await db.query("UPDATE newsletter_sends SET status = 'incerto', error = 'O envio foi interrompido no meio.' WHERE status = 'enviando' AND claimed_at < now() - interval '10 minutes'");
  const { rows: active } = await db.query("SELECT id FROM newsletter_issues WHERE status = 'enviando' ORDER BY started_at LIMIT 1");
  if (!active.length) return 0;
  const issue = await issues.get(active[0].id); const s = await nl.smtp(issue.project_id);
  if (!engine.can(s)) { await pause(issue, WHY.desligado, 'desligado'); return 0; }
  // quem falhou por "agora não" espera 1 minuto por tentativa antes de voltar
  const claim = async (n) => (await db.query(
    `UPDATE newsletter_sends d SET status = 'enviando', attempts = attempts + 1, claimed_at = now()
      WHERE d.id IN (SELECT id FROM newsletter_sends WHERE issue_id = $1 AND status = 'fila' AND (attempts = 0 OR claimed_at IS NULL OR claimed_at < now() - attempts * interval '1 minute') ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)
      RETURNING d.id, d.attempts, d.subscriber_id, (SELECT email FROM newsletter_subscribers WHERE id = d.subscriber_id) AS email, (SELECT status FROM newsletter_subscribers WHERE id = d.subscriber_id) AS sub_status`, [issue.id, n])).rows;
  const { rows: links } = await db.query('SELECT id, n FROM newsletter_links WHERE issue_id = $1', [issue.id]); const linkId = new Map(links.map((l) => [l.n, l.id]));
  const web = nl.url(`/newsletter/edicao/${issue.slug}`);
  let done = 0; let ok = 0; let retry = 0; let stop = null;
  const one = async (d) => {
    if (d.sub_status !== 'ativo') { await db.query("UPDATE newsletter_sends SET status = 'erro', error = $2 WHERE id = $1", [d.id, issues.GONE]); return; }
    const sub = { id: d.subscriber_id }; const L = nl.links(sub); const e = nl.sign('e', d.id);
    const fill = (body) => R.personalize(body, { link: (n) => nl.url(`/n/c/${nl.sign('c', d.id, linkId.get(n) || 0)}`), open: nl.url(`/n/a/${e}.gif`), web, prefs: L.prefs, unsub: `${L.unsub}?e=${e}`, pollYes: nl.url(`/newsletter/voto/${e}/sim`), pollNo: nl.url(`/newsletter/voto/${e}/nao`) });
    try {
      const out = await engine.send(s, { to: d.email, subject: issue.subject, html: fill(issue.html), text: fill(issue.text), headers: unsubHeaders(sub), tags: { issue: issue.id, send: d.id, kind: 'edicao' } });
      await db.query("UPDATE newsletter_sends SET status = 'aceito', message_id = $2, sent_at = now(), error = NULL WHERE id = $1", [d.id, out.id]); ok += 1;
    } catch (err) {
      const kind = engine.classify(err); const msg = String(err.message || err).slice(0, 300);
      if (kind === 'conta') { stop = 'conta'; await db.query("UPDATE newsletter_sends SET status = 'fila', attempts = greatest(attempts - 1, 0), claimed_at = NULL, error = $2 WHERE id = $1", [d.id, msg]); }
      else if (kind === 'tentar') { retry += 1; await db.query('UPDATE newsletter_sends SET status = $2, error = $3 WHERE id = $1', [d.id, d.attempts < 3 ? 'fila' : 'erro', msg]); }
      else await db.query('UPDATE newsletter_sends SET status = $2, error = $3 WHERE id = $1', [d.id, kind === 'incerto' ? 'incerto' : 'erro', msg]);
      console.error(`[newsletter] envio (${kind}):`, msg.slice(0, 200));
    }
  };
  while (done < s.perSecond * 5 && !stop) {
    const group = await claim(4); if (!group.length) break;
    await Promise.all(group.map(one)); done += group.length;
    if (!stop && retry >= 4 && !ok) stop = 'rede';
  }
  if (stop === 'rede') await db.query("UPDATE newsletter_sends SET attempts = greatest(attempts - 1, 0), claimed_at = NULL WHERE issue_id = $1 AND status = 'fila' AND attempts > 0", [issue.id]); // a falha foi do servidor: não gasta a tentativa de ninguém
  if (stop) { await pause(issue, WHY[stop], stop); return done; }
  if (!done) { await finish(issue); return 0; }
  await safety(issue);
  return done;
}
async function finish(issue) {
  const { rows: [left] } = await db.query("SELECT count(*)::int AS n FROM newsletter_sends WHERE issue_id = $1 AND status IN ('fila', 'enviando')", [issue.id]);
  if (left.n) return false;
  const { rowCount } = await db.query("UPDATE newsletter_issues SET status = 'enviada', sent_at = now(), updated_at = now() WHERE id = $1 AND status = 'enviando'", [issue.id]);
  return Boolean(rowCount);
}
// Devolução, reclamação ou recusa demais: para tudo e avisa. Reputação ruim derruba a entrega de quem lê.
// Depois que alguém viu a pausa e mandou seguir (safety_ack), o limite dobra: senão a taxa acumulada pausaria de novo a cada lote.
async function safety(issue) {
  const s = await issues.stats(issue.id); const k = issue.safety_ack ? 2 : 1; const br = (n) => String(n).replace('.', ',');
  let why = null;
  if (s.tried >= 20 && s.errors / s.tried > 0.2 * k) why = `${s.errors} de ${s.tried} envios foram recusados pelo servidor de envio.`;
  else if (s.sent >= SAFETY_MIN && s.bounce_rate > BOUNCE_LIMIT * k) why = `${br(s.bounce_rate)}% dos e-mails voltaram (o limite é ${BOUNCE_LIMIT * k}%).`;
  else if (s.sent >= SAFETY_MIN && s.complaint_rate > COMPLAINT_LIMIT * k) why = `${br(s.complaint_rate)}% marcaram como spam (o limite é ${br(COMPLAINT_LIMIT * k)}%).`;
  return why ? pause(issue, why, 'trava') : false;
}
async function pause(issue, why = 'Pausado pela equipe.', kind = 'equipe') {
  const { rowCount } = await db.query("UPDATE newsletter_issues SET status = 'pausada', pause_reason = $2, pause_kind = $3, updated_at = now() WHERE id = $1 AND status = 'enviando'", [issue.id, why, kind]);
  if (rowCount && kind !== 'equipe') await warn(issue, `O envio da ${issues.titleOf(issue).toLowerCase()} foi pausado`, `${why} Quem já recebeu não recebe de novo.`, 'pausada');
  return Boolean(rowCount);
}
const resume = (issue) => db.query("UPDATE newsletter_issues SET status = 'enviando', safety_ack = safety_ack OR pause_kind = 'trava', pause_reason = NULL, pause_kind = NULL, updated_at = now() WHERE id = $1 AND status = 'pausada'", [issue.id]);
// Mandar de novo para quem ficou com erro (o servidor recusou) ou incerto (o envio caiu no meio: a pessoa pode ter recebido).
// Só para quem continua na lista. É sempre um pedido de alguém, nunca automático.
async function requeue(issue, which = 'erro') {
  if (!['enviando', 'pausada', 'enviada'].includes(issue.status)) return 0;
  const { rowCount } = await db.query(
    `UPDATE newsletter_sends d SET status = 'fila', attempts = 0, claimed_at = NULL, error = NULL
      WHERE d.issue_id = $1 AND d.status = $2 AND d.error IS DISTINCT FROM $3 AND EXISTS (SELECT 1 FROM newsletter_subscribers s WHERE s.id = d.subscriber_id AND s.status = 'ativo')`, [issue.id, which === 'incerto' ? 'incerto' : 'erro', issues.GONE]);
  if (rowCount) await db.query("UPDATE newsletter_issues SET status = 'enviando', updated_at = now() WHERE id = $1 AND status = 'enviada'", [issue.id]);
  return rowCount;
}
// 48 horas depois: um aviso com os números, para quem aprova.
async function summaryTick() {
  const { rows } = await db.query("SELECT id FROM newsletter_issues WHERE status = 'enviada' AND summary_at IS NULL AND sent_at < now() - interval '48 hours' AND sent_at > now() - interval '10 days'");
  for (const { id } of rows) {
    const { rowCount } = await db.query('UPDATE newsletter_issues SET summary_at = now() WHERE id = $1 AND summary_at IS NULL', [id]); if (!rowCount) continue;
    const issue = await issues.get(id); const s = await issues.stats(id); const blocks = await issues.blockClicks(id);
    await approvers(issue.project_id, 'newsletter.read').then((users) => require('./notify').notify({ type: 'newsletter', users, projectId: issue.project_id, title: `${issues.titleOf(issue)}: ${s.click_rate == null ? 0 : String(s.click_rate).replace('.', ',')}% clicaram`,
      body: `${s.delivered} entregues, abertura estimada de ${s.open_rate ?? 0}%.${blocks[0] ? ` O mais clicado foi "${blocks[0].name}".` : ''}`, url: `/blog/newsletter/${id}?aba=resultado`, dedupe: `newsletter-resumo-${id}` }));
  }
  return rows.length;
}

// ---------------------------------------------------------------- medição
const event = (d, type, { linkId = null, auto = false, note = null } = {}) => db.query('INSERT INTO newsletter_events (issue_id, send_id, type, link_id, auto, note) VALUES ($1, $2, $3, $4, $5, $6)', [d.issue_id, d.id, type, linkId, auto, note]);
const sendOf = async (id) => (await db.query('SELECT * FROM newsletter_sends WHERE id = $1', [id])).rows[0] || null;
// Clique: conta e devolve o destino. Filtro de segurança que abre todo link segundos depois da entrega não conta como pessoa.
async function click(token, { ua = '' } = {}) {
  const p = nl.verify('c', token); if (!p || p.length !== 2) return null;
  const d = await sendOf(p[0]); if (!d) return null;
  const { rows: [l] } = await db.query('SELECT * FROM newsletter_links WHERE id = $1 AND issue_id = $2', [p[1], d.issue_id]); if (!l) return null;
  const auto = BOT.test(ua) || !ua || (d.sent_at && Date.now() - new Date(d.sent_at).getTime() < 10_000);
  await event(d, 'click', { linkId: l.id, auto });
  if (!auto) {
    const { rows: [first] } = await db.query("SELECT count(*)::int AS n FROM newsletter_events WHERE send_id = $1 AND link_id = $2 AND type = 'click' AND NOT auto", [d.id, l.id]);
    await db.query('UPDATE newsletter_links SET clicks = clicks + 1, people = people + $2 WHERE id = $1', [l.id, first.n === 1 ? 1 : 0]);
    await db.query('UPDATE newsletter_sends SET clicked_at = coalesce(clicked_at, now()), clicks = clicks + 1, opened_at = coalesce(opened_at, now()), open_auto = false WHERE id = $1', [d.id]);
    await db.query('UPDATE newsletter_subscribers SET last_click_at = now() WHERE id = $1', [d.subscriber_id]);
  }
  try { const u = new URL(l.url); if (nl.base() && u.origin === nl.base()) { u.searchParams.set('utm_source', 'newsletter'); u.searchParams.set('utm_medium', 'email'); } return u.href; } catch { return l.url; }
}
// Abertura: a imagem invisível. O aplicativo da Apple abre sozinho (agente "Mozilla/5.0" puro): conta à parte.
async function open(token, { ua = '' } = {}) {
  const p = nl.verify('e', token); if (!p) return false;
  const d = await sendOf(p[0]); if (!d) return false;
  const auto = /^Mozilla\/5\.0$/.test(String(ua).trim()) || BOT.test(ua);
  await event(d, 'open', { auto });
  await db.query('UPDATE newsletter_sends SET opened_at = coalesce(opened_at, now()), opens = opens + 1, open_auto = CASE WHEN $2 THEN coalesce(open_auto, true) ELSE false END WHERE id = $1', [d.id, auto]);
  if (!auto) await db.query('UPDATE newsletter_subscribers SET last_open_at = now() WHERE id = $1', [d.subscriber_id]);
  return true;
}
async function poll(token, vote, { ua = '' } = {}) {
  const p = nl.verify('e', token); if (!p || !['sim', 'nao'].includes(vote)) return false;
  const d = await sendOf(p[0]); if (!d) return false;
  if (BOT.test(ua) || !ua || (d.sent_at && Date.now() - new Date(d.sent_at).getTime() < 10_000)) return true; // filtro de link que abre tudo: não vota
  if (!d.poll) await event(d, 'poll', { note: vote });
  await db.query('UPDATE newsletter_sends SET poll = $2, opened_at = coalesce(opened_at, now()), open_auto = false WHERE id = $1', [d.id, vote]);
  return true;
}
// Saiu pela edição: anota de qual foi (para o "quem saiu e por quê").
async function unsubFrom(token) {
  const p = nl.verify('e', token); if (!p) return;
  const d = await sendOf(p[0]); if (!d) return;
  const { rows: [had] } = await db.query("SELECT 1 FROM newsletter_events WHERE send_id = $1 AND type = 'unsub'", [d.id]);
  if (!had) await event(d, 'unsub');
}

// ---------------------------------------------------------------- avisos do SES (SNS → /webhooks/ses)
// Um evento do SES: entrega, devolução, reclamação. A linha do envio é achada pela etiqueta "send" que o Studio pôs na mensagem.
async function sesEvent(ev) {
  const type = ev.eventType || ev.notificationType; const tags = ev.mail?.tags || {}; const id = Number((tags.send || [])[0]);
  const d = Number.isInteger(id) && id > 0 ? await sendOf(id) : (ev.mail?.messageId ? (await db.query('SELECT * FROM newsletter_sends WHERE message_id = $1', [ev.mail.messageId])).rows[0] : null);
  if (!d) {
    // confirmação, lembrete e boas-vindas não têm linha de envio: levam a etiqueta "sub". Endereço que devolve ou reclama não recebe mais nada.
    const sid = Number((tags.sub || [])[0]); if (!(Number.isInteger(sid) && sid > 0)) return 'sem envio';
    if (type === 'Bounce' && ev.bounce?.bounceType === 'Permanent') { await nl.block(sid, 'devolvido', [ev.bounce.bounceType, ev.bounce.bounceSubType].filter(Boolean).join(' · ')); return 'devolvido'; }
    if (type === 'Complaint') { await nl.block(sid, 'reclamou', 'marcou como spam'); return 'reclamou'; }
    return 'ignorado';
  }
  if (type === 'Delivery') { await db.query("UPDATE newsletter_sends SET status = 'entregue', delivered_at = now() WHERE id = $1 AND status = 'aceito'", [d.id]); return 'entregue'; }
  if (type === 'Bounce') {
    const hard = ev.bounce?.bounceType === 'Permanent'; const note = [ev.bounce?.bounceType, ev.bounce?.bounceSubType].filter(Boolean).join(' · ');
    await event(d, 'bounce', { note });
    if (hard) { await db.query("UPDATE newsletter_sends SET status = 'devolvido', error = $2 WHERE id = $1", [d.id, note]); await nl.block(d.subscriber_id, 'devolvido', note); }
    return hard ? 'devolvido' : 'devolução temporária';
  }
  if (type === 'Complaint') { await event(d, 'complaint'); await db.query("UPDATE newsletter_sends SET status = 'reclamou' WHERE id = $1", [d.id]); await nl.block(d.subscriber_id, 'reclamou', 'marcou como spam'); return 'reclamou'; }
  if (type === 'Reject' || type === 'Rendering Failure') { await db.query("UPDATE newsletter_sends SET status = 'erro', error = $2 WHERE id = $1 AND status = 'aceito'", [d.id, type]); return 'recusado'; }
  return 'ignorado';
}
// O envelope do SNS. Só vale mensagem assinada pela Amazon (o certificado vem de sns.<região>.amazonaws.com) E do tópico cadastrado em
// Blog > Envio: sem isso, qualquer conta da AWS poderia inscrever este endereço num tópico dela e forjar devolução ou reclamação.
const SNS_FIELDS = { Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'], SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'] };
SNS_FIELDS.UnsubscribeConfirmation = SNS_FIELDS.SubscriptionConfirmation;
const snsText = (m) => (SNS_FIELDS[m.Type] || []).filter((k) => m[k] !== undefined).map((k) => `${k}\n${m[k]}\n`).join('');
const AWS_URL = /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?\//;
const AWS_CERT = /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?\/[A-Za-z0-9._-]+\.pem$/;
const certs = new Map();
async function snsVerified(m) {
  if (!SNS_FIELDS[m.Type] || !AWS_CERT.test(String(m.SigningCertURL || '')) || !m.Signature) return false;
  let pem = certs.get(m.SigningCertURL);
  if (!pem) { const res = await fetch(m.SigningCertURL, { signal: AbortSignal.timeout(8000) }); if (!res.ok) return false; pem = await res.text(); certs.set(m.SigningCertURL, pem); }
  try { return require('crypto').createVerify(m.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1').update(snsText(m), 'utf8').verify(pem, m.Signature, 'base64'); } catch { return false; }
}
let verifySns = snsVerified; // o teste troca
async function receive(raw) {
  let m; try { m = JSON.parse(String(raw)); } catch { return { status: 400, note: 'corpo inválido' }; }
  const project = require('./blog').project(); const topic = project ? (await nl.config(project.id)).sns_topic : '';
  if (!topic || !m || m.TopicArn !== topic) return { status: 403, note: 'tópico não reconhecido' };
  if (!await verifySns(m)) return { status: 403, note: 'assinatura recusada' };
  if (m.Type === 'SubscriptionConfirmation') {
    if (!AWS_URL.test(String(m.SubscribeURL || ''))) return { status: 400, note: 'endereço de confirmação estranho' };
    await fetch(m.SubscribeURL, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    await require('./settings').set('newsletter_sns', JSON.stringify({ topic: m.TopicArn, at: new Date().toISOString() }));
    return { status: 200, note: 'inscrição confirmada' };
  }
  if (m.Type !== 'Notification') return { status: 200, note: 'ignorado' };
  let ev; try { ev = JSON.parse(m.Message); } catch { return { status: 200, note: 'mensagem sem evento' }; }
  const note = await sesEvent(ev);
  await require('./settings').set('newsletter_sns_ultimo', new Date().toISOString());
  return { status: 200, note };
}

module.exports = {
  engine, BOUNCE_LIMIT, COMPLAINT_LIMIT, sendConfirm, sendWelcome, sendTest, start, triggerTick, sendTick, finish, safety, pause, resume, requeue, summaryTick, click, open, poll, unsubFrom, sesEvent, receive, snsText,
  setSnsVerifier: (fn) => { verifySns = fn || snsVerified; },
};
