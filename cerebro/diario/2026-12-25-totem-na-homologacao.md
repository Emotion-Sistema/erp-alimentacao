# 2026-12-25: totem na homologação

- Assunto da sessão: pôr o app do totem (`apps/totem`, porta 3003) na homologação e dar login ao papel `erp_totem`.
- Branch / PR: `feat/totem-homologacao` (a partir do T1a, PR 430, já juntado).

## O que foi pedido
Serviço `totem` no compose da homologação (endereço `totem.<domínio>` com HTTPS, healthcheck), `ERP_SENHA_TOTEM` gerada no
servidor pelos scripts de sempre e aplicada pelo `papeis.ts`, login local do `erp_totem` para desenvolvimento e testes, ensaio
conferindo a página e o papel, documentação. Nada em servidor nenhum.

## O que foi feito
- `infra/homologacao/compose.yml`: serviço `totem` (mesma imagem, `next start -p 3003`, healthcheck, `DATABASE_URL` com o
  `erp_totem`); `ERP_SENHA_TOTEM` (`:?`) no `migrar`; o Caddy depende do totem. `Caddyfile`: `totem.{$ERP_DOMINIO}`.
- `atualizar.sh` e `preparar-servidor.sh` geram `ERP_SENHA_TOTEM` (servidor antigo e novo); o atualizador sobe e confere o
  totem; a volta o traz pelo Caddy (a lista da volta continua sem ele, para voltar a uma versão que ainda não tem o totem).
- `restaurar.sh` liga o totem junto; `comum-ensaio.sh` (backup) com a senha nova.
- `ensaio-local.sh`: o `erp_totem` entra com a senha (pela rede do compose), executa a função do aparelho, não lê nem grava
  tabela nenhuma (recusa por permissão), senha errada recusada; página do totem pelo HTTPS com os cabeçalhos; contêiner
  `healthy` com o papel restrito. `ensaio-atualizador.sh` confere o totem na volta.
- `papel-do-site.ts`: `erp_totem` / `ERP_SENHA_TOTEM`, `senhaLocalDoTotem`, permissões do totem aplicadas no banco (como a loja);
  `cli.ts papel-do-totem`; `pnpm dev` exporta `DATABASE_URL_TOTEM`; o teste de tela dos totens na gestão pareia pelo login do
  `erp_totem`. Teste novo `packages/dominio/testes/totem-login.teste.ts`.
- Docs: adendo na decisão 0066, endereço na 0014, tabela de endereços no `infra/homologacao/LEIA-ME.md`, README do totem.

## O que foi decidido (e por quê)
- O totem recebe já o endereço do banco com o `erp_totem` (a tela ainda não usa): o T2a só troca a fonte, sem mexer em infra.
- Na volta do atualizador, o totem vem pelo `depends_on` do Caddy, não pela lista: uma versão anterior sem o serviço quebraria
  o `up` com "no such service".

## O que deu errado ou surpreendeu
- No ensaio, `psql -h 127.0.0.1` dentro do contêiner do banco entra SEM conferir senha (a imagem do PostgreSQL deixa o
  127.0.0.1 em `trust`). Os `como_*` antigos do ensaio provam permissão, não senha. O do totem passou a usar `-h banco` (pela
  rede, scram-sha-256) e confere a recusa da senha errada.
- O `totens.teste.ts` do T1a gasta os 20 códigos por hora do sócio gerente: um teste novo com o mesmo cargo o derrubava. O
  teste do login usa o sócio investidor.

## O que ficou pendente
- Os outros `como_*` do ensaio (site, orçamento, loja, app, worker) ainda entram por 127.0.0.1 (não conferem a senha). Vale um
  PR pequeno para passá-los a `-h banco`.

## 👉 Ficou para o responsável
Nada no servidor: depois de juntado, o atualizador da homologação gera a senha e sobe o totem sozinho.

## Revisão (PR 439, aprovado com ressalvas) e o que mudou
- M1: senhas locais paralelas de todos os papéis (`ERP_SENHA_SITE`, `ERP_SENHA_SITE_ORCAMENTO`, `ERP_SENHA_LOJA`,
  `ERP_SENHA_TOTEM=senha-local-paralela-totem`) em `docs/06-maestro-e-obras.md` (seção 5, item 7) e na skill `abrir-obra`.
  Fica para o maestro: o parágrafo de 16/12 no `00-estado-atual.md` só cita a da loja (obra não mexe no estado atual).
- B1: o `zerarJanelaDoTotem` (beforeEach) zera a contagem de códigos por pessoa; teste próprio do limite de 20 com uma pessoa só dele.
- B2: `Object.hasOwn` no lugar de `in` no `papel-do-site.ts` (`constructor` era aceito e chamava `Object()` como permissões).
- B3: `ensaio-atualizador.sh` passo 0b: a volta da nova (com o totem) para a anterior (sem ele).
- B4: `restaurar.sh` confere o totem depois de ligar e recusa, no começo, um `erp.env` sem `ERP_SENHA_LOJA`/`ERP_SENHA_TOTEM`.
- P2: no ensaio, `PGPASSWORD` vai ao `docker compose exec` só pelo nome (o valor no ambiente, fora do `ps`).

## Skills usadas / skill que valeria criar
`checklist-pr`.
