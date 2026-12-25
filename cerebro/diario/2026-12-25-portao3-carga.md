# 2026-12-25: Portão 3, teste de carga

- Assunto da sessão: preparar o Portão 3 (teste de carga local), obra do maestro.
- Branch / PR: `feat/portao3-carga`.

## O que foi pedido
Teste de carga só local, com banco próprio e dados fictícios: almoço no salão, loja online com Pix simulado, QR da mesa e
Clube, site, totem (se o PR 443 estiver na main) e disputa pelo insumo escasso, em 1x, 2x e 5x da hipótese de volume;
medir tempos, erros, 429, conexões e worker; conferir a CONSISTÊNCIA; relatório em `docs/portao3/`.

## O que foi feito
- `scripts/carga/` (Node e `fetch`, sem dependência nova): `config.ts` (hipóteses, portas 3580-3582, banco
  `erp_carga_teste`), `preparar.ts`, `cenarios.ts`, `equipe.ts`, `conferir.ts`, `carga.ts`, `relatorio.ts`, `rodar.sh`,
  `ambiente.sh` e `LEIA-ME.md`.
- Rodada completa nesta sessão: `docs/portao3/carga-2026-12-25.md`.

## O que foi decidido (e por quê)
- Hipóteses de volume do Claude (nenhum número da loja no cérebro), como "pior minuto": almoço 4 comandas/min, delivery
  3 pedidos pagos/min, 26 celulares no QR, site 60 páginas/min, disputa 12 unidades com 3 pedidos por unidade.
- Banco `erp_carga_teste` (o nome `_teste` é o que a trava da semente aceita); só nomes `erp_carga..._teste` podem ser apagados.
- Cada aparelho com IP fictício e `CONFIAR_PROXY=1` (como atrás do Caddy), para o limite por IP valer por aparelho.

## O que ficou pendente
- Correções, cada uma num PR: G1 limite da mesa por rota (bug), G2 cardápio da mesa na memória, G3 trava quente do
  estoque + pool, G4 painel do caixa em lote.
- Cenário (e) do totem desligado até o PR 443 entrar na main.
- Trocar as hipóteses pelos números reais quando o responsável trouxer.

## O que deu errado ou surpreendeu
- G1: o limite da mesa soma ler, entrar e chamar no mesmo contador; com a página aberta o cliente não chama o atendente
  e a segunda pessoa não entra na mesa. Visto já no 1x e confirmado por sonda isolada.
- A consistência segurou em tudo (nenhum 500, nenhum deadlock, baixa exata), inclusive na disputa 5x.

## 👉 Ficou para o responsável
Nada desta vez (os números reais de movimento, quando houver, melhoram as hipóteses).

## Skills usadas / skill que valeria criar
`checklist-pr`. Valeria uma skill `teste-de-carga` (rodar, ler o relatório, comparar com a rodada anterior) quando o
teste for repetido depois das correções.
