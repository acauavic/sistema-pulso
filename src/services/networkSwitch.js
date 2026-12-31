// Redes ativas e desativadas (Integrações > Contas das redes). Cada projeto liga e desliga as redes dele: a rede desativada não
// aparece como opção na hora de publicar (corte, Novo post, episódio, Publicar em massa, agenda da semana e reenvio), o servidor
// recusa um envio novo para ela e a vigia das contas não avisa quando ela cai. O que já estava agendado continua como estava.
// Guardado em app_settings, `redes_desligadas` (projeto padrão) ou `redes_desligadas:<id>`: a lista das redes desligadas.
const settings = require('./settings');

const KEY = 'redes_desligadas';
const NETS = () => Object.keys(require('./uploadPost').PLATFORMS);

async function offOf(projectId = null) {
  let list = [];
  try { list = JSON.parse((await settings.getFor(KEY, projectId)) || '[]'); } catch { list = []; }
  return Array.isArray(list) ? list.filter((n) => NETS().includes(n)) : [];
}
const isOn = async (projectId, network) => !(await offOf(projectId)).includes(network);
// Só as redes ativas da lista, na mesma ordem.
async function activeOf(projectId, list) {
  const off = await offOf(projectId);
  return list.filter((n) => !off.includes(n));
}
// Para as listas que valem para vários projetos ao mesmo tempo (Publicar em massa, agenda da semana em "Todos os projetos"):
// some só a rede desligada em todos eles.
async function offInAll(pids) {
  const ids = (pids && pids.length ? pids : [null]);
  const lists = await Promise.all(ids.map((id) => offOf(id)));
  return lists.reduce((acc, l) => acc.filter((n) => l.includes(n)), lists[0] || []);
}
async function setActive(projectId, network, active) {
  if (!NETS().includes(network)) return { error: 'Rede desconhecida.' };
  const off = new Set(await offOf(projectId));
  if (active) off.delete(network); else off.add(network);
  await settings.setFor(KEY, projectId, JSON.stringify([...off]));
  return { ok: true };
}
const label = (n) => require('./uploadPost').PLATFORMS[n]?.label || n;
// Frase do erro quando alguém tenta publicar numa rede desativada.
const refusal = (nets) => `${nets.map(label).join(' e ')} ${nets.length === 1 ? 'está desativada' : 'estão desativadas'} em Integrações > Contas das redes. Ative lá para publicar.`;

module.exports = { KEY, offOf, isOn, activeOf, offInAll, setActive, refusal };
