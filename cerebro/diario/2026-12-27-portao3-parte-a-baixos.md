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

## Depois da revisão do PR 486 (reprovado: 2 MÉDIOS no B5 e no B1, mais baixos)
- O responsável aprovou a H-B2. A H-B1 e a H-B5 voltaram para "aguarda o ok": o texto mudou e o maestro leva de novo.
- **M1 (B5):** o teto era contado na rota, antes de validar o corpo (`{}` gastava o de todos sem mandar e-mail). Agora os
  tetos de todos e da rede ficam em `packages/dominio/src/cliente-codigo-tetos.ts`, num enviador que embrulha o de verdade:
  só contam quando o e-mail sai, depois da validação e dos tetos de cada e-mail. Isso evitou mexer em `cliente-conta.ts`
  (fora do escopo). Janela de 10 minutos; rede 10 (IPv6 por /56, `ipLargoDe` em `http.ts`) antes de todos 100; alerta
  urgente aos gestores, um por janela. A rota não tem mais fusível para o código (`todos: 0`).
- **M2 (B1):** quem está sentado na mesa (`celularEstaNaMesa`) não passa pelo fusível `mesa:<grupo>:todos`.
- **B1-baixo:** sem sessão valendo, o IP é contado antes do celular.
- **B3:** recusa também U+2028, U+2029, os preenchimentos do coreano, o braile vazio e mais de 4 marcas seguidas; aceita
  ZWNJ e ZWJ entre letras do árabe e das indianas e o "junta emoji" depois de U+FE0E; o e-mail passa pela conferência;
  teste novo pela API do totem.
- Mais 16 sabotagens, todas vermelhas (uma delas repetida sem a conferência da constante, para provar o comportamento).
- Surpresa: a loja e o totem trocam qualquer espaço (inclusive U+2028) por um espaço comum antes da conferência; só a
  mesa, que não faz essa troca, recusa o U+2028.

## 2ª rodada da revisão (aprovado, com 2 baixos antes de juntar)
- O código gravado antes do envio barrado ocupava uma das 2 vagas aceitas: dois pedidos barrados tiravam da lista o código
  que a pessoa recebeu. Agora, quando o envio não sai, o código vence na hora (`expira_em = criado_em + 1 ms`, por UPDATE,
  sem apagar; o CHECK da tabela não deixa igualar ao `criado_em`), fica fora das vagas (`CODIGO_QUE_SAIU`, prazo acima de
  1 segundo) e os tetos do e-mail voltam (`reservarParaDevolver`). Mexi em `cliente-conta.ts`, liberado depois do PR 470.
- 0034: só U+2028 e U+2029 são recusados entre os espaços; 0053: o túnel IPv6 gratuito (/48) no risco da H-B5.
