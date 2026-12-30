# 30/12/2026: preço do site com a escolha obrigatória (migração 0209)

Branch `fix/site-preco-com-obrigatorio` (L4 da revisão do PR 751, tarefa do coordenador). Migração **0209** (reservada).

- `vitrine_preco` (0052) refeita com `CREATE OR REPLACE` (mesmas colunas: a permissão do erp_site fica): tamanho, combo e grupos
  obrigatórios (os `minimo` adicionais mais baratos, cada um uma vez). Sem como montar: o preço do cadastro e "a partir de".
- Os dados para o Google saem do mesmo preço (só sem "a partir de").
- Teste em `site-vitrine.teste.ts`: a visão, lida como o site, igual a `precoDoCartao` do cardápio da loja (casos e 15 sorteados).
  Sabotagens (repetir o mais barato; a visão antiga) vermelhas e desfeitas. Migração aplicada, revertida e aplicada de novo.
- Lição: o PostgreSQL próprio criado com `initdb` aceita qualquer senha (trust); o teste do orçamento que confere a senha errada do
  papel falhou por isso. Com `scram-sha-256` no `pg_hba.conf` passou.
