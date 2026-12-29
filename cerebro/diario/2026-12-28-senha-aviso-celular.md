# 28/12/2026: o aviso "Senha 047 pronta" no celular (plano da senha para todos, PR 10)

Branch `feat/senha-aviso-celular`, migração **0173**, adendo na decisão 0077 (H21 a H25, para o "ok"). Revisor: superfície
pública e LGPD.

- **Antes:** só o pedido do app recebia aviso (0071, link do pedido). Balcão, totem e quem só tinha o Acompanhe, não.
- **Agora:** o Acompanhe (`/acompanhe/<segredo>`) mostra "Avisar no celular" enquanto o pedido espera; na senha Pronta, o worker
  manda UM aviso "Senha 047 pronta" (só a senha), pelo mesmo Web Push e o mesmo par VAPID (nada pago, nenhuma chave nova). No app,
  o aviso de pronto para retirada passou a "Pedido de Ana: senha 047 pronta para retirada".
- **Banco (0173):** `acompanhe_aviso_inscricao` e `acompanhe_aviso_envio` (chave única por inscrição, sem o "superado"); a loja só
  pelas funções `acompanhe_aviso_ligar`/`_parar`, pelo resumo do link; a gestão sem acesso; o worker não cria inscrição. Terminada
  (avisado, pedido entregue/fechado/cancelado, 404/410, parou, link vencido na meia-noite), perde endereço, chaves e resumo.
- **Código:** `acompanhe-avisos.ts` (loja), `acompanhe-avisos-envio.ts` (worker, na volta de 5 s junto dos outros dois),
  `situacaoNoAcompanhe` (a mesma leitura da página), cartão `AvisarSenha.tsx`, duas rotas, o service worker aceita o link do
  Acompanhe na ligação.
- **Testes:** `acompanhe-avisos` (7), `migracao-0173`, `acompanhe-api` (+2), `loja-avisos` (textos com a senha), `loja-papel`,
  `acompanhe`, `avisos-dois-workers`, `totem-acompanhe`, `service-worker`: verdes. Sabotagens: sem a chave única, 3 avisos nas
  voltas juntas; sem a conferência na hora de enviar, o aviso sai depois do "desfazer". Desfeitas.
- **Falta (do responsável, na homologação):** conferir num Android e num iPhone com o app instalado que o aviso chega e abre o
  Acompanhe.
- **CI do 1º head:** o teste dos temporizadores do worker confere a lista exata das tarefas; faltava a nova. Corrigido.
- **Revisão do PR 684 (aprovado; leves no mesmo PR):** L1 o aviso que desiste ou vence encerra a inscrição (`nao_entregue`) e
  apaga os dados do aparelho; L2 a ligação no aparelho fica "usada" depois da espera (o cartão volta a oferecer o aviso numa
  rodada nova); L3 teto de 20 inscrições por pedido; L4 teste da função direto com link vencido; L5 seção "Avisos no celular"
  na Privacidade do site (migração 0174, provisória). Sabotagem do L1 ficou vermelha; desfeita.
