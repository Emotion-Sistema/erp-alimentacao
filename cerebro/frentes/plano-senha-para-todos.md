# Plano: ideia 28, senha para todo pedido e fila visível (26/12/2026)

Aprovado pelo responsável em 26/12/2026 (S1 a S6). Plano do planejador sobre a origin/main f2049bd4.

## O que já existe
- Senha do dia: 0123 (contador, `pedido_senha_dar` idempotente por pedido, gatilho adiado) e 0147 (app de retirada e convênio). Cozinha e Histórico já leem a senha.
- App: "Acompanhe" com `pedidosAFrente` e previsão (`loja-acompanhar.ts`), por tipo de produção (decisão 0065).
- TV: tela Preparando/Pronto pronta, mas com dados de exemplo (`apps/totem/fonte/index.ts` sempre devolve a de exemplo); 5 min no Pronto.
- Web Push por pedido (0071).

## PRs, na ordem
0. Documentos (este plano e a ideia 28).
1. Senha no balcão (banco; concorrência; revisor; migração): gatilho adiado quando a rodada vira 'enviada', só `canal='loja'`, `tipo IN ('balcao','retirada')`, sem `loja_pedido`, criado depois da migração; último gatilho adiado. Depois do PR 600.
2. Senha visível no balcão (telas da gestão: NovoPedido, MeusPedidos, caixa, Histórico).
   **Construído em 29/12/2026** (branch `feat/g8-senha-nas-telas`, sem migração): coluna Senha em Meus pedidos e no Receber do
   caixa (na mesma consulta da lista), e "Senha 047" junto do botão "Imprimir senha" no Novo pedido. O Histórico já mostrava.
3. Nome na TV só por escolha (S3; LGPD; revisor; migração): `pedido.nome_na_tv` padrão falso, gravado só ao nascer.
4. Porta da TV (T4 real 1; permissão; revisor; migração): pareamento da TV, função estreita `painel_fila`, rota com limite.
   **Construído em 26/12/2026** (branch `feat/porta-da-tv`, migração **0157**, decisão **0077**; aguarda o revisor). Tabelas e
   cookie próprios da TV (`__Host-erp_tv`), ação `tvs.gerenciar` (H1: os mesmos do totem), `painel_fila` só com senha, situação,
   hora do pronto, modo e origem; `GET /api/painel/fila` com 30 por minuto por TV. Para o 5a: tela de pareamento no app, fonte
   real a cada 5 s e a tela da gestão das TVs (hoje só a API `/api/tvs`).
5a. TV ligada (T4 real 2): fonte real. **Em revisão (26/12/2026):** branch `feat/tv-ligada`, sem migração; fonte real do painel, tela de parear a TV e Configurações, Totens e TVs (adendo na 0077, H6 a H9). 5b. Som e símbolo do balcão na TV (só tela; pode já).
6. "Mesa 12" no Pronto (S2; revisor leve).
7. "Acompanhe" público sem conta (S4; superfície pública; revisor; migração): link com segredo, mesma resposta para errado/vencido, nada de nome/itens/valores, limite por IP. Depois do PR 574. **Em revisão (26/12/2026):** branch `feat/acompanhe-sem-conta`, migração 0158, decisão 0076. Página `/acompanhe/<segredo>` na loja; o link nasce por `linkDoAcompanhe(db, pedidoId)` (um por pedido, sempre o mesmo; o PR 8 e o PR 9 chamam e montam o QR).
8. QR e posição no totem (revisor). Antes da T2c (mesmo `totem-pedido.ts`). **Construído em 27/12/2026** (branch `feat/totem-qr-acompanhe`, migração **0170**, adendo na 0076, H1 a H7): o totem recebe a `ERP_CHAVE_ACOMPANHE` e pede o sal da cobrança paga dele por uma função estreita; a tela final mostra o QR do link da loja. O QR do comprovante do balcão espera o PR 9 (e o 2).
9. Ticket da senha impresso no balcão (80 mm pelo navegador).
   **Construído em 28/12/2026** (branch `feat/senha-impressa-balcao`, sem migração, adendo na 0077, H17 a H20): botão "Imprimir
   senha" no pedido de balcão ou retirada já enviado e na conta do caixa; página `/imprimir-senha` em 80 mm com a senha, o tipo, a
   hora e o QR do Acompanhe. Testado só pela impressão do Chrome em PDF de 80 mm; a impressora térmica da loja precisa ser conferida.
10. Avisos no celular com a senha (S6; revisor).
   **Construído em 28/12/2026** (branch `feat/senha-aviso-celular`, PR 684, migrações **0173** e **0174**, adendo na 0077, H21 a H25; revisor aprovou, leves L1 a L5 corrigidos): no Acompanhe,
   "Avisar no celular" enquanto o pedido espera; na senha Pronta, UM aviso "Senha 047 pronta" (só a senha) pelo Web Push da 0071;
   a inscrição termina no aviso, no fim do pedido ou na meia-noite e perde endereço e chaves. No app, o aviso de pronto para
   retirada leva a senha. Falta conferir num celular de verdade na homologação.

## Paralelo
Já: 0 e 5b. Depois do 600: 1, depois 2 e 3. Depois do 574: 4 e 7. Depois: 5a, 6, 8, 9, 10.

## Hipóteses para o responsável (recomendações)
Senha do balcão nasce no 1º envio à cozinha; vale para 'balcao' e 'retirada' (inclui comer aqui do balcão); mais de uma rodada = mesma senha. "Quantos na frente" por tipo de produção. Textos "Você é o 4º" / "Você é o próximo". Mesa na TV só no Pronto, sem nome. Som curto com toque para liberar. Nome: padrão só senha; só o primeiro nome; marcado pela pessoa (totem/app) ou pelo atendente. QR vale até 2 h depois do fim e no máximo até o fim do dia. Impressão pelo navegador no caixa; no totem quando a impressora for definida. Aviso no celular só para quem tocou "Avisar no celular".

**Aprovado pelo responsável em 26/12/2026 ("tudo ok")**: D1 a D8 como recomendado (senha do balcão no 1º envio; balcão para levar e comer aqui; mesma senha nas rodadas seguintes; "quantos na frente" pela fila da cozinha por tipo; mesa e bancada só no Pronto, sem nome; "plim" com toque para ligar o som; nome só se marcado; QR vale até 2 h depois do fim, no máximo até o fim do dia, sem nome/itens/valores; comprovante impresso pelo caixa; aviso no celular só para quem tocar).
