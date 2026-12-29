# 2026-12-29: E31, pacote contábil, PR 1 (banco e permissões)

- Assunto da sessão: E31 (pacote contábil), primeiro PR, construído por subagente do coordenador.
- Branch / PR: `feat/e31-pr1-pacote-banco`.

## O que foi pedido
Começar a E31 pelo que não depende da E30 nem da nota fiscal real: o esqueleto do pacote (número, versão, "gerar de novo
sem mudança devolve a mesma versão"), com as respostas do responsável de 29/12 (quem gera é o administrador; contador por
fora; razão social e CNPJ num cadastro editável, nunca no código).

## O que foi feito
- Decisão 0082 (pacote contábil) e migração 0181: `empresa_cadastro` (dados da empresa com histórico, por loja),
  `contabil_pacote` (um por loja e mês, só mês que acabou), `contabil_pacote_versao` (fotografia, impressão sha256 pelo
  banco, versão igual à última recusada, trava do pacote) e `contabil_pacote_entrega` (Enviado e Recebido). Tudo só de
  inserção; volta recusada com dados.
- Ações novas `contabil.gerar` e `contabil.anexar` (administrador, sócios, financeiro, programador), em `ACOES_FINANCEIRAS`.
- Teste da migração contra PostgreSQL real (8 casos) e 4 sabotagens, todas vermelhas e desfeitas.

## O que foi decidido (e por quê)
- A ordem dos PRs mudou (decisão 0082, parte 3): dados da empresa na tela logo depois do banco; PDF e ZIP antes das
  planilhas; seções da E30 e foto do estoque depois. Motivo: começar pelo que já tem dados hoje.
- H14 (nova): só mês que já acabou no fuso da loja.
- O cadastro da empresa é por loja (cada estabelecimento tem o seu CNPJ). A tabela `empresa` antiga não é usada pelo pacote.

## O que ficou pendente
- PR 2 (tela dos dados da empresa) em diante. Atualizar a tabela de PRs do plano da E31 depois que o PR 697 (respostas de
  29/12) entrar, com a ordem nova da decisão 0082.
- Pergunta 4 do plano (quem recebe o aviso "o mês mudou depois do envio") e o nome do escritório de contabilidade seguem
  abertos.

## O que deu errado ou surpreendeu
- Nada quebrou. A `empresa_cnpj_valido` (0053) já servia para conferir o CNPJ no banco.

## Skills usadas / skill que valeria criar
migracao-segura, matriz-de-permissoes, checklist-pr.
