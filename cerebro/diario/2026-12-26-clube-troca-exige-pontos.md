# 2026-12-26: a troca do Clube só com a saída dos pontos (brecha de segurança)

- Assunto da sessão: corrigir a brecha confirmada pelo revisor: a loja (erp_loja) gravava direto a linha da troca
  (clube_resgate_item) sem tirar os pontos.
- Branch / PR: fix/clube-troca-exige-pontos (migração 0146).

## O que foi pedido
Regra no banco (não só no código): toda linha de troca precisa de uma saída de pontos do mesmo membro, do mesmo valor, na
mesma transação. Cobrir todos os papéis e não fechar a porta do totem (PR 567, migração 0144).

## O que foi feito
- Migração 0146: conferência no fim da transação (gatilho de restrição adiado) em clube_resgate_item. A linha só fica se
  existir (a) o movimento 'resgate' daquele item, do dono do item pelo app, com os mesmos pontos (mesa/comanda), ou (b) o
  pedido online com resgate_pontos = soma das linhas e o movimento 'resgate' dele (delivery e, depois, o totem).
- Testes: a sonda do revisor virou teste (a loja grava direto: recusado; conta sem prêmio; saldo 100), o dono do banco também
  recusado, conferência pedida na hora, caminho certo, tirar devolve uma vez, reenvio, corrida na mesma comanda, delivery sem
  pedido online; migração ida, volta e ida. Cinco sabotagens deixaram testes vermelhos; desfeitas.
- Revisor aprovou; L1 (baixo): um teste isolado para cada condição que outra regra também cobria (a saída de pontos da
  conta DONA do item; o total do pedido online igual à soma das linhas), montado como dono do banco com os gatilhos
  desligados só no comando forjado. Sabotar cada condição deixa só o teste dela vermelho; desfeito.

## O que foi decidido (e por quê)
- Conferência adiada em vez de tirar o INSERT da loja: no delivery (e no totem) a linha é gravada antes do pedido online e os
  pontos saem no INSERT dele; uma regra no fim da transação vale para todos os caminhos e papéis sem reescrever o "Pagar".
- Só leitura no gatilho: nenhuma trava nova, sem risco de impasse.
- Permissões não mudaram (papeis-regras.ts só ganhou comentário; listas do ensaio iguais).

## O que ficou pendente
- Linhas gravadas antes da 0146 não são conferidas; a consulta de auditoria está no cabeçalho da migração e no PR.
- O PR 567 (totem) já grava a linha e o pedido online na mesma transação: cumpre a regra pelo caminho (b). Ao juntar, rodar
  os testes do totem com a 0146.

## O que deu errado ou surpreendeu
- Número da migração: comecei na 0147 (0143 e 0144 em uso, duas branches ainda na 0142); o coordenador reservou
  0143 = PR 569 (LGPD), 0144 = PR 567 (totem), 0145 = PR 574 (aparelho QR) e 0146 para esta. Renomeada para 0146.

## 👉 Ficou para o responsável
Nada desta vez.

## Skills usadas / skill que valeria criar
migracao-segura, teste-idempotencia-estoque, checklist-pr.
