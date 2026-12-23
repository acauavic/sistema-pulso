# Foto com licença ou gerada por IA, e prévia dos modelos de notícia (2.35.0)

Pedido do dono em 23/12/2026: quando não houver imagem, poder gerar com IA (blog e redes); no blog, junto com uma pesquisa de imagem
que se possa usar, dando o crédito; e, ao aprovar uma notícia, ver o que cada modelo entrega.

## Jornada
Quem: produtora ou gestão. Quando: a matéria ou a capa saiu sem foto (ou com uma que não dá para usar). Abre **Escolher foto**, a busca já
vem feita com o assunto da peça, toca numa foto ou gera a cena, e usa. O crédito entra sozinho. Na mesma janela, leva a foto à outra peça.

## Abordagens
1. Só gerar com IA: sempre há imagem, mas em saúde a imagem inventada pesa na confiança, e o Instagram exige rótulo quando parece foto.
2. Só banco pago (Unsplash, Pexels): melhores fotos, mas pede conta e chave, e o Unsplash obriga a servir a foto do site dele.
3. **Banco livre primeiro, IA ao lado (escolhida)**: Wikimedia Commons e Openverse, sem chave, com autor e licença na resposta.

## Regras
- Licença: CC0, domínio público e CC BY em tudo. CC BY-SA só no blog (com texto por cima, a peça herdaria a licença). NC e ND nunca.
- Crédito obrigatório: "Foto: Autor / Banco, CC BY 4.0"; no blog, com link para a original e a licença. IA: "Ilustração gerada por IA".
- A prova fica em `image_assets` (autor, licença, página, quem escolheu, pedido e modelo da IA), mesmo se a foto sair da peça.
- O navegador recebe resultado assinado e devolve o token: o servidor não baixa endereço nem aceita licença vindos da tela.
- IA: padrão é ilustração; sem texto, marca, pessoa reconhecível nem ferimento. Com cara de foto, a janela lembra do rótulo do Instagram.
- 40 imagens por dia por projeto; 12 por pessoa a cada 10 min. US$ 0,034 por imagem.
- Prévia dos modelos: a própria notícia (título e foto) montada em cada modelo pelo motor das capas, sem IA; sem foto, o espaço dela em cinza.

## Limites conhecidos
- O Claude não gera imagem: a função "Gerar imagem" depende de crédito no Gemini.
- Openverse sem cadastro: 10 buscas por dia. O Commons responde "ocupado" com frequência (repete até 6 vezes).
- A licença não cobre direito de imagem de quem aparece: em matéria de doença, preferir objeto e lugar.
- Buscas em inglês trazem muito mais resultado; a IA já propõe os termos em inglês.
