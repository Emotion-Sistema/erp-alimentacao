# 2026-12-27: coordenação para terminar o totem (26/12 noite até 27/12 madrugada, UTC)

- Assunto da sessão: terminar o totem com vários subagentes em paralelo.
- Branch / PR: vários (lista abaixo); este diário vai no `docs/cerebro-2712-totem`.

## O que foi pedido
Responsável: "Foquem em finalizar esse totem logo..., use quantos subagentes achar necessário".

## O que foi feito
Plano em 13 partes e situação em 27/12, madrugada:
- A1 homologação com a fonte real e tela final sem QR de exemplo (H200-H204): PR 639, CI verde, SEGURADO até os itens 1 e 2 do T3a.
- A2 batimento chega ao servidor (H205-H209): PR 641 aberto, aprovado; espera o 638 e o merge da main.
- A3 vitrine real: fotos, cozinha cheia, atalhos (H210-H219): PR 638 aberto, aprovado; é o primeiro da fila.
- A4 "Combina com" real: a fazer (dependia do 623, já juntado).
- A5 chamar atendente (H220-H226, migração 0163): PR 636 aberto, aprovado.
- A6 mesa: a fazer. A7 QR do Acompanhe no totem: a fazer (chave própria; depende do 627, já juntado, e do A6). A8 TV ligada: a fazer (porta da TV juntada).
- A9 repetir o último pedido (H230-H236, migração 0160): aprovado, pronto sem PR em `feat/totem-repetir-ultimo`.
- T5-2a cartão no motor do Pagar, só simulador (H240-H249, migração 0161): PR 633, aprovado. T5-2b terminal na gestão e T5-2c cartão na tela: a fazer.
- Doc com as perguntas ao Mercado Pago Point: PR 628, juntado.

JUNTADOS nesta etapa (conferidos pela API): 616, 623, 625, 626, 628, 629, 635, 637 (porta da TV), 640, 627 (Acompanhe sem conta, 0158).

Ordem de junção dos abertos: 638 → 641 → 636 → A9 (`feat/totem-repetir-ultimo`) → itens 1 e 2 do T3a → 639.
Depois: 622, 624 e 633 (os três aprovados) e, por último, o 630, que espera o 633.

## O que foi decidido (e por quê)
- **Responsável, 26/12:** "Faça tudo sendo como se fosse mercado pago". A maquininha é a Mercado Pago Point; o adaptador está no PR 630 (H250-H259).
- Migrações reservadas: 0159 (622), 0160 (A9), 0161 (633), 0163 (636), 0165 (630), 0166 (item 1 do T3a), 0167 (item 2 do T3a). Livres a partir da 0168 (a nota do coordenador também separava a 0162 para o A6 mesa).
- `telas.teste.ts`: padrão único (exceção estreita `permitidoAntes`/`semPorta`, vinda do A2) para todas as rotas novas `rotas-<assunto>`.
- Limite "sem cookie" do totem: todos usam o mesmo `limitarSemTotem`/`semTotem` de `apps/totem/servidor/rotas.ts`; na junção A3 + A5 fica uma cópia só.

## O que ficou pendente
Hipóteses que esperam o "ok" do responsável: decisão 0077 H1-H5; decisão 0066 H200-H204, H205-H209, H210-H219, H220-H226, H230-H236 (inclui a
H231: pagamento parcial conta como pago), H240-H249 e H250-H259.

## O que deu errado ou surpreendeu
- Lição: o `infra/homologacao/ensaio-local.sh` confere a lista EXATA de funções e tabelas de cada papel; toda permissão nova entra nela.
- Causas dos testes soltos: `pg_stat_xact` acumula o que a conexão já leu antes (histórico grande, PR 635); janela da meia-noite UTC no
  `senha-do-dia`; corrida de reload no `retiradas.spec` (PR 640); compilação a frio do worker (PR 629).
- Revisores: a decisão 0074 pede revisor no Opus 5.6, mas nesta sessão eles rodaram no Opus 5.5 (conferido no registro), porque a sessão
  principal foi aberta no 5.5.

## 👉 Ficou para o responsável
Itens em `para-voce-fazer.md` (27/12): mensagem ao Mercado Pago, quiosque sem apagar cookies, credenciais da Point, `.env.example`.

## Skills usadas / skill que valeria criar
encerrar-sessao, checklist-pr.

## Depois do PR 644
- JUNTADOS (conferidos pela API): 624 (senha no balcão), 627, 640 e 644 (este diário).
- **Main vermelha** com 2 testes; correções em andamento:
  - acompanhe x balcão: o balcão agora tem link do Acompanhe (ideia 28, QR no comprovante); ajuste em `fix/acompanhe-com-senha-do-balcao`;
  - carrinho-nos-dois-canais: a pausa passa da meia-noite (loja 0-24h; teste em fuso 6-18h): PR 648.
- Abertos e fila (um por vez):
  - 633 cartão: aprovado, espera a main verde. 638 vitrine: pronto. 641 batimento. 636 chamar atendente. 642 repetir.
  - 643 item 2 do T3a (aviso de pago sem confirmação): aprovado, com o L1 essencial (demora sem erro não avisava) em correção.
  - 645 item 1 do T3a (última cobrança, sem migração): no revisor. 646 A4 "Combina com" real (0169): no revisor.
  - 639 fonte real: espera 643 e 645. 622 regra das 3: aprovada. 630 Mercado Pago: espera o 633.
- Em construção: TV ligada (`feat/tv-ligada`, 0168), corrida do `senha-do-app` (`fix/teste-senha-app-corrida`) e do
  `loja-acompanhar.spec` (`fix/teste-acompanhar-outra-aba`).
- Hipóteses da 0066 por PR: 643 = H270-H274; 645 = H275-H279; 646 = H280-H285. Próximas a partir da H290.
- Migrações: 0167 (643) e 0169 (646). A 0166 reservada para o item 1 não foi usada (o 645 não tem migração).
- **Lição:** juntar um PR por vez. Quase todos mexem no `ensaio-local.sh`, no `telas.teste.ts` e no fim da 0066; cada junção gera
  conflito no seguinte.

## Depois do PR 652
- JUNTADOS (conferidos pela API): 648 (inclui o 649: acompanhe x balcão e carrinho perto da meia-noite; a main voltou a ficar
  verde), 651 (`senha-do-app`, corrida "repetido") e 633 (cartão no motor, 0161).
- Fechados: 649 (entrou pelo 648) e 653 (duplicado do 654).
- Aprovados e na fila, nesta ordem: 638 (o próximo), 641, 636, 642, 646 (Combina real, 0169, H280-H285), 643 (aviso de pago
  sem confirmação, 0167, H270-H274 e H290), 645 (última cobrança, H275-H279), 622.
- Em correção: 647 (TV ligada; o teste da H7 não esperava).
- Só teste, esperando o CI: 650 (`loja-acompanhar` em outra aba) e 654 (batimento perto da meia-noite).
- 630 (Mercado Pago): juntando a main para ir ao revisor.
- Novo: T5-2b, a maquininha na gestão (`feat/totem-maquininha-gestao`, H291 em diante, migração 0170 se precisar). O T5-2c
  fica para depois.
- **Decisão para o responsável:** a H40 (2 cobranças abertas por totem) passa para 1? Motivo: o caso raro L-a do PR 645.
- **Lição:** PRs de correção de teste que dependem um do outro para ficar verdes vão juntos num PR só (como o 648 com o 649).
