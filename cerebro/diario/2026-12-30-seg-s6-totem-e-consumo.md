# 2026-12-30: a reserva do totem e o detalhamento do consumo pela ficha técnica (Segurança S6)

- Assunto: os limites que ficaram da S5 (PR 764). O totem reservava pelo código sem conferência. A loja gravava o detalhamento
  do consumo (`pedido_item_consumo`) sem conferência. Antes de corrigir, testar se a loja invadida consegue fazer o
  cancelamento criar estoque. RC-01 e RC-09.
- Branch / PR: `fix/seg-s6-totem-e-consumo`, da main com o PR 764 (0211). Migração 0213 (livre; a 0212 não está em branch
  nenhum).

## A sondagem do cancelamento
Não cria estoque.
- Gravar consumo depois do envio já era recusado.
- A equipe não cancela item a item um pedido online.
- O detalhamento falso dentro do envio passava, mas o cancelamento do pedido inteiro devolveu exatamente a baixa (9400 → 9700 g):
  a devolução nunca passa do que a rodada tirou de cada lote.
- Fica só o relatório errado (custo por produto) e a divisão entre os itens.

## O que foi feito
- Migração 0213:
  - `loja_consumo_do_item`: o detalhamento da ficha, linha por linha, como montarConsumo grava;
  - a conta da rodada da 0211 passa a somar dele;
  - gatilho adiado só para a loja no `pedido_item_consumo` (as linhas são exatamente as da ficha, `EXCEPT ALL` nos dois
    sentidos, sem o motivo);
  - gatilho adiado só para o totem na `estoque_reserva`.
- `fichaNaoConferiu` reconhece a recusa do consumo e a do totem. O "Pagar" do totem também tenta mais uma vez; recusado de novo,
  a frase ao cliente e o registro (o totem não grava avisos).

## Testes
- Novos: `loja-consumo-e-totem-pela-ficha.teste.ts` (8) e `migracao-0213.teste.ts`. O sorteado (200 rodadas) agora compara também
  o detalhamento linha a linha.
- Os ataques da S5 que leem a ficha errada no envio agora caem no consumo (ele é gravado antes da baixa). Entrou o da baixa sem
  linhas com o detalhamento certo, para a conferência da baixa continuar testada.
- 10 sabotagens, todas vermelhas.
- Caminhos da loja e do totem: 172 arquivos e 2705 testes. Caiu um, `loja-so-envia-o-proprio`: o consumo plantado no balcão
  passou a ser recusado pela conferência nova antes da 0182 (o nome vinha antes na ordem alfabética). O gatilho virou
  `loja_so_o_proprio_consumo_pela_ficha`, depois da 0182, e a mensagem de sempre voltou. Os 9 arquivos principais, rodados de
  novo na main com o 764: 139 testes, verdes.

## Revisão do PR 769 (aprovado; ajustes antes de juntar)
- **L1:** a conferência do detalhamento sai se a linha não é a de maior número do item; roda uma vez por item.
- **L2:** a função `totem_ficha_divergente_avisar` (no modelo de `totem_chamado_abrir`): o aviso `totem.ficha_divergente`, só os
  produtos, um por hora por unidade, só o `erp_totem` executa.
- **L3:** a 0059 registra que o motivo da ficha pendente não é conferido (texto livre, sem efeito no estoque).
- **Adendo:** antes da 0213, um "x/0" no detalhamento impedia o cancelamento ("Divisão por zero"). Entrou o teste de que a loja
  não grava mais "x/0".
- Sabotagens (a conferência saindo na linha de maior número; sem o limite por hora; sem a chamada do alerta): vermelhas.
- A suíte grande (174 arquivos) pegou o `migracao-0203`: as permissões de hoje aplicadas num banco sem a 0213 tentavam o GRANT
  da função nova. O GRANT e o REVOKE dela ficaram com a condição (a função existe), como o da 0207.

- **Conferência do PR 769:** o alerta do totem só grava em READ COMMITTED (em REPEATABLE READ, 5 ao mesmo tempo gravavam 5),
  com teste e sabotagem. A 0213 explica que a saída antecipada do consumo depende do `FOR SHARE` em `pedido_so_no_envio`.

- O CI do head 26e43d96 caiu em `producao-telas` "histórico grande": o tempo passou dos 20 s (aqui o teste leva 0,9 s; a main
  passa). O teste não toca nada da S6: a montagem de 125 mil linhas com a máquina do CI carregada já tinha passado do limite no
  PR 623. A regra medida é quantas linhas a consulta lê, não o tempo; esse teste ganhou um limite de 60 s, com o motivo escrito.

## Pendências
- A regra da baixa no código e no banco continua em dois lugares (S5-H2); o teste sorteado vigia.
