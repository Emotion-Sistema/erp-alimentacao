# 2026-12-27: totem, fila da manhã (coordenação desde o PR 655)

- Assunto da sessão: continuar a coordenação do totem (juntar a fila, um PR por vez).
- Branch / PR: vários (lista abaixo); este diário vai no `docs/cerebro-totem-manha-27-12`. Continua `diario/2026-12-27-coordenacao-totem-madrugada.md`.

## O que foi pedido
Seguir a fila do totem depois do PR 655 e registrar tudo no cérebro.

## O que foi feito
JUNTADOS nesta etapa, nesta ordem:
- 654: teste do batimento perto da meia-noite (unidade num fuso longe dela).
- 638 (A3): vitrine do totem com dados reais (fotos, cozinha cheia, atalhos do almoço).
- 641 (A2): a batida do totem chega ao servidor.
- 647: TV ligada ao sistema (fonte real do painel, parear a TV, tela Totens e TVs).
- 636 (A5): "Chamar atendente" avisa a equipe de verdade (migração 0163).
- 657: teste da versão da foto (é hash, não CPF).
- 659: teste da fila da TV confere hora e senha pela forma (falha do "790").
- 656 (T5-2b): na gestão, ligar e desligar a maquininha de cada totem, com histórico.
- 643: aviso à equipe quando o Pix foi pago e a confirmação demora (item 2 do T3a, 0167).
- 642: repetir o último pedido da conta do app.
- 646 (A4): "Combina com" com dados reais (0169).
- 645: o servidor informa a última cobrança do totem (item 1 do T3a).
- 630: adaptador da maquininha Mercado Pago Point (H250-H262, 0165).
- 658: partida dos servidores só no Node (sem o aviso do Edge na gestão, loja e totem).
- 622: a regra das 3 no app e no totem (a sobremesa some com 3 ou menos).
- 661: testes da regra das 3 com exatamente N porções no Pagar.
- 639 (A1): totem na homologação com a fonte real; tela final sem QR de exemplo (H200-H204).

## O que o revisor barrou e como foi resolvido
- 656 REPROVADO, B1: totem revogado prendia a maquininha. Corrigido: revogar o totem desliga a maquininha na mesma transação (H296); aprovado na 2ª.
- 630, leve L3: devolução "refunded" que não foi pedida por nós passa a ir para conferir (H260); re-aprovado.
- 645: a "última cobrança" filtrava só Pix (risco com cobrança de cartão aberta). Aprovado com PRÉ-REQUISITO obrigatório para a T5-2c:
  considerar todas as formas; cartão aberto devolve "cartão em andamento, aguarde ou chame atendente", sem Pix no lugar.
- 660 (T5-2c parte 1) REPROVADO: B1 cartão pago com resposta perdida era esquecido; B2 "nada cobrado" indevido; B3 chave repetida
  ignorava o total visto (o B3 existe também no Pix que já está na `main`). Em conserto.

## Falhas soltas achadas pela causa
- Versão da foto com 11 dígitos parecia CPF para o detector → PR 657.
- Teste da fila da TV caía quando a hora tinha "790" → PR 659.
- CI define `DATABASE_URL` vazio: a conferência da unidade derrubava o teste do 639 → teste isolado.
- Terminal em maiúsculas (656 normaliza) x teste com minúsculas (630) → o 630 normaliza dos dois lados.
- Aviso do Edge Runtime no `instrumentation.ts` → PR 658 (conferências foram para `instrumentation-node.ts`).

## O que ficou pendente
- 660: cartão na tela (T5-2c parte 1), em conserto (B1-B3 e L1-L5).
- 662: Pix simulado na homologação (H310-H314), em revisão.
- A6 "Mesa 12": `feat/tv-mesa` (migração 0162). A7 QR do Acompanhe: `feat/totem-qr-acompanhe`.
- T5-2c parte 2: trajeto da Mercado Pago real pelo nosso sistema; depende da decisão da chave.
- Migrações livres: 0162 (A6), 0164, 0166, 0168, 0170, 0171+. Hipóteses da 0066 usadas até H314 (H297-H304 no 660, H310-H314 no 662); próximas H315+.

## O que deu errado ou surpreendeu
Vários PRs precisaram juntar a `main` de novo a cada junção; falhas que pareciam do PR eram da `main` ou do ambiente do CI.

## 👉 Ficou para o responsável
- Decidir onde fica a chave do Mercado Pago (caminho 1, 2 ou 3; recomendado 2), na página "Andamento do ERP".
- Mandar a mensagem ao Mercado Pago (agora até a pergunta 11); modo quiosque sem apagar os dados do navegador.

## Skills usadas / skill que valeria criar
Nenhuma nesta atualização; nenhuma nova a propor.

## Depois (27/12, ~11h UTC): pausa pelo uso semanal
O responsável avisou 96% do uso semanal e pediu para ir parte por parte. Juntados ainda: 662 (Pix simulado na homologação) e 664 (QR do Acompanhe no totem).
Pausados sem nada na `main`: 660 (falta B2 resto e B4 da re-revisão), 665 ("Mesa 12", revisão não terminou) e o conserto do fotos-painel (só com FOTOS_TOTEM).
Detalhes e ordem para retomar no bloco do topo de `00-estado-atual.md`.
- Cascas com altura 0 (CI do PR 660, "Equipe no site"): o teste media o menu enquanto o "visitou" ainda redesenhava os Visitados (o item que sai da lista ficava solto e media 0). Conserto só no teste (espera a tela aberta no topo dos Visitados), branch fix/cascas-altura-zero; prova com o servidor lento simulado: 3 de 18 falhavam antes, 18 de 18 passam depois.

## Tarde (27/12)
- JUNTADOS: 665 (A6 "Mesa 12" no Pronto da TV, 0162, 0077 H10-H14; revisor APROVADO), 666 (teste de fotos da TV), 667 (cérebro),
  668 (auditoria da recusa do Pix simulado), 660 (T5-2c parte 1, cartão na tela; 5 rodadas do revisor; B2 a B6 corrigidos; H305 janela de 60 s só no cartão),
  669 (cascas: o teste espera o menu "Visitados por último" parar antes de medir; a lista redesenha depois de carregar),
  670 (L11: só 4xx apaga a hora do Pagar, 5xx mantém a janela; L12: a retomada não liga a marca de "sem confirmação").
- Antes de ligar o cartão real (T5-2c parte 2, H297): L13 texto da espera de 60 s depois de um 5xx ("Estamos conferindo o pagamento no cartão.
  Espere 1 minuto e tente de novo, ou chame o atendente.") e L14 marca de "sem confirmação" por número do pedido (`novoPedido()` aumenta), no lugar
  do contador `naRetomada` (`apps/totem/fonte/servidor.ts`:320/:373/:856); testar com a retomada segurada enquanto B paga.
- Leves do 665 sem dono: L1 `painel_fila` cresce com o histórico (14 a 24 ms com 40 mil comandas; limitar por `enviada_em`; corrigir comentário da 0162);
  L2 rodada nova com a anterior pronta e não entregue some da TV (escrever na 0077 e testar); L3 rodada só de bebida não volta ao Pronto se a anterior
  ficou pronta há mais de 5 min; L4 na publicação, 0162 antes do app; na volta, o app antes do banco.
- Responsável: o Portão 3 vem "Depois do totem". Falta: medir a carga de novo depois do G3 (sem registro de medida nova) e atualizar
  `docs/portao3/roteiro-do-ensaio.md` (totem já não é "dados de exemplo"; senha para todos; Mesa na TV); depois entregar o roteiro (3 a 4 h, 4 ou 5 pessoas).
- Lição: o construtor rodou só os testes do arquivo e deixou passar 2 falhas vizinhas (Pix). Mudança no totem roda `pnpm teste:totem` e
  `pnpm teste apps/totem/testes` sem filtro.

## Noite (27/12): Portão 3
- Portão 3 FECHADO. Resumo em `docs/portao3/README.md`.
- Parte 1 (segurança da área pública): feita; 7 correções na `main` desde 26/12.
- Parte 2 (carga): feita e PASSA (`docs/portao3/carga-2026-12-27.md`, PRs 673 e 674). G1, G3 e G4 resolvidos; nenhum 500, nenhum deadlock,
  consistência ok. Totem (2 totens e 1 TV, até 5x): Pagar p95 de 113 a 206 ms; com os outros cenários, até 375 ms. A vigiar: G2 (mesa pelo QR
  no 5x, p95 de 2,3 a 2,6 s). Ressalva: máquina mais livre que em 25/12.
- Parte 3 (ensaio com a equipe): DISPENSADO pelo responsável; não aconteceu. Roteiro (PR 672) guardado. Risco aceito: os primeiros dias de uso
  real fazem o papel do ensaio; alguém da equipe acompanha o totem e a cozinha de perto.
- Cartão no totem fora do Portão 3 ("Em breve"; faltam L13 e L14). Próximo: E23 Produção, só com "Publique tudo".
