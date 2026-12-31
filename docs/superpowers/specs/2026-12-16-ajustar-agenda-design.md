# Ajustar agenda: arrastar as estreias, revisar e salvar

**Pedido do dono (16/12/2026):** ver e ajustar a agenda dos episódios no calendário, arrastando e trocando de lugar, sempre com revisão
antes de salvar, porque a data aparece no site, no media kit, nos portais e no sistema. Aprovado no mesmo dia, com uma condição: os
posts já agendados ficam como estão, e o sistema avisa quem tenta mover um episódio que tem posts agendados.

## Como é
- `/calendario/estreias`, pelo botão **Ajustar agenda** do Calendário. Só estreias: episódio (`episodes.aired_on`) e convidado ainda sem
  episódio (`guests.premiere_on`), um por linha, nos dias em que o projeto costuma publicar (hoje, sexta). Dias vagos aparecem vazios.
- Arrastar para dia vago muda a data. Soltar sobre outro pergunta: trocar os dois, ou encaixar e empurrar os seguintes uma semana (a
  primeira semana vaga absorve). "Mudar data" faz o mesmo por toque e teclado, e aceita outro dia da semana.
- Nada grava antes de **Revisar e salvar**: de → para, alertas por item e onde aparece. Grava tudo numa transação; se uma data mudou
  nesse meio-tempo, nada é gravado e a tela diz qual.

## Regras
- Publicado não se move. O número do episódio não muda. Não dá para marcar dia que já passou.
- Posts agendados: aviso ao tentar mover (janela), no cartão movido e na revisão, com o caminho para eles. Nenhum post muda de dia.
- Outros alertas: patrocinador no episódio, data do portal fixada à mão, estreia antes da gravação, fora do dia de costume, dois no mesmo dia.
- Permissão: `episodes.write` (episódio) e `guests.write` (convidado), por projeto. Um aviso só para a equipe; nada vai ao convidado.

## Caminhos considerados
1. **Modo próprio dentro do Calendário, só com as estreias (escolhido).** Cada troca fica clara e não há como mexer em outra coisa.
2. Arrastar na grade do mês: mistura tarefas, contas e posts, só mostra três itens por dia e não arrasta de um mês para outro.
3. Tela separada em Episódios: duplicaria o que o calendário já mostra.

## Partes
- `src/services/premieres.js`: lista os itens com os alertas e grava. `src/public/agenda-estreias.js`: plano (trocar, empurrar) e tela;
  a parte do plano também roda no Node, para os testes. `src/views/calendar/estreias.ejs`. Testes em `test/ajustar-agenda.test.js`.
