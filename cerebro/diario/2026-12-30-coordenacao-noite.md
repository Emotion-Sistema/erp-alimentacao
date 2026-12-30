# 2026-12-30: coordenação, noite de 29/12 e madrugada de 30/12

- Assunto da sessão: coordenação de vários agentes em paralelo (continuação de `diario/2026-12-29-coordenacao-tarde-2.md`).
- Branch / PR: este registro em `docs/cerebro-noite-2912`. Nada publicado em produção.

## O que foi pedido
- Seguir a ordem nova ("a todo vapor, mas finalizar etapas"). Às ~03h de 30/12 o responsável foi dormir: "se aparecer alguma
  pergunta, responda o que vc recomendar e amanhã me fala. Continue a todo vapor fazendo tudo aí."

## O que foi feito (juntados, conferido no GitHub pelo `merged_at`)
- 710 mesa pelo QR (limites, chamado calado avisa sozinho; 0196); 714 Clube no pagar na entrega (pontos no Pago do caixa; 0190);
  727 E30 PR 2, contas a pagar, lançar (0197); 723 E30, contas e saldo inicial só de sócios e administrador; 736 E30 PR 3, contas
  a pagar, aprovar (0200); 718 E32 PR 2 (escala de receita e rendimento); 728 auditoria sem o financeiro (regra pela ação, Clube,
  estornos, guarda); 711 leves dos PRs 692 e 693; 733 ficha dos membros (pontos = ganho menos estorno); 725 cérebro da noite.
- Testes e CI: 716 (link vencido), 724 (fila da TV num banco só dele; era a causa da `main` vermelha), 726 (loja-convenio com mesa
  livre), 729 (teste da 0185 volta só a própria), 731 (testes de tela do totem com relógio parado), 734 (espaco-das-telas), 738
  (caixa parado), 739 (senha do dia: o dia contado uma vez e guarda depois de cada arquivo).

## Em revisão ou correção (abertos)
- 696 totem L13/L14: reprovado na rodada 4 (Recomeçar com cobrança guardada paga mostrava o pedido novo como pago); em correção.
- 715 S2 outbox da loja (0198): aprovado com leves L1-L4, em ajustes.
- 719 G2 pagamento online preso (0195): aprovado na rodada 3, auto-merge ligado, ainda não juntado. Sobras em `fix/pix-preso-pendencias`.
- 730 E33 PR 2 (vendas): reprovado 2x (1ª: texto livre do motivo chegava ao supervisor e pedido inteiro cancelado virava N itens;
  2ª: clique sem pessoa nos descontos e teste com 2 itens). O 742 (E33 PR 3, Tempos) espera o 730.
- 732 caixa, sangria e suprimento sem lançar em dobro: reprovado 2x na conferência (fechar durante o envio; uma pendência só;
  navegação apaga a pendência; recusa atrasada). Em correção.
- 735 escalonamento do chamado (0199): reprovado (âncora presa depois do urgente; conta sem comanda multiplicava avisos); precisa
  recriar `aviso_confere_loja` depois do 715.
- 737 boas-vindas no pagar na entrega (0201) e 741 (rótulo "pagar na entrega" na ficha): em revisão.
- 740 E30 PR 4, pagar (0202): aberto. S3 (a loja não escolhe o `id`; 0203) em construção em `fix/seg-s3-id-da-loja`.

## O que foi decidido
- Responsável: P1 "Programador aprova" contas a pagar (sócios e programador); caso raro do brinde de boas-vindas: "Ganha no
  próximo"; conta paga no cartão da empresa fica paga no dia (a fatura vira conta separada); quem registrou o pagamento pode
  estornar, com motivo; chamado do garçom "Normal no começo" (1º aviso e reforço dos 3 min normais, urgente aos 6 min); autorizou
  registrar a correção do caixa (o modo automático tinha negado o commit, provável falso positivo; não foi contornado).
- Coordenador: totem fora da desistência do Pix; cartão aguardando fica incerto até 60 min; só erro "inválida" do provedor conta
  para desistir; quem gravou qualquer versão da conta não aprova (D14); auditoria da aprovação visível a quem tem `financeiro.ver`;
  mesma linha digitável é recusada em parcela aberta; sem texto livre do motivo para quem não tem `usuarios.gerenciar`; itens de
  pedido cancelado agrupados; reabrir o caixa reaproveita a pendência e a chave, com aviso, guardadas por turno; boas-vindas sem
  retroativo, valendo o "primeiro enviado"; aviso em degrau 2 deixa de ser âncora; mesa sem celular com conta aberta não cria outro aviso.
- Migrações renumeradas: 715 = 0198; boas-vindas = 0201; E30 PR 3 = 0200 (a 0186 não servia); chamado = 0199.

## O que ficou pendente
- Os abertos acima. Fila: otimizar `painel_fila` (3.017 contas no dia = 5,5 s por chamada; medir antes e depois); `infra/producao`
  passar `ERP_CHAVE_IP_LOJA` à loja (E23); cartão incerto com provedor desligado (pendência 1 do PR 461); frase "Só os sócios
  aprovam" (o programador também aprova); conferir a E30 com um boleto e uma conta de consumo reais (adendo 0079, fora dos testes).
- Página "Andamento do ERP" atualizada (resumos v33 e v34).

## O que deu errado ou surpreendeu (lições)
- Migração que depende de tabela de outra precisa de número MAIOR: a 0186 foi recusada para o E30 PR 3 porque depende da 0197.
- Teste de tela não pode importar de `apps/gestao/src` sem pôr o destino em `scripts/ci/areas.teste.sh` (o 734 caiu nisso).
- A guarda da auditoria roda no fim da rodada: confira a saída do comando, não só a linha "Tests".
- O container reiniciou de madrugada e os relatórios dos agentes não chegaram: recuperar pelos arquivos `.output` das tarefas.
- Uma decisão do coordenador ("sem resposta" contar para desistir do Pix) foi derrubada pelo revisor: cancelaria Pix ainda no prazo.

## 👉 Ficou para o responsável
- Continuam abertos em `para-voce-fazer.md`: vídeos do pendrive na TV, senha impressa, aviso no celular (Android e iPhone).

## Skills usadas / skill que valeria criar
- `encerrar-sessao` (passo 1).

## Madrugada de 30/12 (depois do PR 743)

### Juntados (conferido no GitHub pelo `merged_at`)
- 741 ficha dos membros, rótulo certo do pagar na entrega (entrou logo antes do 743).
- 719 G2, pagamento online preso conta os erros e desiste com alerta (migração 0195).
- 715 S2, a loja pública só grava na fila o que é dela (migração 0198; voltou para 0198 depois de se renumerar para 0203 por engano).
- 696 totem L13/L14 (espera do cartão diz quanto falta; "sem confirmação" por pedido), aprovado na rodada 6. T5 ~98%.
- 745 testes do totem (entrada da conta e aviso de mais de 30 min no Recomeçar; eram os leves L1/L2 do 696).

### Aprovados, com auto-merge ligado, à espera do CI
- 730 E33 PR 2, vendas (aprovado na rodada 3).
- 732 caixa, sangria e suprimento sem lançar em dobro (aprovado). Sobras L1 (outra aba apaga a pendência) e L2 em `fix/caixa-pendencia-outra-aba`.
- 735 escalonamento do chamado do garçom (0199; aprovado na rodada 2). Leves L1 a L4 em ajuste.
- 737 boas-vindas no pagar na entrega (0201; aprovado na rodada 3). Sobras: impasse 40P01 entre cancelamento e confirmação (já na
  `main`) e L1 do convênio sem conferir se o Clube está ligado (reserva 0206), em `fix/cancelamento-ordem-das-travas`.
- 740 E30 PR 4, contas a pagar, pagar (0202; aprovado na rodada 2).
- O CI do 732 e do 737 ficou vermelho no teste `loja-outbox-aviso` (mesa), que veio do 715; causa sendo corrigida em `fix/teste-loja-outbox-mesa`.

### Em correção
- 742 E33 PR 3, aba Tempos: reprovado (atraso médio errado; prometido arredondado duas vezes).
- 744 Pix preso, sobras do 719 (sem migração): reprovado (pedido ia para a cozinha horas depois; cobrança expirada depois de paga travava o totem).
- Em construção: S3 (`fix/seg-s3-id-da-loja`, 0203), E33 PR 4 venda perdida (0204), E30 PR 5 (tela) e PR 5b alerta de vencimento
  (0205), `feat/cartao-menor-preco` (preço com obrigatória nos cartões, aprovado).

### Decisões do coordenador com a autorização do responsável
O responsável, ao ir dormir: "se aparecer alguma pergunta, responda o que vc recomendar e amanhã me fala". Tudo abaixo é
reversível e precisa do "ok" ou da mudança dele.
1. **Brinde de boas-vindas:** pedido pago enquanto o presente ainda está de pé também recebe a marca (se o 1º for cancelado, o próximo
   pago ganha); no convênio, igual se for simples (senão vira pendência); se a marca for recusada, recalcula de quem é a vez.
2. **Fim "desta tela" no totem:** só quando a cobrança é do pedido exatamente como está (número, revisão e total); se não for, aparece
   "Senha do pedido anterior… É seu?". Vale também para o cartão guardado.
3. **Estorno do pagamento de conta:** pode estornar quem registrou o pagamento OU os sócios e o programador; os demais são recusados.
4. **Pix do totem:** a gerência é avisada se o Pix fica "aguardando" 30 min depois do pago visto.
5. **Pago visto no totem:** espera no máximo 30 min; depois encerra "sem confirmação", cancela o pedido, o pagamento que chegar tarde vai
   para devolução; o totem mostra "Não conseguimos confirmar" e libera.
6. **Chamado do garçom:** o gatilho aceita normal ou urgente no chamado da loja (atualiza sem quebrar o botão); a trava "em aberto" vale
   para todos os motivos de quem não entrou; um par de reforços por cadeia.
7. **D26 (E30 PR 4, L4):** desconto de 100% numa conta é aceito (tratado como hipótese).
- Ajustes técnicos menores do coordenador: no caixa, a pendência é lida na hora, guardada por turno, e o erro 401 não a apaga (732); na
  aba Tempos, a média de atraso conta só as atrasadas e o prometido arredonda uma vez, como no Acompanhe (742).

### Lições
- Só usar número de migração reservado pelo coordenador: o 715 se renumerou sozinho para 0203 e colidiu com o S3.
- Juntar um PR pode deixar outros vermelhos: o teste novo do 715 derrubou o CI do 732 e do 737. Depois de cada junção, olhar o CI dos abertos.
- O "fim desta tela" do totem levou 6 rodadas: comparar o pedido inteiro (número, revisão e total), não só o número.
- Uma pendência citada no resumo antigo ("Totem A1/19/21/22") perdeu a origem; procurar depois e sempre escrever de onde vem cada item.
- A 0183 ficou livre (o 715 usa a 0198).
