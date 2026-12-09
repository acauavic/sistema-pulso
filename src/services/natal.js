// Natal que Pulsa (podcastpulso.com/natal): regras da campanha. O PIX cai direto na conta do CEPAC, então o site não sabe
// sozinho que o pagamento entrou: a equipe confere o extrato e confirma no painel. A confirmação fecha a cartinha e põe o nome
// na linha de batimento. Valores sempre em centavos.
const crypto = require('crypto');
const db = require('../db/pool');
const settingsSvc = require('./settings');
const { parseBRL } = require('../utils/format');

const PRESENTE_PADRAO = 'Kit de Material Escolar';
const RESERVA_MIN = 30;
const PIX_MIN = 1000; // R$ 10
const PIX_MAX = 5000000; // R$ 50.000
// Toda doação leva R$ 0,33 a mais: no extrato do CEPAC, os centavos mostram que o PIX veio da campanha (pedido do dono).
const CENTAVOS_CAMPANHA = 33;
// Primeiros nomes inventados (nunca o de uma criança real), comuns no Brasil.
const NOMES = {
  menino: ['Arthur', 'Bernardo', 'Davi', 'Enzo', 'Gael', 'Heitor', 'Theo', 'Gabriel', 'Miguel', 'Samuel', 'Pedro', 'Lucas', 'Benício',
    'Matheus', 'Rafael', 'Joaquim', 'Isaac', 'Nicolas', 'Lorenzo', 'Benjamin', 'Guilherme', 'Daniel', 'Bryan', 'Gustavo', 'Henrique',
    'Felipe', 'Murilo', 'Vicente', 'Caio', 'Kauã', 'Vitor', 'Eduardo', 'Leonardo', 'Anthony', 'João', 'Otávio', 'Antônio', 'Ravi',
    'Emanuel', 'Thiago'],
  menina: ['Helena', 'Alice', 'Laura', 'Maria', 'Sophia', 'Manuela', 'Maitê', 'Liz', 'Cecília', 'Isabella', 'Luísa', 'Eloá', 'Heloísa',
    'Júlia', 'Ayla', 'Valentina', 'Lorena', 'Lívia', 'Giovanna', 'Antonella', 'Clara', 'Lara', 'Beatriz', 'Mariana', 'Esther', 'Yasmin',
    'Ana', 'Rebeca', 'Isis', 'Melissa', 'Sarah', 'Agatha', 'Vitória', 'Emanuelly', 'Nicole', 'Pietra', 'Lavínia', 'Marina', 'Olívia',
    'Elisa'],
};
const GENEROS = ['menino', 'menina'];

const fail = (message, field = null) => Object.assign(new Error(message), { field, expose: true });
const randomName = (genero) => NOMES[genero][crypto.randomInt(NOMES[genero].length)];
const newToken = () => crypto.randomBytes(18).toString('base64url');
const txidOf = (id) => `NATAL${String(id).padStart(4, '0')}`;
const cents = (raw) => (typeof raw === 'number' ? Math.round(raw) : parseBRL(raw));

// ------------------------------------------------------------------ cartinhas
function checkCartinha({ genero, faixa, presente, valorCents }) {
  if (!GENEROS.includes(genero)) throw fail('Escolha menino ou menina.', 'genero');
  const f = String(faixa || '').trim().slice(0, 40);
  if (!f) throw fail('Informe a faixa etária, como 6 a 8 anos.', 'faixa');
  const v = cents(valorCents);
  if (!Number.isInteger(v) || v <= 0 || v > PIX_MAX) throw fail('Valor inválido. Use algo como 120,00.', 'valor');
  return { genero, faixa: f, presente: String(presente || '').trim().slice(0, 80) || PRESENTE_PADRAO, valorCents: v };
}

async function insertCartinha(client, input) {
  const c = checkCartinha(input);
  const nome = String(input.nome || '').trim().slice(0, 40) || randomName(c.genero);
  const { rows: [row] } = await client.query(
    `INSERT INTO natal_cartinhas (numero, genero, faixa_etaria, presente, valor, nome)
     VALUES ((SELECT coalesce(max(numero), 0) + 1 FROM natal_cartinhas), $1, $2, $3, $4, $5) RETURNING *`,
    [c.genero, c.faixa, c.presente, c.valorCents, nome]);
  return row;
}

// Numeração sem repetir: a tabela fica travada para escrita enquanto as cartinhas entram (milissegundos).
async function withNumbering(fn) {
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE natal_cartinhas IN SHARE ROW EXCLUSIVE MODE');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}

async function createCartinha(input) {
  checkCartinha(input); // recusa antes de travar a tabela
  return withNumbering((client) => insertCartinha(client, input));
}

// Uma cartinha por linha: "faixa; menino|menina; presente; valor" (presente vazio = o padrão).
function parseLote(text) {
  const items = []; const errors = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const parts = line.split(';').map((p) => p.trim());
    if (parts.length < 4) { errors.push({ linha: i + 1, motivo: 'faltam campos (faixa; menino ou menina; presente; valor)' }); return; }
    try {
      items.push(checkCartinha({ faixa: parts[0], genero: parts[1].toLowerCase(), presente: parts[2], valorCents: parts[3] }));
    } catch (err) { errors.push({ linha: i + 1, motivo: err.message }); }
  });
  return { items, errors };
}

async function createMany(items) {
  return withNumbering(async (client) => {
    for (const it of items) await insertCartinha(client, it);
    return items.length;
  });
}

async function generate({ grupos, presente, valorCents }) {
  const items = [];
  for (const g of grupos || []) {
    const qtd = Math.max(0, Math.min(200, Number.parseInt(g.qtd, 10) || 0));
    for (let i = 0; i < qtd; i++) items.push(checkCartinha({ genero: g.genero, faixa: g.faixa, presente, valorCents }));
  }
  if (!items.length) throw fail('Informe quantas cartinhas criar em pelo menos uma faixa.', 'qtd');
  return createMany(items);
}

async function updateCartinha(id, input) {
  const c = checkCartinha(input);
  const nome = String(input.nome || '').trim().slice(0, 40);
  const { rows: [row] } = await db.query(
    `UPDATE natal_cartinhas SET genero = $2, faixa_etaria = $3, presente = $4, valor = $5, nome = coalesce(nullif($6, ''), nome), updated_at = now()
     WHERE id = $1 AND status = 'disponivel' RETURNING *`, [id, c.genero, c.faixa, c.presente, c.valorCents, nome]);
  return row || null;
}

async function removeCartinha(id) {
  const { rows: [row] } = await db.query("DELETE FROM natal_cartinhas WHERE id = $1 AND status = 'disponivel' RETURNING *", [id]);
  return row || null;
}

// Reservada (ou aguardando) volta a ficar livre: a equipe usa quando alguém desistiu sem doar.
async function releaseCartinha(id) {
  const { rows: [row] } = await db.query(
    `UPDATE natal_cartinhas SET status = 'disponivel', reserva_token = NULL, reservada_ate = NULL, updated_at = now()
     WHERE id = $1 AND status IN ('reservada', 'aguardando') RETURNING *`, [id]);
  return row || null;
}

const FREE = "(status = 'disponivel' OR (status = 'reservada' AND reservada_ate < now()))";

// Sorteia uma cartinha livre (a reserva vencida conta como livre) e reserva para o token. Atômico: duas pessoas nunca levam a mesma.
// Por IP, no máximo RESERVAS_POR_IP ao mesmo tempo (fora as do próprio token): um script não segura todas as cartinhas.
const RESERVAS_POR_IP = 5; // celular costuma dividir o IP com outros (CGNAT da operadora): folga para gente de verdade
async function draw(token, { exceptId = null, ip = null } = {}) {
  if (ip) {
    const { rows: [n] } = await db.query(
      "SELECT count(*)::int AS n FROM natal_cartinhas WHERE reserva_ip = $1 AND status = 'reservada' AND reservada_ate > now() AND reserva_token <> $2", [ip, token]);
    if (n.n >= RESERVAS_POR_IP) throw fail('Muitas cartinhas reservadas desta conexão. Termine uma doação ou espere 30 minutos e tente de novo.', 'limite');
  }
  const { rows: [row] } = await db.query(
    `UPDATE natal_cartinhas SET status = 'reservada', reserva_token = $1, reserva_ip = $3, reservada_ate = now() + interval '${RESERVA_MIN} minutes', updated_at = now()
     WHERE id = (SELECT id FROM natal_cartinhas WHERE ${FREE} AND ($2::int IS NULL OR id <> $2) ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`, [token, exceptId, ip]);
  return row || null;
}

async function current(token) {
  const { rows: [row] } = await db.query("SELECT * FROM natal_cartinhas WHERE reserva_token = $1 AND status = 'reservada' AND reservada_ate > now() ORDER BY id DESC LIMIT 1", [token]);
  return row || null;
}

// "Pegar outra": libera a atual e sorteia outra; se só sobrou ela, volta a mesma.
// Cartinha com doação pendente não é solta: a pessoa pode ter feito o PIX sem clicar em "Já fiz o PIX".
const NO_PENDING = (alias, exceptDonation = 'NULL') => `NOT EXISTS (SELECT 1 FROM natal_doacoes pd WHERE pd.cartinha_id = ${alias}.id AND pd.status = 'pendente' AND pd.id IS DISTINCT FROM ${exceptDonation})`;
async function another(token, { ip = null } = {}) {
  const { rows: [cur] } = await db.query("SELECT id FROM natal_cartinhas WHERE reserva_token = $1 AND status = 'reservada' ORDER BY id DESC LIMIT 1", [token]);
  await db.query(
    `UPDATE natal_cartinhas c SET status = 'disponivel', reserva_token = NULL, reserva_ip = NULL, reservada_ate = NULL, updated_at = now()
     WHERE c.reserva_token = $1 AND c.status = 'reservada' AND ${NO_PENDING('c')}`, [token]);
  const exceptId = cur ? cur.id : null;
  return (await draw(token, { exceptId, ip })) || draw(token, { ip });
}

async function availableCount() {
  const { rows: [r] } = await db.query(`SELECT count(*)::int AS n FROM natal_cartinhas WHERE ${FREE}`);
  return r.n;
}

// Para a página: quantas existem e quantas estão livres (nenhuma cadastrada não é "todas adotadas").
async function cartinhaCounts() {
  const { rows: [r] } = await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE ${FREE})::int AS livres FROM natal_cartinhas`);
  return r;
}

// Algumas cartinhas livres para a fila que passa na página (não reserva nada; quem clica recebe uma sorteada).
async function sampleCartinhas(n = 3) {
  const { rows } = await db.query(`SELECT * FROM natal_cartinhas WHERE ${FREE} ORDER BY random() LIMIT $1`, [n]);
  return rows;
}

async function listCartinhas() {
  const { rows } = await db.query(
    `SELECT c.*, d.nome AS doador, e.nome AS embaixador FROM natal_cartinhas c LEFT JOIN natal_doacoes d ON d.id = c.doacao_id
     LEFT JOIN natal_doacoes e ON e.cartinha_id = c.id AND e.embaixador AND e.status = 'pendente' AND e.reserva_token = c.reserva_token AND c.status = 'aguardando'
     ORDER BY c.numero`);
  return rows.map((c) => (c.status === 'reservada' && c.reservada_ate < new Date() ? { ...c, status: 'disponivel' } : c));
}

// ------------------------------------------------------------------ doações
function checkDonor({ nome, whatsapp, email }, { semEmail = false } = {}) {
  const n = String(nome || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (n.length < 2) throw fail('Escreva seu nome, como quer que apareça na linha.', 'nome');
  const w = String(whatsapp || '').replace(/\D/g, '');
  if (w.length < 10 || w.length > 13) throw fail('WhatsApp inválido. Use o DDD e o número, como (11) 91234-5678.', 'whatsapp');
  const e = String(email || '').trim().toLowerCase().slice(0, 120);
  if (!(semEmail && !e) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw fail('E-mail inválido. Confira e tente de novo.', 'email');
  return { nome: n, whatsapp: w, email: e };
}

async function createDonation({ tipo, token, valorCents, nome, whatsapp, email, aparecer = true, ip = null, utm = null }) {
  const donor = checkDonor({ nome, whatsapp, email });
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    let valor; let cartinhaId = null;
    if (tipo === 'cartinha') {
      const { rows: [c] } = await client.query(
        "SELECT * FROM natal_cartinhas WHERE reserva_token = $1 AND status = 'reservada' AND reservada_ate > now() ORDER BY id DESC LIMIT 1 FOR UPDATE", [token]);
      if (!c) throw fail('Sua cartinha não está mais reservada. Pegue uma cartinha de novo.', 'cartinha');
      valor = c.valor + CENTAVOS_CAMPANHA; cartinhaId = c.id;
      await client.query(`UPDATE natal_cartinhas SET reservada_ate = now() + interval '${RESERVA_MIN} minutes', updated_at = now() WHERE id = $1`, [c.id]);
      // Mandou o formulário de novo (fechou a tela do PIX e voltou): a mesma doação, com os dados novos, sem txid novo.
      const { rows: [again] } = await client.query(
        "UPDATE natal_doacoes SET nome = $3, whatsapp = $4, email = $5, aparecer_na_linha = $6 WHERE cartinha_id = $1 AND reserva_token = $2 AND status = 'pendente' RETURNING *",
        [c.id, token, donor.nome, donor.whatsapp, donor.email, aparecer !== false]);
      if (again) { await client.query('COMMIT'); return again; }
    } else if (tipo === 'pix') {
      const base = cents(valorCents);
      if (!Number.isInteger(base) || base < PIX_MIN || base > PIX_MAX) throw fail('Escolha um valor entre R$ 10 e R$ 50.000.', 'valor');
      if (base % 100 !== 0) throw fail('Use um valor em reais, sem centavos, como 75. Os R$ 0,33 que identificam a campanha entram sozinhos.', 'valor');
      valor = base + CENTAVOS_CAMPANHA;
    } else throw fail('Escolha como quer doar.', 'tipo');
    const { rows: [d] } = await client.query(
      `INSERT INTO natal_doacoes (token, tipo, cartinha_id, reserva_token, valor, nome, whatsapp, email, aparecer_na_linha, ip, utm)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [newToken(), tipo, cartinhaId, token, valor, donor.nome, donor.whatsapp, donor.email, aparecer !== false, ip, utm ? JSON.stringify(utm) : null]);
    const { rows: [done] } = await client.query('UPDATE natal_doacoes SET pix_txid = $2 WHERE id = $1 RETURNING *', [d.id, txidOf(d.id)]);
    await client.query('COMMIT');
    return done;
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}

// Cartinha guardada pela equipe para um embaixador: sai do sorteio sem prazo e já nasce com a doação pendente (e o PIX dela).
// Sem cartinhaId, sorteia. Quem já tem doação, paga ou esperando, é recusado: ninguém recebe o pedido duas vezes.
async function createAmbassador({ nome, whatsapp, email, cartinhaId = null, aparecer = false }) {
  const donor = checkDonor({ nome, whatsapp, email }, { semEmail: true });
  const local = donor.whatsapp.replace(/^55(?=\d{10,11}$)/, '');
  return withNumbering(async (client) => {
    const { rows: [dup] } = await client.query(
      `SELECT nome, status, pix_txid FROM natal_doacoes
       WHERE status <> 'cancelada' AND (regexp_replace(whatsapp, '^55(?=\\d{10,11}$)', '') = $1 OR ($2::text <> '' AND email = $2))
       ORDER BY (status = 'confirmada') DESC, id LIMIT 1`, [local, donor.email]);
    if (dup) {
      throw fail(dup.status === 'confirmada' ? `${dup.nome} já doou (${dup.pix_txid}). Agradeça em vez de pedir de novo.`
        : `${dup.nome} já tem uma doação esperando o PIX (${dup.pix_txid}). Ela está em Doações.`, 'whatsapp');
    }
    const token = newToken();
    const { rows: [c] } = await client.query(
      `UPDATE natal_cartinhas SET status = 'aguardando', reserva_token = $1, reserva_ip = NULL, reservada_ate = NULL, updated_at = now()
       WHERE id = (SELECT c.id FROM natal_cartinhas c WHERE ${FREE} AND ($2::int IS NULL OR c.id = $2) AND ${NO_PENDING('c')} ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`, [token, cartinhaId]);
    if (!c) throw fail(cartinhaId ? 'Esta cartinha já está com outra pessoa. Escolha outra.' : 'Nenhuma cartinha disponível. Crie mais em Nova cartinha.', 'cartinha');
    const { rows: [d] } = await client.query(
      `INSERT INTO natal_doacoes (token, tipo, cartinha_id, reserva_token, valor, nome, whatsapp, email, aparecer_na_linha, aceite_lgpd_em, embaixador)
       VALUES ($1, 'cartinha', $2, $3, $4, $5, $6, $7, $8, NULL, true) RETURNING id`,
      [newToken(), c.id, token, c.valor + CENTAVOS_CAMPANHA, donor.nome, donor.whatsapp, donor.email, aparecer === true]);
    const { rows: [done] } = await client.query('UPDATE natal_doacoes SET pix_txid = $2 WHERE id = $1 RETURNING *', [d.id, txidOf(d.id)]);
    return done;
  });
}

// A doação do embaixador com a cartinha, só enquanto a cartinha ainda está guardada para ele (liberada ou paga, não se envia mais).
async function ambassador(id) {
  const { rows: [d] } = await db.query("SELECT * FROM natal_doacoes WHERE id = $1 AND embaixador AND status = 'pendente'", [id]);
  if (!d) return null;
  const { rows: [c] } = await db.query("SELECT * FROM natal_cartinhas WHERE id = $1 AND status = 'aguardando' AND reserva_token = $2", [d.cartinha_id, d.reserva_token]);
  return c ? { doacao: d, cartinha: c } : null;
}

// Doação vista pelo navegador que a criou (o cookie da campanha), nunca por outro.
async function donationFor(donationToken, cookieToken) {
  if (!donationToken || !cookieToken) return null;
  const { rows: [d] } = await db.query(
    `SELECT d.*, c.numero, c.presente, c.genero, c.faixa_etaria, c.nome AS crianca FROM natal_doacoes d
     LEFT JOIN natal_cartinhas c ON c.id = d.cartinha_id WHERE d.token = $1 AND d.reserva_token = $2`, [donationToken, cookieToken]);
  return d || null;
}

// "Já fiz o PIX": a doação guarda a hora; a cartinha sai da reserva de 30 min e espera a confirmação (sem prazo).
async function informPaid(donationToken, cookieToken) {
  const { rows: [d] } = await db.query(
    `UPDATE natal_doacoes SET informou_pix_em = coalesce(informou_pix_em, now())
     WHERE token = $1 AND reserva_token = $2 AND status <> 'cancelada' RETURNING *`, [donationToken, cookieToken]);
  if (!d) return null;
  if (d.cartinha_id) {
    await db.query(
      "UPDATE natal_cartinhas SET status = 'aguardando', reservada_ate = NULL, updated_at = now() WHERE id = $1 AND reserva_token = $2 AND status = 'reservada'",
      [d.cartinha_id, cookieToken]);
  }
  return d;
}

// Confirmar: a cartinha é desta doação se ainda está com ela ou ficou livre; se outra pessoa já pegou, vira doação livre.
async function confirm(id, userId) {
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: [d] } = await client.query("SELECT * FROM natal_doacoes WHERE id = $1 AND status = 'pendente' FOR UPDATE", [id]);
    if (!d) { await client.query('ROLLBACK'); return null; }
    let virouLivre = false;
    if (d.cartinha_id) {
      const { rows: [c] } = await client.query('SELECT * FROM natal_cartinhas WHERE id = $1 FOR UPDATE', [d.cartinha_id]);
      const mine = c && c.status !== 'doada' && (c.reserva_token === d.reserva_token || c.status === 'disponivel'
        || (c.status === 'reservada' && c.reservada_ate < new Date()));
      if (mine) {
        await client.query("UPDATE natal_cartinhas SET status = 'doada', doacao_id = $2, reserva_token = $3, reservada_ate = NULL, updated_at = now() WHERE id = $1",
          [c.id, d.id, d.reserva_token]);
      } else {
        virouLivre = true;
        await client.query("UPDATE natal_doacoes SET tipo = 'pix', cartinha_id = NULL WHERE id = $1", [d.id]);
      }
    }
    const { rows: [done] } = await client.query(
      "UPDATE natal_doacoes SET status = 'confirmada', confirmada_em = now(), confirmada_por = $2 WHERE id = $1 RETURNING *", [d.id, userId || null]);
    await client.query('COMMIT');
    return { doacao: done, virouLivre };
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}

// Cancelar: a doação sai da conta e a cartinha dela (se ainda for dela) volta a ficar livre.
async function cancel(id) {
  const client = await db.getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: [d] } = await client.query("UPDATE natal_doacoes SET status = 'cancelada' WHERE id = $1 AND status <> 'cancelada' RETURNING *", [id]);
    if (d && d.cartinha_id) {
      await client.query(
        `UPDATE natal_cartinhas SET status = 'disponivel', reserva_token = NULL, reserva_ip = NULL, reservada_ate = NULL, doacao_id = NULL, updated_at = now()
         WHERE id = $1 AND (doacao_id = $2 OR (reserva_token = $3 AND status IN ('reservada', 'aguardando') AND ${NO_PENDING('natal_cartinhas', '$2')}))`, [d.cartinha_id, d.id, d.reserva_token]);
    }
    await client.query('COMMIT');
    return d || null;
  } catch (err) { await client.query('ROLLBACK'); throw err; } finally { client.release(); }
}

async function renameDonor(id, nome) {
  const n = String(nome || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (n.length < 2) throw fail('Escreva o nome como deve aparecer na linha.', 'nome');
  const { rows: [d] } = await db.query('UPDATE natal_doacoes SET nome = $2 WHERE id = $1 RETURNING *', [id, n]);
  return d || null;
}

async function markEmailed(id) { await db.query('UPDATE natal_doacoes SET email_enviado_em = now() WHERE id = $1', [id]); }

async function listDonations() {
  const { rows } = await db.query(
    `SELECT d.*, c.numero, c.presente, c.status AS cartinha_status, u.name AS confirmada_por_nome FROM natal_doacoes d
     LEFT JOIN natal_cartinhas c ON c.id = d.cartinha_id LEFT JOIN users u ON u.id = d.confirmada_por
     ORDER BY (d.status = 'pendente') DESC, (d.informou_pix_em IS NOT NULL) DESC, d.criado_em DESC`);
  return rows;
}

// ------------------------------------------------------------------ linha de batimento
// Só o nome, na ordem em que entrou: nunca valor, nunca ranking.
async function lineEntries() {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT 'doacao' AS origem, id, nome, confirmada_em AS t FROM natal_doacoes WHERE status = 'confirmada' AND aparecer_na_linha
       UNION ALL SELECT 'manual', id, nome, created_at FROM natal_linha_manual) x ORDER BY t, origem, id`);
  return rows;
}
const lineNames = async () => (await lineEntries()).map((r) => r.nome);

async function addLineNames(text) {
  const names = String(text || '').split(/\r?\n/).map((n) => n.replace(/\s+/g, ' ').trim().slice(0, 60)).filter((n) => n.length >= 2);
  for (const n of names) await db.query('INSERT INTO natal_linha_manual (nome) VALUES ($1)', [n]);
  return names.length;
}
async function removeLineName(id) {
  const { rows: [r] } = await db.query('DELETE FROM natal_linha_manual WHERE id = $1 RETURNING *', [id]);
  return r || null;
}

// ------------------------------------------------------------------ apoiadoras
async function apoiadoras({ ativas = false } = {}) {
  const { rows } = await db.query(`SELECT * FROM natal_apoiadoras ${ativas ? 'WHERE ativa AND logo_key IS NOT NULL' : ''} ORDER BY ordem, id`);
  return rows;
}
const cleanLink = (link) => {
  const l = String(link || '').trim().slice(0, 300);
  if (!l) return null;
  const url = /^https?:\/\//i.test(l) ? l : `https://${l}`;
  try { return new URL(url).protocol.startsWith('http') ? url : null; } catch { return null; }
};
async function saveApoiadora(id, { nome, link, ativa = true }) {
  const n = String(nome || '').trim().slice(0, 80);
  if (!n) throw fail('Escreva o nome da empresa.', 'nome');
  if (id) {
    const { rows: [r] } = await db.query('UPDATE natal_apoiadoras SET nome = $2, link = $3, ativa = $4 WHERE id = $1 RETURNING *', [id, n, cleanLink(link), ativa !== false]);
    return r || null;
  }
  const { rows: [r] } = await db.query(
    'INSERT INTO natal_apoiadoras (nome, link, ordem) VALUES ($1, $2, (SELECT coalesce(max(ordem), 0) + 1 FROM natal_apoiadoras)) RETURNING *', [n, cleanLink(link)]);
  return r;
}
async function setApoiadoraLogo(id, key) {
  const { rows: [old] } = await db.query('SELECT logo_key FROM natal_apoiadoras WHERE id = $1', [id]);
  if (!old) return null;
  await db.query('UPDATE natal_apoiadoras SET logo_key = $2 WHERE id = $1', [id, key]);
  return { oldKey: old.logo_key };
}
async function removeApoiadora(id) {
  const { rows: [r] } = await db.query('DELETE FROM natal_apoiadoras WHERE id = $1 RETURNING *', [id]);
  return r || null;
}
async function moveApoiadora(id, dir) {
  const list = await apoiadoras();
  const i = list.findIndex((a) => a.id === Number(id));
  const j = dir === 'cima' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  for (const [k, a] of list.entries()) await db.query('UPDATE natal_apoiadoras SET ordem = $2 WHERE id = $1', [a.id, k + 1]);
}

// ------------------------------------------------------------------ página
const SETTINGS = {
  aberta: ['natal_aberta', 'true'],
  ingressoEstudio: ['natal_ingresso_estudio', ''],
  ingressoSocial: ['natal_ingresso_social', ''],
  endereco: ['natal_endereco', ''],
  pixNome: ['natal_pix_nome', 'CEPAC BARUERI'],
  pixCidade: ['natal_pix_cidade', 'BARUERI'],
  // links das logos (o painel troca; salvo em branco, a logo aparece sem link)
  linkCepac: ['natal_link_cepac', 'https://www.cepacbarueri.org.br/'],
  linkHealthscale: ['natal_link_healthscale', 'https://healthscale.com.br/'],
  linkIgreja640: ['natal_link_igreja640', 'https://igreja640.com.br/'],
  linkBlackhouse: ['natal_link_blackhouse', 'https://www.instagram.com/estudioblackhouse.alpha/'],
};
const PIX_KEY = '65698052000129';

// Ajuste nunca salvo usa o padrão; salvo em branco fica em branco (a equipe pode tirar um link). O settings.getMany não
// distingue os dois (devolve '' para o que falta), por isso a leitura é direta.
async function settings() {
  const keys = Object.values(SETTINGS).map(([k]) => k);
  const { rows } = await db.query('SELECT key, value FROM app_settings WHERE key = ANY($1)', [keys]);
  const saved = new Map(rows.map((r) => [r.key, r.value]));
  const out = {};
  for (const [name, [key, def]] of Object.entries(SETTINGS)) out[name] = saved.has(key) ? saved.get(key) : def;
  out.aberta = out.aberta !== 'false';
  return out;
}
async function saveSettings(values) {
  for (const [name, value] of Object.entries(values)) {
    if (!SETTINGS[name]) continue;
    await settingsSvc.set(SETTINGS[name][0], name === 'aberta' ? String(value === true || value === 'true') : String(value ?? '').trim().slice(0, 2000));
  }
}

async function pixFor(d) {
  const pix = require('./pix');
  const s = await settings();
  const copiaECola = pix.payload({ key: PIX_KEY, name: s.pixNome, city: s.pixCidade, amountCents: d.valor, txid: d.pix_txid });
  return { copiaECola, qrSvg: await pix.qrSvg(copiaECola) };
}

async function summary() {
  const { rows: [d] } = await db.query(
    `SELECT count(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
            count(*) FILTER (WHERE status = 'pendente' AND informou_pix_em IS NOT NULL)::int AS informaram,
            count(*) FILTER (WHERE status = 'confirmada')::int AS confirmadas,
            coalesce(sum(valor) FILTER (WHERE status = 'confirmada'), 0)::bigint AS total
     FROM natal_doacoes`);
  const { rows: [c] } = await db.query(
    `SELECT count(*) FILTER (WHERE ${FREE})::int AS disponiveis, count(*) FILTER (WHERE status = 'doada')::int AS doadas,
            count(*)::int AS total FROM natal_cartinhas`);
  return { pendentes: d.pendentes, informaram: d.informaram, confirmadas: d.confirmadas, totalConfirmadoCents: Number(d.total),
    disponiveis: c.disponiveis, doadas: c.doadas, cartinhas: c.total };
}

module.exports = {
  NOMES, PRESENTE_PADRAO, RESERVA_MIN, PIX_MIN, PIX_MAX, PIX_KEY, CENTAVOS_CAMPANHA,
  createCartinha, parseLote, createMany, generate, updateCartinha, removeCartinha, releaseCartinha,
  draw, current, another, availableCount, cartinhaCounts, sampleCartinhas, listCartinhas,
  createDonation, createAmbassador, ambassador, donationFor, informPaid, confirm, cancel, renameDonor, markEmailed, listDonations,
  lineEntries, lineNames, addLineNames, removeLineName,
  apoiadoras, saveApoiadora, setApoiadoraLogo, removeApoiadora, moveApoiadora,
  settings, saveSettings, pixFor, summary,
};
