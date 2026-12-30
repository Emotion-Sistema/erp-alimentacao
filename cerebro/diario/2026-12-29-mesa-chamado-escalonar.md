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
- **H-G4-3 (decidida pelo responsável em 30/12: "Normal no começo"):** o primeiro aviso e o reforço dos 3 min saem "normal"; urgente só aos 6 min.

## O que surpreendeu
- O aviso do chamado já era urgente: a regra 5 ("vira urgente") só tem efeito baixando o primeiro para normal (H-G4-3).
- Para a corrida com o "Li e entendi" sem mexer no `resolverAviso`, a volta trava as mesmas linhas que ele trava (FOR UPDATE
  de `aviso_destino`); o teste segura a linha numa transação e confere que a volta espera e não manda.

## Pendente
- ~~O "ok" do responsável para a H-G4-3.~~ Decidida em 30/12 ("Normal no começo").
- **CI do PR 735 (não era da mesa):** o teste de tela `espaco-das-telas.spec.ts` (computador) abriu `/site/inicio` com "Muitos
  pedidos seguidos": as três voltas pelas ~100 telas, na mesma sessão e no mesmo minuto, passavam do fusível da gestão (1.200
  por minuto por sessão). Corrigi aqui, mas a correção saiu deste PR: quem corrige esse teste é o PR 734 (conta os pedidos e
  espera o minuto virar); o arquivo ficou igual ao da main.

## Revisão do PR 735 (reprovado: B1 e B2; leves L1 a L6)
- **B1:** o aviso com o urgente já dado deixa de ser a âncora; o chamado novo do celular ganha os degraus dele.
- **B2:** sem ter entrado, a conta com aviso em aberto é o mesmo chamado (`mesa_conta_sem_entrar_em_aberto`, função nova da
  loja, nas três listas); o cenário do revisor (toques a cada 31 s) dá 1 aviso, 1 reforço e 1 urgente.
- **L1:** "Chamado registrado às HH:MM" para o guardado; a situação, a hora e os motivos vêm do mesmo chamado. **L2:** a janela
  da cadeia é a do chamado (até 12 h depois dele). **L3:** a gestão não grava degraus. **L4:** testes do vencido e do resolvido
  antigo. **L5:** atrasado, só o urgente. **L6:** travas na ordem (aviso, pessoa), também no "marcar vistos".
- O teste de tela do espaço das telas saiu do PR (a correção é do PR 734).
- **Lição:** um CTE com o nome de uma tabela (`aviso`) esconde a tabela nas subconsultas seguintes; dei outro nome.
- **CI:** os testes das migrações de antes (0181, 0197) aplicam o `papeis-regras.ts` sem a 0199: o REVOKE da tabela nova falhava
  ("relation does not exist"). Ficou com a condição `to_regclass`, como o das tabelas do financeiro.

## Depois do PR 715 (a conferência dos avisos da loja, migração 0198)
- O gatilho `aviso_confere_loja` da 0198 recusava todos os chamados da loja (exigia "urgente") e a conta sem entrar (5 min). A
  0199 o recria com as regras do chamado (normal; conta: 30 s e não repete em aberto); a volta devolve o da 0198. O teste do
  715 que esperava a recusa do "normal" passou a esperar a do "informativo"; teste novo do gatilho com a conta em aberto.
  Sabotagens: o gatilho exigindo "urgente" (17 vermelhos em `mesa-api`) e sem a conta em aberto (vermelho).

## Revisão do PR 735, 2ª rodada (aprovado; leves L1 a L4)
- **L1:** o gatilho aceita "normal" ou "urgente" (a loja de antes da atualização grava "urgente"). **L2:** aviso que já existia
  quando o urgente saiu fica coberto por ele (um par de reforço só). **L3:** sem ter entrado, qualquer motivo com o chamado da
  mesa em aberto é o mesmo chamado (a função virou `mesa_sem_entrar_em_aberto`). **L4:** visto e resolvido nunca antes da
  entrega (`greatest(now(), entregue_em)`), no "marcar vistos" e no "Li e entendi".
- Dois testes antigos mudaram com o L3 (os toques de outro motivo sem entrar, com um chamado em aberto, não avisam mais).
