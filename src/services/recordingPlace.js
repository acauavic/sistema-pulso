// Endereço e duração da gravação: o geral (app_settings) e o de quem já estava agendado quando o geral mudou "só daqui para frente".
const db = require('../db/pool');
const settingsSvc = require('./settings');

async function general() {
  const s = await settingsSvc.getMany(['lembrete_endereco', 'plateia_location']);
  return { address: s.lembrete_endereco || s.plateia_location, minutes: (await require('./googleCalendar').settings()).gravacao.minutes };
}
// O que vale para esta gravação. row (convidado ou sessão) precisa trazer recording_address e recording_minutes.
const placeOf = (row, base) => ({ address: row.recording_address || base.address, minutes: row.recording_minutes || base.minutes });
const BOOKED = { guests: "status = 'agendado' AND proposed_at > now()", recording_sessions: "status = 'planejada' AND starts_at > now()" };

// Antes de mudar o geral. all: as gravações já marcadas passam a seguir o geral; senão, guardam o endereço e a duração de agora.
async function beforeChange(all) {
  const g = await general();
  for (const [table, where] of Object.entries(BOOKED)) {
    if (all) await db.query(`UPDATE ${table} SET recording_address = NULL, recording_minutes = NULL WHERE ${where}`);
    else await db.query(`UPDATE ${table} SET recording_address = COALESCE(recording_address, $1), recording_minutes = COALESCE(recording_minutes, $2) WHERE ${where}`, [g.address, g.minutes]);
  }
}

module.exports = { general, placeOf, beforeChange };
