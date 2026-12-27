# 2026-12-26: a porta da TV de retirada (senha para todos, PR 4)

- Assunto da sessão: ideia 28, "senha para todos", PR 4 (T4 real, parte 1).
- Branch / PR: `feat/porta-da-tv` (migração 0157, decisão 0077).

## O que foi pedido
A porta segura da TV: pareamento por quem tem permissão, função estreita `painel_fila`, rota com limite. Ligar a tela à
fonte real fica para o PR 5a.

## O que foi feito
- Migração 0157: `painel_tv`, `painel_tv_codigo`, `painel_tv_tentativa` (o molde do totem da 0118) e as funções
  `painel_pareamento_tentar`, `painel_pareamento_usar`, `painel_do_token`, `painel_acesso_recusado` e `painel_fila`.
- Domínio `packages/dominio/src/paineis-tv.ts` (gestão e aparelho); ação `tvs.gerenciar`; API da gestão `/api/tvs`; no app do
  totem, `POST /api/painel/parear` e `GET /api/painel/fila` (cookie `__Host-erp_tv`).
- Testes: migração, domínio (papéis de verdade), fila (banco só do arquivo), rotas do totem, matriz.

## O que foi decidido (e por quê)
Tabelas e cookie próprios da TV (não uma coluna "tipo" no totem): o token da TV só abre a fila, e nenhuma função do totem
mudou. A fila devolve só senha, situação, hora do pronto, modo e origem. Limite de 30 por minuto por TV (a TV vai perguntar a
cada 5 s). Hipóteses H1 a H5 na decisão 0077.

## O que ficou pendente
PR 5a: tela de pareamento da TV no app, fonte real, tela da gestão para as TVs.

## 👉 Ficou para o responsável
Confirmar as hipóteses H1 a H5 da decisão 0077 (registradas em `cerebro/para-voce-fazer.md` pelo coordenador).

## Skills usadas / skill que valeria criar
migracao-segura, matriz-de-permissoes, checklist-pr.
