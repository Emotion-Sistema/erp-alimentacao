# 2026-12-29: coordenação, tarde (parte 2)

- Assunto da sessão: coordenação de vários agentes em paralelo (continuação de `diario/2026-12-29-tarde.md`, das 12:50 às 17:40).
- Branch / PR: este registro em `docs/cerebro-2912-d`. Nada publicado em produção.

## O que foi pedido
- "Pode continuar a todo vapor com mais subagentes."
- O responsável assinou o GitHub Pro (limite de jobs ao mesmo tempo de 20 para 40, pela documentação; o plano não aparece pela API).
- Domínio: respondeu "tudo certo!" (os 3 cuidados estão feitos).

## O que foi feito
- Juntados (conferido no GitHub): 690 (Clube vencido na loja; 0178), 691 (loja não marca pago; 0175), 694 (LGPD; 0177), 695
  (permissões; 0176), 700 (E30 PR 1; 0185), 701 (E31 PR 1; 0181), 702 (E32 PR 1, conversor), 704 (CI só do afetado), 706 (causa do
  `entregas-p4`), 707 (cérebro), 708 (E34, vídeo do pendrive), 713 (causa do `painel.spec:84`).
- Em revisão ou correção: 696 (totem L13/L14, reprovado 2x), 705 (E33 PR 1, aprovado, ajustes finais), 709 (S1; 0182), 710 (G4 mesa;
  0196, aprovado), 711 (leves 692+693), 712 (E31 PR 2, aprovado), 714 (Clube no pagar na entrega; 0190, aprovado), 715 (S2; 0183,
  reprovado), 716 (teste do link vencido), 717 (item 9, painel do caixa), 718 (E32 PR 2), 719 (G2 pagamento online preso; 0195), 720
  (E34, N1/N2). Em construção: E30 PR 2 contas a pagar (0197); E33 PR 2 depois do 705.

## O que foi decidido (e por quê) (decisões técnicas do coordenador)
- Conversor (E32): número com zero à esquerda ("0.500") é decimal; ponto de milhar é recusado, como nas importações.
- Painéis (E33): o instante do painel é validado (mesmo dia, não no futuro); se a lista mudou, avisa e atualiza (409 "desatualizado").
- Chamado do garçom pela mesa (G4): regras (a) a (d); a (d) é o worker avisar o chamado calado depois de "Li e entendi".
- Pix ou cartão sem confirmação segura do provedor: contato por até 30 dias (LGPD, 694); teto de 60 dias após troca de provedor vai no G2.
- Totem (696): "Recomeçar" e a porta do totem marcam "sem confirmação" sempre fora da retomada; marca também se há pedido em montagem.
- Loja pública (S2 e próximas): INSERT por coluna, sem escolher o `id` (nada de OVERRIDING SYSTEM VALUE).
- E30: gerente não lê saldo pela Auditoria (regra única `fin_*`); a migração da E30 virou 0185. E32 usou a decisão 0083; a 0078 ficou livre.

## O que ficou pendente
Os PRs em revisão acima; fila: preço com obrigatória nos cartões da loja e do totem (`menorPreco`), depois do 696; S3/S4 (id
escolhido em todas as tabelas que `erp_loja`, `erp_totem` e `erp_site` gravam; consumo conforme ficha; A5/A6), depois de 709 e
715; G-chaves (falha da chave no 4xx em outras telas); testes de tela do totem lentos na main; `painel-rotas.teste` (limite 30/min).

## O que deu errado ou surpreendeu
- PostgreSQL compartilhado entre agentes: um apagou o banco de outro e outro usou o `erp_teste` comum. Regra: cada agente sobe
  servidor próprio em outra porta.
- O 710 usou a 0183 (do 715): colisão. Regra: só número de migração reservado.
- CI: desde o 704 o PR pula jobs (só a área afetada) e a `main` não cancela mais rodadas (11 foram canceladas antes). Job pulado conta ok.
- Testes que dependem de mesa livre (`loja-convenio.teste.ts:475`) falham com outros testes; corrigido no PR próprio.
- A `main` falhou em 19ec2ad3 (`painel-rotas.teste`); a homologação só avança com CI verde e ficou em 1928ee52, sem risco.
- Um construtor tentou force push (barrado) e refez sem reescrever.

## 👉 Ficou para o responsável
Testar o vídeo de exemplo do pendrive numa TV de produtos; responder 4 perguntas (boas-vindas do Clube no Pago do caixa; E30 D1;
quem vê calculadoras e painéis; regra do chamado do garçom). Detalhes em `para-voce-fazer.md`.

## Skills usadas / skill que valeria criar
`encerrar-sessao`, `checklist-pr`, `migracao-segura`.

## Noite (19:30 em diante)

### Juntados (conferido no GitHub)
705 (E33 PR 1, a área Painéis), 709 (S1: a loja só manda para a cozinha o próprio pedido online; migração 0182), 712 (E31 PR 2,
dados da empresa), 717 (painel do caixa: a função do Clube só para o pedido com Clube), 720 (E34 leves N1/N2), 721 (cérebro da
tarde, parte 2), 722 (testes: mesa livre por uma ajuda única, `mesaLivreDeTeste`).

### DECISÕES DO RESPONSÁVEL (29/12)
- (a) Boas-vindas do Clube também quando o caixa marca Pago num pedido "pagar na entrega": **SIM** (PR próprio depois do 714;
  migração 0198).
- (b) Contas do financeiro e saldo inicial (D1 da E30): **só administrador e sócios**.
- (c) H1 da E32/E33 **confirmada**: o gerente vê o CMV em R$ da área dele e as vendas em R$ de Hoje, Ontem e 7 dias; Mês e período
  livre só os sócios.
- (d) Chamado do garçom pela mesa **aprovado**: o primeiro chamado vai na hora; "pedir a conta" sempre na hora; os outros motivos
  vão juntos a cada 2 min; sem resposta em 3 min, reaviso e aviso ao supervisor/gerente; com 6 min, urgente; chamado repetido conta
  como um; o cliente vê o estado verdadeiro ("Chamado enviado às HH:MM", "A equipe viu", "A casa está cheia, reforçamos seu
  chamado"). O 710 leva "conta na hora", "juntos a cada 2 min" e a regra (d) no worker; o resto (reaviso, urgente, estado na tela)
  vai num PR próprio (migração 0199).
- **ORDEM NOVA do responsável:** "a todo vapor, mas finalizar etapas e não dividir tudo para acabar junto". Na prática: (1) fechar
  o quase pronto (totem 696, mesa 710, pendências pequenas, E34 com o teste na TV); (2) E33 até o fim; (3) E30 na linha principal,
  um PR por vez (primeiro "contas só ADM e sócios", depois contas a pagar, 0197); (4) E31 em pausa depois do PR 2 (712); E32 em
  pausa depois do PR 2 (718).

### Lições
- Chave de idempotência troca **só na resposta 2xx**. Trocar no 4xx grava em dobro (o revisor do 711 provou com o 409 "outros
  dados"). A fila "G-chaves" foi cancelada: o jeito atual é o certo.
- Nunca apagar o scratchpad com curinga (`rm -f .../*`): um revisor apagou a raiz da coordenação às 19:35; foi recriado e a regra
  entrou nas instruções dos agentes.
