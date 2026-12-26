# 0074: Opus 5.6 onde a sessão principal julgar necessário

- Data: 25/12/2026
- Status: aceita (responsável, 25/12/2026: "Vale para tudo que você julgar necessário.")
- Assunto da sessão: coordenação; substitui em parte a regra "tudo no Opus 5.5" de 15/11/2026

## Contexto
Desde 15/11/2026 tudo rodava no Opus 5.5. O responsável perguntou se as partes mais complexas poderiam usar o
Opus 5.6. A proposta foi: Opus 5.6 no revisor e nos construtores de dinheiro, pagamento, estoque, segurança,
permissões, corridas e migrações dessas regras, e no planejamento de etapas grandes; Opus 5.5 no resto (telas,
textos, documentos, pesquisas, testes frágeis, cérebro).

Fato verificado em 25/12/2026: nesta sessão (aberta em Opus 5.5), pedir um subagente com o apelido `opus` roda no
Opus 5.5 (o subagente herda a versão da sessão). Para o Opus 5.6 valer, a sessão precisa ser aberta no Opus 5.6, ou o
subagente precisa do identificador completo do modelo (`claude-opus-5-6`) na definição.

## Decisão
1. A sessão principal escolhe o Opus 5.6 sempre que julgar necessário; o padrão recomendado é o da proposta acima.
2. O subagente `revisor` passa a declarar `model: claude-opus-5-6`. Na primeira revisão depois disso, a sessão confere
   no registro do subagente qual modelo rodou e anota no cérebro; se não for o 5.6, volta para `opus` e avisa.
3. Sessões novas de assunto crítico (ex.: a faxina do código) devem ser abertas no Opus 5.6, quando o seletor permitir.
4. O `🤖 Plano de modelos` passa a dizer 5.5 ou 5.6 em cada parte.

## Alternativas descartadas
- Tudo no 5.6: gasta mais do limite de uso sem ganho em telas e textos.
- Manter tudo no 5.5: mais rodadas de revisão nas partes difíceis (o pagamento do totem precisou de 4).

## Consequências
Mais gasto do limite de uso nas partes críticas; menos rodadas de revisão esperadas. Economia continua não sendo motivo
para trocar de modelo em parte crítica.

## Critério de aceite e evidência
O registro de um subagente revisor mostra `claude-opus-5-6`.
