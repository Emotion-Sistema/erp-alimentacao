# 30/12/2026: E30 PR 5, a tela das contas a pagar

- **Tela** `/financeiro/contas-a-pagar` ("Contas a pagar", `financeiro.ver`), lista padrão com gaveta, linha 75 do inventário
  da 0042, no menu do Financeiro e no menu agrupado. Sem migração.
- **Agenda (D27):** A pagar (padrão), Atrasadas, Vence hoje, Próximos 7 dias, A aprovar, Pagas e Canceladas, pelo vencimento da
  primeira parcela que falta pagar e pelo dia da loja (`naVisaoDaContaAPagar`, no comum). Números do topo que abrem a visão.
- **Gavetas:** o formulário (lançar e mudar, com motivo; a linha do boleto preenche vencimento e valor, D29) e a conta (abas
  Conta, Pagamentos, Anexos, Histórico; aprovar, registrar pagamento, mudar, cancelar, estornar, anexar). Cada envio leva a
  chave, que muda só depois de 2xx. O aviso do servidor no reenvio de pagamento estornado (L5 do 740) aparece na gaveta.
- **Domínio:** a lista ganhou `faltaCentavos` e `proximoVencimento`; o detalhe, `podeEstornar` em cada pagamento (a regra
  da D23); `somarDias` reaproveitado de `empresas-comum`. A tela lê `situacao=em_aberto` (até 500) e as 200 mais novas.
- **Testes:** `financeiro-contas-a-pagar-tela.teste.ts` (visões, falta e próximo vencimento, podeEstornar por cargo);
  `testes-tela/contas-a-pagar.spec.ts` (12: agenda, lançar, aprovar/pagar/estornar/reenvio, estados, tamanhos e temas, quem
  pode, Estornar só para quem pode); `cascas.spec.ts` e `menu-agrupado.spec.ts` passam com o item novo.
- **Sabotagens:** 6 no domínio e 1 na tela (o Estornar para qualquer um), todas vermelhas, desfeitas por cópia.
- **Hipóteses D27 a D32** na 0079. O alerta de vencimento (H23) vai no PR 5b, migração 0205 (reservada pelo coordenador).
