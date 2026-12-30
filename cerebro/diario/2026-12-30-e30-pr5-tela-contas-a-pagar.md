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

## Revisão do PR 748 (reprovado no head 2b900a65; decisões do coordenador)
- **B1:** lançar, mudar e pagar guardados na aba ANTES de enviar (`pendencias-das-contas.ts`, a regra do caixa do PR 732): uma
  pendência por ação e alvo (lançar por aba, mudar por conta, pagar por conta e parcela) e por pessoa; volta com o mesmo
  conteúdo e a mesma chave; some só com 2xx ou 409; depois de qualquer falha a conta e a lista são lidas de novo. Testes de
  tela com a resposta cortada (lançar e fechar a gaveta; pagar e tocar em Voltar): uma gravação só.
- **B2:** a agenda é por parcela em aberto (`emAberto`, `parcelasDaVisao`, `faltaNaVisao`); D27 corrigida na 0079.
- **Leves:** L1 último dia do mês seguinte; L2 o corte de 500 em aberto fica com as mais antigas e avisa, Pagas e Canceladas
  leem à parte; L3 só custo, despesa e investimento; L4 boleto trava vencimento e valor (D29 corrigida); L5 número na gaveta e
  na busca; L6 Lançar secundário com gaveta aberta; L7 paginação; L8 botões do pagamento no rodapé; L9 comentários das chaves.
- O teste de tela das contas cancela (com motivo) as contas em aberto de outros arquivos antes dos dados: os números do topo
  somam tudo que está em aberto.
- CI do head 72931116, Testes de tela (4): com os testes novos, o `pendrive.spec` passou a abrir o seu pedaço da rodada, junto
  do `site.spec`. Reproduzido rodando os dois sozinhos: o pendrive dependia de um arquivo antes deixar a loja aberta (às 7h a
  lista "à venda agora" vinha vazia) e o produto dele com "bacon" no nome dava dois resultados na busca do site. Agora o
  pendrive abre a loja enquanto roda (e devolve o horário) e o produto não tem mais "bacon". Os dois juntos: 38 passaram.

## Segunda rodada da revisão do PR 748 (aprovado; ajustes antes de juntar, decisões do coordenador)
- L1: o 409 traz `dados.codigo` (`ja_gravado`, `versao_mudou`); a tela decide pelo código, nunca pelo texto.
- L2: recusa clara (4xx que não é 401, inclusive o 409 `versao_mudou`) apaga a pendência quando a chave foi enviada uma vez
  só (a contagem do caixa, #754); "Descartar este envio", com confirmação.
- L3: a chave já enviada vai direto ao servidor (sem "passa do que falta"). L4: a resposta atrasada da gaveta fechada só relê.
- L5 (busca de Pagas e Canceladas no servidor) anotado na 0079 para depois.
- Testes de tela novos: versão mudou com zero pagamentos, parcela paga por outra pessoa, boleto repetido, Descartar, reenvio
  direto e resposta atrasada; unidade da regra das pendências; domínio dos códigos do 409.
