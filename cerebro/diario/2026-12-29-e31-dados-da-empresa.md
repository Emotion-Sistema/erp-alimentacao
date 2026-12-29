# 2026-12-29: E31, pacote contábil, PR 2 (dados da empresa na tela)

- Assunto da sessão: E31, segundo PR, construído por subagente do coordenador.
- Branch / PR: `feat/e31-pr2-dados-da-empresa`.

## O que foi pedido
A tela para preencher a razão social, o CNPJ e o nome fantasia da capa do pacote contábil (decisão 0082, H11), num
cadastro editável, com histórico. Levar da revisão do PR 701: o servidor limpa o texto ou dá frase clara, nunca o erro do
banco.

## O que foi feito
- Configurações ganhou a seção **Empresa** ("Dados da empresa"), com a ação que já existia, `configuracao.gerenciar`
  (sócios, administrador e programador). Nenhuma permissão nova, nenhuma migração.
- Domínio `empresa-cadastro.ts` (ver, gravar, os dados de agora para o pacote) e `empresa-cadastro-comum.ts` (a mesma
  conferência para a tela e o servidor: limpa caractere invisível, junta espaços, CNPJ com ou sem pontuação, dígitos
  conferidos, mensagem por campo). Gravar o mesmo não grava; mudar grava linha nova e a antiga fica no histórico; trava por
  loja contra dois cliques; auditoria com antes e depois.
- Rota `GET/POST /api/empresa/dados` (`rotas/contabil.ts`), na matriz da API. Busca geral acha por "cnpj" e "razão social".
- Testes: domínio contra PostgreSQL (5 casos) e 4 sabotagens vermelhas (permissão, "o mesmo não grava", trava, limpeza);
  teste de tela da seção (roda no CI).

## Rodada 2 (revisão do PR 712)
- Campos com folga no tamanho (o colado não é cortado calado); metade solta de par sai (antes derrubava a auditoria); NFC
  (acento separado e junto são o mesmo texto); separadores de linha e página viram espaço; letra no CNPJ recusada com frase
  própria; erro geral do servidor num aviso da seção; testes de "só o nome fantasia" e de duas lojas; sabotagem de cada.
- Anotado na 0082: a última gravação vence (o histórico mostra) e a pendência do CNPJ com letras.
- Banco de teste próprio na porta 5466 (pedido do coordenador).

## O que ficou pendente
- PR 3 (números): gravar sempre as 3 chaves do bloco `empresa` (nomeFantasia null quando vazio), usando
  `dadosDaEmpresaDaUnidade`.
- PR da tela do pacote: a observação do envio passa pela mesma limpeza (`limparTextoDaEmpresa`); o emoji composto (ZWJ) é
  barrado pelo banco e sai na limpeza.

## Skills usadas / skill que valeria criar
tela-da-gestao, matriz-de-permissoes, checklist-pr.
