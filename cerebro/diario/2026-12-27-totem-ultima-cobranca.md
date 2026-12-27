# 27/12/2026: o servidor informa a última cobrança do totem (tot-a1, item 1 da lista T3a)

Branch `feat/totem-ultima-cobranca`. Hipóteses H275 a H279 no adendo da 0066 (renumeradas de H270-H274 a pedido do coordenador:
o PR 643 usa H270-H274).
- **Rota:** `GET /api/totem/ultima` em `apps/totem/servidor/rotas-ultima-cobranca.ts`, no molde do `rotas-vitrine.ts` (sem
  cookie: `limitarSemTotem`; depois `exigirTotem` e limite por totem de 20/min; banco próprio trocado nos testes por
  `usarBancoDaUltima`). `rotas.ts` igual ao da branch `feat/totem-vitrine-real` (`limitarSemTotem` exportado, `banco()` privado).
- **Domínio:** `packages/dominio/src/totem-ultima-cobranca.ts` (`ultimaCobrancaDoTotem`): só lê; sem migração nem permissão nova.
- **Fonte:** marca `erp_totem_aparelho` no armazenamento; sem ela, pergunta ao abrir e antes do Pagar (porta única).
- **Testes:** `fonte-servidor-pix.teste.ts` (8 novos, PostgreSQL real, inclusive a cota de quem não é totem), `servidor-apagado.spec.ts`
  (3 telas), `telas.teste.ts` copiado da branch da vitrine (padrão único `ROTAS_DO_SERVIDOR`/`EXCECOES_DA_PORTA`) com a linha
  `rotas-ultima-cobranca.ts`; a linha `rotas-vitrine.ts` entra com o PR 638. Sabotagens vermelhas e desfeitas.
- O teste do carrinho perto da meia-noite fica com o PR 648 (a correção que eu tinha feito aqui saiu).
- **Limite aceito (H276):** a senha já vista pode voltar uma vez se o armazenamento for apagado nos 30 min seguintes.
- **Revisão (27/12):** B1 corrigido (a marca só depois da resposta do servidor; antes, aberto sem rede e recarregado, o Pagar
  gerava o 2º Pix com o 1º aberto). Leves: L1 a L5 com teste (L4: a 1ª leitura junta `totem_do_token`, porque o papel do totem
  não lê a tabela `totem`); L5: a devolução só volta se paga no prazo com o Pix na tela. L6 fica para a junção com o 638.
- **Merge da main c7f029e6 (27/12):** conflitos só no `telas.teste.ts` (fica o da main com a minha linha) e no fim da 0066 (os adendos
  da main antes do meu). Cartão presencial (PR 633): a `/ultima` só devolve cobrança de Pix (a tela do cartão é da T5-2c; retomada
  como Pix, a do cartão seria cancelada sem perguntar à maquininha). Teste em `totem-cartao.teste.ts`, com sabotagem.
