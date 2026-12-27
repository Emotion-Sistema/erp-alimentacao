# 27/12/2026: "Simular pagamento (teste)" do Pix do totem (tot-a1)

Branch `feat/totem-pix-simulado-homologacao` (M1 da revisão do PR 639). Hipóteses H310 a H314 no adendo da 0066 (H300 a H304 já
eram da branch do cartão na tela). Sem migração.
- Domínio `packages/dominio/src/totem-pix-simulado.ts` (tipos em `totem-pix-simulado-comum.ts`): a lista e o simular. Só com o
  simulador num ambiente de teste (homologação, treino, desenvolvimento; nunca a produção); `totens.gerenciar`; só o Pix do totem esperando, da unidade; paga no banco simulado e pede a
  conferência; quem confirma é o worker; auditoria.
- Gestão: rotas em `apps/gestao/src/servidor/rotas/totens-pix.ts`; seção "Pix dos totens (teste)" em Configurações, Totens.
- Testes: domínio (PostgreSQL), matriz da API e tela da gestão; sabotagens vermelhas.
- Quando o PR 639 entrar, juntar a main (a homologação passa a ter o totem real, e este botão é o passo 3 do roteiro do responsável).
- **Revisão do PR 662 (B1 e L1 a L6):** testes de outra unidade, do Pix da loja online, de outro provedor e de vários toques com o
  worker em paralelo (sabotagens dos filtros da unidade e do provedor vermelhas); trava pela `ambientePermiteSimulador`; auditoria
  antes do pagamento simulado; só o Pix dentro do prazo; textos "ambiente de teste"; tela com a simulação desligada.
- **N1 a N3 (PR pequeno depois do 662):** testes do prazo vencido (gravado direto como dono, sem os gatilhos) e da auditoria antes do
  pagamento (gatilho de teste que recusa o registro: nada pago); a recusa do banco simulado ganha um 2º registro "falhou" com o motivo.
