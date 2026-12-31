# IA com principal e reserva (2.33.0)

Pedido do dono em 23/12/2026: usar também o Claude (capas, títulos, legendas, comentários, assistente), com um modelo principal e um de
reserva por função, ligar e desligar cada uma, e as rotas funcionarem com qualquer modelo.

## Jornada
Quem: gestão. Quando: quer trocar o modelo de uma função, desligar um gasto ou entender por que a IA parou. Próximo passo: abre
Gestão > Sistema > IA, vê em uma linha quem atende cada função, muda em Editar e volta ao que fazia. No dia a dia ninguém precisa abrir a
tela: a reserva assume sozinha e a gestão recebe um aviso.

## Abordagens
1. **Um provedor para a casa inteira** (só trocar a chave geral). Simples, mas a leitura de quadros e a resposta a comentário pedem
   modelos diferentes, e não há reserva.
2. **Serviço de fora que roteia** (um intermediário). Pouco código, mas é mais uma conta, mais um custo e os textos passam por mais uma empresa.
3. **Roteador próprio, por função** (escolhida). Uma camada (`services/ai.js`) recebe o pedido num formato só; cada provedor tem um tradutor.

## Peças
- `services/aiCatalog.js`: provedores, modelos (com preço e vigência), funções (grupo, o que pede, recomendado e por quê).
- `services/ai.js`: escolhe o modelo, tenta, passa para a reserva, avisa. É o único que as telas e os serviços chamam.
- `services/gemini.js` e `services/claude.js`: tradutores. O formato interno é o que o sistema já usava (o do Gemini).
- Ajustes em `app_settings.ia_rotas` (JSON, só o que difere do recomendado). Chave de API fica só no `.env`.
- Migração 121: `ai_usage.backup` e `ai_usage.cost_usd` (o custo é calculado e guardado na hora da chamada, pelo preço daquele dia).

## Regras da troca
- Sem crédito, chave recusada: passa direto para a reserva e o provedor fica 10 minutos em espera (por processo).
- Cota, sobrecarga, erro do provedor: duas tentativas na principal, depois a reserva; o modelo fica 1 minuto em espera.
- Demorou demais, recusou o conteúdo ou devolveu fora do formato: reserva.
- Os dois em espera: tenta assim mesmo. Sem reserva: as tentativas de sempre.
- Provedor sem chave é pulado: até a chave do Claude existir, tudo segue no Gemini.
- Texto ao vivo que cai no meio (assistente): a tela apaga e a reserva recomeça.
- Função desligada se comporta como "sem IA": o que não depende dela continua (a finalização ainda transcreve e separa quadros).

## Mapa recomendado
Por preço e tipo de tarefa, não por qualidade medida em teste.
- **Claude Sonnet 5.6, reserva Gemini**: ficha das capas, textos do corte, textos do episódio, Sugerir com IA, ideias, assistente.
- **Claude Haiku 5.5, reserva Gemini**: comentários, direct, resumo das mensagens, tarefa por voz (volume alto, texto curto).
- **Gemini, reserva Claude Sonnet 5.6**: leitura dos quadros (devolve a posição dos rostos, que é o que o Gemini já faz aqui).
- **Notícias e blog**: seguem o que já estava escolhido no servidor (`NEWS_MODEL`), agora com o Gemini de reserva.
- **Fora do roteador**: transcrição (Groq, só ela transcreve) e o desenho das capas (feito pelo próprio painel; a IA escreve os textos e lê a foto).

## Fora do escopo
Ligar as respostas automáticas a comentários: estão desligadas de propósito, pelo custo, e assim continuam.
