-- 0055: preferências do menu de cada pessoa (decisão 0042, layout novo da gestão, parte 1). Só adiciona.
-- Favoritos (a estrela), itens escondidos do próprio menu (pedido do responsável na decisão 0041) e os
-- 3 visitados por último. Cada item é o endereço da tela, conferido no aplicativo contra o catálogo do
-- menu (packages/dominio/src/menu-da-gestao.ts). Uma linha por pessoa; só a própria pessoa muda a dela.
-- Esconder só muda o menu: a permissão continua a mesma e a tela continua no endereço.
-- Nada é apagado: a linha é criada na primeira escolha e depois só atualizada (o erp_app não tem DELETE).
CREATE TABLE menu_preferencia (
  usuario_id    integer PRIMARY KEY REFERENCES usuario(id),
  favoritos     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(favoritos) <= 12),
  escondidos    text[] NOT NULL DEFAULT '{}' CHECK (cardinality(escondidos) <= 100),
  visitados     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(visitados) <= 3),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
