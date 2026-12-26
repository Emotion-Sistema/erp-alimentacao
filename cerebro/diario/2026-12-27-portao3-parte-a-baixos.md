# 2026-12-27: Portão 3, parte A, achados baixos da loja (B1 a B5)

- Assunto da sessão: corrigir os achados BAIXOS B1 a B5 da revisão de segurança da área pública (Portão 3, parte A, loja).
  O B6 (CSP) já tinha entrado no PR 469.
- Branch / PR: `fix/portao3-parte-a-baixos` (a partir da main em 480f700, depois dos PRs 464 e 469).

## O que foi pedido
Conferir cada achado na main atual e corrigir o que ainda valia, cada correção com teste contra o PostgreSQL real e
sabotagem. Registrar nas decisões 0034 (mesa) e 0053 (conta da loja). Fora do escopo: `loja-pagamento.ts`,
`loja-online.ts`, `cliente-conta.ts`, `apps/gestao/src/servidor/*`, `sessao.ts`, `segundo-fator.ts` e `apps/totem/*`
(PRs abertos de outros agentes). Nenhum deles foi tocado.

## O que foi feito
- **B1 (ainda valia em parte):** depois do PR 464 o contador da mesa só conta quem está nela, mas no "entrar" e sem IP
  conhecido o código inventado ainda gravava linha, e não havia fusível geral. Agora a rota recusa o código fora do formato
  antes de contar (`exigirFormatoDoQr`, 404 igual ao do QR que não existe) e cada grupo tem o fusível `mesa:<grupo>:todos`,
  contado por último (ler 60.000, entrar 3.000, marcar 30.000, chamar 3.000 por minuto; hipótese H-B1 da 0034).
- **B2 (valia):** os tirados não contam mais no teto. Ficam 30 ativos e um teto novo de **12 entradas por minuto na
  comanda** (H-B2 da 0034), contado em `limite_publico` dentro da mesma transação da entrada (só as que deram certo contam).
  Migração 0136: o "Cliente N" vai até 9999 (antes 50). A reversão volta a faixa 1 a 50 como NOT VALID, para não falhar com
  comanda acima de 50 (conferido com o número 80 gravado).
- **B3 (valia):** função comum `packages/dominio/src/texto-invisivel.ts` (`temCaractereInvisivel`, `semInvisiveis`), que
  recusa Unicode Cc e Cf, menos o ZWJ entre dois emojis e as letras-etiqueta dentro da bandeira de região. Ligada no
  `semControle` dos esquemas da loja online (cobre também o totem e a conta do cliente, que usam os mesmos `texto` e
  `textoOpcional`, sem mexer nos arquivos deles), no nome e na observação da mesa e no `textoCurto` do lançar.
- **B4 (valia):** o cardápio da mesa mapeia só os campos públicos, como a loja online (`ItemDoCardapioNaMesa`, sem
  `tempoPreparoMin` nem `fotoId`). `Mesa.tsx` só trocou o tipo.
- **B5 (valia; o fusível está em `apps/loja/src/servidor/conta.ts`, não em `loja-online.ts`):** o fusível do minuto do
  "mandar código" caiu de 3.000 para 120, e entraram tetos por hora: 30 por IP e 600 no total (H-B5 da 0053). O índice do
  domínio passou a exportar `reservarTentativa`.
- Testes: B1, B2, B3 e B4 em `mesa-api.teste.ts`; B2 em `mesa-qr.teste.ts` (o teste antigo dos 30 celulares passou a entrar
  cada um num minuto diferente do relógio das entradas); B3 em `loja-online-api.teste.ts` e no novo `texto-invisivel.teste.ts`;
  B5 em `conta-api.teste.ts`. 15 sabotagens, todas vermelhas pelo motivo certo.

## O que foi decidido (e por quê)
- B2 conta as entradas em `limite_publico` (e não pelo `criada_em` do celular): os testes de limite da mesa usam um
  relógio fixo de um minuto do futuro (`usarRelogioDoLimite`), e o `criada_em` real fazia a comanda m6 dos testes passar
  de 12 entradas no mesmo minuto. Contar na transação também deixa a entrada recusada fora da conta.
- B3 recusa em vez de limpar calado, como o sistema já fazia com os caracteres de controle.
- B5 com teto por hora (e não por dia): um teto por dia baixo deixava poucas redes barrarem a entrada por código de todos o
  dia inteiro.

## O que deu errado ou surpreendeu
- O lint (`no-misleading-character-class`) recusou o seletor de emoji U+FE0F dentro de uma classe de caracteres; virou
  uma alternativa `(?:\u{FE0F}|[tons de pele])`.
- Quatro PRs abertos têm migrações com números já usados na main (0123, 0130, 0132, 0133); este usa a 0136, e quem juntar
  depois precisa renumerar.

## O que ficou pendente
- O "ok" do responsável para as hipóteses H-B1, H-B2 (0034) e H-B5 (0053).
- Para depois: aviso ao atendente quando a comanda passar de X celulares e "tirar vários de uma vez" (B2); desafio
  (captcha) no "mandar código" se o ataque aparecer de verdade (B5).
- O informativo da revisão (POST da mesa aceito sem o cabeçalho Origin) não estava no pedido e continua como está.
