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
