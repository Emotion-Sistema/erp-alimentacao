# 2026-12-26: espera máxima pela trava do estoque no envio (plano G3, PR 3)

- Assunto da sessão: a fila na trava do estoque (`estoque_item ... FOR UPDATE`) no pico. Só a opção (b) do plano G3, só no
  envio da comanda.
- Branch / PR: `fix/estoque-espera-maxima-envio`. Worktree `/home/user/wt-g3pr3`, banco `erp_g3pr3_teste`. Sem migração.

## O que foi pedido
O envio da comanda espera a trava do estoque no máximo 3 s (ERP_ESPERA_ESTOQUE_MS); passou, recusa com "Muitos pedidos ao
mesmo tempo com este item. Toque em Enviar de novo." sem gravar nada. Nunca no Pix nem no "Pagar" da loja e do totem (PR 5).
O cenário f da carga toca de novo.

## O que foi feito
- `packages/dominio/src/estoque-espera.ts` (novo): `esperaDoEstoqueMs` (100 a 10000, padrão 3000), `ESTOQUE_OCUPADO`,
  `MOTIVO_ESTOQUE_OCUPADO` e a tradução do 55P03 (`traduzirEsperaDoEstoque`).
- `estoque.ts`: `consumirNaTransacao` aceita `esperaMaximaMs` (por linha travada); `travarItensComEspera` guarda o `lock_timeout` de antes, liga
  com `set_config(..., true)` (SET LOCAL) só na instrução da trava e devolve o de antes logo depois.
- `pedidos.ts`: `enviarRodadaNaTrx` aceita `esperaMaximaDoEstoqueMs`; só `enviarRodada` liga (lê a variável antes de abrir a
  transação) e só ele traduz o 55P03. Pix, "pagar na entrega", convênio e reserva chamam sem a opção.
- `apps/gestao/instrumentation.ts`: valor errado na variável e a gestão não sobe (decidido; motivo na nota da 0027).
- Carga: `scripts/carga/cenarios.ts` toca em "Enviar" de novo (até 5 vezes, 300 ms) com `estoque_ocupado` ou `fila_do_envio`;
  `relatorio.ts` conta os toques; LEIA-ME atualizado.
- Nota na decisão 0027 ("espera máxima do estoque", continuação da nota da recusa cedo); linha no plano G3.
- Testes novos (contra PostgreSQL real; cada arquivo do domínio termina com `conferirEstoque` vazio):
  `packages/dominio/testes/estoque-espera-maxima.teste.ts` (11), 1 no `totem-pedido.teste.ts`, 2 no
  `apps/gestao/testes/fila-do-envio-api.teste.ts` (a rota com 409 `estoque_ocupado`; a partida da gestão).

## Sabotagens (todas vermelhas, desfeitas com `git checkout`)
1. Sem o SET LOCAL (a trava sem espera máxima): casos 1, 3 e 5 do domínio e a rota da gestão (esperam até a trava soltar).
2. Sem a tradução no `enviarRodada` (sai o 55P03 cru): casos 1, 3, 5 e a rota.
3. A espera máxima na confirmação do Pix: o caso 6 e o teste do totem.
4. A espera máxima na reserva (o "Pagar"): o caso 7 e o teste do totem.
5. Sem devolver o `lock_timeout` de antes depois da trava: o caso 4 (a trava seguinte da mesma transação sai com 55P03).
6. `set_config(..., false)` (SET de sessão, sem devolver): os casos 4, 5 (vaza para a próxima transação da conexão) e 7.
7. A gestão sem conferir a variável ao ligar: o teste da partida.

## O que foi decidido (e por quê)
- Variável errada: não sobe (como as filas do PR 2). Padrão silencioso esconderia o erro; recusar cada envio pararia a loja.
- Vale também com a liberação do supervisor e com reserva própria: quem envia é o atendente, que toca de novo.
- `reservarRodada` (sem rota) fica sem espera máxima: a reserva é do "Pagar" (PR 5).

## Revisão do PR 573 (aprovado; 3 ajustes)
- L1: a espera máxima é POR TRAVA de linha, não pelo envio inteiro: N itens disputados podem somar N x 3 s, mais até 5 s da
  fila do envio. Corrigido o texto da nota da 0027, do cabeçalho de `estoque-espera.ts` e do comentário de
  `travarItensComEspera`. O total no pico é o que o cenário f mede.
- L2: na tela do novo pedido (`NovoPedido.tsx`), qualquer recusa com a liberação aberta mantém o login e apaga a senha do
  supervisor. Teste de tela novo em `liberar-sem-saldo.spec.ts` (estoque ocupado e fila do envio cheia, respostas de mentira) e
  a senha errada agora confere a senha apagada.
- L3: merge da origin/main (com o PR 568).

## O que ficou pendente
- Revisão do `revisor` (estoque e concorrência) e o CI.
- Medida da carga (CARGA_CENARIOS=a,f CARGA_NIVEIS=1,5, main e branch no mesmo dia): não rodada; precisa da máquina sozinha
  (portas fixas 3580 a 3583 e banco `erp_carga_teste`). Medir também a mesa do QR (observação da revisão do PR 490).
- PRs 4 a 6 do plano G3.

## O que deu errado ou surpreendeu
- No teste novo do totem, o auxiliar que prende a trava devolvia a promessa de dentro de uma função `async`, e o `await`
  esperava a trava acabar (o Pagar passava em 160 ms). Corrigido devolvendo um objeto; causa minha, não instabilidade.
- Na rodada das suítes, o caso 4 do `fila-do-envio.teste.ts` (PR 2) ficou vermelho: ele segura a trava do estoque por mais
  de 3 s e esperava os 2 envios com conexão parados nela; com a espera máxima padrão, um deles já recusava com
  `estoque_ocupado`. Efeito esperado da mudança, não instabilidade: o caso mede só a fila do envio, então agora fixa
  ERP_ESPERA_ESTOQUE_MS em 10000 (o teto) só nele. Rodado de novo: 12 de 12.

## 👉 Ficou para o responsável
- Nada desta vez.

## Skills usadas / skill que valeria criar
- `teste-idempotencia-estoque`, `checklist-pr`.
