# 27/12/2026: Totem T5-2b, ligar a maquininha pela gestão (branch feat/totem-maquininha-gestao)

- Configurações → Totens ganhou o bloco "Maquininhas dos totens" (SecaoMaquininhas.tsx, sem mexer na SecaoTotens, que o PR 647 muda):
  ligar, trocar, desligar com confirmação e o histórico com autor e hora.
- Domínio: `maquininhasDosTotens` (totem-cartao.ts) e o formato do Mercado Pago Point (`TIPO__SERIAL`) em totem-maquininha-comum.ts,
  conferido na tela e no servidor (H291). Rotas em rotas/aparelhos.ts, na matriz da API.
- Sem migração. Hipóteses H291 a H295 na 0066.
- Testes: totem-cartao.teste.ts (com os novos), matriz-api, tela totens-maquininha.spec.ts (3 tamanhos, claro e escuro).
- O servidor de tela da gestão passou a ter `ERP_CARTAO_PRESENCIAL_PROVEDOR=simulador`.
- Revisão do PR 656: revogar o totem desliga a maquininha (H296); 23505 vira "outro totem"; troca e desligar recusados pela
  conferência do domínio, não pela frase do gatilho; teste de outra unidade; texto, provedor e "Revisar" na gaveta.
- Pendência L4: a homologação ainda sem `ERP_CARTAO_PRESENCIAL_PROVEDOR` (o coordenador cuida).
