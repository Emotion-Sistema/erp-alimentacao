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
