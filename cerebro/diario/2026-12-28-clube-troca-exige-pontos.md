# 2026-12-28: a troca do Clube só com a saída dos pontos (brecha de segurança)

- Assunto da sessão: corrigir a brecha confirmada pelo revisor: a loja (erp_loja) gravava direto a linha da troca
  (clube_resgate_item) sem tirar os pontos.
- Branch / PR: fix/clube-troca-exige-pontos (migração 0147).

## O que foi pedido
Regra no banco (não só no código): toda linha de troca precisa de uma saída de pontos do mesmo membro, do mesmo valor, na
mesma transação. Cobrir todos os papéis e não fechar a porta do totem (PR 567, migração 0144).

## O que foi feito
- Migração 0147: conferência no fim da transação (gatilho de restrição adiado) em clube_resgate_item. A linha só fica se
  existir (a) o movimento 'resgate' daquele item, do dono do item pelo app, com os mesmos pontos (mesa/comanda), ou (b) o
  pedido online com resgate_pontos = soma das linhas e o movimento 'resgate' dele (delivery e, depois, o totem).
- Testes: a sonda do revisor virou teste (a loja grava direto: recusado; conta sem prêmio; saldo 100), o dono do banco também
  recusado, conferência pedida na hora, caminho certo, tirar devolve uma vez, reenvio, corrida na mesma comanda, delivery sem
  pedido online; migração ida, volta e ida. Cinco sabotagens deixaram testes vermelhos; desfeitas.

## O que foi decidido (e por quê)
- Conferência adiada em vez de tirar o INSERT da loja: no delivery (e no totem) a linha é gravada antes do pedido online e os
  pontos saem no INSERT dele; uma regra no fim da transação vale para todos os caminhos e papéis sem reescrever o "Pagar".
- Só leitura no gatilho: nenhuma trava nova, sem risco de impasse.
- Permissões não mudaram (papeis-regras.ts só ganhou comentário; listas do ensaio iguais).

## O que ficou pendente
- Linhas gravadas antes da 0147 não são conferidas; a consulta de auditoria está no cabeçalho da migração e no PR.
- O PR 567 (totem) já grava a linha e o pedido online na mesma transação: cumpre a regra pelo caminho (b). Ao juntar, rodar
  os testes do totem com a 0147.

## O que deu errado ou surpreendeu
- 0143 está numa branch só local (feat/aparelho-liberado-qr); duas branches locais ainda usam 0142. A 0147 deixa 0145 e 0146
  para elas.

## 👉 Ficou para o responsável
Nada desta vez.

## Skills usadas / skill que valeria criar
migracao-segura, teste-idempotencia-estoque, checklist-pr.
