// O que falta para o episódio andar, numa linha curta para o cartão do quadro ("faltam os textos", "com Adriel").
// Lê só colunas que a lista já traz (ver SELECT de /episodios): nada de uma consulta por cartão.
// tone: '' neutro (está com alguém, seguindo), 'warn' (parado esperando alguém agir), 'bad' (ajustes em aberto).
const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function pending(e) {
  const editor = first(e.editor_name);
  switch (e.status) {
    case 'pre_producao': {
      const r = e.roteiro_state;
      if (r === 'aprovada') return { text: 'roteiro aprovado · falta gravar', tone: '' };
      if (r === 'aprovacao') return { text: 'roteiro em aprovação', tone: '' };
      if (r === 'ajustes') return { text: 'ajustes no roteiro', tone: 'warn' };
      if (r === 'elaboracao') return { text: 'roteiro em elaboração', tone: '' };
      return { text: 'falta o roteiro', tone: 'warn' };
    }
    case 'gravado':
      return e.raw_files ? { text: 'falta liberar para edição', tone: 'warn' } : { text: 'falta subir o material bruto', tone: 'warn' };
    case 'disponivel_edicao':
      return { text: editor ? `na fila de ${editor}` : 'esperando editor', tone: editor ? '' : 'warn' };
    case 'em_edicao':
      if (e.open_comments) return { text: `${plural(e.open_comments, 'ajuste', 'ajustes')} em aberto${editor ? ` · ${editor}` : ''}`, tone: 'bad' };
      return { text: editor ? `com ${editor}` : 'em edição', tone: '' };
    case 'em_revisao':
      return { text: 'esperando revisão', tone: 'warn' };
    case 'em_finalizacao':
      if (!e.has_texts) return { text: 'faltam os textos', tone: 'warn' };
      if (e.covers && !e.covers_ok) return { text: 'falta aprovar a capa', tone: 'warn' };
      return { text: 'falta marcar como pronto', tone: 'warn' };
    case 'pronto_publicar':
      return e.aired_on ? { text: 'falta publicar', tone: '' } : { text: 'sem data de veiculação', tone: 'warn' };
    default:
      return null;
  }
}

module.exports = { pending };
