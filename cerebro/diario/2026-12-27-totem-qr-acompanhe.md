# 27/12/2026: o QR do "Acompanhe" na tela final do totem (A7; plano da senha para todos, PR 8)

Branch `feat/totem-qr-acompanhe`, migração **0170**, adendo na decisão **0076** (H1 a H7).

- **Decisão do lado mais seguro (H1):** o totem recebe a `ERP_CHAVE_ACOMPANHE` (a 0076 já previa) e pede o SAL por uma função estreita,
  só da cobrança paga do próprio totem (pelo token do aparelho). A chave sozinha não abre nada sem o sal; o banco sozinho não abre
  nada sem a chave. Descartado: pedir o link à gestão (canal novo no aplicativo de mais poder + credencial no totem).
- Rota própria `GET /api/totem/pagamento/<id>/acompanhe` (`rotas-acompanhe.ts`), só `{ qrImagem }`; a fonte real pergunta uma vez
  quando fica pago e põe em `comprovante.acompanharQr` (o PR 639 já esconde o cartão sem QR de verdade). A senha espera pelo QR no máximo 3 s.
- Partida do totem confere a chave (torta não sobe; faltando, registro e sem QR); compose exige no totem; o ensaio confere que o totem
  e a gestão recebem e a loja não; a função nas 4 listas do ensaio (conferidas no banco de teste).
- **Comprovante do balcão: não feito (H7).** A gestão ainda não tem comprovante da senha nem mostra a senha do balcão (PRs 2 e 9 do
  plano). Quando o PR 9 existir, basta chamar `linkDoAcompanhe` (a gestão tem a chave).
- Testes: domínio (5, PostgreSQL real, papéis reais), rota (4), fonte real (3), migração 0170 (1), telas 1080x1920 (2 novos + Pix e
  tela final). Sabotagens vermelhas: banco sem conferir o totem do token, sem a validade, domínio sem conferir a chave contra o resumo,
  rota sem limite, fonte sem pôr o QR.
- Revisão do PR 664 (aprovado, leves feitos): L1 teste da chave na partida do totem (torta não sobe e não mostra o valor; faltando
  sobe com o erro; sabotagem vermelha); L2 o pior caso da H1 corrigido (um servidor atende todos os totens da unidade); L3 "a senha
  espera pelo QR no máximo 3 s"; L4 a skill publicar e o atualizar.sh dizem que o totem também precisa da chave; L5 teste da
  cobrança estornada com senha (a condição "paga" da 0170 isolada; sabotagem vermelha).

