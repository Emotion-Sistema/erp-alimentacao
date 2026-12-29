# 2026-12-29: painel do caixa sem a função do Clube nos pedidos sem Clube (item 9 do levantamento)

## Pedido
- Item 9: a função do Clube na mesa (`clube_mesa_descontos`) era chamada para todo pedido do painel (~1,5 ms cada). Chamar só
  para quem tem Clube (preferido) ou versão em lote no banco. Resultado idêntico ao de hoje; medir antes e depois.

## Feito (branch `perf/painel-caixa-clube-lote`, sem migração, nada publicado)
- `caixa-conta.ts` (`contasEmLote`): o filtro `PODE_TER_CLUBE_NA_MESA`: chama a função só para o pedido com celular de membro
  ligado à comanda (`mesa_sessao_clube`) ou item marcado pelo celular (`pedido_item_clube`). A função só tira desconto daí.
  `calcularConta` (um pedido) continua chamando sempre: é a referência do teste.
- O EXPLAIN mostra a função "never executed" para os pedidos filtrados.
- Teste `caixa-painel-lote`: 6 pedidos novos (só o celular, presente na mesa, presente desfeito, presente e Clube, Clube com
  desconto do caixa, Clube com o item cancelado); cada um com o desconto esperado e igual a um por um; nenhum pedido fora do
  filtro tem desconto pela função; a impressão digital (md5 do texto) das 4 funções do Clube na mesa, para que uma migração
  futura que mude de onde sai o desconto obrigue a rever o filtro.
- Teste de tempo com 120 comandas também.

## Números (máquina carregada, carga 20 a 26; antes e depois em sequência, 2 vezes cada; um caixa, p50)
- 30 comandas 150-362 ms → 40-52 ms; 60: 268-858 → 44-64 ms; 120: 951-1111 → 66-205 ms. Consultas: 17 nos dois.

## Sabotagens
- Filtro sem o "item marcado": vermelho (2 testes). Uma migração que muda uma função do Clube na mesa: vermelho (digital).
- Filtro sem o "celular ligado": continua verde. É só defesa: o presente na mesa também exige o item marcado.

## Lição
- Servidor PostgreSQL próprio (porta 5741) para os testes, como pede a regra nova; o script confere a URL antes de rodar.
