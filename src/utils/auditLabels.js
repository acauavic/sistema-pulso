// Auditoria legível: "corte.excluido" vira "Corte · excluído"; "convidado.etapa" vira "Convidado mudou de etapa".
// Código novo que não estiver no dicionário sai pelo caminho genérico (área + verbo com acento), nunca cru.
const AREAS = {
  abordagem: 'Abordagem', automacao: 'Automação', blog: 'Blog', busca: 'Busca', cadencia: 'Cadência', calendario: 'Calendário', capas: 'Capas',
  checklist: 'Checklist', convidado: 'Convidado', convidados: 'Convidados', convite: 'Convite', corte: 'Corte', episodio: 'Episódio',
  estoque: 'Estoque', estudio: 'Estúdio', ia: 'IA', metas: 'Metas', financeiro: 'Financeiro', integracao: 'Integração', kit: 'Media kit', lembretes: 'Lembretes', agenda: 'Agenda',
  lixeira: 'Lixeira', login: 'Acesso', newsletter: 'Newsletter', notificacoes: 'Notificações', patrocinador: 'Patrocinador', patrocinio: 'Patrocínio', pedido: 'Pedido',
  pauta: 'Pauta', perfil: 'Perfil', projeto: 'Projeto', piloto_semana: 'Agenda da semana', plano: 'Plano', plateia: 'Plateia', portal: 'Portal do convidado', publicacao: 'Publicação',
  rotina: 'Rotina', senha: 'Senha', tarefa: 'Tarefa', trabalho: 'Trabalho em segundo plano', usuario: 'Usuário', whatsapp: 'WhatsApp',
};
const WHOLE = {
  'api.chave_criada': 'Chave de API criada', 'api.chave_revogada': 'Chave de API revogada',
  'login.ok': 'Entrou no sistema', 'corte.textos_reescritos': 'Corte · textos reescritos pela IA', 'episodio.transcricao_pedida': 'Transcrição do episódio pedida', 'episodio.dossie': 'Dossiê do convidado editado', 'episodio.dossie_refeito': 'Dossiê do convidado refeito pela IA',
  'imagem.gerada': 'Imagem gerada por IA', 'imagem.usada': 'Foto de banco ou de IA usada na peça',
  'ia.provedor': 'Conta de IA ativada ou desativada', 'ia.chave': 'Chave de IA cadastrada ou trocada', 'ia.chave_removida': 'Chave de IA removida', 'ia.chave_servidor': 'IA voltou à chave do servidor', 'ia.todas': 'Modelo de IA trocado em todas as funções', 'ia.recomendado': 'IA voltou aos modelos recomendados',
  'ia.ligada': 'Função da IA ligada', 'ia.desligada': 'Função da IA desligada', 'ia.modelo': 'Modelo da função de IA alterado', 'blog.quando': 'Data da matéria no blog alterada', 'login.falhou': 'Tentativa de entrar que falhou', 'senha.alterada': 'Trocou a senha',
  'newsletter.criada': 'Edição da newsletter criada', 'newsletter.aprovada': 'Edição da newsletter aprovada', 'newsletter.desaprovada': 'Aprovação da edição retirada', 'newsletter.pronta': 'Edição pronta para sair',
  'newsletter.desarmada': 'Envio marcado da edição cancelado', 'newsletter.pausada': 'Envio da newsletter pausado', 'newsletter.retomada': 'Envio da newsletter retomado', 'newsletter.reenviada': 'Newsletter reenviada a quem falhou', 'newsletter.cancelada': 'Edição da newsletter cancelada',
  'newsletter.excluida': 'Edição da newsletter apagada', 'newsletter.teste': 'Teste da newsletter enviado', 'newsletter.ajustada': 'Notícias fora do ar tiradas da edição', 'newsletter.configurada': 'Blocos de inscrição da newsletter alterados',
  'newsletter.envio_configurado': 'Envio da newsletter configurado', 'newsletter.assinantes_exportados': 'Planilha de assinantes baixada', 'newsletter.assinante_convidado': 'Pedido de confirmação enviado pelo painel',
  'newsletter.dados_baixados': 'Dados de um assinante baixados', 'newsletter.dados_apagados': 'Dados de um assinante apagados (LGPD)',
  'convidado.etapa': 'Convidado mudou de etapa', 'patrocinador.etapa': 'Patrocinador mudou de etapa', 'episodio.etapa': 'Episódio mudou de etapa',
  'convidado.tambem_em_projeto': 'Convidado também em outro projeto', 'patrocinador.tambem_em_projeto': 'Negociação aberta também em outro projeto',
  'convidados.edicao_em_massa': 'Convidados editados em massa', 'convidados.importados': 'Convidados importados (planilha)',
  'capas.em_lote': 'Capas trocadas em lote', 'corte.para_revisao': 'Corte mandado para revisão', 'corte.voltou_da_revisao': 'Corte devolvido para conferir', 'corte.revisado': 'Corte marcado como revisado',
  'capas.para_revisao': 'Post mandado para revisão', 'capas.voltou_da_revisao': 'Post devolvido para conferir', 'capas.revisado': 'Post marcado como revisado', 'tarefa.voz': 'Tarefa criada por voz', 'trabalho.repetido': 'Trabalho em segundo plano repetido',
  'automacao.links': 'Links do direct alterados', 'piloto_semana.ajustado': 'Agenda da semana ajustada', 'kit.galeria_edita': 'Galeria do media kit editada',
  'patrocinio.regra_exclusivo': 'Regra do episódio exclusivo alterada', 'patrocinio.vagas': 'Vagas no media kit alteradas',
  'portal.link_email': 'Link do portal enviado por e-mail', 'portal.link_whatsapp': 'Link do portal enviado por WhatsApp',
  'financeiro.banco_ligado': 'Banco de horas do estúdio ligado', 'financeiro.banco_compra': 'Compra de horas do estúdio',
  'financeiro.comprovante': 'Comprovante anexado ao lançamento', 'financeiro.comprovante_tirado': 'Comprovante tirado do lançamento',
  'funcao.criada': 'Função criada', 'funcao.editada': 'Função alterada', 'funcao.duplicada': 'Função duplicada', 'funcao.padrao': 'Função voltou ao padrão', 'funcao.excluida': 'Função excluída', 'parceria.acordo': 'Acordo da parceria salvo', 'parceria.acerto': 'Acerto da parceria registrado', 'parceria.mes_fechado': 'Mês da parceria fechado', 'parceria.mes_reaberto': 'Mês da parceria reaberto', 'parceria.link': 'Link do extrato da parceria gerado', 'parceria.link_cancelado': 'Link do extrato da parceria cancelado', 'sessao.criada': 'Sessão de gravação marcada', 'sessao.editada': 'Sessão de gravação alterada', 'sessao.videos': 'Vídeos da sessão alterados', 'sessao.encerrada': 'Sessão de gravação encerrada', 'sessao.duracao': 'Duração da sessão corrigida', 'sessao.cancelada': 'Sessão de gravação cancelada', 'aprovacao.link': 'Link de aprovação gerado', 'aprovacao.cancelada': 'Link de aprovação cancelado', 'pauta.escrita': 'Pauta escrita', 'pauta.enviada': 'Pauta enviada para aprovação', 'pauta.ajustes': 'Pediram ajustes na pauta',
  'projeto.pessoas': 'Pessoas do projeto alteradas', 'capa.enviada': 'Capa pronta enviada', 'integracao.rede_ativada': 'Rede ativada para publicar', 'integracao.rede_desativada': 'Rede desativada para publicar', 'categoria.regras': 'Regras da categoria de vídeo alteradas',
  'estudio.material_recebido': 'Material do estúdio marcado como recebido', 'integracao.teste_email': 'Teste de e-mail', 'agenda.estreias': 'Agenda de estreias ajustada', 'agenda.convite_editado': 'Convite da agenda alterado', 'link_curto.criado': 'Link curto criado', 'link_curto.editado': 'Link curto alterado', 'integracao.teste_infinitepay': 'Teste da InfinitePay',
};
const WORDS = {
  excluida: 'excluída', excluido: 'excluído', atribuido: 'atribuído', lancado: 'lançado', visualizacao: 'visualização', reuniao: 'reunião',
  reunioes: 'reuniões', edicao: 'edição', video: 'vídeo', duracao: 'duração', patrocinio: 'patrocínio', calendario: 'calendário', pagina: 'página',
  inscricao: 'inscrição', email: 'e-mail', whatsapp: 'WhatsApp', google: 'Google', outstand: 'Outstand', sync: 'sincronização',
  opcoes: 'opções', provedor: 'provedor', rotas: 'rotas', ok: 'ok',
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function auditLabel(action) {
  const a = String(action || '');
  if (WHOLE[a]) return WHOLE[a];
  const [area, ...rest] = a.split('.');
  const verb = rest.join(' ').split('_').map((w) => WORDS[w] || w).join(' ').trim();
  const who = AREAS[area] || cap(area.replace(/_/g, ' '));
  return verb ? `${who} · ${verb}` : who;
}

const ENTITIES = { clip: 'Corte', guest: 'Convidado', sponsor: 'Patrocinador', episode: 'Episódio', task: 'Tarefa', user: 'Usuário', publication: 'Publicação',
  cover: 'Imagem', request: 'Pedido', rule: 'Automação', settings: 'Configuração', fin_entry: 'Lançamento', fin_hour_pack: 'Banco de horas', stock_item: 'Estoque', plateia: 'Plateia' };
const entityLabel = (e) => ENTITIES[e] || (e ? cap(String(e).replace(/_/g, ' ')) : '');

module.exports = { AREAS, auditLabel, entityLabel };
