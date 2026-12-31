require('dotenv').config();

const env = process.env;
const isProd = env.NODE_ENV === 'production';
const port = Number(env.PORT) || 3100;

// YOURLS_LINK pode vir só com o host ("link.exemplo.com") ou com esquema.
function normalizeBase(value) {
  if (!value) return '';
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  return withScheme.replace(/\/+$/, '').replace(/\/yourls-api\.php$/i, '');
}

const config = {
  isProd,
  port,
  databaseUrl: env.PODCAST_DATABASE_URL || env.DATABASE_URL,
  appBaseUrl: (env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  // Onde ficam os convites públicos (/convite/:token). Padrão = mesmo host do painel;
  // pode ser outro domínio (ex.: https://kit.podcastpulso.com) apontando pro mesmo serviço.
  publicBaseUrl: (env.PUBLIC_BASE_URL || env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  sessionSecret: env.SESSION_SECRET,
  // Site do Pulso (podcastpulso.com): origens que podem ler os dados e mandar os formulários (lista separada por vírgula).
  // A primeira é o endereço do site (para onde os formulários sem JavaScript voltam).
  // Cloudflare Turnstile ("não sou robô") no login, recuperar senha, link do estúdio, plateia e formulários do site; sem as duas chaves, desligado
  turnstile: { siteKey: String(env.TURNSTILE_SITE_KEY || '').trim(), secret: String(env.TURNSTILE_SECRET_KEY || '').trim() },
  siteOrigins: String(env.SITE_ORIGIN || 'https://podcastpulso.com,https://www.podcastpulso.com').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
  sessionDays: 7,
  autoMigrate: env.AUTO_MIGRATE !== 'false',
  // Miniaturas da galeria do material: ficam no disco do servidor (volume no Docker), não no Backblaze.
  previewDir: env.PREVIEW_DIR || require('path').join(__dirname, '..', 'data', 'previews'),
  mailDryRun: env.MAIL_DRY_RUN === 'true', // dev/teste: registra o e-mail em vez de enviar
  // o nome que quem está de fora vê vem do projeto do item (projects.public_name, services/projects.publicName)
  appName: env.APP_NAME || 'Health Scale Studio', // nome do painel (a gerência); o que é público leva o nome do projeto
  // WhatsApp da produção (só dígitos, com DDI): destino dos botões do convite.
  // WhatsApp comercial (media kit): destino dos botões "Quero ser patrocinador" e "Falar com a equipe".
  whatsappPatrocinio: String(env.PATROCINIO_WHATSAPP || '5511971739061').replace(/\D/g, ''),
  whatsappProducao: String(env.PRODUCAO_WHATSAPP || '5511999788953').replace(/\D/g, ''),
  whatsappEstudio: String(env.ESTUDIO_WHATSAPP || '').replace(/\D/g, ''), // link do estúdio (material da gravação); vazio = só "Copiar link"

  brevo: {
    host: env.BREVO_SERVER || 'smtp-relay.brevo.com',
    port: Number(env.BREVO_PORT) || 587,
    user: env.BREVO_USER,
    pass: env.BREVO_CHAVE_SMTP,
    from: env.BREVO_EMAIL,
    fromName: env.BREVO_FROM_NAME || 'Podcast Pulso', // padrão do "De:"; o projeto pode ter o seu (projects.mail_from_name)
  },

  // Backblaze B2 (API S3). O endereço S3 é descoberto com a própria chave; BB_ENDPOINT força um endereço.
  b2: {
    keyId: env.BB_KEY_ID,
    appKey: env.BB_APPLICATION_KEY,
    bucket: env.BUCKET_NAME,
    endpoint: (env.BB_ENDPOINT || '').replace(/\/+$/, ''),
    prefix: env.BB_PREFIX || '', // prefixo dos nomes; vazio = o da própria chave
  },
  // Tamanho das partes do envio de arquivos grandes (padrão 16 MB; o Backblaze exige no mínimo 5 MB). Mudar só em teste.
  uploadPartBytes: Number(env.UPLOAD_PART_BYTES) || 16 * 1024 * 1024,
  // Gemini: sugestões de títulos, descrições e leitura de quadros.
  gemini: { key: env.GEMINI_KEY || env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-3.8-flash' },
  // Claude (Anthropic): busca diária das notícias da saúde (com busca na web) e os textos do carrossel.
  anthropic: { key: env.ANTHROPIC_API_KEY, model: env.NEWS_MODEL || 'claude-opus-5-5', writeModel: env.NEWS_WRITE_MODEL || env.NEWS_MODEL || 'claude-opus-5-5', hour: Number(env.NEWS_HOUR) || 6 },
  // Groq: transcrição de voz (Whisper large-v3).
  groq: { key: env.GROQ_APIKEY, model: env.GROQ_WHISPER_MODEL || 'whisper-large-v3' },
  // IA própria (o servidor da casa): transcrição dos episódios. A chave também pode ser cadastrada em Gestão > Sistema > IA.
  ownAi: { url: (env.IA_PROPRIA_URL || '').trim().replace(/\/+$/, '').replace(/\/v1$/, ''), key: env.IA_PROPRIA_KEY },
  // Meta Pixel das páginas públicas (plateia, patrocinador, convidado). O ID é público (vai no HTML); "off" desliga.
  // A plateia pode usar outro em Plateia > Ajustes.
  metaPixelId: env.META_PIXEL_ID === 'off' ? '' : (/^\d{5,20}$/.test(env.META_PIXEL_ID || '') ? env.META_PIXEL_ID : '1442878457199798'),

  // Confere se o vídeo editado do episódio é horizontal (ffprobe). Desligar só em teste.
  checkVideoFormat: String(env.VIDEO_FORMAT_CHECK ?? 'true').toLowerCase() !== 'false',
  // Upload-Post: publica nas redes. SEM UPLOAD_POST_LIVE=true nada é enviado (o painel monta e valida o pedido e marca como "simulado").
  // Zernio: alternativa ao Upload-Post para publicar (a gestão escolhe em Integrações). Sem ZERNIO_LIVE=true, só simula.
  zernio: { key: env.ZERNIO_API_KEY, base: (env.ZERNIO_BASE || 'https://zernio.com/api').replace(/\/+$/, ''), profileId: env.ZERNIO_PROFILE_ID || '', live: String(env.ZERNIO_LIVE).toLowerCase() === 'true' },
  uploadPost: { key: env.UPLOAD_POST_KEY, user: env.UPLOAD_POST_USER || 'default', live: String(env.UPLOAD_POST_LIVE).toLowerCase() === 'true', base: 'https://api.upload-post.com' },
  // Outstand (https://www.outstand.so/docs): terceira via para publicar. Sem OUTSTAND_LIVE=true, só simula.
  outstand: { key: env.OUTSTAND_API_KEY, base: (env.OUTSTAND_BASE || 'https://api.outstand.so').replace(/\/+$/, ''), live: String(env.OUTSTAND_LIVE).toLowerCase() === 'true' },

  // Web Push (alertas com o painel fechado). Gere o par com `npx web-push generate-vapid-keys`.
  push: {
    publicKey: env.VAPID_PUBLIC_KEY || '',
    privateKey: env.VAPID_PRIVATE_KEY || '',
    subject: env.VAPID_SUBJECT || 'mailto:contato@podcastpulso.com',
  },

  // Google Agenda: as gravações agendadas vão para o calendário do Pulso Podcast. Conta de serviço (JSON em uma linha ou em base64)
  // com acesso de edição ao calendário. Sem as duas variáveis, a integração fica desligada.
  google: {
    calendarId: env.GOOGLE_CALENDAR_ID || '',
    serviceAccount: env.GOOGLE_SERVICE_ACCOUNT_B64 || env.GOOGLE_SERVICE_ACCOUNT_JSON || '',
    eventMinutes: Math.max(15, Number(env.GOOGLE_EVENT_MINUTES) || 120),
    // Reuniões com patrocinador (convite e Meet pelo Google): e-mail da conta do Workspace em nome de quem a conta de serviço age
    // (delegação em todo o domínio, escopo calendar.events). Sem ele, as reuniões ficam só no painel, "aguardando autorização".
    subject: String(env.GOOGLE_IMPERSONATE || '').trim(),
  },

  // InfinitePay (checkout): links de pagamento da plateia. Handle = InfiniteTag (sem o $). O endereço do webhook leva um segredo
  // derivado do SESSION_SECRET (ou INFINITEPAY_WEBHOOK_SECRET). Sem o handle, a integração fica desligada.
  infinitepay: { handle: String(env.INFINITEPAY_HANDLE || '').replace(/^\$/, '').trim(), webhookSecret: env.INFINITEPAY_WEBHOOK_SECRET || '' },

  // SHORT_LINK_HOST: o próprio painel responde pelos links curtos nesse domínio (services/shortLinks.js) e YOURLS_LINK/KEY não
  // são usados no projeto padrão. Vazio = encurtador de fora (YOURLS).
  yourls: {
    base: normalizeBase(env.SHORT_LINK_HOST || env.YOURLS_LINK),
    key: env.YOURLS_KEY,
    internal: Boolean(env.SHORT_LINK_HOST),
  },
  // BLOG_HOST: o painel responde pelo blog pulso.news nesse domínio (routes/blogPublic.js). Vazio = sem endereço público.
  blogHost: String(env.BLOG_HOST || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, ''),
  // Encurtador de um projeto específico: YOURLS_LINK_<SLUG>/YOURLS_KEY_<SLUG> (ex.: YOURLS_LINK_PROJETO_100).
  // O projeto padrão usa as variáveis sem sufixo. Chave nenhuma fica no banco.
  // Conta de cada provedor por projeto: UPLOAD_POST_USER_<SLUG>, ZERNIO_PROFILE_ID_<SLUG>, OUTSTAND_ACCOUNTS_<SLUG>
  // (ids separados por vírgula). O projeto padrão usa as variáveis sem sufixo. Chave de API é uma só por provedor.
  socialEnv: (slug) => {
    const k = String(slug || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    return {
      uploadPostUser: String(env[`UPLOAD_POST_USER_${k}`] || '').trim(),
      zernioProfileId: String(env[`ZERNIO_PROFILE_ID_${k}`] || '').trim(),
      outstandAccounts: String(env[`OUTSTAND_ACCOUNTS_${k}`] || '').split(',').map((s) => s.trim()).filter(Boolean),
    };
  },
  yourlsEnv: (slug) => {
    const k = String(slug || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    return { base: normalizeBase(env[`YOURLS_LINK_${k}`]), key: env[`YOURLS_KEY_${k}`] || '' };
  },
};

config.siteBaseUrl = config.siteOrigins[0] || 'https://podcastpulso.com';
config.mailConfigured = config.mailDryRun || Boolean(config.brevo.user && config.brevo.pass && config.brevo.from);
config.storageConfigured = Boolean(config.b2.keyId && config.b2.appKey && config.b2.bucket);
config.geminiConfigured = Boolean(config.gemini.key);
config.anthropicConfigured = Boolean(config.anthropic.key);
config.groqConfigured = Boolean(config.groq.key);
config.ownAiConfigured = Boolean(config.ownAi.url && config.ownAi.key);
config.rabbit = { url: env.RABBITMQ_URL || '' }; // mensagens do chat; sem ele, tudo segue pelo Postgres
config.uploadPostConfigured = Boolean(config.uploadPost.key);
config.zernioConfigured = Boolean(config.zernio.key);
// Envio direto do navegador ao Backblaze (mais rápido: não passa pelo servidor). UPLOAD_DIRECT=false desliga e tudo volta a passar pelo servidor.
config.uploadDirect = String(env.UPLOAD_DIRECT ?? 'true').toLowerCase() !== 'false';
config.outstandConfigured = Boolean(config.outstand.key);
config.googleConfigured = Boolean(config.google.calendarId && config.google.serviceAccount);
config.googleMeetConfigured = Boolean(config.googleConfigured && config.google.subject);
config.infinitepayConfigured = Boolean(config.infinitepay.handle);
config.yourlsConfigured = Boolean(config.yourls.base && (config.yourls.key || config.yourls.internal));

function assertConfig() {
  const missing = [];
  if (!config.databaseUrl) missing.push('PODCAST_DATABASE_URL (ou DATABASE_URL)');
  if (isProd && !config.sessionSecret) missing.push('SESSION_SECRET');
  if (isProd && !env.APP_BASE_URL) missing.push('APP_BASE_URL');
  if (missing.length) {
    throw new Error(`Variáveis de ambiente obrigatórias ausentes: ${missing.join(', ')}`);
  }
  if (!config.sessionSecret) {
    // dev: segredo efêmero (sessões continuam válidas, só o CSRF muda ao reiniciar)
    config.sessionSecret = require('crypto').randomBytes(32).toString('hex');
  }
}

module.exports = config;
module.exports.assertConfig = assertConfig;
