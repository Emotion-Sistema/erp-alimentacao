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

## Fim da madrugada de 30/12 (depois do PR 746)

### Juntados (conferido no GitHub pelo `merged_at`, horário UTC)
- 746 cérebro da madrugada (07:39), 730 E33 PR 2, vendas (07:33), 740 E30 PR 4, pagar (0202; 07:40), 747 teste `loja-outbox-aviso`
  com mesa sem chamado recente (07:54), 735 escalonamento do chamado do garçom (0199; 08:12), 737 boas-vindas no pagar na entrega
  (0201; 08:14), 732 caixa, sangria e suprimento sem lançar em dobro (08:15), 744 Pix preso e pago visto com prazo de 30 min (08:21),
  742 E33 PR 3, aba Tempos (08:32), 750 S3, a loja e o totem não escolhem o id nem a hora (0203; 09:43).

### Aprovados, à espera do CI
- 753 restos do Pix pago visto (0207): aprovado; leves L1 a L4 no mesmo branch. O CI caiu de novo no `loja-outbox-aviso`; a causa
  vai no 756.
- 755 testes que dependiam da ordem (calculadoras, loja-avisos, pedidos-comanda) e 756 teste da mesa "em aberto": só testes, auto-merge ligado.

### Em correção ou revisão
- 748 E30 PR 5, tela das contas a pagar: reprovado (pagamento ou conta em dobro ao fechar o formulário; visões pela 1ª parcela).
- 751 preço do cartão com a escolha obrigatória: reprovado (adicional repetível contava 2 vezes no cartão).
- 752 ordem das travas no cancelamento (0206): reprovado (conta do Clube x fatura do convênio).
- 749 E33 PR 4, venda perdida (0204): aberto; recebe também os leves L1 a L3 do 742.
- 754 caixa com outra aba (pendência não some com outro operador): em revisão.
- Em construção: E30 PR 5b, aviso de vencimento (0205, depois do 748); S4, a loja planta a chave da baixa (0208, `fix/seg-s4-chave-da-baixa`,
  falha GRAVE que já existia: trava a rodada do balcão e talvez pule a baixa).
- Fila: `fix/disponibilidade-minimo-do-grupo` (RC-09), `fix/presentes-uma-conta-por-vez`, preço do site (`vitrine_preco`, 0052) que
  soma só o tamanho (precisa de migração). Para decidir depois: worker parado horas e Pix nunca consultado: a 1ª resposta "paga"
  manda o pedido para a cozinha.

### Decisões da noite 8 a 11 (o responsável precisa dar "ok" ou mudar)
- **PR 744 (decisão 5, já na `main`):** pago visto no totem espera no máximo 30 min; depois encerra "sem confirmação", cancela o pedido
  e o pagamento tardio vai para devolução.
8. **Aviso de vencimento das contas a pagar** também para "vence hoje" (a D36 mudou); hipóteses D27 a D32 e D33 a D35 pela recomendação.
9. **Tela das contas a pagar** usa a mesma proteção do caixa (pendência guardada na aba, mesma chave ao reabrir); visões por parcela;
   "Mais uma parcela" usa o último dia do mês.
10. **Cartão do público:** cada adicional conta no máximo 1 vez no preço; o pendrive faz igual.
11. **Cancelamento:** uma ordem única das travas em todos os caminhos: cobrança, pedido, estoque, fatura do convênio, conta do Clube.

### Lições
- O disco da sessão encheu. Foram limpos 113 worktrees antigos (já enviados ao GitHub) e o cache de compilação do Node. Limpar
  worktrees depois de juntar cada PR.
- Alguns testes só passavam numa certa ordem (calculadoras, loja-avisos, pedidos-comanda): cada teste deve criar o que usa.
- O teste da mesa (`loja-outbox-aviso`) voltou a falhar depois do 735: a regra nova "em aberto" do chamado bate com a mesa sem
  chamado de 10 min do teste. Regra nova pode derrubar teste antigo de outra área: olhar o CI dos abertos depois de cada junção.

## Manhã de 30/12 (depois do PR 757)

### Juntados (conferido no GitHub pelo `merged_at`, horário UTC)
- 757 cérebro do fim da madrugada (09:50), 756 teste da mesa "em aberto" (09:49), 755 testes que dependiam da ordem (09:47),
  754 caixa com outra aba (10:10), 751 preço do cartão com a escolha obrigatória (10:14), 752 ordem única das travas no
  cancelamento e convênio com o Clube ligado (0206; 10:43), 749 E33 PR 4, venda perdida (0204; 11:56).

### Aprovados, à espera de ajuste ou do CI
- 753 restos do Pix pago visto (0207): leves feitos, auto-merge ligado, ainda não entrou.
- 748 E30 PR 5, tela das contas a pagar: aprovado na rodada 2; antes de juntar, L1 (409 com código `ja_gravado`), L2 (recusa clara
  apaga a pendência, 1 envio, e botão Descartar), L3 e L4. L5 fica para depois. O E30 PR 5b (aviso de vencimento, 0205) espera o 748.
- 760 S4 (0208): aprovado; antes de juntar, L3 (saldo por linha) e textos da 0059.
- 762 presentes do Clube uma conta por transação (0210): aprovado; L1 a L4 na própria 0210 antes de juntar.

### Em correção ou revisão
- 758 disponibilidade com mínimo do grupo (RC-09) e 759 preço do site (`vitrine_preco`, 0209): reprovados na 1ª rodada (decisão 14),
  corrigidos e de volta ao revisor (rodada 2).
- 761 E33 PR 6, estoque (giro, dias de estoque, sobra de produção x produzido): em revisão.

### S4 e S5 (segurança da loja)
- **Achado grave da S4:** uma assinatura certa da loja mandava o pedido para a cozinha **sem baixa de estoque** (contra o RC-01).
  Fechado no PR 760, que ainda não entrou na `main`. Limites L1 a L4 continuam abertos (o L3: a loja encerrava a cobrança de outro
  cliente; vai no próprio 760).
- **S5 em construção:** a reserva e a baixa da loja batendo com a ficha técnica (`fix/seg-s5-baixa-e-reserva-pela-ficha`, migração 0211).

### Decisões da noite 12 a 14 (o responsável precisa dar "ok" ou mudar)
12. **Caixa, 409 com código:** o servidor responde 409 `ja_lancado` quando a sangria ou o suprimento já foi lançado; a aba antiga
    fica bloqueada se o operador mudou.
13. **Venda perdida (E33 PR 4):** o tempo sem venda de um produto é a união dos intervalos (loja e delivery não contam em dobro); a
    estimativa soma os canais; período aberto termina na última ronda do worker se ela tiver mais de 15 min; o financeiro vê só o
    tempo e o valor em R$.
14. **Mínimo do grupo obrigatório:** conta "vezes por item" no balcão e no pendrive; conta 1 vez na loja, delivery, mesa e totem;
    nas porções vale a N-ésima melhor opção. O site recusa opção de combo inválida como o cardápio; o site sem estoque é aceito (frase corrigida).

### Bloqueio: correção do caixa (409)
- A correção "409 com código e aba antiga bloqueada" está pronta em `/home/user/wt-cx409`, sem commit. O modo automático barrou o
  commit de novo. Não foi contornado: espera a autorização do responsável para registrar.

### Pendências novas
- E33 pergunta 5 ao responsável: a casa lança a sobra de produção como perda "Sobra descartada"?
- Vigiar tempo esgotado sob carga: `migracao-0092` (o 749 subiu o limite para 120 s) e `operacao.teste` (alerta ao sócio em 6 h).
- Limite para decidir depois (do 753): worker parado horas e Pix nunca consultado; a 1ª resposta "paga" manda o pedido para a cozinha.

### Lições
- "Juntado?" no registro precisa ser conferido no GitHub: o 752 tinha entrado (10:43).
- Aviso de contexto em 70% e 80% durante a manhã: o cérebro foi atualizado em seguida.
