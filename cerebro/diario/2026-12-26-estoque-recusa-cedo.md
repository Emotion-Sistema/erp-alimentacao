# 2026-12-26: recusa cedo do estoque, sem travar (plano G3, PR 1)

- Assunto da sessão: a fila na trava do estoque (`estoque_item ... FOR UPDATE`) no pico. Só a parte (a) do plano G3:
  recusar cedo, sem travar, quando não há saldo.
- Branch / PR: `fix/estoque-recusa-cedo`. Worktree `/home/user/wt-recusa-cedo`, banco `erp_recusa_teste`.

## O que foi pedido
Sem saldo, o envio da comanda e a reserva (reservar, Pagar da loja online, totem) recusam antes de entrar na fila da trava,
com o mesmo texto "Sem saldo: ..." e a mesma auditoria `sem_saldo`. Uma conta só para "quanto há para venda". Nunca com a
liberação do supervisor, com reserva ativa da rodada nem na confirmação do Pix ou do cartão.

## O que foi feito
- `estoque.ts`: `consumirNaTransacao` ganhou a opção `recusarSemTravar`. Logo antes de `travarItens`, lê os itens sem
  `FOR UPDATE` (`lerItens`) e faz a mesma conta. Três peças são as mesmas nas duas partes: `quantoHaParaVenda` (a conta
  pura: livre menos o reservado menos a margem, nunca negativo), `somarPorItemEArea` (a fração exata somada por item e
  área, arredondada uma vez) e `textoDaFalta` (o texto de cada item que falta).
- `pedidos.ts`: só `enviarRodada` liga a opção, e só sem liberação e sem reserva própria. `enviarRodadaNaTrx` ganhou um
  5º parâmetro opcional; a confirmação do pagamento online não o passa. `reservarRodadaNaTrx` roda o mesmo laço do que
  falta antes da trava (lendo os itens sem trava) e de novo depois, com a trava.
- `loja-pagamento.ts`, `totem-pedido.ts`, `apps/gestao/src/servidor/*`, `sessao.ts` e `segundo-fator.ts`: intocados.
- Testes novos (`estoque-recusa-cedo.teste.ts`, 11 casos contra PostgreSQL real, cada um termina com `conferirEstoque`
  vazio): a conta pura; o mesmo texto nas duas partes em 5 situações; os casos 1 a 7 pedidos (saldo 0 com a linha travada
  por outra conexão recusa em 118 a 235 ms; com saldo, espera e baixa uma vez; liberação espera; margem do delivery conta;
  corrida; reservar e Pagar online; Pix com livre 0 fora a própria reserva e Pix com o gerente desbloqueando o lote ao
  mesmo tempo).
- Sabotagens, todas vermelhas: sem a conferência cedo no envio (casos 1 e 4 demoram e falham); sem ela na reserva (5a e
  5b); ligada no Pix (7b falha); a conferência cedo esquecendo o reservado e a margem (o teste do mesmo texto e o caso 4);
  a conferência cedo recusando com saldo exato (casos 2, 4 e 6); a conta pura sem a margem (o teste da conta e o caso 4).
- Suítes `pedidos*`, `loja-pagamento`, `pix-concorrencia`, `totem-pedido`, `estoque*`, `clube-mesa*` e `disponibilidade`:
  23 arquivos, 392 testes, verdes (e, depois de juntar a main nova, 24 arquivos com `loja-pago-so-provedor`, 403 testes).
- Nota curta na decisão 0027 ("recusa cedo do estoque").

## Medida antes e depois (cenário f, a disputa; 1x e 5x)
Duas rodadas, main e branch uma logo depois da outra. Na 1ª a carga da máquina era bem diferente entre as duas (10 a 17
contra 5 a 13); vale a 2ª (3,5 a 10,8 contra 3,2 a 9,9), em que o tempo de cada rota foi separado por resposta com um
ajuste só local no `scripts/carga/medidas.ts` (desfeito, não commitado).

| Mediana (p50) | main 1x | branch 1x | main 5x | branch 5x |
|---|---:|---:|---:|---:|
| Enviar, recusado (409) | 1011 ms | 688 ms | 3415 ms | 2359 ms |
| Pagar online, recusado (409) | 1068 ms | 857 ms | 2767 ms | 1972 ms |
| Enviar, aceito (200) | 1128 ms | 840 ms | 4538 ms | 3019 ms |
| Máx. esperando trava (gestão / loja) | 9 / 7 | 8 / 1 | 9 / 9 | 8 / 8 |

Consistência ok nas 8 medições (nada negativo, uma baixa por rodada, 0 deadlock, 0 resposta 500). A melhora é de cerca de
30%, não mais: na disputa os 3N pedidos saem juntos e quase todos ainda veem saldo na leitura cedo, então entram na fila.
Os PRs seguintes do plano (a fila de conexões do envio, a espera máxima, a trava mais curta) atacam o resto.

## O que deu errado ou surpreendeu
- O 1º CI ficou vermelho nos meus casos 7a e 7b (parte 3): o CI testa o PR junto com a main mais nova, e nela já estava o
  PR 468 (a chave do carrinho guardada só como resumo). O teste procurava `loja_pedido.chave = chave` e não achava. Causa
  achada, não era instabilidade: juntei a main na branch (merge, sem forçar o push) e o teste passou a usar
  `loja_chave_resumo(chave)`, como o `loja-pagamento.teste.ts`. A conferência do 5b, que pela mesma razão passava sem
  conferir nada, também. Rodado de novo com a main nova: 24 suítes, 403 testes, verdes; lint e tipos verdes.
- No 5x, o "marcar item pelo celular da mesa" na disputa ficou mais lento na branch (p50 474 para 2164 ms; repetiu nas
  duas rodadas). Causa: `lancarPelaMesa` trava o pedido da mesa. Com as recusas cedo, a gestão libera conexões mais
  rápido, o envio de uma mesa chega antes à fila da trava do estoque segurando o pedido da mesa, e o próximo celular da
  mesma mesa espera atrás dele. É a espera dentro da trava, que os PRs 3 e 4 do plano encurtam; a consistência não muda.
- `pnpm tipos` em paralelo foi morto por falta de memória (código 137), com outras sessões na máquina. Um pacote por vez
  (`pnpm -r --workspace-concurrency=1 tipos`): todos passam.
- O atendente vê o texto curto da falta ("precisa X em Área"), porque a contagem é cega para quem não é da gestão.

## O que ficou pendente
- Revisão do `revisor` (é estoque) e o CI.
- PRs 2 a 6 do plano G3.

## 👉 Ficou para o responsável
- Nada desta vez.

## Skills usadas / skill que valeria criar
- `teste-idempotencia-estoque`, `checklist-pr`.

## Revisão do PR 490 (reprovado por 1 MÉDIO; o RC-01 continuou de pé)
- **MÉDIO 1, a conferência cedo lia em várias instruções sem trava** (o reservado, depois o em uso, depois o guardado).
  No READ COMMITTED, uma gravação entre elas juntava "antes" e "depois" e recusava venda que cabia (o revisor reproduziu com
  um Pix confirmado no meio e com uma transferência do guardado para o em uso). Correção: `fotoParaVenda`
  (`estoque-reserva-saldo.ts`) lê livre (em uso + guardado), reservado, margem e reservado online num único SELECT; os
  trechos de SQL do reservado são os mesmos de `reservadoAtivo` e `reservadoPelaLojaOnline`. Usada na conferência cedo do
  envio e nas duas passagens da reserva (o `livreParaVenda` da reserva também lia em duas instruções e saiu).
- Testes de corrida 8a (Pix confirmado no meio) e 8b (transferência no meio), com uma pausa DENTRO da leitura única
  (`pg_sleep`) que só existe com NODE_ENV=test e só no item escolhido. O teste confere que a gravação terminou durante a
  leitura. Sabotagem "voltar às leituras separadas, com a pausa entre elas": 8a e 8b vermelhos ("sem saldo" falso).
- B2: teste 7c (a reserva venceu, o pagamento foi no prazo, desbloqueio em andamento: a confirmação espera e sai paga).
  Sabotagem "tirar a guarda da opção" (`opcoes.recusarSemTravar === true`): 7c vermelho.
- B3: `RAPIDO_MS` de 5 s (a trava segura até o `finally`; sem a conferência cedo os casos 1, 4, 5a e 5b continuam
  vermelhos). A espera agora é provada pela fila da trava no PostgreSQL (`pg_stat_activity`, `wait_event_type = 'Lock'`
  no `travarItens`), e não só por "ainda não terminou em 500 ms".
- Observação do `statement_timeout` de 15 s do `erp_loja` na mesa do QR anotada no plano G3.
- Nota da 0027 reescrita com o que vale exatamente (um retrato só por item e área; o que ela não vê: gravação em andamento).

## Revisão 2 (aprovado; ajustes finais B1 e B2)
- B1: a pausa dos testes 8a, 8b e 8c passou a 5 s; a gravação começa no meio de uma das metades (1 s ou 3,25 s), com mais
  de 1,5 s de folga para terminar. Com a sabotagem "leituras separadas", 8a, 8b e 8c continuam vermelhos.
- B2: teste 8c no caminho da reserva (Pagar online de 6 com um Pix confirmado durante a leitura cedo: reserva os 6).
  Sabotagem só na reserva (a passagem cedo do `reservarRodadaNaTrx` com leituras separadas): só o 8c fica vermelho.
- Main nova juntada por merge (com o PR 499, que corrigiu o teste frágil da prestação de contas, o do "700").
