# 31/12/2026: teste da contagem cega nos Painéis, sem depender de outros arquivos

- Falha vista na suíte inteira (construtor do PR 780): `contagem-cega-lugares`, verificação `noFim`. Causa: o estoque é um só
  para todas as lojas, e o `estoque-contagem` deixa aberta uma contagem rápida da cafeteria com "Leite em pó" (150 g
  consumidos hoje). Para o supervisor os dois itens ficam no bloco "em contagem" do fim, ordenados pelo consumo: o nosso (290 g)
  vem antes, e não é o último. Reproduzido com `--sequence.seed=3` só com os dois arquivos. Não é defeito do sistema.
- Correção só no teste: a lista inteira (todas as páginas) e "no fim" quer dizer "no bloco dos itens em contagem, depois dos
  outros". Com a correção, as sementes 3 a 8 passam; a sabotagem da ordem (em contagem primeiro) fica vermelha.
