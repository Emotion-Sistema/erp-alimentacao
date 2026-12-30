# 30/12/2026: E30 PR 5b, aviso de vencimento das contas a pagar (H23)

- Migração **0205** (reservada pelo coordenador; conferida livre em todas as branches): `fin_conta_pagar_aviso` (chave conta
  e dia; só se acrescenta; só o worker grava, por coluna). Volta recusada com aviso registrado.
- `avisarVencimentosDasContasAPagar` (domínio, arquivo próprio), no worker de hora em hora (minuto 20, também ao subir).
- Hipóteses D33 a D35 na 0079 (quem recebe, a aprovar também avisa, a ordem atrasada, hoje, amanhã). D36 trocada pelo
  coordenador: "vence hoje" também avisa, uma vez por conta no dia, urgente.
- Testes: 4 do domínio, 3 da migração, o das tarefas do worker; 11 sabotagens, todas vermelhas.
- O PR 5 (748) entrou na main; o PR 5b abriu depois, com a main juntada (as migrações 0204, 0208 e 0209 já na main: a 0205 entra fora da ordem sem problema, só depende da 0197, da 0202 e de `aviso`).
- Revisão do 765 (aprovado; decisões do coordenador): o sistema resolve o aviso (pagamento da parcela inteira ou em parte,
  conta cancelada ou mudada; `fin_conta_pagar_aviso_resolvido_em` na 0205, lido por `RESOLVIDO_PELO_SISTEMA_EM`); cargos por
  extenso, com o programador (D33); os três tipos no catálogo da central com destino Contas a pagar; `lock_timeout` na ida; o
  aviso vale até o fim do dia da loja. Testes novos: gerente não sócio sem nada na caixa, fuso às 23h59 e 0h01, as quatro
  formas de resolver. 9 sabotagens novas, todas vermelhas.
- Terceira rodada do 765 (N1 a N5): versão nova só resolve se a parcela avisada mudou; pagamento por comparação de valores
  (teste com o pagamento numa transação aberta enquanto o aviso sai: o aviso espera a trava da conta pela chave estrangeira
  da marca e os dois gravam "no mesmo instante"); estorno faz o aviso voltar; a atrasada cita a parcela de hoje; UNIQUE no
  aviso. 5 sabotagens novas, todas vermelhas.
