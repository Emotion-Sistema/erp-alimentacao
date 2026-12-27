# 2026-12-27: A4, o "Combina com" do totem com dados reais

- Assunto da sessão: a fonte real do totem devolvia `[]` no "Combina com"; construir a regra automática (H31 da 0066) com dados reais.
- Branch / PR: `feat/totem-combina-real` (construtor, a pedido do coordenador). Migração **0169** (reservada). Hipóteses **H280 a H285**
  (sem bloco reservado para o A4; H200 a H259 e H270 a H274 já estavam em uso).
- NÃO juntar: permissão do `erp_totem` e superfície pública passam pelo `revisor`.

## O que foi feito
- **Banco (0169)**: só a função estreita `totem_combina_com(token_resumo)` (SECURITY DEFINER, caminho fixo): pares de ids e posição,
  até 10 por produto, dos últimos 30 dias da unidade do aparelho; só rodadas enviadas, sem item tirado, sem pedido cancelado. Só o
  totem executa (REVOKE do app e do worker; `papeis-regras.ts` e `ensaio-local.sh` atualizados). Sem índice novo (usa
  `pedido_unidade_aberto`, `pedido_rodada_numero` e `pedido_item_rodada`).
- **Domínio**: `totem-combina.ts` (`escolherCombina` sem banco, `maisPedidosJuntos`, `aVendaNoTotem`, `combinaComNoTotem`);
  `vendemNoTotem` passou a ser exportado de `totem-pedido.ts` (a mesma regra do cardápio do totem).
- **Totem**: rota `apps/totem/servidor/rotas-combina.ts` (limites próprios, `limitarSemTotem` exportado de `rotas.ts`, memórias de
  10 min e 15 s); `CombinaNaResposta` em `formato.ts`; o corpo de `combinaCom` em `fonte/servidor.ts`; `telas.teste.ts` com a lista
  fechada `ROTAS_DO_SERVIDOR` (o mesmo texto da branch `feat/totem-vitrine-real`, com a linha do combina no lugar da vitrine).
- **Testes**: `totem-combina.teste.ts` (banco só do arquivo, pedidos pelo caminho de verdade, papel `erp_totem` real),
  `migracao-0169.teste.ts`, `rotas-combina.teste.ts`, `fonte-servidor-combina.teste.ts` e a tela `combina-real.spec.ts` (1080 x 1920).
- **Sabotagens (10, todas vermelhas e desfeitas)**: rodada aberta conta; cancelado conta; sem o limite de 30 dias; a função com
  contagem; sem `sugestoesSemSobremesa`; sugere o que acabou; sem a opção leve; a gestão executa a função; a rota sem o limite por IP.

## O que deu errado ou surpreendeu
- O totem já lia algumas colunas do pedido (para o próprio pedido do totem), então `count(*) FROM pedido` funciona para ele; o teste
  confere o que ele não lê (nome, observação, contato) e que a função não traz contagem.
- Na fonte, o corte em 3 vem antes da tela tirar sobremesa e o que acabou; o servidor de verdade nunca manda mais de 3 nem sobremesa.

## Pendências
- Juntar com a `feat/totem-vitrine-real` (as duas trazem o mesmo `limitarSemTotem` e a mesma lista `ROTAS_DO_SERVIDOR`): quem
  juntar por último deixa uma só lista, com as duas linhas.
- O comentário do começo de `fonte/servidor.ts` ainda diz que o "Combina com" não vem do servidor (a regra pede mexer só no corpo
  do método; a vitrine também mexe nesse comentário).

## 👉 Ficou para o responsável
1. Confirmar as hipóteses H280 a H285 (30 dias, a opção leve é uma bebida, memórias de 10 min e 15 s, outras categorias sem
   histórico, só o que foi à cozinha, sem bebida à venda vai sem a leve).

## Revisão do PR 646 (27/12/2026): reprovado só por falta de teste; corrigido no mesmo PR
- **B1**: segunda unidade com pedidos e totem próprios no `totem-combina.teste.ts`; pela rota, os dois totens um logo depois do
  outro recebem cada um os pares da sua unidade; o servidor de uma unidade recusa o totem da outra com **403** (o padrão de todas
  as rotas do totem, `rotas.teste.ts`; o pedido falava em 401, que é o do totem revogado). As duas sabotagens do revisor (sem o
  filtro da unidade na 0169; chave constante nas memórias) agora ficam vermelhas.
- **L1**: a renovação de 15 s do que está à venda, com relógio falso e tempos FIXOS (14 s e 16 s): com a constante no teste, a
  sabotagem "10 minutos" passava verde.
- **L2**: `itensDoTotem` (totem-pedido.ts), a regra única do cardápio do totem e do "Combina com"; o `publico` da regra das 3
  (PR 622) entra só ali.
- **L3**: leitura vazia guardada só 15 s. **L4**: comentário do topo de `fonte/servidor.ts`.
- Sabotagens novas (5, todas vermelhas e desfeitas): sem filtro de unidade; chave constante; vazia 10 min (lógica e constante);
  à venda 10 min.

