# 29/12/2026: o escalonamento do chamado do garçom (migração 0199)

Branch `feat/mesa-chamado-escalonar` (da main com o PR 710). Detalhes na decisão 0034, "Atualização: o escalonamento".

## O que mudou
- **Regras 4 e 5 do responsável:** a volta do worker (a mesma dos calados, a cada 30 s) manda o reforço aos 3 min sem
  resposta (atendente, supervisor e gerente; normal) e aos 6 min (urgente). Uma vez por degrau: `mesa_chamado_degrau` (chave
  chamado e degrau), a trava do celular e as linhas de quem recebeu os avisos (as do "Li e entendi").
- **A resposta pela cadeia:** `mesa_chamado_respondido_em` ("Li e entendi" em qualquer aviso da cadeia, ou "Atendi"); a central
  tira os cartões da cadeia para todos; a `mesa_chamados_em_aberto` passou a usar a mesma conta.
- **Regra 7:** a página mostra "Chamado enviado às HH:MM", "A equipe viu", "A casa está cheia, reforçamos" (`mesa_chamado_situacao`,
  só a situação e a hora). Saiu o "Ele já vem".
- **L4:** a conta sem ter entrado sai na hora (junta 30 s por mesa).
- **H-G4-3 (aguarda o "ok"):** o primeiro aviso e o reforço dos 3 min saem "normal"; urgente só aos 6 min.

## O que surpreendeu
- O aviso do chamado já era urgente: a regra 5 ("vira urgente") só tem efeito baixando o primeiro para normal (H-G4-3).
- Para a corrida com o "Li e entendi" sem mexer no `resolverAviso`, a volta trava as mesmas linhas que ele trava (FOR UPDATE
  de `aviso_destino`); o teste segura a linha numa transação e confere que a volta espera e não manda.

## Pendente
- O "ok" do responsável para a H-G4-3.
- **CI do PR 735 (não era da mesa):** o teste de tela `espaco-das-telas.spec.ts` (computador) abriu `/site/inicio` com "Muitos
  pedidos seguidos": as três voltas pelas ~100 telas, na mesma sessão e no mesmo minuto, passavam do fusível da gestão (1.200
  por minuto por sessão). Corrigi aqui, mas a correção saiu deste PR: quem corrige esse teste é o PR 734 (conta os pedidos e
  espera o minuto virar); o arquivo ficou igual ao da main.
