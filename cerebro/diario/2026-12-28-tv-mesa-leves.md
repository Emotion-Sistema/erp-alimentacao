# 28/12/2026: os leves do revisor na mesa do Pronto da TV (PR 665)

Branch `fix/tv-mesa-leves`, migração **0171** (só a função `painel_fila`; mesmo retorno, segurança e permissões; a volta repõe a
da 0162 letra por letra). Decisão 0077, adendo da 0171 (H15 e H16).

- **L1 (custo):** a busca da mesa lia o `pedido` e o `pedido_fim` inteiros. Agora junta antes, pelo índice
  `pedido_rodada_enviada_em`, os pedidos com rodada enviada nas últimas 12 horas e lê o pedido e o `pedido_fim` pela chave. Com
  40 mil comandas fictícias encerradas: a consulta de dentro caiu de 28 ms para 0,5 ms; a chamada, de ~22 ms para ~0,9 ms
  (plano genérico). Numa junção comum, o planejador ainda lia o pedido inteiro com 20 mil comandas: por isso a lista à parte.
  O comentário de custo da 0162 foi corrigido (só o comentário).
- **L2 (H15):** rodada nova com a anterior pronta e não entregue: a mesa sai até a nova ficar pronta (regra das senhas; a função
  já fazia; agora tem teste, junto com a senha no mesmo passo a passo).
- **L3 (H16):** a rodada só de bebida conta como pronta no envio; a hora do pronto da mesa é a mais nova entre o último toque e
  esse envio. As senhas não mudam.
- **L4:** a ordem da publicação (banco antes do app na ida; app antes do banco na volta) ficou na skill `publicar`. Achado: o
  app de antes do PR 665 com a 0162 mostra um cartão "null" por mesa pronta (o apelido `n` cai na coluna da mesa), e a volta
  automática do atualizador não desfaz migração.
- Testes: `painel-fila`, `paineis-tv`, `migracao-0162` e `migracao-0171` verdes; sabotagem (sem a hora do envio, sem a lista
  das 12 horas, e "pronto" com item pendente) deixou H15, H16 e L1 vermelhos; desfeita.
