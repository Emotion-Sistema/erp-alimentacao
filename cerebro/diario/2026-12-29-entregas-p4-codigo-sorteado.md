# 29/12/2026: a falha de entregas-p4 no CI do PR 690 (causa achada)

**O que falhou.** No CI do PR 690 (Clube e pontos, nada de entregas), o teste "a saída e a entrega na linha do tempo do
pedido (RC-17)" parou em "Esta entrega já terminou." (liberarCodigo, entregas.ts:818), chamado por `entregarSemCodigo`.

**Causa (defeito do TESTE, não do sistema).** O teste fazia um Entregue com o código fixo `"0000"` para gravar um "código
errado" e engolia o resultado com `.catch(() => undefined)`. Mas o código da entrega é sorteado (HMAC do sal novo, de 0000
a 9999): 1 vez em 10 mil o sorteio dá `0000`. Aí o "errado" era o certo, o Entregue passava em silêncio e a liberação sem
código, logo depois, ouvia com razão que a entrega já tinha terminado.

**Hipóteses descartadas.** Empate de horário: `situacaoDaEntrega` não decide por ordem de horários (o fim é por entrega,
um só). Entrega antiga: `entregaDe` pega a maior tentativa, e a 2ª saída cria a tentativa 2. Dados de outro teste: o
pedido é novo no próprio teste.

**Prova.** Forçando o sorteio a dar `0000` (sabotagem temporária em `codigoDaEntrega`), o teste antigo falha com o mesmo
erro e as mesmas linhas do CI (205 e 524); com o teste corrigido, passa. Rodar o teste muitas vezes não reproduz (1 em
10 mil), por isso a prova é pela sabotagem.

**Correção.** O teste calcula o código certo e usa um diferente (certo + 1), e confere o erro (`{ codigo: "errado",
restam: 2 }`) em vez de engoli-lo. Conferidos os outros `"0000"` fixos (o `TOQUE` de entregas.teste.ts): todos param antes
da conferência do código (antes do Saí, já terminada, sem permissão, cancelada), então não sofrem do mesmo sorteio.
Testes de entregas (6 arquivos, 105 testes), lint e tipos do domínio: verdes.
