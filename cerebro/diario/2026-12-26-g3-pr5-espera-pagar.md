# 2026-12-26: espera máxima no Pagar da loja online e do totem (plano G3, PR 5)

- Assunto da sessão: a fila na trava do estoque no pico. Só a opção (b) no caminho da reserva do "Pagar".
- Branch / PR: `fix/estoque-espera-maxima-pagar`. Worktree `/home/user/wt-g3pr5`, banco `erp_g3pr5_teste`. Sem migração.

## O que foi pedido
A espera máxima do PR 3 também no "Pagar" da loja online e do totem. Recusado: sem cobrança, reserva, senha nem pontos;
frase simples para tocar de novo; idempotência e corridas; rota pública só com motivo simples. NUNCA na confirmação do Pix.

## O que foi feito
- `pedidos.ts`: `reservarRodadaNaTrx` aceita `esperaMaximaMs` (usa a `travarItensComEspera` do estoque, agora no `motorDoEstoque`).
- `loja-pagamento.ts` e `totem-pedido.ts`: leem ERP_ESPERA_ESTOQUE_MS antes da transação e passam para a reserva; o 55P03
  vira "Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo." só fora da transação (no `.catch` do Pagar da
  loja, antes dos outros reconhecimentos; num `.catch` novo no totem).
- `estoque-espera.ts`: a frase do Pagar e `traduzirEsperaDoEstoque(e, "enviar" | "pagar" | "totem")`.
- `instrumentation.ts` da loja e do totem: variável errada, não sobe.
- Rotas públicas: só o erro e a frase (a loja não ganha o motivo `estoque_ocupado` nos `MOTIVOS_PUBLICOS`; o totem já era assim).
- Carga: o cenário f toca no "Pagar" de novo pela frase. Nota na 0027; linha no plano G3.
- Testes (PostgreSQL real, `conferirEstoque` vazio): `estoque-espera-maxima-pagar.teste.ts` (4, papel erp_loja); totem
  (o teste do PR 3 "o totem NÃO tem" virou o do PR 5); rotas da loja e do totem (409 e a partida). O caso 7 do PR 3 ("o Pagar
  da loja espera") saiu: agora o Pagar recusa; o caso 6 (a confirmação do Pix espera) ficou.

## Sabotagens (todas vermelhas, desfeitas com `git checkout`)
1. Pagar da loja sem a espera. 2. Pagar do totem sem a espera. 3. Loja sem a tradução. 4. Totem sem a tradução.
5. A espera na confirmação do Pix (caso 6 e o do totem). 6. A loja mostrando o motivo na rota. 7. Loja sem conferir ao
ligar. 8. Totem sem conferir ao ligar.

## Revisão do PR 612 (aprovado; 3 ajustes)
- L1: pagar na entrega (`entregas-na-entrega.teste.ts`) e "a empresa paga tudo" (`loja-convenio.teste.ts`) com a trava presa
  menos que a espera (passa: uma baixa, um ticket, um evento do ticket) e mais (recusa sem pedido, reserva, baixa, ticket nem
  outbox; no convênio, sem desconto nem fatura, e o limite do convênio não muda; a mesma chave depois vai uma vez).
  Sabotagens "loja sem a espera" e "loja sem a tradução": os dois de "mais" ficam vermelhos.
- L2: o cenário do convênio grava desconto e fatura no Pagar, então a contagem dessas tabelas na recusa não fica trivial.
  Clube e troca de pontos não entraram (o cenário pede muita montagem; a contagem do teste 1 já confere as tabelas da troca).
- L3: merge da origin/main.

## O que ficou pendente
- Revisão do `revisor` e o CI.
- Medida da carga (CARGA_CENARIOS=a,f CARGA_NIVEIS=1,5): precisa da máquina sozinha.
- PR 6 (opcional) do plano G3.

## 👉 Ficou para o responsável
- Nada desta vez.

## Skills usadas / skill que valeria criar
- `teste-idempotencia-estoque`, `checklist-pr`.
