---
name: abrir-obra
description: Usada SÓ pelo maestro (decisão 0032) para abrir, acompanhar, juntar e fechar uma obra (sessão na nuvem que constrói um pacote). Use quando o maestro for começar um pacote do quadro de obras, quando uma obra mandar PRONTO PARA JUNTAR, PERGUNTA, BLOQUEIO ou FIM, ou quando o responsável pedir "abre uma obra para X".
---

# Abrir obra (maestro)

Manual completo: `docs/06-maestro-e-obras.md`. Prompt base: P1 em `cerebro/frentes/prompts-maestro-e-obras.md`.

## Trava
Nunca repasse "Publique tudo" a uma obra; publicar é só do maestro, com a frase escrita pelo responsável.

## Antes de abrir
1. `git fetch origin main`. CI da `main` verde? Se não, o conserto é o pacote.
2. Há no máximo 1 obra ativa no quadro? (limite: 2.) O pacote não encosta na raia da outra obra nem
   na mesma regra crítica? Se encosta, espera.
3. A etapa tem o "ok" do responsável (data anotada no quadro)?
4. Reserve no quadro: raia, migração, decisão, branch `feat/<etapa>-<assunto>`. Junte o quadro na
   `main` por PR só de `cerebro/` antes de abrir a sessão (a obra precisa enxergar a reserva).

## Abrir
1. Preencha TODOS os campos do P1: o seu session_id (get_session sem argumento), pacote, branch,
   reservas, leituras, objetivo, critérios de aceite numerados, raia e "não mexa".
   Obras na MESMA máquina (mesmo PostgreSQL): banco e porta próprios e as senhas locais paralelas de todos os papéis
   com login local (`ERP_SENHA_SITE`, `ERP_SENHA_SITE_ORCAMENTO`, `ERP_SENHA_LOJA`, `ERP_SENHA_TOTEM`), iguais em
   todas; a lista está em `docs/06-maestro-e-obras.md` (seção 5, item 7).
2. `create_session` com: `prompt` = P1 preenchido; `title` = `Obra <A|B> · <pacote>`;
   `source_url` = `https://github.com/Emotion-Sistema/erp-alimentacao`; `tags` = ["obra", "<etapa>"];
   `outcome_branch` = a branch reservada. Modelo: o mesmo da sessão (Opus 5.5).
3. Anote no quadro a sessão e "Situação: construindo". Agende uma checagem de reserva com
   `send_later` em 60 min (só para o caso de a obra travar calada); não fique consultando antes.

## Acompanhar (reaja às mensagens)
- `INÍCIO`: confira que o plano está na raia. Fora dela: `AJUSTE: ...`.
- `PERGUNTA`: se a resposta está em `docs/` ou no cérebro, responda. Se é do responsável, junte com
  outras e leve numa mensagem só, com opções e recomendação; responda à obra `SIGA com a hipótese X`.
- `BLOQUEIO`: resolva (reserva, conserto da main) ou `PARE`.
- Checagem de 60 min sem notícia: `get_session` e `list_events` com kinds ["assistant","result"]; se
  falhou ou parou, mande o próximo passo ou reabra.

## Juntar (um PR por vez)
1. Confira no PR: CI verde, checklist-pr completo, revisor aprovado (quando crítico: leia na descrição
   do PR a rodada, o veredito e o que foi corrigido; sem isso, `AJUSTE`), diário incluído,
   nada fora da raia (`gh api repos/.../pulls/N/files`).
2. Atualize a branch com a main (`gh api -X PUT repos/Emotion-Sistema/erp-alimentacao/pulls/N/update-branch`),
   espere o CI de novo e junte (`gh api -X PUT .../pulls/N/merge -f merge_method=squash`). Confira o merge.
3. Mande `JUNTADO #N` à obra e avise a outra obra para atualizar a branch dela.
4. Confira que a homologação recebeu a versão (fluxo "Implantar (homologacao)" verde).

## Fechar
1. Após `FIM`: `archive_session`, tire do quadro, anote lições.
2. Fim de parte: skill `conferencia-geral`. Depois, `encerrar-sessao` e a mensagem única ao responsável.
