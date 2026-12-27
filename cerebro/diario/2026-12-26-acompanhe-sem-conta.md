# 2026-12-26: "Acompanhe" público sem conta (plano da senha para todos, PR 7)

- Assunto da sessão: ideia 28 (senha para todo pedido), S4; decisão 0076; migração 0158.
- Branch / PR: `feat/acompanhe-sem-conta`, PR 627.

## O que foi pedido
Link público, sem conta, que mostra só a senha, a situação e quantos estão na frente; segredo forte guardado só como
resumo; mesma resposta para errado, vencido e inexistente; limite por IP e por segredo; vale até 2 h depois do fim e no
máximo até a meia-noite (D8). O QR fica para os PRs 8 (totem) e 9 (comprovante).

## O que foi feito
- Página `/acompanhe/<segredo>` na loja e a API `GET /api/loja/acompanhe/<segredo>`; resposta montada por uma função só
  (`respostaDoAcompanhe`), que copia só a lista fechada de campos.
- `linkDoAcompanhe(db, pedidoId)`: um link por pedido, sempre o mesmo (sal no banco + HMAC com `ERP_CHAVE_ACOMPANHE`).
- A posição e a previsão saem de `filaDoPedidoNaCozinha`, a mesma conta do link do app.
- Migração 0158 com espera máxima de 5 s pela trava (ida e volta).
- Revisão do coordenador: chave própria `ERP_CHAVE_ACOMPANHE` no lugar da chave das entregas (o totem vai dar o link); só
  na gestão, nunca na loja. Leves L1 a L9 da revisão feitos no mesmo PR.

## O que foi decidido (e por quê)
- O link nasce na primeira chamada de `linkDoAcompanhe` (o gatilho da senha roda no banco, que não tem a chave).
- Chave faltando não derruba a gestão (o compose exige com `:?`): o ensaio do atualizador roda o código novo com o compose
  anterior. Chave torta derruba.
- O limite por segredo só conta quando o pedido é achado; o por IP usa a faixa larga do IPv6 (/56).

## O que ficou pendente
- **L8 da revisão:** o `.env.example` provavelmente lista as chaves (tem a `ERP_CHAVE_ENTREGA`), mas arquivos `.env*` não
  podem ser lidos nem mexidos nesta sessão. Falta acrescentar `ERP_CHAVE_ACOMPANHE` (sem valor) lá, por quem puder.
- PR 8: a chave no serviço do totem e `conferirChaveDoAcompanhe` na partida dele; função estreita para o `erp_totem`.
- PR 9: o QR no comprovante do balcão.

## O que deu errado ou surpreendeu
- CI: o ensaio da homologação confere a lista exata de funções de cada papel (faltavam as duas novas); o ensaio do backup
  monta o erp.env por conta própria (faltava a chave nova); o ensaio do atualizador usa a mesma imagem para todas as versões.
- O teste da 0149 travava 60 s sem o `lock_timeout` da 0158.
- O Playwright soma o `process.env` ao `env` de cada servidor de teste: a loja de teste herdava a chave; agora recebe vazia.

## 👉 Ficou para o responsável
Nada nesta parte (o segredo novo da produção está na skill `publicar`).

## Skills usadas / skill que valeria criar
`migracao-segura`, `checklist-pr`.
