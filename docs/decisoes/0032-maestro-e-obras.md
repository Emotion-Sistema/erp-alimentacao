# 0032: maestro e obras (vários chats sem se atropelar)

- Data: 03/12/2026
- Status: suspensa em 03/12/2026 pelo responsável ("vou manter tudo com um chat"); pode ser retomada, sugestão na E13/E14
- Assunto da sessão: por que o CI falha tanto e como organizar o trabalho em vários chats

## Contexto
- Fatos: 23 de 500 execuções do CI falharam até 03/12/2026; 12 em branches de chats paralelos sem
  combinação de arquivos; as demais por testes instáveis (hora do relógio, número procurado no texto
  inteiro, teste de tela da letra grande ainda sem causa). As 60 "canceladas" são normais (envio novo
  cancela o anterior).
- O chat único faz tudo em fila e enche; as frentes (15/11/2026) não tinham raias nem fila de junção.
- Respostas do responsável (03/12/2026): 1 maestro + 2 obras; o maestro abre as sessões sozinho; só a
  E11 por enquanto; plano no repositório e numa página.

## Decisão
Papéis, ciclo, raias, regras contra falha, mensagens e ordem estão em `docs/06-maestro-e-obras.md`.
Resumo: um maestro (único que fala com o responsável e escreve o cérebro central) planeja, reserva,
abre até 2 obras com `create_session`, junta um PR por vez e chama a conferência ao fim de cada parte.
Skills novas: `abrir-obra` e `conferencia-geral`. Prompts em `cerebro/frentes/prompts-maestro-e-obras.md`.

## Alternativas descartadas
- Um chat por setor (caixa, cozinha, estoque, site...): os setores dividem o mesmo núcleo (pedido,
  estoque, permissões); sem raia e sem fila, é o que gerou as falhas de 18/11 e 25/11.
- "Chat cérebro": chats não compartilham memória; só o Git é compartilhado. Um único escritor resolve.
- 3 obras: mais conflitos no núcleo do que ganho enquanto só a E11 anda.

## Consequências
- Mais velocidade (duas obras) com a `main` protegida por fila de junção e conferência.
- O maestro gasta contexto acompanhando; ele não constrói e usa `encerrar-sessao` (P3) para trocar de chat.
- As frentes antigas param; voltam como pacotes quando o responsável pedir.
- Depende de `create_session` e `send_message` entre sessões na nuvem. Se faltar, plano B: o maestro
  manda o P1 preenchido e o responsável cola num chat novo (única exceção à regra de colar só o P0).

## Critério de aceite e evidência
- Ciclo 1 da E11 termina com as duas obras juntadas sem nenhuma falha de CI na `main`.
- Conferência da parte sem problema grave.
- O responsável recebe uma mensagem por entrega, não avisos de andamento.
