# Estado atual do projeto

Atualizado em: 31/12/2026 (tarde)

**31/12, tarde (vale sobre os itens abaixo)**: diário `diario/2026-12-31-coordenacao-tarde.md`. Nada publicado em produção.
- ENTROU (conferido no GitHub): 809 (textos do Resultado do mês), 806 (S8g: pedido, pontos e presentes só com a sessão da conta;
  0237), 807 (S11b: o worker grava só onde usa; conserta a conferência do Pix do caixa, que o 796 tinha quebrado; 0238), 805
  (S11a-2: gatilhos do worker e funções novas sem acesso por padrão; 0235), 802 (E30 PR 14, conciliação do extrato com o sistema;
  0239; hipóteses D129 a D148), 810 (S8f: celulares da mesa com limite de 12 por minuto e 30 ativos; recusa nome que já está na
  comanda e nome com caractere invisível; 0228).
- EM ANDAMENTO (vale sobre os blocos abaixo): 812 (S11c; 0242) aprovado; falta o M1 (a exceção da auditoria podia ser forjada; a
  correção vai na própria 0242); o M2 (saldo de estoque que o worker consegue mexer direto) vai junto ou no S11d (0244). Em revisão:
  811 (LGPD, corrida em mudar dados; 0240) e 814 (loja sem "Carregando…" infinito: o GET desiste em 15 s). Em construção: E30 PR 6b
  (já pago na entrada, fatura dos 3 cartões Itaú/MP/Unicred, fechar a D58/D118; 0243), E30 PR 15 (tela da conciliação), S10a e S10b
  (o worker sorteia e envia o código de login). Depois: os leves do 810, S8h (0241), S8i, S7b/c/d e o botão "Tentar de novo" do totem.
  E30 com 15 de 19 partes; faltam a 15, a 16, a 17, a 19 e a 6b.
- DECISÕES do maestro (reversíveis): a conciliação de aporte aparece como "restrita" para quem não é sócio; trechos de extrato a até
  5 dias úteis um do outro contam como um só, e o que não dá para conferir vai para "sem extrato para conferir" (nada some); o POST
  da loja continua sem tempo limite.
- VIGIAR: `loja-acompanhar.spec.ts:332` falhou uma vez e não se reproduziu (20 + 40 rodadas); causa provável, o `chamar` sem tempo
  limite, já tratado no 814.
- PERGUNTAS abertas ao responsável (sem mudança): depósito do cofre (antes ou na hora), D71, D79, R2 (cabeçalho do CSV de cada banco),
  teste do vídeo do pendrive na TV. Detalhe em `para-voce-fazer.md`.
- MIGRAÇÕES na `main`: até a 0239, mais a 0228, a 0235, a 0237 e a 0238. Reservadas: 0216, 0217, 0218, 0233, 0234, 0240, 0241, 0242,
  0243 e 0244. Livre: 0236.

**31/12 tarde, complemento 2 (vale sobre os itens abaixo)**: diário `diario/2026-12-31-coordenacao-manha.md`, seção "Complemento 2". Nada publicado em produção.
- ENTROU DEPOIS DO 799 (conferido no GitHub): 787 (E30 PR 13, importar extrato; 0232), 797 (S8e: a loja grava só em nome do próprio
  cliente; 0227), 800 (teste do totem), 801 (CSP sandbox nos arquivos enviados), 803 (LGPD: "Apagar a conta" só responde "apagada"
  depois de conferir no banco), 804 (teste dos downloads).
- EM ANDAMENTO (vale sobre os blocos abaixo): 798 (E30 PR 18, resultado do mês) reprovado na 2ª rodada pela D114 do maestro, que
  contava em dobro; a D114 volta ao original (compra do estoque só pela saída do estoque), com limite e aviso. 802 (E30 PR 14,
  conciliação; 0239) reprovado: B1 sinal do par, B2 limite das sugestões. Em revisão: 805 (S11a-2; 0235), 807 (S11b; 0238), 806 (S8g;
  0237; ponto delicado `loja_e_quem_chama`). **Regressão na `main` vinda do 796:** a conferência do Pix do caixa pelo worker falha
  (FOR SHARE em `caixa_sessao`); o 807 corrige. Fila da loja: S8f (0228), S10a (0233), S10b (0234; **o e-mail real não pode ser
  ligado antes do S10b**), S8h (0241, contadores), S8i (leituras de qualquer conta), S7b (0216), S7c (0217), S7d. Depois do S8g: PR
  da LGPD `fix/lgpd-mudar-dados-corrida` (0240). PR 15 (tela da conciliação) depois do 802: só o saldo informado pelo banco; a
  comparação com o saldo calculado fica no PR 17. PR 6b (compras no cartão e fatura dos 3 cartões): destravado pela P3, não começou.
- RESPOSTAS do responsável (31/12): P3, um cartão de crédito de cada banco (Itaú, Mercado Pago, Unicred). Aporte: o sócio põe dinheiro
  normalmente, para o fluxo de caixa e para pagar gastos, porque a empresa ainda não dá lucro; a regra do aporte fica como está.
- DECISÕES do maestro (reversíveis): D114 original (DECISÃO 34). Conciliação (DECISÃO 35): observação obrigatória no depósito do
  cofre, lista dos depósitos, novo par "aporte de sócio", L1 de cobertura, L2 de conferir de novo. Pró-labore: quem não tem
  `financeiro.socios` vê só até o resultado da operação (R6).
- PERGUNTAS abertas ao responsável: D71 e D79 (maquininhas), R2 (primeira linha do CSV de cada banco), depósito do cofre (lançar antes
  ou marcar na hora), teste do vídeo na TV. Detalhe em `para-voce-fazer.md`.
- MIGRAÇÕES na `main`: até a 0232. Reservadas: 0216 S7b, 0217 S7c, 0218 S7d, 0225 (sem uso), 0228 S8f, 0233 S10a, 0234 S10b, 0235
  S11a-2, 0237 S8g, 0238 S11b, 0239 E30 PR 14, 0240 LGPD, 0241 S8h. Livre: 0236.
- LIMPEZA: o disco chegou a encher; o maestro removeu 26 worktrees antigos e o disco ficou em 36%.

**30/12 tarde a 31/12 manhã (vale sobre os itens abaixo)**: diário `diario/2026-12-31-coordenacao-manha.md`. Nada publicado em produção.
- ENTROU (conferido no GitHub): E30 748 (PR 5, tela), 765 (PR 5b; 0205), 768 (PR 6; 0212), 771 (PR 7; 0214), 772 (PR 7b), 774 (PR 8;
  0219), 775 (PR 9, sócios; 0220; **não publicar sem o 9b**), 782 (PR 9b), 780 (PR 10 / T6a; 0224), 785 (PR 11; 0229), 786 (resumo das
  atrasadas; 0230); hipóteses D33 a D99 na 0079 (D100 a D104 no 789). E33 761 (PR 6), 766, 767 (PR 7), 770; falta só o PR 5 (margem,
  depende da E32 em pausa). 758 (mínimo do grupo), 753 (Pix; 0207). Segurança: 764 (S5; 0211), 769 (S6; 0213), 773 (S7a; 0215), 776,
  777 (S8a; 0221), 778 (S8b; 0222), 781 (S8c; 0223), 788 (S8d; 0226), 790 (S9). Testes: 779, 783, 791.
- ENTROU DEPOIS DO 793 (conferido no GitHub; complemento no diário): 784 (caixa: 409 com código, aba antiga bloqueada, turno obrigatório
  no servidor; autorizado pelo responsável), 795 (caixa parte 2: turno e operador também no abrir, na quitação do funcionário e no Pago
  do motoboy), 794 (testes de migração até a versão N, ~7x mais rápidos), 792 (E30 PR 12, tela de valores a receber e taxas), 789 (prazo
  do fornecedor e aviso da compra sem valor; 0231), 796 (S11a: worker sem escrita em identidade e sessão; funções SECURITY DEFINER
  negadas por padrão; fecha o A4). **787 (E30 PR 13, extrato; 0232) ainda NÃO entrou** (31/12: aberto, auto-merge ligado).
- EM ANDAMENTO (vale sobre a linha seguinte): 787 (auto-merge ligado); 797 (S8e; 0227; reprovado: B1 `clube_entrada_conferir` e o
  gatilho de ofertas rodam como dono, B2 regressão no "Sair"); S8g (0237; `loja_pedido` com a conta da vítima, inscrição de aviso,
  funções que recebem só o número da conta), logo depois do S8e. Fila da loja: S8e, S8g, S8f (0228), S10a (0233), S10b (0234; **o
  e-mail real não pode ser ligado antes do S10b**), S7b (0216), S7c (0217), S7d (0218). Worker: S11a-2 (0235) e S11b (0238;
  `limite_tentativa` primeiro, depois as tabelas de dinheiro). E30 PR 14, conciliação (0239), depois do 787. 798 (E30 PR 18, resultado
  do mês, só leitura, D111 a D128; sem migração) em revisão. Em construção: download de anexos e comprovantes sem `sandbox`; teste
  instável do totem (previsão em minutos). Decisões do maestro: S10 opção (b) para o `precisa_cadastro` (fecha no S10b); extrato com
  estorno por geração e reenvio que completa as linhas que faltam; caixa com turno e operador obrigatórios nas rotas.
- EM ANDAMENTO (antes do complemento; 784, 789, 792 e S11a já entraram): 784 (caixa: 409 com código, aba antiga bloqueada, turno obrigatório no servidor em 7 ações; 3ª rodada do revisor);
  787 (E30 PR 13, extrato OFX/CSV; 0232; reprovado, em correção); 789 (prazo do fornecedor e compra sem custo; 0231; aprovado com leves);
  792 (E30 PR 12, tela de valores a receber e taxas; em revisão). Fila da segurança: S11 (o worker sem escrita em identidade e sessão;
  0235 se precisar), S8e (0227), S8f (0228), S10a (0233), S10b (0234; **o e-mail real não pode ser ligado antes do S10b**), S7b (0216),
  S7c (0217), S7d (0218). Teste: `migrar` até a versão N.
- DECISÕES do responsável (31/12): contas atrasadas, "um aviso para cada e um aviso com resumo" (786); compra sem data, prazo manual por
  fornecedor (789; sem prazo, 30 dias e aviso); compra sem custo "pode gerar aviso" (789); correção do caixa "Pode sim!" (784, commit
  bbc3cf81). Do maestro (reversíveis): aporte só no banco ou cofre, retirada e pró-labore no cartão (aberto); D70; D37; aporte em vigor
  conta como pagamento, trava a conta e é igual ao valor; S10 opção 1. No 787: recusar CSV com coluna a mais ou a menos, outro formato
  em período que se cruza e FITID igual com descrição diferente; estorno da importação. No 789: aviso também ao gerente ("não lance à
  mão"); custo zero = bonificação, sem aviso.
- MIGRAÇÕES na `main`: até a 0231 (acima da 0204: 0205 a 0215, 0219 a 0224, 0226, 0229, 0230, 0231); a 0232 entra com o 787.
  Reservadas: 0216 S7b, 0217 S7c, 0218 S7d, 0225 (sem uso), 0227 S8e, 0228 S8f, 0232 (787), 0233 S10a, 0234 S10b, 0235 S11a-2, 0237 S8g,
  0238 S11b, 0239 E30 PR 14. Livre: 0236 (o PR 18 não usou). As 0215, 0221, 0222, 0223 e 0226 exigem
  que a loja nova suba junto; a volta é manual (receita na skill `publicar`).
- VIGIAR: `caixa.spec` "fechamentos e cofre no celular" (ERR_ABORTED uma vez, sem causa); `clube.spec` (falhou uma vez no 748, hipótese
  corrida); `producao-telas` "histórico grande" (60 s); `migracao-0120` e `migracao-0151` (180 s; o `migrar` até N entrou no 794); teste do totem (previsão em minutos), em correção.
- Achados graves fechados: a loja invadida encerrava o Pix de outro cliente (773) e escondia a alergia (777, 778, 781, 788); o worker
  conseguia criar sessão de sócio (A4, fechado no 796). Aberto: a loja pode pedir com a conta da vítima e gastar os pontos dela (S8g).

**29-30/12, noite, madrugada e manhã (vale sobre os itens abaixo)**: diário `diario/2026-12-30-coordenacao-noite.md`. Nada publicado em produção.
- ENTROU (conferido no GitHub): 710 (mesa QR; 0196), 711, 714 (Clube no pagar na entrega; 0190), 716, 718 (E32 PR 2), 723 (E30, contas
  só de sócios e ADM), 724, 725, 726, 727 (E30 PR 2, lançar; 0197), 728 (auditoria), 729, 731, 733, 734, 736 (E30 PR 3, aprovar; 0200),
  738, 739.
- ENTROU NA MADRUGADA (depois do 743, conferido no GitHub): 741, 743 (cérebro), 719 (G2; 0195), 715 (S2; 0198), 696 (totem L13/L14),
  745 (testes do totem). T5 ~98%.
- ENTROU NO FIM DA MADRUGADA (depois do 746, conferido no GitHub): 746 (cérebro), 730 (E33 PR 2), 740 (E30 PR 4, pagar; 0202), 747,
  735 (chamado; 0199), 737 (boas-vindas no pagar na entrega; 0201), 732 (caixa sem lançar em dobro), 744 (Pix preso, pago visto 30 min),
  742 (E33 PR 3, Tempos), 750 (S3; 0203).
- ENTROU NA MANHÃ (depois do 757, conferido no GitHub): 757 (cérebro), 756, 755 (testes), 754 (caixa com outra aba), 751 (preço do
  cartão), 752 (ordem das travas; 0206), 749 (E33 PR 4, venda perdida; 0204).
- EM ANDAMENTO: aprovados à espera de ajuste ou do CI: 753 (restos do pago visto; 0207, auto-merge ligado), 748 (E30 PR 5, tela; L1 a
  L4 antes de juntar), 760 (S4; 0208; L3 e textos da 0059), 762 (presentes uma conta por vez; 0210; L1 a L4). Em correção ou revisão:
  758 (mínimo do grupo) e 759 (preço do site; 0209) na rodada 2; 761 (E33 PR 6, estoque) em revisão. Em construção: E30 PR 5b (0205,
  espera o 748) e S5 (baixa e reserva da loja pela ficha; 0211). **S4, achado grave:** a assinatura certa mandava o pedido à cozinha sem
  baixa; fechado no PR 760, que ainda não entrou. **Bloqueio:** a correção do caixa (409 com código e aba antiga bloqueada) está pronta
  em `/home/user/wt-cx409`, sem commit; o modo automático barrou o registro e espera a autorização do responsável. Detalhe no diário,
  seção "Manhã de 30/12".
  **RESOLVIDO (31/12, conferido no GitHub):** 753, 748, 760, 762, 758, 759 e 761 entraram; E30 PR 5b = 765 e S5 = 764 entraram. O
  bloqueio do caixa foi autorizado pelo responsável em 31/12 ("Pode sim!") e virou o PR 784 (commit bbc3cf81; em revisão).
- DECISÕES do responsável: Programador aprova contas a pagar; brinde no caso raro "Ganha no próximo"; cartão da empresa = paga no dia;
  estorno do pagamento por quem registrou, com motivo; chamado "Normal no começo" (urgente aos 6 min); registrar a correção do caixa
  (732). Ao dormir: "responda o que vc recomendar e amanhã me fala". As 14 decisões da noite estão no diário (seções "Madrugada de
  30/12", "Fim da madrugada de 30/12" e "Manhã de 30/12") e em `para-voce-fazer.md`, à espera do "ok" dele. Pergunta nova: E33
  pergunta 5 (sobra de produção como perda "Sobra descartada"?).
- MIGRAÇÕES na `main`: até a 0206 (acima da 0180: 0181, 0182, 0185, 0190, 0195, 0196, 0197, 0198, 0199, 0200, 0201, 0202, 0203, 0204,
  0206; a 0205 ainda não entrou). Reservas abertas: 0205 (E30 PR 5b), 0207 (753), 0208 (760), 0209 (759), 0210 (762), 0211 (S5). 0184 =
  branch guardada (não usar). Livres: 0183, 0186-0189, 0191-0194. Só número reservado pelo coordenador; migração que depende de tabela
  de outra precisa de número MAIOR.

**29/12, tarde parte 2 (vale sobre os itens abaixo)**: diário `diario/2026-12-29-coordenacao-tarde-2.md`. Nada publicado em produção.
- JUNTADOS: 690 (0178), 691 (0175), 694 (0177), 695 (0176), 700 (E30 PR 1; 0185), 701 (E31 PR 1; 0181), 702 (E32 PR 1), 704 (CI só
  do afetado), 706 (causa `entregas-p4`), 707 (cérebro), 708 (E34 vídeo do pendrive), 713 (causa `painel.spec:84`).
- MIGRAÇÕES na `main`: até a 0185 (entraram 0175, 0176, 0177, 0178, 0181 e 0185; a 0180 não existe). Reservas abertas: 0182 S1 (PR 709),
  0183 S2 (PR 715), 0190 (PR 714), 0195 G2 (PR 719), 0196 (PR 710), 0197 E30 PR 2. A 0184 é da branch guardada `feat/e34-midia-biblioteca`
  (não usar). Número de decisão 0078 livre. Só usar número reservado pelo coordenador.
- EM ANDAMENTO: 696 totem L13/L14 (reprovado 2x, em correção); 705 E33 PR 1 (aprovado, ajustes); 709 S1; 710 G4 mesa (aprovado); 711
  leves 692+693; 712 E31 PR 2 (aprovado); 714 Clube no pagar na entrega (aprovado); 715 S2 (reprovado); 716 teste do link vencido;
  717 item 9 do painel do caixa; 718 E32 PR 2; 719 G2; 720 E34 N1/N2; E30 PR 2 em construção. Fila: preço com obrigatória nos
  cartões (`menorPreco`), S3/S4, G-chaves, `painel-rotas.teste`, testes de tela do totem lentos.
- CI: a `main` falhou em 19ec2ad3 (`painel-rotas.teste`); a homologação ficou em 1928ee52 (verde) até a `main` voltar a ficar verde.
- NOITE, JUNTADOS (conferido no GitHub): 705 (E33 PR 1), 709 (S1; 0182), 712 (E31 PR 2), 717 (painel do caixa, Clube), 720 (E34 N1/N2),
  721 (cérebro), 722 (testes, `mesaLivreDeTeste`).
- DECISÃO (a), 29/12: boas-vindas do Clube também no Pago do caixa no "pagar na entrega": SIM (PR depois do 714; migração 0198).
- DECISÃO (b), 29/12: contas do financeiro e saldo inicial (E30 D1): só administrador e sócios.
- DECISÃO (c), 29/12: H1 E32/E33 confirmada: gerente vê CMV em R$ da área dele e vendas em R$ de Hoje/Ontem/7 dias; Mês e período livre só sócios.
- DECISÃO (d), 29/12: chamado do garçom aprovado: 1º na hora; "pedir a conta" sempre na hora; outros motivos juntos a cada 2 min; 3 min sem
  resposta = reaviso + supervisor/gerente; 6 min urgente; repetido = um; o cliente vê o estado verdadeiro (710 + PR próprio, 0199).
- ORDEM NOVA (responsável, 29/12): "a todo vapor, mas finalizar etapas e não dividir tudo para acabar junto": fechar o quase pronto
  (696, 710, pequenos, E34); E33 até o fim; E30 linha principal (PR "contas só ADM e sócios", depois contas a pagar 0197); E31 em pausa
  após o PR 2 (712); E32 em pausa após o PR 2 (718).
- RESERVAS DE MIGRAÇÃO (noite): `main` até 0185, mais a 0182 (709). Abertas: 0183 S2 (715), 0190 (714), 0195 G2 (719), 0196 (710),
  0197 E30 PR 2, 0198 boas-vindas no Pago do caixa, 0199 escalonamento do chamado. 0184 = branch guardada (não usar). Livres:
  0186-0189, 0191-0194. Decisão 0078 livre.
- LIÇÕES: chave de idempotência troca só no 2xx (no 4xx grava em dobro; fila G-chaves cancelada); nunca apagar o scratchpad com curinga.

**29/12, tarde (vale sobre os itens abaixo)**: diário `diario/2026-12-29-tarde.md`. Nada publicado em produção.
- JUNTADOS: 683 (mesa pelo QR = conta do caixa), 684 (aviso "Senha pronta" no celular; 0173 e 0174), 685 (0061 aprovada), 686 (cérebro 28-29),
  687 (plano E30), 688 (planos E31-E34), 692 (fatura e prévia do Clube), 693 (estoque; 0179), 697 (respostas nos planos), 699 (pesquisa das TVs).
- EM ANDAMENTO: 689 mesa nomes/serviço (em ajustes); 690 Clube vencido (0178; aprovado, resolvendo conflito); 691 loja não marca pago (0175;
  reprovado por isolamento, em correção); 694 LGPD (0177; H33 aprovada, no revisor); 695 permissões (0176; no revisor); 696 L13/L14 do totem;
  698 senha nas telas (esperando a CI); S1 e S2 de segurança; CI só do que foi afetado (`ci/rodar-so-o-afetado`); causa do `entregas-p4`;
  E30 a E34, PR 1 de cada (abertos: 700 E30 com 0180; 701 E31 com 0181; E32, E33 e E34 em construção).
- DECISÕES do responsável (29/12): E30 "Pode construir tudo!" e E31-E34 "Ok para construir", com R1-R9 em `frentes/plano-e30-financeiro.md`;
  o Programador também aprova contas; E33 com todos os indicadores e filtros livres; H33 de 90 dias (0053) aprovada.
  TVs: as 2 de mídia tocam um VÍDEO MP4 pelo pendrive, gerado pela gestão no navegador; a de senhas é Smart TV (vai testar o navegador dela);
  o player web fica guardado na branch `feat/e34-midia-biblioteca` (a 0184 existe só ali, não vai para a `main`).
- BACKUP conferido no servidor pelo responsável: completo em 6 s (antes 22-24 min); diferencial em 7 s.
- SEGURANÇA (sondagem dos papéis, condição: alguém executar SQL como `erp_loja`; totem bem travado):
  - ALTA: a loja marca rodada de balcão/mesa como enviada sem baixa e sem ticket (o gatilho sai sem conferir quando não há `loja_pedido`).
  - ALTA: a loja cria ticket de cozinha sem baixa (até em pedido do totem com Pix aguardando); a cozinha recebe.
  - ALTA: a loja zera saldo de estoque direto e pode "engolir" a baixa com um movimento vazio plantado antes.
  - ALTA: evento plantado na outbox derruba o fato verdadeiro (envio, Pago, Pix ficam travados).
  - ALTA: `caixa.fechamento_conferido` plantado faz o worker desistir e o fechamento verdadeiro some; `quitada` pela loja (fecha no 691).
  - Plano: S1 (envio para a cozinha) e S2 (outbox da loja) em obra; S3 (tirar escrita de estoque da loja, envio por função) depois do 691.
    O item (c), simuladores, entra na E23.
- MIGRAÇÕES: na `main` até a 0179 (entraram 0173, 0174 e 0179). Abertas: 0175, 0176, 0177, 0178 (e 0180, 0181 nos PRs da E30/E31). O migrador
  aplica em qualquer ordem (teste `migracoes-em-qualquer-ordem`). PR novo usa o próximo número livre acima da `main` e dos PRs abertos.
- CI: a conta pessoal Free roda 20 jobs ao mesmo tempo e cada PR usa 14. GitHub Pro dá 40; assinado em 29/12.
- O coordenador faz o push dos construtores do tipo "construtor", que por papel não fazem push.

**28-29/12**: resumo em `diario/2026-12-29-coordenacao.md` (PRs 672 a 683, GitHub Pro, domínio, lições).

**27/12, noite: Portão 3 FECHADO (vale sobre os itens abaixo)**
- Parte 1 (segurança da área pública): feita; as 7 correções estão na `main` desde 26/12.
- Parte 2 (carga): feita e PASSA (`docs/portao3/carga-2026-12-27.md`, PRs 673 e 674). G1, G3 e G4 resolvidos; nenhum 500,
  nenhum deadlock, consistência sempre ok. Totem (hipótese 2 totens e 1 TV, até 5x): Pagar com p95 de 113 a 206 ms; com os outros
  cenários, até 375 ms. A vigiar (não bloqueia): G2, leitura da mesa pelo QR no 5x, p95 de 2,3 a 2,6 s. Ressalva: em 27/12 a
  máquina estava mais livre que em 25/12.
- Parte 3 (ensaio com a equipe): DISPENSADO pelo responsável em 27/12 ("Não é possível fazer esse tipo de teste. Então já execute
  como se tudo estivesse dado certo e finalize a parte"). O ensaio não aconteceu; o roteiro (PR 672) fica guardado. Risco aceito:
  os primeiros dias de uso real fazem o papel do ensaio; recomendação: alguém da equipe acompanha o totem e a cozinha de perto.
- Cartão no totem fora do Portão 3: "Em breve" na homologação; faltam L13 e L14 antes do cartão real (T5-2c parte 2).
- Próximo: E23 Produção (no ar), só com a mensagem do responsável que comece com "Publique tudo". Resumo: `docs/portao3/README.md`.

## Faxina do código (chat próprio; terminada em 26/12/2026)
- **Fase 2 terminada.** As 44 melhorias e os 16 defeitos aprovados estão na `main`; nada foi publicado em produção. Lista por item, decisões e lições no
  diário `diario/2026-12-26-faxina-fase-2.md`.
- **Produção ainda não existe** (não há branch `producao`): tudo o que está na `main` já vai sozinho para a homologação, que está na internet. A
  correção do defeito 1 (auditoria do totem) já está valendo lá desde 26/12, 13h20 UTC.
- **Fase 3 terminada (26/12):** as 29 "talvez" (45 a 73) estão na `main`. Situação por item, medidas, decisões e achados no diário
  `diario/2026-12-26-faxina-fase-3.md`. Rota nova da gestão entra agora em `apps/gestao/src/servidor/rotas/<assunto>.ts`; aba nova, só em `menu-da-gestao.ts`.
- **PR que só mexe em `cerebro/` ou `docs/` roda só o básico** (cerca de 4 min). Na dúvida, roda tudo.
- **Totem dividido em arquivos** (`apps/totem/app/partes/`: conta, desconto, pix, revisão, rede, inatividade, tempos); o formato das respostas mora em
  `apps/totem/servidor/formato.ts`. Branch de totem aberto antes de 26/12, 23h30 UTC: juntar a `main` e levar a mudança para a parte certa.
- Notado e não mexido: a prévia do desconto do Clube na gestão (`momentoDe`, `clube/contas.ts`) usa a hora do aparelho; o valor cobrado é o do servidor.
- **Totem (T3a):** o defeito que impedia ligar a fonte real foi corrigido (PR 562). Antes de ligar, cumprir a lista "Para o T3a, da faxina", na decisão 0066.
- **Totem com desconto e pontos:** seis defeitos no encontro do 562 com o 567 corrigidos (decisão 0066, adendo "quando a internet cai ou o preço muda"). Regra: nunca cobrar valor diferente do último total visto.
- Migrações da faxina: 0138, 0139, 0140, 0148, 0149. Lição: `git stash` é compartilhado entre worktrees; não usar em paralelo.

## Em que pé estamos
- **27/12, tarde (vale sobre os itens abaixo):** diário `diario/2026-12-27-totem-fila-da-manha.md`, seção "Tarde (27/12)".
  - JUNTADOS: 665 (A6 "Mesa 12" no Pronto da TV, migração 0162, 0077 H10-H14; revisor APROVADO), 666 (teste de fotos da TV), 667 (cérebro),
    668 (auditoria da recusa do Pix simulado), 660 (T5-2c parte 1, cartão na tela do totem, 5 rodadas do revisor; B2 a B6 corrigidos;
    H305 janela de 60 s só no cartão), 669 (teste das cascas espera o menu "Visitados por último" parar antes de medir; causa: a lista
    redesenha depois de carregar), 670 (L11: só 4xx apaga a hora do Pagar, 5xx mantém a janela; L12: a retomada não liga a marca de "sem confirmação").
  - **ANTES de ligar o cartão real** (T5-2c parte 2, caminho 2 aprovado: H297): L13 (texto da espera de 60 s depois de um 5xx: "Estamos
    conferindo o pagamento no cartão. Espere 1 minuto e tente de novo, ou chame o atendente.") e L14 (marca de "sem confirmação" por número
    do pedido, que `novoPedido()` aumenta, em vez do contador `naRetomada` em `apps/totem/fonte/servidor.ts`:320/:373/:856; testar com a
    retomada segurada enquanto B paga).
  - Leves do 665 sem dono: L1 a consulta `painel_fila` cresce com o histórico (14 a 24 ms com 40 mil comandas; limitar por `enviada_em`;
    corrigir comentário da 0162); L2 rodada nova com a anterior pronta e não entregue some da TV (escrever na 0077 e testar); L3 rodada só de
    bebida não volta ao Pronto se a anterior ficou pronta há mais de 5 min; L4 na publicação, migração 0162 antes do app, e na volta o app antes do banco.
  - **Ordem do responsável (27/12): o Portão 3 vem "Depois do totem".** Falta do Portão 3: medir a carga de novo depois do G3 (não há registro
    de medida nova) e atualizar `docs/portao3/roteiro-do-ensaio.md` (o totem já não é "dados de exemplo"; senha para todos; Mesa na TV).
    Depois entregar o roteiro ao responsável (ensaio de 3 a 4 h com 4 ou 5 pessoas).
  - Lição: o construtor rodou só os testes do arquivo e deixou passar 2 falhas em testes vizinhos (Pix). Daqui em diante, mudança no totem
    roda `pnpm teste:totem` e `pnpm teste apps/totem/testes` sem filtro.
- **27/12, ~11h UTC (PAUSA por uso semanal em 96%, pedido do responsável: "parte por parte"; vale sobre os itens abaixo):**
  - JUNTADOS depois da manhã: 662 ("Simular pagamento (teste)" do Pix do totem na homologação, H310-H314) e 664 (QR do Acompanhe na tela final do totem, 0170; 0076 H1-H7).
  - PAUSADOS, nada na `main`: **660** cartão na tela (branch `feat/totem-cartao-na-tela`; re-revisão reprovou: falta B2 resto — incerto tratado como "nada cobrado" — e B4 — Recomeçar com o Pagar a caminho apaga a chave; mais L6/L7);
    **665** "Mesa 12" na TV (0162, 0077 H10-H14; CI verde, revisão não terminou); `fix/fotos-painel-balcao-hd` (fotos-painel.spec "balcão hd-1280x720" falha na `main`, só roda com FOTOS_TOTEM; PR não aberto).
  - **Responsável (27/12): chave do Mercado Pago = caminho 2** (H297 APROVADA): o servidor do totem nunca tem a credencial; criar, consultar e cancelar a ordem passam por um processo nosso (worker ou gestão) — é a T5-2c parte 2, medindo a espera.
  - Não começados: leves N1-N3 do 662; T5-2c parte 2 (Mercado Pago real pelo nosso sistema, depende da decisão da chave); QR no comprovante do balcão (depende do PR 9 do plano da senha).
  - Ao retomar, um por vez: 660 (B2/B4) → revisor → juntar; 665 → revisor → juntar; fotos-painel; N1-N3.
  - Migrações livres: 0164, 0166, 0168, 0171+ (0162 no 665, 0170 usada). Hipóteses 0066 até H314; 0077 até H14; 0076 até H7.
- **27/12, manhã (totem e senha para todos; vale sobre os itens abaixo):** diário `diario/2026-12-27-totem-fila-da-manha.md`.
  - PRONTO na `main`: 654, 638 (vitrine real), 641 (batida), 647 (TV ligada), 636 (chamar atendente), 657, 659, 656 (maquininha na gestão),
    643, 642 (repetir pedido), 646 ("Combina com"), 645 (última cobrança), 630 (Mercado Pago Point), 658, 622 (regra das 3), 661, 639 (homologação com fonte real).
  - Em aberto: 660 (cartão na tela, REPROVADO B1-B3, em conserto; o B3 também vale para o Pix da `main`); 662 (Pix simulado na homologação, em revisão);
    A6 "Mesa 12" (`feat/tv-mesa`); A7 QR do Acompanhe (`feat/totem-qr-acompanhe`).
  - Próximo passo: consertar o 660 e juntar; 662, A6 e A7 juntam a `main`; T5-2c parte 2 (Mercado Pago real pelo nosso sistema) espera a decisão da chave.
  - Migrações livres: 0162 (A6), 0164, 0166, 0168, 0170, 0171+. Hipóteses da 0066 usadas até H314; próximas H315+.
- **27/12, madrugada (coordenação do totem; vale sobre os itens abaixo):** diário `diario/2026-12-27-coordenacao-totem-madrugada.md`.
  - Depois do PR 652 (seção nova no mesmo diário): 648, 651 e 633 juntados; fila 638 → 641 → 636 → 642 → 646 → 643 → 645 → 622; T5-2b começou; H40 vai ao responsável.
  - JUNTADOS: 616, 623, 625, 626, 628, 629, 635, 637 (porta da TV), 640, 627 (Acompanhe sem conta, 0158).
  - **Responsável (26/12):** "Faça tudo sendo como se fosse mercado pago": maquininha Mercado Pago Point (adaptador no PR 630).
  - Fila: 638 → 641 → 636 → A9 → itens 1 e 2 do T3a → 639; depois 622, 624, 633 e, por último, 630. Migrações livres a partir da 0168.
  - Revisores rodaram no Opus 5.5, não no 5.6 da decisão 0074. Hipóteses para o "ok": 0077 H1-H5; 0066 H200 a H259 (lista no diário).
  - **Depois do PR 644** (seção no mesmo diário; vale sobre a fila acima): juntados 624, 627, 640 e 644; main vermelha (PR 648 e `fix/acompanhe-com-senha-do-balcao`);
    633 é o próximo (espera a main verde); 639 espera 643 e 645; 630 espera o 633. Hipóteses H270-H285; próximas da H290. Juntar um PR por vez.
- **26/12, noite (coordenação; vale sobre os itens abaixo):** diário `diario/2026-12-26-coordenacao-tarde-noite.md`.
  - JUNTADOS hoje à tarde/noite: 559, 563, 564, 565, 566 (aviso de /compact só a partir de 60%; publicar com a trava do aparelho ligada),
    567 (T3b-2b desconto e troca no totem, 0151), 568, 569 (LGPD telefone do calote, 0143, prazo 2 anos), 570, 573, 574 (aparelho pelo QR,
    banco/API, 0152), 575 (senha do app e convênio, 0147), 576 (troca do Clube exige saída de pontos, 0146), 578, 579, 580, 590, 594, 600, 604,
    606, 608, 612 (G3 PR 3, 4 e 5 completos), 613 (TV: plim e símbolo do balcão).
  - **Responsável (26/12):** QR do sócio "tudo sim"; totem H115/H116/H119/H121 ok; calote: jurídico dispensado ("faça o melhor") e sim a
    H28/H30 (prazo de 2 anos escolhido pela sessão); comprou o domínio emotionjf.com.br no Registro.br (3 cuidados na página);
    **ideia 28 aprovada** (S1 a S6 e D1 a D8): senha para todo pedido que o cliente busca, plano em `frentes/plano-senha-para-todos.md`;
    **ideia 26 CANCELADA**: sobremesa só na hora de comer (fica só a "regra das 3"); **não sugerir sobremesa** no app nem no totem.
  - Em andamento: PR 616 (telas do QR, aprovado, baixos); PR 611 sendo refeito só com a regra das 3 (0154); senha no balcão (0155);
    nome na TV por escolha (0156); "Combina com" sem sobremesa. Próximos da ideia 28: porta da TV (T4 real), "Acompanhe" sem conta, QR no totem.
  - Pendências do responsável na página: totem piloto x direto; 3 cuidados do domínio. Contador: pergunta 6 (nota da sobremesa) acrescentada.
  - Lição: migrações de PRs paralelos precisam ter número maior que a última da main ao entrar (o banco:reverter desfaz a maior); reservar
    números e conferir com `git ls-remote` antes de cada push. Outra sessão (faxina) também cria migrações.
- 26/12: datas acertadas (havia registros como 27/12 e 28/12; hoje é 26/12).
- **26/12, 7h46 (vale sobre os itens abaixo):**
  - JUNTADOS: 538 (T3b-2a conta do app + pontos, 0141; 2ª rodada APROVADO), 486 (baixos da loja, 0136), 552 (cérebro).
    Portão 3: as 7 correções de segurança estão na main; falta G3 (estoque no rush) e o roteiro do ensaio.
  - **Respostas do responsável (26/12):** ok login (H-P3-1/2/7), ok H-B1/H-B5, ok H100-H112 (totem com conta),
    ok senha para pedidos do app (retirar/comer aqui; delivery não), LGPD opção B (hash do telefone só de calote não
    resolvido; confirmar com o jurídico), contador: TIRAR da página Equipe do site.
  - **Em andamento:** PR 559 (G3 PR2, fila própria do envio, sem migração) no revisor; T3b-2b (desconto do Clube com
    2 dígitos no celular + troca de pontos; hipóteses H113+); senha para pedidos do app (H130+); LGPD telefone
    embaralhado; site sem contador + registro das aprovações nas decisões; causa da falha de `menu-agrupado.spec.ts:122`
    (tela 3 no CI do 559).
  - Página: obras novas "Estoque na hora do rush" e "Suas respostas de 26/12". Pendência aberta principal: piloto ou
    totem direto (esperando os sócios).
- **26/12, 5h57 (vale sobre os itens abaixo):**
  - JUNTADOS: 467 (login gestão) + 524 (teste de corrida dos 3 aparelhos; riscos na 0014); 504 (financeiro/contador)
    + 526 (ajustes: dono/programador no teste, mensagens, regra do contador nas pessoas de teste; B2 virou pendência na
    0041); 516 (corrida do primeiro terminal do caixa: defeito real, corrigido com teste); 493 (LGPD + aniversário,
    0137; avisos de produção, nota e entrega sem nome do cliente online/totem); 520 (cérebro).
  - **486 (baixos da loja, 0136):** aprovado, auto-merge ligado; recebeu a versão principal (o ensaio tinha caído pelo
    defeito já corrigido no 518) → esperando CI. Depois dele: PRs da faxina em cadeia.
  - **538 (T3b-2a conta do app no totem + pontos, 0141):** 1ª rodada REPROVADO (funcionário em serviço ganhava o
    presente de boas-vindas) → corrigido (coluna `totem_em_servico`; H111/H112; testes de sessão e conexão vencida)
    → 2ª rodada do revisor. Pendência na página: "ok" das regras H100-H112.
  - **Perguntas abertas na página (6):** login (3 pontos), limites da loja H-B1/H-B5, senha para pedidos do app,
    telefone embaralhado de calote, contador na página "Equipe" do site (recomendo tirar), regras do totem com conta.
  - Lacunas para PR futuro: teste "loja desativou todos os terminais não recria o Caixa 1" (revisor do 516);
    `descontoDaConta` passar a usar `escolherDescontoDaConta` (H107).
  - Próximo: T3b-2b (desconto com 2 dígitos no celular, troca de pontos), T2c (sobremesa), G3 PR2-PR5, aparelho liberado
    pelo QR do sócio. Disco: limpeza de Docker e worktrees liberou 50 GB.
- **26/12, 2h39 (vale sobre os itens abaixo):**
  - JUNTADO 470. Auto-merge ligado: 481 (T2b, aprovado), 486 (baixos da loja, aprovado), 490 (G3 PR1, aprovado).
  - **467:** 4ª rodada do revisor (teto por pessoa no aparelho da loja; máx. 3 aparelhos novos/dia). Texto revisto
    H-P3-1/2/7 na página.
  - **493 (LGPD+aniversário, 0137):** REPROVADO (nome nos avisos; testes de cancelado/comanda tirada; nome do totem;
    pedido de R$ 0 não conta como pago) → corrigindo.
  - **Perguntas abertas na página (4):** login da gestão (3 pontos), limites da loja/mesa (H-B1/H-B5), senha para
    pedidos do app, telefone embaralhado de calote no "pagar na entrega".
  - Em construção: financeiro/contador no caixa; ensaio espera cada app (`fix/ensaio-espera-cada-app`); PR 516 testes
    frágeis (+ terminal ocupado). Depois do 481: T3b-2a (conta do app no totem). G3 PR2-PR5 a seguir.
- **26/12, 0h44 (vale sobre os itens abaixo):**
  - JUNTADOS: 485 (painel do caixa em lote, 17 consultas, foto única REPEATABLE READ). 470 com auto-merge.
  - **467 (login gestão):** 3ª rodada REPROVADO só por 1 MÉDIO (cookies de "aparelho da loja" fabricados escapam do
    teto por pessoa) → corrigindo: teto por pessoa também no aparelho da loja + no máx. 3 aparelhos novos/dia/pessoa.
    Textos H-P3-1/H-P3-2 revistos na página aguardando "ok".
  - **486 (baixos da loja, 0136):** corrigido (tetos do código só quando o e-mail sai; janela 10 min; IPv6 /56; alerta;
    sentado na mesa não passa no fusível) → 2ª rodada do revisor. H-B1/H-B5: texto novo a levar ao responsável depois
    da aprovação (está nas decisões 0034/0053 da branch).
  - **481 (T2b senha):** corrigido → 2ª rodada do revisor. Pergunta na página: pedidos do app ganham senha (H96 × H60)?
  - **490 (G3 PR1 recusa cedo):** REPROVADO (leitura sem trava em 3 consultas mistura antes/depois) → corrigindo
    (uma leitura só). LGPD/aniversário (0137) e financeiro/contador no caixa em construção.
- **26/12, 0h05 (vale sobre os itens abaixo):**
  - JUNTADOS: 468 (pago só pelo provedor), 473 (2º fator financeiro/contador), 487 (testes frágeis "Rua"), 484 (0074).
    Auto-merge ligado: 470 (dados pessoais, juntando main), 485 (painel do caixa em lote, revisor APROVADO + B1-B3).
  - **PR 467 (login gestão):** 2ª rodada REPROVADO (MÉDIO A enumeração com teto cheio; MÉDIO B Wi-Fi na 1ª entrada)
    → corrigido, push pedido; 3ª rodada do revisor a seguir. Textos novos H-P3-1 e H-P3-2 na página para o "ok".
  - **PR 486 (baixos da loja, 0136):** REPROVADO (B5 trava entrada por código de todos sem custo; fusível da mesa
    barra quem está sentado) → corrigindo. H-B2 aprovada; H-B1 e H-B5 voltam ao responsável com o texto novo (aviso
    na página).
  - **PR 481 (T2b):** corrigindo teste da virada do dia + 3 baixos. **LGPD/aniversário** (0137) e
    **financeiro/contador no caixa** (`fix/funcionario-financeiro-contador`) em construção. **G3 PR1 recusa cedo** em
    construção. Faxina em outro chat: fase 1 feita, responsável escolhendo itens.
  - Lição: um PR de cérebro por vez (os blocos no mesmo lugar conflitam entre si).
- **25/12, 22h38 (vale sobre os itens abaixo):**
  - **Decisão 0074:** Opus 5.6 onde a sessão principal julgar necessário ("Vale para tudo que você julgar
    necessário"). Verificado: subagente com apelido `opus` herda o 5.5 desta sessão; o `revisor` passou a declarar
    `claude-opus-5-6` (conferir no próximo revisor qual modelo rodou). Sessões novas críticas: abrir no Opus 5.6.
  - **Faxina do código vai para OUTRO chat** (pedido do responsável em 25/12; bloco entregue). Só levantamento primeiro,
    lista para aprovação, depois PRs pequenos sem mudar comportamento. NÃO tocar nos arquivos dos PRs abertos daqui.
  - Responsável aprovou o texto novo de H-P3-2 e H-P3-7 (login da gestão, PR 467). PR 467 e 473 na 2ª rodada do revisor.
    Depois do 473: PR novo `fix/funcionario-financeiro-contador` (financeiro com código; contador sem benefícios).
- **25/12, 22h34 (vale sobre os itens abaixo):**
  - JUNTADOS: 469 (P3 site/apps), 477 (5 testes frágeis), 478 (0135 reserva solta no "falhou"), 475 (telas
    mesa/bancada/ícone do app/TV com todas as senhas, H90-H99). 468 aprovado com auto-merge (juntando main de novo);
    470 pronto, entra depois do 468; 481 (T2b senha do dia) no revisor; 467 e 473 em correção.
  - **G3 (trava do estoque):** plano em `cerebro/frentes/plano-g3-trava-estoque.md` (6 PRs). PR1 "recusa cedo" em
    construção (`fix/estoque-recusa-cedo`). Nunca recusa cedo/espera curta na confirmação do Pix (vira devolução).
  - Rodando também: P3 parte A baixos (`fix/portao3-parte-a-baixos`), painel do caixa em lote (G4).
  - **Pedidos do responsável em aberto:** Opus 5.6 para revisor e partes críticas (proposta; ele pediu 5.6 na faxina
    — falta confirmar a divisão geral). **Faxina do código** em OUTRO chat (quando ele pedir "novo chat para a
    faxina": entregar bloco com lista de PRs abertos a não tocar). Skills do Matt Pocock analisadas: não instalar;
    aproveitar ideias (lugares mais mexidos no git, teste da remoção, cheiros de Fowler, trocar em etapas) + testes
    que fotografam o comportamento antes + ferramentas de código morto/repetido (knip, jscpd). migrate-to-shoehorn
    só limpa tipos em testes (valor moderado, opcional).
  - Página: obras S12 e E29 retiradas (prontas); perguntas respondidas retiradas. Aberta: piloto ou totem direto
    (responsável vai responder depois).
- **25/12, 21h44 (vale sobre os itens abaixo):**
  - **Pesquisa de compra do totem entregue** (PDF e HTML): `cerebro/frentes/totens-pesquisa/compra-do-totem/` e
    `reports/Qual totem comprar para a loja.md`. Principal: Elgin MK 21.5 Windows (46TKW2100200, R$ 10.284,78 KaBuM);
    alternativa: TAS PTB200 Windows (orçamento); piloto ~R$ 3.100 (Tab A11+, pedestal Ajsom, Point Pro 3 + Smart 2).
    Maquininha: Mercado Pago Point (empresas da casa: Itaú, Mercado Pago, Unicred — só essas). Pendências por escrito:
    modo autoatendimento da Point no Brasil (só PDV hoje); imprimir do site sem janela; taxas/aceite dos vales.
  - **Decisão do responsável:** contador é empresa terceirizada (sem desconto, sem conta de funcionário, não pode ser
    funcionário); financeiro com desconto e conta de funcionário usando senha + 6 números do celular (PR separado depois
    do 473 e do 467).
  - JUNTADO 480 (main estava vermelha: build do totem sem `@aws-sdk/client-s3`, `exceljs` externo no totem).
  - PR 478 (0135) APROVADO, juntando main. PR 468 em 2ª rodada do revisor + juntando main. PR 470 pronto (espera 468).
    PR 469 APROVADO, faltam 2 REVOKE. PR 477 (testes frágeis + clube-comanda:836). PR 475 (telas mesa/bancada/ícone).
- **25/12, 21h (vale sobre os itens abaixo):**
  - JUNTADOS: 443 (T2a pagar antes do preparo, 4ª rodada APROVADO), 464 (mesa do QR), 465 (P3 infra; SHAs das
    ações conferidos por mim com `git ls-remote`), 458 (T5 porta do cartão).
  - **Decisões do responsável (25/12):** sem taxa de serviço na empresa; bancada entra na grade da mesa do totem;
    símbolo do app (ícone) nas senhas da TV dos pedidos do app (H96); regras do login da gestão (H-P3-1..8) APROVADAS;
    tetos do orçamento 5/30 APROVADOS; Wi-Fi aberto confirmado. **Quer passo a passo com links quando eu pedir para
    refazer o kit de recuperação.**
  - **PRs abertos e estado:** 475 (telas da mesa + bancada + ícone do app, CI); T2b senha (abrindo PR após juntar
    main); 468 (pago só pelo provedor, revisor APROVADO; corrigindo MÉDIO da fila + adaptando ao totem) → depois 470
    (dados pessoais, revisor APROVADO, pronto, espera o 468); 469 (site/apps, REPROVADO: limpeza do resumo do IP em
    2 h, sal por hora, teste de concorrência, skill publicar); 467 (gestão, REPROVADO: ALTO fusível por IP derruba a
    loja no Wi-Fi → contar por sessão; cookie de aparelho ligado às pessoas, migração 0130, base do "aparelho pelo QR
    do sócio"); 473 (2º fator fin/contador, REPROVADO leve: teste do cargo ativo, mensagens); `fix/totem-reserva-falhou`
    (0135, reserva solta no "falhou" + H56); `fix/testes-frageis-2` (4 testes).
  - **Pergunta aberta na página:** liberar a conta de funcionário para financeiro/contador com o código do celular.
  - Depois do 468: começar T3b-2 e T2c (plano em `cerebro/frentes/totens-plano-t3b2-t2c.md`).
  - PG local reiniciado (max_locks 256 ativo). Máquina reiniciou uma vez; agentes retomados.
- **25/12, 19h42 (vale sobre os itens abaixo):**
  - JUNTADO 458 (T5 porta do cartão presencial + simulador, 0125); H80-H87 APROVADAS (PR 471).
  - **PR 464 (mesa do QR):** revisor APROVADO na 3ª rodada; falta só texto B7 ("2 IPs bastam") e anotar Wi-Fi aberto
    (confirmado pelo responsável) na 0034; juntar com CI verde.
  - **Decisões do responsável:** "Comer aqui" = o atendente leva até a mesa (nunca "retire no balcão"); "Levar" = retire
    no caixa. **Número da mesa no totem:** o cliente escolhe ao tocar "Comer aqui" e confirma antes de pagar; TV e
    acompanhe mostram "leva até a mesa 12". Telas + fonte fictícia em `fix/totem-texto-pronto-por-modo` (construtor,
    hipóteses H90+ na 0066); banco (coluna no pedido + validação) depois do PR 443.
  - PR 443 (T2a): construtor corrigindo a 2ª rodada em `/home/user/wt-t2a`; depois 3ª rodada curta.
  - Rodando também: P3 gestão, P3 reforços, P3 pago só pelo provedor, P3 papel da loja.
- **25/12, 19h58 (vale sobre os itens abaixo):**
  - **PR 443 (T2a):** 3ª rodada REPROVADO só por 1 MÉDIO: cobrança do totem com `expira_em` de 1 ano + reserva
    renovável → estoque preso. Correção pedida: (a) reservar só no pedido da transação; (b) `expira_em <= criado_em +
    16 min`; BAIXO: INSERT por coluna em pedido_rodada/pedido_item sem horários. Depois 4ª rodada curta.
  - **P3 (PRs abertos):** 465 infra (revisor APROVADO; corrigindo M1 aviso de kit incompleto, B1, B4; SHAs das ações
    NÃO verificados contra as tags → se não houver como, voltar para `@v4`); 469 site/apps (renumerando 0132→0134;
    tetos 5/30 por hora APROVADOS pelo responsável; depois revisor); 468 pago só pelo provedor (0132, revisor rodando);
    470 papel da loja estreito (0133, revisor rodando). Ordem de merge: 443 → 468 → 470 (todos mexem em
    loja-pagamento.ts). P3 gestão (0130) ainda construindo.
  - Testes frágeis em `fix/testes-frageis-2`: fotos-api:273 (hash parece CPF), entregas-p4.spec:299 (aviso a mais),
    loja-acompanhar.spec:693 (corrida do Sair), conexao.teste:114 (pool, PR 454).
  - Página: sem perguntas abertas.
- **25/12, 18h40 (vale sobre os itens abaixo):**
  - JUNTADOS: 448 (devoluções), 459 (testes frágeis, inclusive estoque-recebimento:548), 461 (filas sem fome, revisor
    APROVADO; baixos 2-4 anotados no PR), 462 (teste de carga), 463 (cérebro).
  - **PR 458 (T5 porta do cartão + simulador, 0125):** revisor APROVADO com ressalvas; construtor corrige M1 (prazo
    vencido sem consulta), B2, B3; B1 (comparar valor) e B4 (papel que chama iniciarCobranca) anotados na H86.
    H80-H87 esperam o "ok" (pendência na página).
  - **PR 464 (mesa: limite por grupo + cache 5 s):** revisor REPROVADO: M1 teste depende do relógio; M2 sem sessão
    esgota o contador da mesa (já existia; decisão: contador da mesa só conta sessão válida da mesa); M3 teste de 2
    unidades. Construtor corrigindo. Pergunta ao responsável: a loja tem Wi-Fi aberto aos clientes? (página).
  - **PR 443 (T2a):** 2ª rodada REPROVADO sem ALTO (achados em scratchpad `rev443-rodada2.md`: testes de preço por
    variação, reter estoque, 2 Pix em REPEATABLE READ, + baixos). Construtor novo em `/home/user/wt-t2a` juntando main e
    corrigindo; depois 3ª rodada curta.
  - **Disco encheu** (Docker build cache 38 GB): liberado com `docker builder prune --filter until=3h` e remoção de
    worktrees antigas. Vigiar `df -h /` e apagar worktrees ao fechar cada PR.
  - Falhas sem relação vistas: `operacao.teste.ts` "alerta cada sócio..." (tempo esgotado com carga 15) e
    `pedidos-liberacao.teste.ts` ("out of shared memory"): investigar; reiniciar o PG quando houver poucos agentes.
  - G3 (trava estoque_item no 5x) e G4 (painelDeContas) da carga: sem dono ainda.
- **25/12, 18h06 (vale sobre os itens abaixo):**
  - **Teste de carga (PR 462, auto-merge):** 1x/2x/5x, 31 mil requisições, tudo consistente (estoque, uma vez só,
    nada negativo, disputa exata). Relatório `docs/portao3/carga-2026-12-25.md`. Gargalos: **G1 bug** limite da mesa do
    QR num contador só (chamar atendente falha após ~20 s) e **G2** cardápio da mesa recalculado a cada leitura → agente
    em `fix/mesa-limite-por-rota` (passa pelo revisor). **G3** fila na trava `estoque_item FOR UPDATE` parando outras
    telas no 5x com disputa e **G4** `painelDeContas` conta por conta: ainda sem dono (crítico: planejar antes).
  - **PR 461 (filas sem fome):** CI verde; corrigiu Pix do caixa, pagamento online (3), fiscal e vigia do caixa.
    Revisor rodando. Pendências no PR: cartão online com provedor desligado prende reserva sem alerta (precisa decisão
    do responsável); avisos no celular gastam tentativa em erro de banco; "paga" com dados inválidos não vence.
  - "out of shared memory" no PG local continua (afeta testes de vários agentes): reiniciar o PG (max_locks 256 já
    configurado) quando houver poucos agentes.
- **25/12, 17h45 (vale sobre os itens abaixo):**
  - **Decisões do responsável (página):** presente de aniversário só com 1 pedido pago; LGPD: ao excluir a conta (e 90 dias
    após concluído o pedido sem conta), pedidos ficam com "Cliente", sem telefone/endereço ("já fazer"); segundo fator
    obrigatório para financeiro e contador (enviado ao `fix/portao3-gestao-limites`); as 6 do desconto/pontos no totem
    (ok, "certo com jurídico"); **ideias novas aceitas:** aparelho liberado pelo QR do sócio e sobremesa escondida do
    app/totem com 3 ou menos (ver `ideias-do-cliente.md`). Aniversário e LGPD esperam o `fix/portao3-loja-papel-estreito`
    (mesmos arquivos); QR do aparelho espera o `fix/portao3-gestao-limites`; regra das 3 vai com o T2c.
  - JUNTADOS: 440 (T1b sem sinal), 452 (limite por faixa em banco próprio), 454 (pool espera fechar; erro de conexão
    parada vira aviso). PR 448 (fila de devoluções) com auto-merge, resolvendo conflito.
  - **PR 443 (T2a):** 2ª rodada do revisor (ALTO 1-2, MÉDIO 3-5 corrigidos; H50-H52 riscos residuais; conferir
    `ERP_TOTEM_UNIDADE="1"` na homologação). CI com falha sem relação (`estoque-recebimento.teste.ts:548`, "120" por acaso)
    → `fix/testes-frageis`.
  - **Portão 3:** parte A (loja) sem nada grave de fora; médios M1 (erp_loja lê dados de todos → `fix/portao3-loja-papel-
    estreito`, 0133), M2+M5 (pago sem provedor; chave do carrinho → `fix/portao3-pago-so-provedor`, 0132), M3 LGPD, M4
    aniversário. Teste de carga rodando.
  - **PG local:** `ALTER SYSTEM max_locks_per_transaction=256` feito; vale no próximo restart (fazer com poucos agentes).
- **25/12, 17h01 (vale sobre os itens abaixo):**
  - **PR 450 JUNTADO:** CI com a suíte em 3 partes (~6 min cada; PR 449 fechado). PR 453: responsável aceitou 5 min no
    "Pronto" da TV e manter os limites por minuto do relógio (0053 H6 aprovada).
  - **Portão 3 em preparação (ok do responsável, 25/12):** roteiro do ensaio pronto (PR 455, `docs/portao3/`; entregar ao
    responsável só depois das correções de segurança, da carga e do T2a). Revisão de segurança parte B (site, totem,
    infra) REPROVOU por 2 ALTOS na gestão: sem limite por IP no login (estranho trava o caixa com 5 tentativas) e corpo sem
    tamanho (300 MB lidos sem sessão) → `fix/portao3-gestao-limites` (0130 se precisar; inclui M5 segundo fator);
    médios/baixos → `fix/portao3-reforcos` (orçamento, CSP, kit sem `ERP_CHAVE_CLUBE`/`ENTREGA`, 0131 search_path,
    overrides, actions por SHA). Relatório em `/tmp/.../scratchpad/portao3-seguranca-B.md` (efêmero; resumo aqui). Parte A
    (loja/delivery) e teste de carga (`feat/portao3-carga`) rodando. Perguntas ao responsável na página: segundo fator
    para financeiro e contador (rec. sim); aparelho cadastrado (rec. só cargos de dinheiro, depois do Portão 3).
  - **Plano técnico T3b-2 e T2c** no cérebro (`cerebro/frentes/totens-plano-t3b2-t2c.md`, PR 456); 10 recomendações
    perguntadas ao responsável (página). Migrações reservadas: 0125 T5, 0126 filas, 0127-0128 T3b-2, 0129 T2c, 0130-0131
    Portão 3.
  - Em andamento: T2a (fechando ALTO 1-2/MÉDIO 3-5 da revisão), T5 porta do cartão, fila de devoluções (PR 448), filas
    em geral, testes frágeis, erro 57P01 do treino, PR 452 e PR 440 com a main nova.
- **25/12, 15h36 (vale sobre os itens abaixo):**
  - JUNTADOS: 431 (H36 Pix 15 min), 437 (Pago do caixa fecha na mesma transação; "caixa fechado no meio" vira
    ErroDeRegra), 439 (totem na homologação: serviço `totem`, `totem.<domínio>`, `ERP_SENHA_TOTEM` gerada pelo
    atualizador), **442** (T3b parte 1: conta do app no totem pelo QR, 0124, H70-H78; **H78 "Você é Ana? Sou eu / Não
    sou eu"** antes de valer; desconto/troca de pontos exigirão confirmação no celular), 441/445/446/447 (testes:
    janela do minuto, senha de cada papel no ensaio, **guarda do banco de teste** — vitest sem `DATABASE_URL_TESTE` para;
    `pnpm teste` sem variável usa `erp_teste` com aviso; testes usam `urlDoBancoDeTeste()` —, nome sorteado "cpf").
  - **CI:** a base passou de 24 min (3.150+ testes). PR 449 sobe o limite para 40 min (auto-merge); agente dividindo a
    suíte em partes (`fix/ci-suite-em-partes`) e corrigindo `loja-pagamento.teste.ts:557` (limite 500 por faixa).
  - Com revisor: **PR 443 (T2a motor, 0120, H38-H49)** — pré-revisão corrigida (B1 worker, A1 papel do totem, M1);
    `erp_totem` agora lê tabelas do cardápio e colunas do próprio pedido + gatilho `totem_so_o_proprio` (revisor avalia).
    PR 440 (T1b, 0121, H50-H55): ressalvas corrigidas; parado no limite de 25 min do CI → juntar a main depois do 449.
  - Pronto esperando o T2a: `feat/totem-t2b-senha` (0123, H60-H64, senha só do totem). Investigando: fila de devoluções
    (20 por volta, das mais antigas) — bug real ou só teste (`fix/teste-devolucao-lote`).
  - Perguntas abertas ao responsável (página): tempo em "Pronto" na TV (rec. 5 min); limites por minuto do relógio
    (rec. manter).
- **25/12, 12h53 (vale sobre os itens abaixo):**
  - JUNTADOS: **PR 430** (T1a aparelho, 0118, H37), **PR 428** (desconto no item da nota, 0117 + `loja_pedido_clube_item`;
    rateio do caixa/cortesia = hipóteses H10a-c para o contador), **PR 438** (T4 esqueleto: `/painel` TV e
    `/acompanhe/[codigo]`, fonte fictícia em `apps/totem/fonte/painel.ts`), PR 434 (listas únicas do contador e do jurídico
    para o FIM), PR 435 (cérebro). PR 436 (limpeza de pendências) com conflito resolvido, auto-merge.
  - **Regra nova das obras em paralelo:** exportar também `ERP_SENHA_TOTEM=senha-local-paralela-totem` (o `erp_totem` tem
    login nos testes; sem a variável cada cópia troca a senha do papel e derruba as outras).
  - **PR 441** (teste instável do CEP): a causa era o TESTE (janela presa ao minuto do relógio, `date_trunc('minute')`);
    15 testes passaram a usar `naMesmaJanela`. Auto-merge. Depois, juntar a main no **PR 431** (H36 Pix 15 min) para o CI.
    **Pergunta ao responsável (0053 H6):** manter a contagem por minuto do relógio (até 2x numa virada)? Recomendo manter.
  - **Decisão minha:** a senha do dia (T2b) vale **só para pedidos do totem** por ora; outros canais só com o "ok".
  - **Pergunta ao responsável:** quanto tempo a senha fica em "Pronto" na TV (`MINUTOS_NO_PRONTO`, hipótese 5 min).
    Antes da fonte real do T4: decidir se `/acompanhe` vai para `apps/loja` (provável).
  - Em correção: PR 437 (Pago do caixa na mesma transação; pré-revisão com ressalvas baixas), PR 439 (totem na
    homologação; revisor com ressalvas), T2a (pré-revisão REPROVOU: `erp_worker` sem permissão na confirmação; `erp_totem`
    largo demais; chave do totem aceita na loja online), T2b (trava do contador × gatilhos do Clube; `erp_loja` lendo
    `pedido_senha`; espera T2a). Em construção: T1b (0121), T3b conectar conta (0124, H70+).
- **25/12, 11h (vale sobre os itens abaixo; responsável autorizou até 12 agentes):**
  - JUNTADOS: PR 426 (Entregue do atendente trava o pedido e fecha na mesma transação; cancelamento online recusa pedido
    já entregue), PR 433 (cultura oficial no site, migração 0119; `cerebro/empresa/cultura.md`), PR 432 (cérebro).
  - **PR 431 (H36 Pix 15 min) parado** pelo teste instável `clube-api.teste.ts:190` (limite de CEP por minuto; falhou às
    12:40:00, virada do minuto): `fix/limite-por-minuto-fronteira` investigando. Depois, juntar a main no 431 para rodar o CI.
  - PR 430 (T1a): revisor aprovou com ressalvas; construtor corrigindo. Decisões minhas: limite global de pareamento só
    AVISA (1 por hora por unidade), não bloqueia; teto alto só contra enchente; sem IP = recusado. Hipótese do T1a vira
    **H37** (H36 é o Pix).
  - PR 428 (desconto por item, 0117 + tabela `loja_pedido_clube_item`): ressalvas corrigidas; **2ª rodada do revisor**.
  - Em construção: `feat/totem-t1b-batimento` (0121, H50+), `feat/totem-t2a-motor` (0120, H38+, inclui pareamento no app),
    `feat/totem-t2b-senha` (0123, H60+), `feat/totem-t4-painel` (só tela), `feat/totem-homologacao` (compose +
    `ERP_SENHA_TOTEM`), `fix/pago-caixa-mesma-transacao` (0122 se precisar), `docs/pendencias-contador-juridico`
    (documentos únicos para o FIM: `docs/contador/` e `docs/juridico/pendencias-consolidadas.md`). Pré-revisores do T2a
    e do Pago/senha. T1b/T2a/T2b/homologação só abrem PR depois do 430 na main.
  - **Migrações reservadas:** 0118 T1a, 0120 T2a, 0121 T1b, 0122 Pago, 0123 T2b (0119 já usada pela cultura).
- **25/12, 9h45 (vale sobre os itens abaixo):**
  - **Totens em construção** ("pode começar o totem pela passagem"): `feat/totem-t1a-aparelho` (migração **0118**, H35 =
    sócios, administrador e programador gerenciam) rodando. **PR 429 JUNTADO**: esqueleto `apps/totem` (porta 3003, 26 telas
    do protótipo, fonte de dados fictícia atrás de `apps/totem/fonte/tipos.ts`; `escolherFonte` é o ponto que T1a/T2a/T2b
    trocam; `pnpm teste:totem`). **H36 (responsável: "Esperar os 15 min")**: na tela do Pix a inatividade não conta; PR 431
    (auto-merge). H7 ("vende no totem") entra no T2a, ligada por padrão. Fora do esqueleto, para o T3b: "Tenho o app",
    Clube, repetir pedido, continuar no celular; "CPF na nota" espera o contador. Totem não sobe na homologação (compose).
  - **PR 427 JUNTADO** (66c4c81; 0115): presente "desconto em produto" no QR da mesa; travas da rodada numa vez só (H207);
    "Confirmar com o atendente" conferido no banco (H208); H201 no texto das regras e na P15 do jurídico.
  - **Em correção depois do revisor:** PR 426 (Entregue do atendente: CI vermelho por nome de teste com "atendente";
    testes de corrida determinísticos; repetir Entregue em pedido cancelado dá conflito) e PR 428 (desconto por item na
    nota, 0117: gravar no Pagar os itens do Clube online, não recalcular pela categoria atual; `mesmaVenda` com teste;
    rateio do caixa/cortesia marcado como hipótese para o contador).
  - **Cultura da empresa recebida** (documento de RH, 25/12): missão, visão e 8 valores. `feat/site-cultura-oficial`
    (migração **0119**, só troca o texto provisório se ninguém editou no painel) e `cerebro/empresa/cultura.md`. Falta só a
    **história da casa** (pendência na página).
  - Página de andamento: obra "totens" e etapas T1a-T8 no roteiro.
- **25/12, 8h06 (vale sobre os itens abaixo):**
  - **Ordem nova do responsável:** os **TOTENS vêm antes do Portão 3** ("Antes disso, temos um chat 'Arquitetura totens
    inteligentes de autoatendimento'..."). A passagem chegou no **PR 424** (`claude/totem-passagem-1798195562`:
    `cerebro/frentes/totens-passagem.md`, 0066 aceita, Bloco J): 12 PRs (T1a aparelho, T1b batimento, T2a motor pagar
    antes do preparo, T2b senha/origem, T3a telas+Pix, T3b conta do app, T2c sobremesa depois, T4 senha pronta, T5
    cartão presencial, T6 financeiro, T7 piloto, T8 inteligência). Plano apresentado; **"ok" dado em 25/12 ("pode começar o totem pela passagem")**, T1a em construção (`feat/totem-t1a-aparelho`, migração **0118**, H35 = gerenciam sócios, administrador e programador) e, em paralelo, o esqueleto visual `apps/totem` (`feat/totem-t3a-esqueleto`, porta 3003, dados de exemplo atrás de uma interface; sem banco). H7 ("vende no totem" por produto) entra no T2a, ligada por padrão. Página de andamento: obra "totens" e etapas T1a-T8 no roteiro (ordem 29.01-29.12). Perguntas: quem gerencia os totens (hipótese sócios, administrador, programador); em qual PR entra a H7
    ("vende no totem" por produto).
  - **Em andamento (autorizado "pode sim!"):** `fix/entregue-atendente-corrida` (mesma corrida do M1 da E29 no Entregue
    do atendente; migração 0116 se precisar); `fix/nota-desconto-por-item` (contador: desconto do Clube e prêmio como
    desconto no item; 0117 se precisar); `feat/s12-clube-presente-na-mesa` (responsável: "Recomendações ok" = prêmio
    soma com desconto do Clube; presente "desconto em produto" vale no QR da mesa; migração 0115). Pré-revisores
    rodando em paralelo (pedido do responsável: "use mais agentes").
- **25/12, 7h47, TOTEM AUTORIZADO PARA CONSTRUIR (vale sobre os itens de totem abaixo):** o responsável pediu que o chat principal execute "essa parte toda do totem". **Ler primeiro `cerebro/frentes/totens-passagem.md`** (decisões H1-H34, protótipo como especificação, fatos do sistema, 12 PRs na ordem com o que é crítico e as dependências, pendências de adquirente/contador/cozinha, o que não fazer). Decisão 0066 aceita; Bloco J no `docs/03-roteiro-de-fases.md`. Começar pelo PR T1a (aparelho), com o "ok" do responsável para a etapa nova (regra 6).
- **25/12, 7h24 (vale sobre os itens abaixo): S12 Clube E-MOTION e E29 Entregas 100% CONSTRUÍDOS e JUNTADOS**
  (pedido do responsável "Finalize a S12 Clube Emotion e a E29", 24/12). Último commit da main: 0a194a0.
  - **Juntados hoje:** 414 (E29 P5 pagar na entrega), 421 (ajustes finais P5: "outro motivo" vai aos sócios decidirem;
    0113), 419 (Clube no QR da mesa; 0112), 422 (limite segue o item "para depois"; 0114). Migrações até a **0114**;
    próxima livre **0115**.
  - **Antes do ar (não depende de código):** jurídico (dossiê do Clube, arquivo final no fim do sistema); contador
    (lista guardada para o fim); sócios cadastrarem a regra do motoboy e os bairros com taxa/tempo; campanhas e pagar na
    entrega nascem desligados.
  - **Esperando o responsável (página):** 2 escolhas do Clube no QR: prêmio junto com desconto do Clube (recomendado
    manter) e presente "desconto em produto" valer na mesa pelo QR (recomendado). Opcional: suspensão por decisão dos
    sócios continuar mesmo se o pedido fechar depois (hoje continua).
  - **Próximo pela ordem combinada:** Portão 3 (roteiro). Pendências técnicas: Entregue do atendente (`retiradas.ts`)
    com a mesma corrida do M1 da E29; conferir se o emissor fiscal rateia o desconto por item (contador disse "sim,
    desconto no item"); PostgreSQL da sessão com `max_locks_per_transaction=64` (só local).
- **25/12, 1h25 (vale sobre os itens abaixo):**
  - **Decisão do responsável (25/12, "Plano da mesa ok"):** desconto, pontos e troca do Clube valem SÓ em pedido feito
    pelo app da Emotion, inclusive pelo **QR Code da mesa** (já existe desde a E13, RC-20: o cliente escaneia, escolhe,
    toca o botão — que passa a se chamar **"Confirmar com o atendente"** —, o celular do atendente vibra com aviso
    discreto, e só o atendente envia à cozinha). Pedido feito com o ATENDENTE: o código do Clube serve só para o alerta
    de alergia e a cortesia de aniversário. Teto de 2 comandas por dia com pontos (H109, aprovado com 2) vale no pedido
    pelo app na mesa. Registro "Comandas do Clube" para os sócios (horário, quem identificou, desconto de funcionário,
    valor pago, pontos).
  - **JUNTADOS:** 415 (E29 P4 avisos/previsão, da9df9d) e 416 (Clube 5c: atendente só alergia+cortesia, registro,
    função do teto, 5b55ec5). A 0111 entrou antes da 0110 (o migrador aplica as que faltam).
  - **Em andamento:** PR 414 (E29 P5 pagar na entrega, 0110) aprovado na 2ª rodada, recebendo ajuste da suspensão (H78:
    só culpa do cliente) e o merge com a P4; **Clube 5e "Clube no QR da mesa"** (branch `feat/s12-clube-p5e-qr-mesa`,
    0112; gatilho BEFORE INSERT calcula `ganha_pontos`; trava pedido antes da conta).
  - **Contador:** todas as perguntas guardadas para o fim do sistema (para-voce-fazer). Clube na nota respondido: desconto
    e prêmio como desconto no item (sim); pontos não usados não vão à contabilidade (não) → conferir se o emissor
    fiscal rateia o desconto por item.
  - Andamento: Clube 95% (falta o 5e), E29 85% (falta juntar a P5).
- **24/12, 22h42 (vale sobre os itens abaixo):**
  - **Clube 98%: TODAS as partes 1–7 JUNTADAS** (409 E29 P3 618160f; 408 Clube 5b 30c9c62; 411 6a 4617e6d; 412 6b 0881bb0).
    Falta o **ajuste 5c** pedido pelo responsável (24/12): no máximo **2 comandas por dia** ganham pontos (da 3ª em diante
    o membro é identificado, com desconto do Clube e alerta de alergia, mas sem pontos, e os sócios são avisados) e visão
    **"Comandas do Clube"** na aba "Clube: membros" (horário, quem identificou, desconto de funcionário, valor pago,
    pontos). Em construção (branch `feat/s12-clube-p5c-limite-registro`, migração 0111).
  - **E29 65%:** P1–P3 juntadas (H48 confirmada: sócios cadastram a regra, sistema calcula). **P5 pagar na entrega
    (PR 414, 0110)** em revisão (chave desligada; H62 contra pedido falso: só conta, 1 pedido antes, até R$ 150, um em
    aberto; só o caixa marca Pago). **P4 avisos/previsão** em construção (migração 0112 ou próxima livre).
  - **Fiscal do pagar na entrega:** proposta (emitir NFC-e na saída; forma escolhida; maquininha não integrada; Pix
    como Pix; troco; taxa de entrega e pagamento diferente na porta — evento de conciliação financeira NT 2023.004 ou
    cancelar e reemitir) aprovada pelo responsável, **falta o contador confirmar** (página). Nada fiscal implementado
    além do que a E20 já faz; mudar o momento da emissão só depois do contador.
  - Ordem de migrações: 0110 (P5) → 0111 (Clube 5c) → 0112 (P4).
- **24/12, noite (vale sobre os itens abaixo; trabalho autônomo continua):**
  - **JUNTADOS hoje:** 398, 399 (E29 P1), 401 (Clube P7), 403 (E29 P2 código, 5d8acff), 404 (Clube P5a), 407 (loja lembra
    endereço após Pagar), 410 (4 testes instáveis corrigidos pela causa: `pg_locks` sem filtro de banco, auditoria sem
    `alvo_tipo`, limites de tempo só por carga).
  - **Migrações e ordem de junção:** 0105 = PR 409 (E29 P3) → 0106 = PR 408 (Clube P5b) → 0107 = PR 411 (Clube P6a
    presente desconto) → 0108 = PR 412 (Clube P6b campanhas) → 0109 = E29 P4 (em construção, parada).
  - **PR 409 (E29 P3 prestação de contas):** correções feitas (caixa sem valores; ajuste em dinheiro pelo financeiro com
    `financeiro.gerenciar`; versão da regra por entrega; bairro sem valor recusa fechamento); **2ª rodada do revisor**.
    H48 (como entendi o pagamento do motoboy) na página para o responsável confirmar.
  - **PR 408 (Clube P5b mesa/balcão):** revisor REPROVOU (prêmio na conta dividida repartido entre pagadores; limite de
    códigos sem rajada; funcionário se identificar em comanda alheia → nova hipótese com teto diário); correções em andamento.
  - **PR 411 (P6a):** aprovado com ressalvas (testes de "vale o maior" e H127); correções em andamento. **PR 412 (P6b):**
    revisão em andamento. Campanhas: chave geral desligada; só sai por "Enviar agora" de sócio; aviso antes de vencer
    travado no banco até o jurídico.
  - **Limite de uso da conta:** atingido 2x (05h e ~14h UTC); agentes retomados depois. Rodar menos agentes em paralelo.
  - **Pendências:** E29 P5 pagar na entrega (depois da P3); Entregue do atendente (`retiradas.ts`) com a mesma corrida do
    M1 (PR próprio); bairros/taxa/tempo só pelos sócios (H14) se o responsável quiser.
- **24/12, fim da tarde (vale sobre os itens abaixo):** PR 404 (Clube P5a alergias) JUNTADO (b115423), 2ª rodada.
  Respostas do responsável na página: **H79 aceita** (com o aval do jurídico); **E29:** a regra de quanto o motoboy recebe e
  a taxa/tempo por bairro são definidas manualmente pelos sócios na gestão e o valor é calculado pela regra (H19 fechada);
  **pagar na entrega: SIM** (dinheiro, maquininha e Pix na maquininha) → vira a E29 P5 depois da P3; **mapa em tempo real:
  depois** (ideias-do-cliente). Página "Esperando você" limpa (28 respondidas retiradas). Backup E22 já com as escolhas
  recomendadas (03h17, WAL 60 s); falta o 1º ensaio de restauração perto da E23.
- **24/12, tarde (vale sobre os itens abaixo; continua o trabalho autônomo autorizado):**
  - **JUNTADOS:** PR 398 (Clube troca só na loja), **PR 399 (E29 P1, f87e520; revisor aprovou na 3ª rodada: ordem
    única de travas pedido → saída → entrega, lista `entrega_pedido_aberto`, 40P01 vira conflito)** e **PR 401 (Clube P7
    aba dos sócios, d4be2b3; 2ª rodada; H110 = janela de 2 h do carrinho fantasma)**.
  - **PR 404 (Clube P5a alergias, 0102):** correções da 1ª revisão feitas (H96 apagar a escolha "para quem"; H97 cópia
    completa), main juntada; **2ª rodada do revisor em andamento.** Hipóteses do Clube: H90–H97 (5a), H98–H108 (5b),
    H110 (P7), H120+ (P6).
  - **PR 403 (E29 P2 código, 0104):** revisor REPROVOU por MÉDIO (motoboy com cargo de caixa liberava a própria entrega);
    correções em andamento. Decisão do coordenador: manter o código por HMAC com `ERP_CHAVE_ENTREGA` (gerada sozinha
    nos scripts da homologação, nunca sobrescrita); texto da 0073 §2b.6 corrigido.
  - **Em construção:** Clube P5b (mesa/balcão, 0103), Clube P6 (campanhas + presente desconto em produto, 0106; envio
    desligado por chave, nunca automático), E29 P3 (prestação de contas, 0105, valor "a definir"; só hora do servidor;
    quem está com a entrega não fecha a própria), PR pequeno `fix/loja-guardar-endereco-apos-pagar`.
  - **Pendências:** Entregue do atendente (`retiradas.ts`) com a mesma corrida do M1 da E29 (PR próprio); PostgreSQL da
    sessão com `max_locks_per_transaction=64` deu "out of shared memory" em execuções paralelas (só local; CI verde).
  - **Limite de uso:** às ~05h UTC todos os agentes pararam pelo limite de 5 h da conta; retomados às 10h11 UTC.
- **24/12, manhã (vale sobre os itens abaixo): trabalho autônomo da noite.** O responsável foi dormir e autorizou: "Você
  tem autorização para permitir o que precisar sem minha presença. Faça o que for melhor e o que recomenda. Finalize a
  S12 Clube Emotion e a E29." Hipóteses abertas seguem a recomendação, marcadas "aprovada pela autorização de 24/12,
  noite" (exceto contratar serviço, preço, regra fiscal, jurídico). Nada vai ao ar sem "Publique tudo".
  - **Migrações:** 0098 = PR 398 (JUNTADO); 0099 = PR 399 (E29 P1); 0100 = PR 401 (Clube P7); 0101 = E29 P2; 0102 = Clube
    P5a (alergias); 0103 = Clube P5b (mesa); próxima livre 0104 (nunca 0093). Hipóteses do Clube: H80–H89 na P7, P5 a
    partir da H90.
  - **PR 398 JUNTADO (818511c)**, revisor aprovou na 2ª rodada: troca e cortesia só para consumo/retirada; cortesia
    `clube_cortesia_pedir(conta)` sem forma de receber (garantia vem da troca só na retirada; pontos válidos até o fim de
    D+6); reconferência também na liberação (coluna `telefone_para_comparar`); H73–H78 aprovadas; H75 "ainda é teste";
    P10 antiga saiu do jurídico; **H79 aberta para o responsável** (conta apagada e recriada com mesmo CPF ganha cortesia
    de novo; recomendação: aceitar e rever antes do ar).
  - **PR 399 (E29 P1, expedição + app do motoboy):** revisor aprovou com ressalvas; correções feitas (3e64e7a): Entregue
    trava o pedido e fecha na mesma transação, cancelamento recusa pedido entregue, "Entregue, falta fechar", fila sem
    limite para não terminados, worker só lê. **2ª rodada do revisor em andamento.** Trava de publicação: constante
    `ENTREGA_EXIGE_CODIGO` (P2 liga). Pendência: o Entregue do atendente (`retiradas.ts`) tem a mesma corrida (PR próprio).
  - **PR 401 (Clube P7, aba dos sócios "Clube: membros", `clube.ver_membros`):** pronto, CI verde, **em revisão**.
  - **Em construção:** E29 P2 (código de confirmação, 0101); Clube P5a/P5b (0102/0103). Depois: Clube P6 (campanhas) e
    E29 P3 (prestação de contas, valor "a definir"), P4 (avisos, tempo de rota grátis por bairro).
  - **Esperando o responsável (página de acompanhamento):** H79; 4 perguntas da E29 (quanto o motoboy recebe, bairros com
    taxa e tempo, pagar na entrega, serviço de mapa).
- **24/12: E29 Entregas começou** (autorizada pelo responsável em 24/12). Plano na **decisão 0073** (5 partes; H1 a H22
  aprovadas pela autorização de 24/12 à noite, menos H15 (mapa), H19 (quanto o motoboy recebe) e H21 (pagar na entrega),
  que ficam abertas; lista em `para-voce-fazer.md`). **PR 399**: o revisor deu APROVADO COM RESSALVAS; corrigidas na mesma
  branch (decisão 0073, item 2a): o Entregue do motoboy fecha o pedido na mesma transação e o cancelamento recusa pedido já
  entregue (M1); situação "Entregue, falta fechar" (M2); trava da publicação pela constante `ENTREGA_EXIGE_CODIGO` (a P2
  liga) e o caminho da correção urgente sem a E29 (B1); fila sem prazo de 24 h (B2); worker só lê as entregas (B3).
  **Pendência:** o Entregue do atendente tem o mesmo desenho do M1 (PR próprio). 2ª rodada (reprovado por impasse de
  travas 40P01): uma ordem só de travas, pedido, saída, entrega, em todo caminho; lista `entrega_pedido_aberto` mantida pelo
  banco para a fila; publicar algo urgente com a trava valendo: perguntar ao responsável. **Parte 1** (expedição no caixa e aplicativo do motoboy, sem dinheiro e
  sem código) na branch `feat/e29-entregas-p1`, **migração 0099** (a 0098 é do PR 398, do Clube, já na `main`). O que mudou: o Entregue do atendente no pedido de entrega virou "Levei ao caixa" (não fecha
  o pedido); o caixa monta a saída em Motoboys; o motoboy aceita, toca Saí (o cliente vê "Saiu para entrega") e Entregue
  (o pedido fecha; o cliente vê "Entregue"); Não entregue volta para a fila com o motivo. **Trava:** a parte 1 não vai para
  a produção sem a parte 2 (código de confirmação), escrita na skill `publicar`. Tempo de rota (ideia 23): a opção grátis
  (tempo fixo por bairro) já existe; serviços de mapa só listados, nada contratado. Achado e corrigido no caminho: falha
  intermitente do `loja-avisos.teste.ts` (o número do endereço batia por acaso no UUID sorteado do aviso).
  **Parte 2 (código de confirmação)** na branch `feat/e29-entregas-p2`, **migração 0104** (a 0100 é da parte 7 do Clube e a 0102 e a 0103, da
  parte 5 do Clube): código de 4 números no Saí, só na página do cliente (o banco guarda só o sal e o resumo, com a chave
  nova `ERP_CHAVE_ENTREGA`, gerada sozinha pelo atualizador); o Entregue do motoboy exige o código, conferido pelo banco; 3
  erros travam e avisam o caixa e o supervisor; o caixa libera (ação nova `entregas.liberar_codigo`) com o motivo; sem
  sinal, o toque fica no celular e vai uma vez ao reconectar. H23 a H29 da 0073 aprovadas pela autorização de 24/12, noite.
  A trava da skill `publicar` virou "P1 e P2 juntas".
- **24/12 (vale sobre os itens abaixo): Clube "troca só na loja" em revisão; E29 Entregas em construção.** Migrações:
  **0098** usada pelo PR 398; **0099** reservada para a E29 parte 1; a próxima livre depois é a **0100** (nunca a 0093).
  - **Decisões do responsável (24/12), fecham o assunto do Clube:** pontos são GANHOS em todo pedido, inclusive delivery;
    a TROCA de pontos (também os de presentes) e a cortesia de aniversário são só para consumir ou retirar na loja (a pessoa
    pode marcar a retirada ou levar ela mesma), NUNCA pelo delivery da empresa. A cortesia não é mais automática: só quando a
    pessoa pede, de D a D+6, uma vez por ano (H71 = direito de pedir; na loja, ao atendente na parte 5). Trocar endereço ou
    telefone refaz o "2 entre 3" ("Conferir de novo"): a troca vale, sem mensagem ao cliente, e vai à lista do gerente.
  - **PR 398 (`feat/s12-clube-troca-na-loja`, migração 0098): pronto, CI 7/7 verde, 2750 testes; EM REVISÃO** (revisor
    independente rodando). Troca recusada na entrega no servidor e no banco; passar para entrega tira os prêmios com aviso;
    botão "Quero minha cortesia de aniversário" no pedido de retirada; worker, entrada e liberação não dão mais a cortesia;
    lista renomeada "Clube: para conferir" com "Está certo" / "Tirar do Clube" (permissão `clube.conferir_entradas`);
    aceites versão 2026-12-24; jurídico com P10 e P11; decisões 0011 e 0042 atualizadas.
  - **Hipóteses H73 a H78 (0072) esperando o "ok" do responsável** (pendência na página de acompanhamento): H73 botão no
    app / atendente na parte 5; H74 só reconfere se o dado trocado estava entre os que bateram; H75 membros atuais não
    reaceitam (P10); H76 alteração esperando se fecha ao sair ou apagar a conta; H77 mesma permissão; H78 "levar ela mesma" =
    retirada.
  - **Pessoas de teste criadas na homologação (24/12)** pelo responsável (`erp pessoas-de-teste`): 12 pessoas, matrículas
    0002 a 0013 (supervisor e cozinheira já existiam). Falta ele configurar o autenticador em teste.administrador,
    teste.socio.gerente e teste.programador. O servidor da homologação mostrou "System restart required" (atualização do
    sistema); os contêineres voltam sozinhos (`restart: unless-stopped`).
  - **Depois:** Portão 3; Clube partes 5, 6 e 7; pendências: colisão de slug no site (avisar que URLs mudam), backup lento
    (22 min para 58 MB) a investigar, PR 389 ajustes baixos opcionais.
- **23/12, parte d (vale sobre os itens abaixo): fotos na loja e ajustes do Clube JUNTADOS.** A próxima migração livre é a
  **0098**.
  - **PR 394 (fotos dos produtos na loja online): JUNTADO (d4f3815)**; o revisor aprovou na 2ª rodada. A migração 0096
    criou a visão `loja_foto`, que liga a foto pelo **id** do produto (pelo slug havia colisão: "Xås" e "Xas 2" geram o
    mesmo slug). Rota `/api/loja/foto/<id>`; o limite em memória e a memória de fotos são compartilhados com o site, em
    `packages/dominio`; fila própria de 1 conexão e teto geral de 6.000 por minuto. A 0051 H13 passou a dizer "fotos na
    loja". **Pendências:** (1) o site tem a mesma colisão (`vitrine_foto` pelo slug); correção proposta: `base--id` quando o
    slug repetir e exigir uma linha só; os endereços desses produtos mudam, então avisar o responsável antes; (2)
    `conteudo-do-site.ts` ainda tem cópia própria da memória de fotos; (3) não há miniatura (o celular baixa a foto inteira,
    50 a 200 KB); miniatura é regra nova e precisa do "ok" do responsável.
  - **H44 a H59 respondidas pelo responsável:** aprovadas H46 a H54, H56, H58 e H59; H57 mantida (valor de referência só na
    gestão); H45 nunca dinheiro, só pontos ou desconto em produto (o desconto vai para a parte 6); H55 aniversário do dia até
    6 dias depois; H44 recomendação aprovada: vai para a conferência do gerente o CPF igual, ou 2 entre nascimento, endereço e
    telefone; a entrada no Clube é bloqueada, mas a conta continua comprando; compara só com quem tem os dados hoje (guardar
    dados de quem saiu depende da P1 do jurídico).
  - **PR 396 (ajustes do Clube): JUNTADO (141afde)**; o revisor aprovou na 2ª rodada, ajustes baixos corrigidos. Migração
    0097: conferência de cadastro repetido; `clube_entrada_conferir` (SECURITY DEFINER) é a única porta de entrada no Clube e
    confere se o Clube está ligado e a versão do aceite (`clube_versao_do_aceite`). Gestão: lista "Entradas no Clube para
    conferir" (`clube.conferir_entradas`: sócios, gerente e programador). Cadastro guardado apagado em 30 dias; no worker cada
    tarefa tem o próprio catch. Aceite do Clube versão 2026-12-23; presente em R$ proibido para sempre; aniversário na
    semana, e quem nasceu em 29/02 recebe em 28/02. Jurídico: `docs/juridico/clube-premios/` com a P1 reescrita e as novas P8
    e P9.
    - **Atenção:** mudar o texto de um aceite agora pede versão nova no código **e** uma migração que troque
      `clube_versao_do_aceite`.
  - **Esperando o responsável:** H60 a H72 (página de andamento e 0072); e a reconferência: hoje, se o membro troca o
    endereço ou o telefone, o sistema não confere de novo, e a regra dos 2 entre 3 pode ser contornada. Recomendação:
    conferir de novo e mandar para a lista do gerente como "alteração para conferir", sem bloquear.
  - **Próximo:** E29 Entregas (ideia nº 23, tempo de rota; pesquisar serviços de mapa sem contratar nada; a opção grátis é
    um tempo fixo por bairro). Depois o Portão 3. Clube partes 5, 6 e 7 depois.
- **23/12, parte c (vale sobre os itens abaixo).**
  - **PR 385 (S12 Clube parte 4): JUNTADO na main (d427db4)**; o revisor aprovou na 3ª rodada. Migração **0095**; a
    próxima livre é a **0096** (0093 continua sem uso). O que entrou: prêmios em versões (só sócios e programador;
    gravadas pelo banco), troca no carrinho pelo "preço do dia" com os pontos saindo no Pagar (o prêmio é item comum e
    baixa a ficha uma vez na liberação; a troca é desconto na conta; o desconto do Clube só sobre os itens pagos),
    presentes pelo worker, só em pontos e desligados até um sócio ligar. Valor de referência dos prêmios: só quem tem
    `clube.gerenciar` vê.
    - Rodada 2, correção A: o cancelamento grava os vencimentos antes do estorno; a troca e o estorno só usam lote não
      vencido.
    - Rodada 2, correção B: a conta dos lotes ficou quase linear (5000 lotes: ler caiu de 1,5 s para cerca de 40 ms),
      com teste de teto e teste de equivalência com 300 extratos.
    - O CI tinha ficado vermelho porque testes do Clube usavam a mesma loja do teste `loja-pagamento`. Agora cada
      arquivo de teste cria a sua loja.
  - **PR 393 (ajustes pós-385): JUNTADO (6cfe0a8).** A função `clube_pontos_algum_vencido` entrou no teste da migração
    0095. `saldoParaTrocar` usa uma cópia do SQL (`algumLoteVencido`), porque o `erp_loja` não tem EXECUTE na função;
    um teste compara a cópia com a função. **Pendente, para decidir depois:** dar EXECUTE ao `erp_loja` e tirar a cópia
    (é mudança de permissão; não foi feita).
  - **Clube, hipóteses:** H59 é decisão do coordenador (cancelar o pedido que deu as boas-vindas desfaz o presente, que
    volta a ficar disponível). H44 a H59 esperam o "ok" do responsável. Dossiê: `docs/juridico/clube-premios/` (P1 a P7).
    Partes futuras: 5 (mesa e alergia por item, H32 a H34), 6 (campanhas) e 7 (aba de membros dos sócios, H29 a H31).
  - **JUNTADOS também:** PR 389 (`erp pessoas-de-teste`: 12 pessoas "Teste <cargo>" / "teste.<cargo>", todos os cargos
    menos dono; a senha não se escreve em lugar nenhum), PR 391 (`erp backup ligar` aceita a resposta colada com espaço,
    \r ou https://), PR 392 (estrela dos favoritos só muda quando o servidor guarda) e PR 390 (cérebro). Falta o
    responsável rodar `erp pessoas-de-teste` no servidor e ligar o autenticador em teste.administrador,
    teste.socio.gerente e teste.programador (a senha é conhecida e a homologação está na internet).
  - **Backup contínuo LIGADO na homologação** (E22): Backblaze B2, bucket `emotion-erp-backup-2026`, US East; o kit
    ficou guardado pelo responsável (a chave nunca no chat). O 1º backup completo levou **22 min para 58 MB**: a
    investigar. H1 a H12 da decisão 0049 seguem esperando o "ok". Guardar dados fora do Brasil vai como pergunta no
    arquivo final do jurídico.
  - **Guia de testes** (HTML e PDF, 58 tarefas, grupos A a E) publicado como página privada "Guia de testes"
    (https://claude.ai/artifact/Dc7znbeD2mLtwGRpcFDPGw). Os scripts que geram o guia ficaram só na área temporária da
    sessão e **NÃO estão no repositório**: quem precisar refaz, ou traz para `scripts/` se o responsável pedir.
  - **Próximos passos:** "Fotos na loja" começou na branch `feat/loja-fotos` (item abaixo); depois a E29 Entregas;
    depois o Portão 3.
- **23/12, partes a e b.**
  - **PR 381 (Clube parte 3, pontos): JUNTADO na main (28b517c).** Migração **0094**. H36 a H43 APROVADAS ("todas OK",
    22/12); o texto do cancelamento (H40) foi aplicado na versão 2026-12-22b das regras dos pontos (a P2 do jurídico
    segue aberta).
  - Decisão reafirmada: na homologação, só CPFs de teste; o CPF real dos funcionários entra só depois do
    "Publique tudo".
  - **PR 382 (skill `publicar` sem a trava do Clube): JUNTADO na main** (d9be5ed, 22/12, auto-merge).
  - **Fotos na loja online (ideia 27):** em 23/12 o responsável viu no Android que o cardápio da loja não tem fotos dos
    produtos. Era de propósito (decisão 0051, H13, "sem fotos na parte 1"). Ele escolheu adiantar: "pode colocar as
    fotos".
    - **Começou em 23/12** na branch `feat/loja-fotos`; vem ANTES da E29 Entregas.
    - O que entra: mostrar no cardápio da loja a foto já cadastrada (decisão 0022, `produto_foto`), em tamanho pequeno
      e com o aviso "Imagem ilustrativa", como no site. Produto sem foto fica como hoje.
    - A mudança da H13 da 0051 será registrada nesse PR.
- **23/12, teste instável `loja-avisos.spec.ts:221` (Web Push, E28 parte 3):** falhou de novo no CI do PR 384. Causa achada: corrida do próprio teste (o `deliverPushMessage` responde antes de o service worker terminar o `push`; um `getNotifications` nessa janela faz o Chromium apagar o aviso recém-mostrado). Correção só no teste (espera o "Push event completed" do protocolo de depuração): **PR 386**, auto-merge ligado; antes 2 falhas em 20 voltas, depois 170 de 170. **Pendência para a E28:** a mesma corrida pode existir no sistema (dois avisos quase juntos, ou "Sair deste aparelho" no instante em que chega um aviso); não verificado num aparelho real.
- **22/12, TOTEM (vale sobre o item TOTENS abaixo):** H1 a H34 APROVADAS (decisão 0066); construção parada até o responsável dar a vez (T1). Protótipo navegável atualizado (página https://claude.ai/artifact/5ASc746dEoB83cS6DVFVMM; fonte em `cerebro/frentes/totens-prototipo/`): logo do descanso como adesivo, descanso por horário ("Manhã/Almoço/Tarde/Noite – Conheça nossos ..."), QR do app volta para "comer aqui ou levar", 11 ajustes do padrão alto, resumo do pedido sem recomendações, sacola sempre vai e talheres perguntados. Pesquisa de mercado em `cerebro/frentes/totens-pesquisa/` (relatório e perguntas para as adquirentes, que o responsável vai mandar). Detalhes no diário da frente `cerebro/frentes/totens.md`.
- **22/12, noite: Clube partes 1 e 2 na `main` (PR 365, bfb9d93). Parte 3 (pontos) pronta na branch
  `feat/s12-clube-p3`** (migração **0094**; a 0092 é do PR 377; **0093 não usar**: a 0094 já existe e ela rodaria fora de ordem; a próxima livre
  é a **0095**): extrato de pontos só
  de inserção, gravado e conferido pelo banco; pontos desligados até os sócios escolherem pontos por real e a validade
  (1 a 36 meses, nova na aba "Pontos e prêmios"); o pedido grava os pontos no "Pagar"; o ganho entra uma vez na confirmação
  do pagamento; cancelar tira o que o pedido deu e não venceu (saldo pode ficar negativo, H17 "A"); vencimento por lote
  (worker de hora em hora e ao abrir a conta); sair do Clube deixa os pontos parados; apagar a conta zera. Na loja: "Seus
  pontos" (saldo, extrato, regras) e os pontos no resumo do pedido. H36 a H43 esperam o "ok" (`para-voce-fazer.md`).
  Dossiê do jurídico: seção `docs/juridico/clube-pontos/` (P1 a P6).
- **22/12, noite (vale sobre os itens abaixo).**
  - **Juntados na main:** PR 372 (cérebro) e PR 374 (testes instáveis, `fix/testes-instaveis-2212`): apoio
    `naMesmaJanela` para testes de limite de janela fixa; `convenios.ts` calcula os resumos scrypt 3 de cada vez, com
    marca de parar se um falhar. O revisor deu APROVADO COM AJUSTES; ajustes em d1fdfee.
    - Pendência de causa raiz: `apps/site` `cms.teste.ts` deu 503 uma vez na suíte; está com o mesmo agente.
  - **PR 366 (Programador pode tudo, migração 0089): JUNTADO na main (c94f695).** A rodada 3 do revisor aprovou a
    segurança da quarentena H7 (não achou caminho para tomar conta privilegiada) e reprovou só pelo CI. Entraram os
    ajustes:
    - texto da tela de autorizações (`telas-faltantes.spec.ts:567`);
    - aviso ao trocar o código do tablet de sócio ou Programador (`estacao.ts:113`);
    - auditoria de 2 recusas: definir senha de pessoa desligada; senha nova curta ou igual à provisória.
  - **Alertas do Programador (0011, hipótese (b)):** o responsável respondeu "A, continua assim" (22/12). Ele recebe os
    alertas da operação e os que saem de uma ação (fiscal, site, orçamento); não recebe os da rotina da loja com lista
    escrita à mão (caixa, Pix, devolução online, tolerância, aviso da conta, limite de códigos).
  - **E28 COMPLETA na homologação.** A parte 3 (avisos no celular, Web Push) é o **PR 363, JUNTADO na main (36d493a)**,
    migração 0087. A falha do CI (`loja-avisos.spec.ts:221`) era o navegador "headless shell" do Chromium, que não tem
    notificações. Correção: `channel: "chromium"` nas configurações do Playwright. Falta o teste do responsável num
    Android de verdade (`para-voce-fazer.md`).
  - **PR 377 (`fix/programador-ve-tudo-caixa`, migração 0092): JUNTADO na main.** No caixa, o Programador vê tudo no
    fechamento às cegas, como os sócios (`CARGOS_QUE_VEEM_TUDO` e `caixa_ve_tudo`).
  - **PR 379 (934e3c3): JUNTADO na main.** Teste `sangria-cega-desempenho`: a falha era barulho da máquina do CI, não a
    consulta (EXPLAIN: 73 ms). O limite de 500 ms continua; agora o teste mede de novo até 3 vezes, com 2 s entre elas, e
    fica com o melhor resultado. Uma lentidão de verdade continua falhando. No mesmo PR: o teste `estoque-validade`
    falhava por acaso quando o final sorteado tinha "800".
  - **PR 378 (6bdb72c): JUNTADO na main.** Registra no log a falha das fotos do site. O registro usa `mensagemSegura`,
    sem endereço do servidor nem IP, e conta as linhas omitidas. Também impede que os testes do site esgotem o limite de
    conexões do `erp_site`.
  - **Clube, PR 365 (partes 1 e 2): JUNTADO na main (bfb9d93).** O PR 371 (parte 2) tinha entrado dentro da
    `feat/s12-clube` (3e034dd). O ensaio da homologação ficou verde: as 3 funções do Clube que a 0090 dá ao `erp_loja`
    entraram na lista do `ensaio-local.sh`. A trava "não publicar a parte 1 sem a parte 2" acabou: as duas entraram juntas.
  - **Em andamento agora: Clube parte 3 (pontos)**, migração 0094, branch `feat/s12-clube-p3`.
  - **Migrações:** **0093 não usar** (a 0094 já existe na `feat/s12-clube-p3`; a 0093 rodaria fora de ordem); a próxima
    livre é a **0095**.
  - **17h40 UTC:** o limite de 5 h de uso parou todos os agentes. Eles voltaram por SendMessage, e o PostgreSQL precisou
    de `service postgresql start`.
  - **Próxima ordem:** (1) Clube parte 3 (pontos); (2) E29 Entregas, com a ideia nº 23 (antes, pesquisar serviços de mapa
    e preços; nunca contratar); (3) Portão 3.
- **19/12, S12 Clube E-MOTION (autorizado: "Posso começar o S12 Clube? SIM!"):** decisão **0072** (desenho completo,
  6 partes, H1 a H27 esperando o "ok"; lista em `para-voce-fazer.md`). **Parte 1 pronta na branch `feat/s12-clube`**
  (migração **0090**; a 0089 foi avisada como de outra branch), **PR 365**: entrar no Clube pela conta da loja (CPF cifrado e
  resumido com a chave própria `ERP_CHAVE_CLUBE`, um por conta; nascimento 18+; CEP pela BrasilAPI ou simulador; alergias
  só com aceite próprio, "tirar" apaga; ofertas; sair apaga), regras do Clube em versões (cada salvar vale desde agora; o
  pedido grava a versão), desconto do app no "vale o maior" (só produtos), conferido pelo banco no "Pagar" (gatilho
  `loja_pedido_desconto_clube`) e trava `clube_regras` entre gestão e "Pagar". Próximas: parte 2 (só sócios mudam o
  Clube + agendar), 3 (pontos), 4 (prêmios e presentes), 5 (mesa, alergia na comanda, totem T3), 6 (campanhas).
  **PR 365** aberto; revisão rodada 1 APROVADO COM AJUSTES, 7 itens corrigidos na mesma branch. **TRAVA: não publicar a migração 0090 / parte 1 do Clube sem a parte 2 (só sócios e programador mudam o Clube)**
  (até lá cinco cargos têm `clube.gerenciar`, e isso já mexe em dinheiro; anotado na skill `publicar`). H27 nova: convênio
  pago pela empresa sempre vence o Clube.
  **22/12:** rodada 2 do revisor (APROVADO COM AJUSTES) corrigida: o `erp_app` sem nenhum acesso ao cadastro do Clube e às
  alergias (exclusão pela função `loja_conta_apagar_clube`), H27 com os três descontos e aviso ao membro, "Pagar" real com a
  categoria desativada no meio. A 365 só entra na main junto com a parte 2 (branch `feat/s12-clube-p2`: só sócios e
  programador mudam o Clube, agendar regra, horário no gatilho). **Respostas do responsável à 0072 (22/12):** H1-H12, H16,
  H18-H24, H26, H27 ok; H13-H15 os sócios definem (pontos desligados até lá); H17 pontos usados em pedido devolvido não
  voltam; H25 vira a parte 7 (aba de membros só para sócios); ideia nova de alergia "pedido para outra pessoa" na parte 5;
  H28-H34 novas esperam o "ok".
  **22/12: parte 2 pronta na branch `feat/s12-clube-p2`** (a partir da `feat/s12-clube`; migração **0091**; sem PR): só
  `dono`, `gerente_geral` e `programador` mudam o Clube (administrador e gerente só leem, 403 na API), agendar uma troca
  (5 min a 90 dias; uma por vez; cancelar com motivo), horário no gatilho do pedido, pontos começando em 0 (desligados).
  A 365 entra na main junto com a parte 2.
- **22/12, tarde.**
  - **Juntados na main:** PR 352 (sangria às cegas, migração 0085; o responsável escolheu "A" e os textos da 0069
    foram corrigidos), PR 368 (limite da base do CI de 15 para 25 min) e PR 367 (cérebro).
  - **PR 363 (E28 parte 3, avisos no celular, migração 0087):** 5 rodadas do revisor; H11 da 0071 aprovada em 22/12.
    Auto-merge ligado, CI rodando. Depois do merge, o responsável testa num Android de verdade.
  - **PR 366 (Programador pode tudo, migração 0089 `senha_provisoria_e_programador_libera`):**
    - a rodada 1 reprovou por dois motivos: um Programador novo contornava a quarentena, e havia corrida entre o login
      e o "Definir nova senha". Os dois foram corrigidos no commit eb787ef;
    - H7 da 0011 aprovada em 22/12: o Programador novo espera 24 h antes de mexer no Sócio investidor;
    - rodada 2 do revisor em andamento;
    - pendência para o PR seguinte: pôr `programador` em `CARGOS_QUE_VEEM_TUDO` e em `caixa_ve_tudo`, para ele ver tudo
      na sangria.
  - **Clube:**
    - PR 365 (parte 1, migração 0090): ajustes da rodada 2 no commit cc06c58;
    - PR 371 (parte 2, migração 0091), empilhado sobre o 365: só sócios e programador mudam o Clube; dá para agendar a
      troca de regras; o gatilho confere o horário; os pontos começam em 0;
    - os dois entram juntos na main;
    - revisão em andamento: rodada 3 da parte 1 e rodada 1 da parte 2;
    - respostas de 22/12: H17 "A" (saldo negativo). Relatório dos sócios: só consulta, com nome, endereço, telefone,
      compras, pontos e carrinhos guardados por 6 meses. Quem sai do Clube continua no relatório com a marca "saiu"
      (depende do jurídico, H35). Quem apaga a conta sai de tudo.
  - **Jurídico:** o responsável decidiu mandar um arquivo único no fim do sistema. O dossiê fica em `docs/juridico/`
    (PR 370): PDF do Clube com 20 páginas e 24 perguntas. A cada etapa com texto para o cliente ou dado pessoal novo,
    acrescentar uma seção.
  - **Três botões diferentes (combinado com o responsável):** "Sair"/"Sair de todos" só desconecta; "Sair do Clube"
    mantém a conta e deixa a pessoa no relatório com a marca "saiu"; "Apagar a minha conta" apaga tudo.
  - **Próxima ordem:** (1) fechar E28 (PR 363), PR 366 e Clube partes 1 e 2 (PRs 365 e 371); (2) o pequeno PR do
    programador na sangria; (3) E29 Entregas, com a ideia nº 23 (cronometrar e calcular rota; antes, pesquisar serviço
    de mapas e preço); (4) Portão 3.
- **22/12: dossiê do jurídico em `docs/juridico/`** (decisão do responsável: um arquivo só, enviado no fim do sistema). Começa pelo Clube (3 aceites, regulamento, dados, 24 perguntas; `node docs/juridico/clube/gerar.js`). Toda etapa com texto para o cliente ou dado pessoal novo acrescenta uma seção.
- **22/12 (vale sobre os itens abaixo): respostas do responsável.**
  - **Sangria H13b:** "A" (manter o limite N1, com a descrição correta). O PR 352 está corrigindo os textos.
  - **Programador no caixa:** "A", aceito.
  - **H11 da 0071:** "ok". O PR 363 está nos ajustes finais.
  - **Clube, decisão 0072:**
    - aprovadas H1 a H12, H16, H18 a H24, H26 e H27;
    - H13, H14 e H15 ficam manuais: os sócios definem e não há valor padrão;
    - H17: pontos usados num pedido devolvido não voltam;
    - H25 mudou: os sócios veem quem são os membros e um relatório completo de compras, pontos e carrinhos
      abandonados, numa aba própria. Vira a "parte 7" do Clube (ideia nº 24);
    - ideia da alergia: perguntar se o pedido é para o titular ou para outra pessoa. Vai para a parte 5 (ideia nº 25).
  - **CI:** limite da base de 15 para 25 min (PR 368). Causa: a suíte passou de 2.400 testes e o PR 367 foi cancelado
    com todos os testes verdes.
  - **Limite semanal de uso** atingido em 19/12 e liberado em 22/12. Os agentes retomaram.
- **19/12, noite (vale sobre os itens abaixo): PR 352 (sangria às cegas).** Commit 7e1c678, CI verde. Rodada 7 do
  revisor: APROVADO COM AJUSTES, só de texto.
  - O caso N1 da H13 é mais largo que "raro": vale sempre que, entre dois caixas com envelope, houver um caixa sem
    envelope já conferido. O gerente estima o envelope somando à mão as vendas em dinheiro.
  - Escolha devolvida ao responsável na página (pendência `hip-0069-h13b`). Opção A, recomendada: manter. Opção B:
    fechar o caminho, e os fechamentos seguintes ficam escondidos até a recontagem.
  - Depois da resposta: corrigir os textos da 0069 (linhas 154-157 e 343-345) e o comentário da 0085 (linhas 112-116);
    registrar junto da H10 o caso do caixa do meio com envelope recontado.
  - Pendência para um PR seguinte: pôr `programador` em `CARGOS_QUE_VEEM_TUDO` e em `caixa_ve_tudo`.
- **19/12, noite: PR 363 (E28 parte 3, avisos no celular).** Rodadas 3, 4 e 5 do revisor; a 5 deu APROVADO COM AJUSTES.
  - Chave recusada: só desliga um celular se houver prova, isto é, um aviso de outra inscrição do mesmo serviço de push
    que saiu com sucesso depois da 1ª recusa e nos últimos 30 minutos. Sem prova, não desliga nenhum e alerta sócios,
    gerente geral, administrador e programador, no máximo a cada 6 h.
  - A migração 0087 ganhou as colunas `resposta_em` e `servico`.
  - O agente está juntando a main (o PR estava em conflito) e fazendo os últimos ajustes baixos. Depois: CI e merge.
  - A H11 da 0071, com o texto final, está na página para o responsável.
- **19/12, noite: PR 365 (S12 Clube, parte 1; decisão 0072; migração 0090).** Rodada 1: APROVADO COM AJUSTES; os 7
  ajustes estão no commit 0d8bd28. Rodada 2 em andamento.
  - Trava: não publicar a parte 1 sem a parte 2 (só sócios e programador mudam o Clube).
  - H1 a H27 estão na página (H27: convênio pago pela empresa sempre vence o Clube).
- **19/12, noite: PR 366 (Programador pode tudo; migração 0089).** O programador tem as 7 ações (inclui Pago), fica
  fora da H2 (a H1 continua) e há o botão "Definir nova senha" com senha provisória e troca obrigatória. A regra no
  CLAUDE.md virou "só o caixa (ou o Programador) marca Pago". Rodada 1 do revisor em andamento.
  - Escolha devolvida ao responsável (pendência `programador-caixa-cego`): o fechamento às cegas do programador não é
    cego de verdade. A, recomendada: aceitar. B: esconder as telas enquanto ele tiver caixa aberto.
- **19/12, 10:39: disco cheio.** Outras sessões encheram o disco; o PostgreSQL caiu e voltou sozinho. Para liberar
  espaço, foram removidos os worktrees de PRs já juntados e limpo o cache do Docker.
  - Regra nova: não montar imagens Docker sem necessidade e apagar os builds no fim.
  - `recriarBancoDeTeste` agora repete no erro 53200 (out of shared memory), que aparece quando várias sessões recriam
    bancos ao mesmo tempo.
- **19/12, tarde (vale sobre os itens abaixo): respostas do responsável.**
  - **Sangria H13:** "aceitar o limite". O agente está revertendo, no PR 352, a regra da corrente para frente.
  - **Programador:** "programador pode fazer tudo". Inclui marcar Pago, operar caixa e cozinha, desligar, zerar o código
    do celular e definir nova senha de qualquer pessoa, até do Sócio investidor. Os sócios sempre recebem aviso. A única
    coisa que ele não faz é desligar o último Sócio investidor. Trabalho na branch `fix/programador-pode-tudo`. A regra
    do CLAUDE.md vai virar "só o caixa (ou o Programador) marca Pago".
  - **Chave de desconto de sócio:** fica como está.
  - **Decisão 0071, H8:** "Treino deve simular tudo". O treino passa a ter avisos no celular (commit 569f080 do PR 363).
- **19/12, tarde: PR 363 (E28 parte 3, avisos no celular).** Rodada 3 do revisor: APROVADO COM AJUSTES.
  - **Média:** a proteção "em massa" contra 401/403 falhava no uso normal. Vai virar uma janela de tempo: só encerra a
    inscrição se outra recebeu 2xx há pouco; senão, não encerra e alerta.
  - **Baixas:** teste com sleep fixo; eco entre linhas no `kit.sh`; falta o teste do limite da rota `/avisos/conferir`;
    textos da 0071.
  - O agente está corrigindo. A H11 da 0071 será reescrita e só depois vai para o responsável.
- **19/12, tarde: S12 Clube começou** na branch `feat/s12-clube` (decisão 0072): primeiro o plano com hipóteses, depois a parte 1.
- **19/12, tarde: ideia nova nº 23** (tudo cronometrado, inclusive a rota do motoboy): registrada em `ideias-do-cliente.md`
  como evolução da E29 Entregas e do RC-10. Antes da E29, pesquisar opções e preços de serviço de mapas.
- **Ordem a seguir (19/12, tarde):** (1) terminar a E28 (PR 363); (2) PR 352; (3) Programador pode tudo; (4) S12 Clube;
  (5) E29 Entregas, com a ideia 23; (6) Portão 3.
- **19/12 (vale sobre os itens abaixo):** JUNTADOS: PR 358 (E28 parte 2, aplicativo instalável, decisão 0070; convidado com botão "Usar o último endereço (bairro)", 30 dias) e PR 361 (teste "corrida do Sair": causa = limite de 10 códigos/min por IP com o mesmo IP em todos os testes; e a aba recarregava 2-3 vezes e às vezes caía, agora recarrega 1 vez). **E28 parte 3 (Web Push) em construção** (`feat/e28-avisos`, decisão 0071?, migração 0087?). **PR 357** (`fix/so-socio-da-socio`): cargo novo `programador` (migração 0086) com TODAS as ações menos 7 de quem executa (Pago, caixa, cozinha, cafeteria, Entregue, entregas) — pergunta aberta; só `dono` e `programador` dão cargo de sócio; travas H1-H4 + (em andamento) aviso a todos os sócios investidores e quarentena de 24 h para sócio investidor novo (o revisor provou a "conta fantoche"; fechar 100% é impossível com "programador pode tudo"). **PR 352** (sangria às cegas): 6 rodadas do revisor; rodada 6 corrigida (fc47aee): cadeia para frente não para em conferido. Custo: com caixa aberto, gerente não vê até 100 fechamentos anteriores do terminal. H13 na página: recomendação = aceitar o caso raro N1 como limite e voltar à regra da rodada 5. Se o responsável aceitar, reverter só a regra para frente. Perguntas abertas na página: H12 (aviso de falta aos sócios na hora), H13, trava do programador, programador marca Pago?, chave de desconto de sócio. Lição: agentes devem parar só os próprios servidores de teste (filtrar pela pasta), nunca `pkill -f next-server`.
- **18/12/2026: PR 358 (E28 parte 2), ajustes da revisão (APROVADO COM AJUSTES) feitos na `feat/e28-aplicativo`**, com a
  main (PR 359) juntada por merge. (1) "Pedir de novo" pelo link: no pedido da conta, a observação do item só volta para o
  cookie da conta dona (a regra do endereço do PR 359); sem sessão ou com outra conta, os itens voltam sem ela; convidado e
  rota da conta, com ela. (2) **H5 e H6 da 0070 respondidas** ("Ok, usar o botão"): o endereço do convidado não preenche
  sozinho (celular emprestado); o botão "Usar o último endereço (bairro Y)" mostra só o bairro, a rua aparece depois do
  toque; fica 30 dias (era 90). (3) H9 conferida: o pedido online só é cancelado inteiro, num registro à parte
  (`pedido_item_cancelamento`), sem `removido_em`; o item volta inteiro; teste novo. (4) `conferida_em` sem resposta do
  provedor: só anotado (`para-voce-fazer.md`, itens técnicos; 0070, Consequências). Sem migração. Não juntado.
- **18/12/2026: E28 PARTE 2 (aplicativo instalável da loja) PRONTA NA BRANCH `feat/e28-aplicativo`** (decisão **0070**, **sem
  migração**, papel `erp_loja` sem mudança; PR ainda não aberto). Manifesto completo (id, atalhos Cardápio e Meu pedido, os
  3 ícones da marca que já existiam, tela cheia `standalone`; no iPhone, as marcas de tela cheia). Sem internet: o aviso
  "Sem internet: o cardápio pode estar desatualizado; para pedir, conecte-se." e o "Pagar" travado (nenhuma chamada ao
  servidor), também quando a rede não responde (o service worker marca o cardápio guardado com `x-loja-do-aparelho`);
  a rede tem 3,5 s antes do guardado (abertura rápida); as outras páginas mostram `/sem-internet`; o logo da marca é
  guardado. Último endereço: a conta já guardava no servidor; o do convidado fica só no aparelho (sem nome e telefone),
  com a geração do PR 353, e sai com a conta. "Pedir de novo" em "Meu pedido" e em "Seus pedidos": o servidor confere os
  itens AGORA (`revisarPedidoOnline`): o de preço mudado entra com o preço de agora e aviso, o indisponível não entra;
  só leitura (RC-01); rotas `GET /api/loja/pedido/<segredo>/pedir-de-novo` (10/min por código) e
  `POST /api/loja/conta/pedir-de-novo`. O bloco "Pedir de novo" da conta virou "Último carrinho". **H1 a H12 da 0070
  esperam o "ok".** Falta a parte 3 (avisos por notificação).
  Testes: `loja-pedir-de-novo.teste.ts` (PostgreSQL real, papel `erp_loja`), `pedir-de-novo-api.teste.ts`,
  `service-worker.teste.ts` e a tela `loja-aplicativo.spec.ts` (celular claro e computador escuro, sem rede, rede que não
  responde, rede lenta). 17 mutações vermelhas (link sem validade, conta de outro, preço antigo, sem aviso de preço,
  indisponível entrando, sem limite por código, 404 diferente, conta sem limite próprio, service worker guardando a conta,
  "Pagar" saindo sem internet, endereço sem geração, "Sair" deixando o endereço, "Pedir de novo" sem geração, cardápio
  guardado sem marca, endereço da conta no aparelho, sem aviso de preço na tela, outras páginas sem a "Sem internet").
  Duas coisas achadas e corrigidas no caminho: (1) a volta da internet às vezes falha na primeira leitura (a loja agora
  tenta a cada 5 s com rede, antes 15 s); (2) **teste frágil antigo** `loja-pagamento.teste.ts` ("a conferência do worker
  encerra o vencido"): a conferência trata 20 Pix por volta, do mais antigo; Pix deixados abertos por outros arquivos
  empurravam o do teste para fora (falhou com a semente 70708). O teste agora usa uma volta grande, e os arquivos novos
  encerram no fim os Pix que deixaram abertos (`encerrarOsAbertos` em `testes/apoio.ts`).
- **18/12/2026: ENDEREÇO DO PEDIDO DA CONTA SÓ NA CONTA (PR 359, JUNTADO na main em 18/12, sem migração;
  decisão 0068, seção "Resposta do responsável sobre o histórico do navegador").** O responsável respondeu "ok": no pedido
  feito COM conta, o link mostra rua, número e complemento só para quem está logado na conta dona (o cookie, conferido no
  servidor); quem tem só o link (outro aparelho, outra conta, o mesmo celular depois do "Sair" pelo "Voltar" ou pelo
  histórico) vê o bairro. Pedido de convidado: o link continua com o endereço completo. Testes de domínio, API e tela;
  6 mutações vermelhas.
- **18/12/2026: E28 parte 1, PR 344: ajustes da revisão (APROVADO COM AJUSTES) e respostas do responsável feitos** (0068
  aceita): o "Pagar" repetido com link vencido dá 409 e a loja troca a chave (M1; antes 500 e carrinho preso); sair da conta
  tira os links dela do aparelho (M2); testes do prazo a mais e da releitura da fila (M3); spec cria a configuração (B1);
  para de perguntar depois de "Saiu para entrega" e 60 s com dinheiro a devolver (B2); `incerto` conta como pendente (B4);
  H3 mudou: a entrega mostra rua, número, complemento e bairro (telefone nunca). Não juntado.
- **17/12/2026: E28 PARTE 1 (acompanhamento do pedido online) PRONTA NA BRANCH `feat/e28-acompanhamento`** (decisão **0068**,
  **sem migração**). O link da E27 (`/pedido/<segredo>`, só o resumo no banco) passa a mostrar,
  depois de pago: etapa (calculada do que já existe: toques do tablet, Peguei/Entregue da retirada, fim do pedido), cada item,
  pedidos à frente e previsão (estimativa da cozinha + prazo a mais + bairro; horário arredondado de 5 em 5 min no relógio);
  atualiza sozinho por leitura a cada 5 s (H2: sem SSE), para com a aba escondida e quando termina. Mínimo na página (primeiro
  nome, bairro, itens, valores deste pedido). Link vale 24 h depois do fim, 7 dias no máximo, até a devolução + 24 h, e cai na
  hora com a conta apagada (LGPD). Limite por código (60/min) além do IP. "Meu pedido" (links deste aparelho) e "Seus pedidos"
  na conta ("Acompanhar" pede link novo, só da própria conta). Papel `erp_loja`: só a coluna `loja_estorno.estornado_em` a mais.
  Entrega: o Entregue da casa vira "Saiu para entrega" até a E29 (H4). **H1 a H10 da 0068 esperam o "ok".** Partes 2 (PWA) e 3
  (notificações) depois.
- **17/12/2026: PR 321 (permissões, 0064) com a main juntada (PR 320 matrícula/CPF e PR 341 ensaios).** Único conflito:
  as importações de `usuarios.ts` (ficaram as duas). Tirar cargo e desligar seguem `naOrdemDosTablets` (321); cadastro,
  readmissão, regra de alcance e "nada por `db` dentro da transação" seguem o 320. A readmissão trava só a pessoa e não
  mexe em presença: não precisa da ordem estação → pessoa (explicado no item e da 0064; teste novo em
  `matricula-funcionario.teste.ts`). Achado à parte: `pix-concorrencia.teste.ts` falhou uma vez (semente 8642) por prazo
  de 100 ms numa gravação de verdade do simulador; prazo do teste passou para 2 s (só o teste).
- **17/12/2026, CONTADOR SEM DESCONTO (branch `fix/contador-sem-desconto`, PR 343, migração 0084; H11 da 0063 respondida pelo responsável: "o contador externo não tem desconto; é terceirizado"):** quem tem o cargo de contador nunca tem desconto de funcionário, MESMO COM OUTRO CARGO, no caixa e na loja, mesmo com a chave "sim" gravada (regra em `funcionario_tem_desconto`); ninguém liga a chave dele (domínio e gatilho: "O contador externo não tem desconto de funcionário."); a chave gravada só volta a valer se o cargo de contador sair; na volta como contador a chave gravada não muda e a regra anula; na tela, "não" desabilitado com a explicação, e o aviso "contador com sim" da volta saiu. **Revisão do PR 343 (17/12), ajustes feitos na mesma branch:** (MÉDIO) a exceção "contador com outro cargo segue a chave" saiu (dava para abusar com cargo temporário, sondas S3 e S4); (BAIXO) dar e tirar cargo, desligar e trazer de volta travam a chave do desconto ANTES da pessoa (ordem de toda a pessoa: estação, chave, pessoa; decisão 0062, item 4): esperam o "Pagar" e o caixa que já conferiram, sem impasse com o caixa, a mudança da chave e a ligação pelo código (a ordem pessoa → chave daria impasse com os três). Testes de corrida em duas e três conexões e 7 mutações conferidas. Esperando nova rodada do revisor.
- **MATRÍCULA E CPF DO FUNCIONÁRIO (16/12/2026; ideia 18 aprovada em 15/12; branch `feat/matricula-funcionario`, PR 320; revisão BLOQUEADO corrigida em 16/12; 2ª rodada BLOQUEADO (a gestão travava com CPF recusado: auditoria gravada por outra conexão dentro da transação) corrigida em 16/12; 3ª rodada APROVADO COM AJUSTES (nada alto nem médio), ajustes feitos e main com a 0080 juntada em 16/12: PRONTO para juntar na main; migração 0081, decisão 0063):** matrícula dada pelo banco em sequência (0001; os de antes na ordem de cadastro; imutável; o autor técnico da loja fica sem), entrar pela matrícula OU pelo usuário (só números = matrícula; a senha, o limite de 5 erros POR PESSOA e o segundo fator valem pelos dois caminhos), matrícula no alto da tela, Minha conta, Funcionários (coluna e busca) e Auditoria. CPF em `usuario_cpf` (só inserção): resumo HMAC com chave tirada de `ERP_CHAVE_SEGREDOS` + cifrado AES-GCM; obrigatório no cadastro novo; os de antes ficam "CPF pendente" (selo e aviso); mascarado (***.456.789-**), inteiro só no "Mostrar CPF" (registrado); só quem cadastra e ALCANÇA a pessoa (todos os cargos dela e todos da sua unidade; a lista mascara pela mesma regra) vê/informa (rotas `POST /api/usuarios/[id]/cpf/ver` e `POST /api/usuarios/[id]/cpf`); sem alcance, CPF repetido dá resposta genérica (sem nome) e a auditoria não guarda o alvo. Revisão do PR 320: o autor técnico da loja não vira pessoa (domínio e banco); login só de números renomeado para `antigo.N` na 0081 (registrado) e recusado pelo banco; treino com a chave na semente; worker sem o CPF. CPF de pessoa desligada no cadastro: aviso "já trabalhou aqui" e "Trazer de volta" (a MESMA linha volta, mesma matrícula). `erp_loja` não lê matrícula, CPF nem a sequência. 2ª rodada: a recusa do CPF é registrada depois do desfazer da transação, com motivo único `sem_alcance`; sugestão de `lock_timeout` no `erp_app` registrada na 0063 (precisa de decisão própria); pendência de antes: `definirCodigo` sem a regra de alcance. Hipóteses H1-H10 **aprovadas pelo responsável em 16/12/2026** (inclusive H4 revista e busca pela matrícula exata). 3ª rodada: main com o PR 328 (chave "Desconto de funcionário", 0080/0062) e depois o PR 333 (atualizador, 0067) juntada sem rebase; as duas funcionalidades inteiras (cadastro e volta devolvem matrícula, CPF mascarado e a chave; tela com as colunas Matrícula e Desconto e, na gaveta, matrícula, CPF e chave; permissões e ensaio com as duas; testes da 0062 passam a informar CPF); migrações conferidas em banco novo (0080, 0081, 0082: ida, volta, ida) e no caso da homologação (a 0081 chegando depois da 0080 e da 0082, sem mexer na chave); testes de auditoria filtram pelo id de antes da ação; `cpfFicticio()` sem semente vem do relógio em milissegundos e não repete na rodada. **Revisão da junção com a 0080 (16/12): APROVADO COM AJUSTES; ajustes feitos:** a chave do desconto na volta (quem volta mantém a chave; sem linha ganha o padrão do cargo; quem tinha "sim" e volta como contador continua "sim") com teste dos 4 casos contra o PostgreSQL real e 9 mutações vermelhas; a tela mostra "Desconto de funcionário: sim/não" na confirmação e no sucesso da volta (com aviso no caso do contador); regra registrada como **H11 da 0063, esperando o "ok" do responsável**; 0062 (caminho A5) atualizada: a volta existe e o risco fica só com o direito TEMP; `cpfFicticio()` com todos os dígitos iguais pula para 909999999 (fora do relógio e da semente). Main com o PR 337 juntada.
- **PENDÊNCIA PARA PR PRÓPRIO (anotada em 16/12/2026, revisão do PR 320; NÃO corrigida lá):** ainda há auditoria de recusa gravada por `db` (outra conexão) DENTRO de transação aberta em `packages/dominio/src/caixa-autorizacao.ts:282`, `packages/dominio/src/caixa-fechamento.ts:262`, `:408`, `:412` e `:427`, e `packages/dominio/src/pedidos.ts:852` (linhas da main de 16/12). Cada recusa prende duas conexões (a da transação e a da auditoria); muitas recusas ao mesmo tempo podem esgotar o pool e parar caixa e login, e se a transação travou a linha de quem age a auditoria espera para sempre (foi o ALTO da 2ª rodada do PR 320). Conserto: o mesmo da 0063, 2ª rodada (lançar um aviso dentro da transação, desfazer e só depois registrar a recusa por `db`), com teste de limite de tempo e de pool pequeno. Um PR só para isso (regra de concorrência: passa pelo revisor).
- **DESCONTO DE FUNCIONÁRIO ESCOLHIDO A DEDO (16/12/2026; ideia 19; branch `feat/desconto-funcionario-escolhido`, migração 0080, decisão 0062; **PR 328**, em revisão):** a chave "Desconto de funcionário: sim / não" no cadastro decide nos DOIS canais (regra única no banco, `funcionario_tem_desconto`: ativo + cargo vigente + não é o técnico da loja + chave "sim"); as listas por cargo saíram (`cargosComDescontoPelaLoja` e o bloqueio dos sócios no desconto do caixa). Muda a chave: `funcionarios.desconto` = sócio investidor, administrador e sócio gerente (H1: "gerente geral" lido como o código `gerente_geral`); ninguém muda a própria. Histórico em `funcionario_desconto_chave_mudanca` (gravado pelo banco) + auditoria. Valor inicial: "sim" para ativos com cargo, menos quem só é contador; padrão de quem entra depois: o mesmo, ao receber o primeiro cargo. Desligar vale na hora: caixa recusa; loja ignora o vínculo (não encerra; ligar de novo devolve sem código), não gera código, código antigo dá "sem_desconto", e o gatilho do `loja_pedido` recusa desconto de funcionário de quem está com "não". Corrida: `loja_funcionario_da_conta` trava a chave (FOR SHARE) no "Pagar": o pedido em andamento usa o valor da conferência e o desligar espera. Sócios no caixa: senha + código do autenticador (`conferirCodigoDoAutenticador`). Tela: coluna/selo "Desconto" e interruptor na gaveta (aba Dados). Obra paralela: matrícula (0081/0063) mexe no mesmo cadastro; quem entrar depois junta a main. Hipóteses H1-H6 APROVADAS pelo responsável em 16/12/2026 ("Ok para tudo!"; H1 confirmada: só sócio investidor, administrador e sócio gerente; o Gerente não sócio só vê). **Revisor: APROVADO COM AJUSTES (16/12); os 7 achados corrigidos na mesma branch:** gatilho `pedido_desconto_confere_loja` (a loja só grava ali o convênio do próprio pedido online); o banco confere o autor da gerência (outra pessoa, ativa, sócio/adm/sócio gerente da unidade); histórico só pelo gatilho (SECURITY DEFINER; INSERT/UPDATE tirados de `erp_app`/`erp_worker` no `PERMISSOES_DAS_TABELAS`); origem "cadastro" só pelo gatilho do primeiro cargo; "O total mudou" no "Pagar" quando o banco recusa o desconto; testes de corrida no caixa, auditoria filtrada pelo alvo, volta recusada com "sem_desconto". H2 revista: quem estava sem cargo na migração fica sem linha ("não") e segue o padrão de quem entra novo se ganhar cargo. 16 mutações conferidas. Achados no caminho (testes que dependiam do relógio, corrigidos na mesma branch, cada um reproduzido antes): `mesa-api` (limite por minuto fixo: as 21 chamadas atravessavam a virada do minuto) e `operacao` (outbox atrasada: numa suíte de mais de 10 min os tickets de outros arquivos, sem worker, passavam de 10 min). Ensaio da homologação: o `ensaio-local.sh` usa nome de projeto (`erp-ensaio`) e imagem (`erp-app:eeee…`) fixos; duas sessões rodando juntas no mesmo Docker se atropelam (aconteceu em 16/12 com a obra da matrícula). Rodado com uma cópia temporária de nomes próprios: tudo certo. Vale tornar os nomes únicos por execução (não feito aqui). **2ª rodada do revisor (16/12): APROVADO COM AJUSTES, 3 achados corrigidos na mesma branch:** (MÉDIA) a loja repetia a linha do convênio num pedido pago e enviado (limite 0, dia de 2000) e zerava o uso do mês da pessoa: agora, para o `erp_loja`, uma linha só por pedido, antes do Pago/cobrança/envio/fim, versão atual, dia de hoje, valor refeito pelos itens, pedido travado e só READ COMMITTED; (BAIXA) 0062 duplicada: main juntada (totens = 0066); (BAIXA) a origem "cadastro" dependia só de `pg_trigger_depth()` (contornável com gatilho temporário): agora exige o dono da função do primeiro cargo e um cargo vigente. 10 mutações conferidas. **3ª rodada do revisor (16/12): APROVADO COM AJUSTES, ajustes feitos na mesma branch:** main juntada (0082 nas listas de funções da loja do `ensaio-local.sh`); (A3, baixa) a folga da meia-noite só vale se a transação começou há menos de 5 minutos (testes da virada com fuso feito na hora, sem esperar a meia-noite; 3 mutações conferidas); (A4) registrado na 0062 o risco aceito: no convênio em que a pessoa paga, o preço do item gravado pela loja ninguém confere (0060 item 5; o desconto baixa junto; a fatura é conferida pela 0078); (A5) registrado o caminho estreito da pessoa desligada na migração e reativada (exige TEMP, que a implantação não dá, e reativação, que o sistema não tem). Falta juntar (PR 328).
- **TOTENS DE AUTOATENDIMENTO (16/12/2026; ideia nº 20, decisão 0066 PROPOSTA, frente `cerebro/frentes/totens.md`):** auditoria só de leitura entregue (15/12); "Pode registrar" (16/12). Proposta: totem = novo ponto de venda do canal `loja` (mesmo preço e horário), app `apps/totem` só de tela, aparelho pareado e revogável, motor de "pagar antes do preparo" da loja online generalizado (`ponto_de_venda` em `loja_pedido`), porta nova de cartão presencial, senha diária, Configurações → Totens; sem venda offline e sem liberação sem saldo. Aguarda o "ok" às H1 a H10, o dono (maquininha integrada) e o contador (nota no totem). Fora do roteiro E01 a E36: fases T0 a T8 na frente. Nenhum código. **H1 a H10 APROVADAS (16/12); H11 a H16 APROVADAS (18/12); resgate de prêmio pelo preço do dia confirmado (18/12); franqueadora sem resposta por agora (o totem começa só com produtos da E-MOTION).** **T1 adiada pelo responsável ("Ainda não", 18/12): esperar ele dar a vez.** **Ideia 26 sobremesa agora ou depois: H17 a H23 APROVADAS (22/12).** **Protótipo visual (22/12):** `cerebro/frentes/totens-prototipo/prototipo.html`, 15 telas navegáveis; aguarda os ajustes do responsável. **Clube (17/12):** só os sócios mudam percentual, pontos e prêmios, e cada troca vale daqui para frente (adendo da 0024; nada construído). **Ideia nº 22:** totem na sorveteria com a balança, travado pela franquia (RC-11); analisado na 0066. **Ideia nº 21 (16/12):** totem ligado à conta do app (QR na tela do totem, confirmação no celular, carrinho único, descontos e pontos da conta valem; convênio fora): possível; adendo na 0066 com H11 a H16; H4 e H5 revistas; depende do Clube (pontos não existem), do envio real do e-mail e da E28.
- **ACHADOS FORA DO ASSUNTO (16/12/2026), tratar em sessão própria:** (1) a homologação não recebe versão nova desde o PR 302 (no ar 93bf440); as implantações de f3afd98, 4befb06 e 2525b40 falharam ("não mostrou a versão em 30 minutos"; ver `erp registros` no servidor). (2) Teste instável `loja-codigo-funcionario.teste.ts` (`role "erp_app" does not exist`): corrigido por outra sessão no PR 325. (3) Teste instável `fiscal.teste.ts` (16/12, obra da matrícula): falhou 1 vez na suíte inteira (semente 4242: "enviando" em vez de "autorizada" e 0 rejeitadas), com a máquina carregada por outra obra; repetido com a mesma semente, passou, e sozinho passou 6 de 6 (3 com a CPU ocupada). Causa provável, não provada: o teste dá só 300 ms (`RAPIDO.limiteMs`) para o emissor simulado responder. Tratar em PR próprio.
- **CÓDIGO DE USO ÚNICO NA LOJA (15/12/2026; PR 316, branch `feat/loja-codigo-uso-unico`, migração 0079, decisão 0061):** cumpre a condição da 0059 antes do "Publique tudo". O funcionário gera na gestão (`/minha-conta/loja-online`, ação `loja_online.ligar_minha_conta`, todos os cargos) um código de 10 caracteres em 2 grupos de 5 (ABCDE-FGHJK; sem 0/O/1/I/L), 10 minutos, uso único, guardado só como SHA-256 com sal; digita na conta da loja. Revisor bloqueou a 1ª versão (884488f): corrigido (só READ COMMITTED, teto das linhas bloqueadas, exclusão a pedido por função que confere a conta apagada, sem DELETE nos vínculos para loja e aplicativo, trava por conta e funcionário, 10 caracteres, alerta do limite total no sino, worker numa transação, `log_parameter_max_length=0` na loja); o CI achou falta de EXECUTE do `erp_app` (corrigido na constante comum das permissões). Falta a 2ª rodada do revisor. A loja usa duas funções estreitas em transações separadas (`loja_codigo_tentar` registra sem dizer o resultado; `loja_codigo_usar` responde sim/não), porque uma função só seria contornável com ROLLBACK; limite no banco 5 erros/15 min por conta e 50 no total. `loja_funcionario_para_ligar` apagada; a loja não lê os códigos nem grava vínculo direto. **H15 revista pelo responsável (15/12): todos os funcionários têm o desconto pela loja**; no caixa nada mudou (lá só sócios e administrador ficam fora, por causa do segundo fator; pergunta H9 da 0061). Hipóteses H1-H9 da 0061 aguardam o "ok". Obras em paralelo: o `scratchpad` é o mesmo para todas (use uma subpasta própria para logs); a senha local do `erp_loja` precisa ser a mesma em todas as worktrees (o papel é do PostgreSQL inteiro).
- **CARGOS DOS SÓCIOS APLICADOS (PR 236, migração 0054, decisão 0041, 06/12/2026; revisor aprovou em 2 rodadas):** `dono` aparece como **Sócio investidor** (Marssal, Fabiana) e `gerente_geral` como **Sócio gerente** (Anderson, Daniela, Gilson); os dois veem tudo, inclusive o financeiro. O sócio gerente tem segundo fator obrigatório e dá todos os cargos menos sócio investidor. Cargo novo `gerente` (não sócio) = o antigo gerente geral, sem financeiro, em todas as listas de quem libera e recebe avisos; login de teste `gerente`. Quem tem segundo fator não autoriza só com senha no aparelho de outro (aprova pelo celular; `estorno_quitacao` entrou na aprovação pelo celular); na própria sessão confirmada libera venda sem saldo com a senha. Sócios seguem sem desconto e conta de funcionário. Fica para depois: cada sócio esconder do menu o que não usa (vai com o novo layout).
- **E21 COMPLETA (09/12/2026), 4 partes, cada uma aprovada pelo revisor.** (1) **Financeiro básico** (PR 283, migração 0062, decisão 0044): fechamento conferido entra no financeiro sem digitação (idempotente), Faturamento, Contas dos funcionários, aviso de conta acima de R$ 200. Decisões do responsável (08/12): a conta do funcionário é dado do financeiro e o `gerente` (não sócio) não vê nada dela; só os sócios definem o limite do aviso (`funcionarios.aviso_conta`). (2) **Potes de sorvete** (PR 282, migração 0061, decisão 0045, `/estoque/sorvete`); decisão do responsável: a contagem dos potes MOSTRA o esperado. (3) **Lançamento do dia da sorveteria** (PR 286, migração 0063, decisão 0046, `/estoque/sorvete/dia`, permissão `sorveteria.lancar`): fonte única para os números da franquia (hoje à mão), versões com motivo, financeiro só pela diferença, fora dos números da casa; supervisor e gerente lançam mas não veem valores nem o motivo de outros (revisor barrou um oráculo por tentativa; corrigido). Hipóteses H1-H9 aprovadas ("ok", 09/12). (4) **Convênio de almoço S9** (PR 285, migração 0064, decisão 0047, `/convenios` e `/financeiro/faturas`, permissão `convenios.gerenciar`): decisão do responsável: TODA regra é escolhida no acordo de cada empresa (desconto %/fixo, categorias/dias/horários, identificação, quem paga, limite, canais). O caixa marca os itens da pessoa; fatura mensal da empresa como conta a receber; CPF/código só como resumo scrypt; gerente não-sócio não vê empresa nem pessoa. Revisor barrou em 2 rodadas (empresa pagando a mesa inteira, nome no fechamento do gerente, resumo de CPF quebrável, cancelar item depois da fatura); aprovou a 3ª. Hipóteses H1-H11 aprovadas ("ok", 09/12). Pendências: crédito de mês negativo, delivery (E26), nota fiscal (E20). Achados no caminho: filtro "até HH:MM" da busca de pedidos não pegava o último minuto (corrigido); teste da gaveta de escolher dependia do relógio (falhava à noite; corrigido); testes do site no `pnpm teste` agora respeitam `ERP_SENHA_SITE`. Pergunta aberta: o gerente pode ver quem comprou com desconto de funcionário? (mantido: nenhuma tela mostra). **E20 parte 1 NÚCLEO FISCAL JUNTADO (PR 290, migração 0065, decisão 0048; revisor aprovou na 4ª rodada após barrar nota com valores velhos, duas notas para o mesmo pedido e nota presa sem saída):** porta EmissorFiscal + simulador (nunca em produção), nota nasce no Pago pela outbox, descarte/cancelamento/"Emitir de novo", "Descartar (conferido no portal)" só sócios/adm, numeração sem buraco, gerente não-sócio não vê conta do funcionário nem convênio. Parte 2 (emissor real) espera dono e contador. **E22 SEGURANÇA E RECUPERAÇÃO JUNTADA (PRs 291 e 292, migração 0066, decisão 0049; revisor aprovou na 3ª rodada):** pgBackRest 2.60.1 criptografado (completo semanal, diferencial diário, WAL contínuo, PITR), restauração com trava `restauracao-pendente` e `erp backup proteger`, vigia por timer com alertas a sócios/adm, `/api/saude` pública só ok+versão; ensaio: RPO ~50 s, RTO 15 a 30 s. NADA ligado: o backup só liga com `backup.env` no servidor, depois da escolha do destino pelo responsável (opções A S3 ensaiada, B SFTP, C GCS/Azure) e das hipóteses H1-H12. **E24 TREINAMENTO JUNTADO (PR 294, migração 0067, decisão 0050; revisor aprovou na 2ª rodada após barrar ensaio instável por SIGPIPE e o zerar que podia apagar o registro):** ambiente de treino separado (banco `erp_treino`, travas contra banco real e produção, Pix e nota só no simulador), faixa "AMBIENTE DE TREINO", 10 roteiros/43 tarefas em `docs/treinamento/`, tela Meu treino (`/treino`), `erp treino ligar|zerar|atualizar|desligar|situacao`, entrada com basic_auth sorteado (treino.env). NADA ligado no servidor: espera autorização do responsável e o "ok" às hipóteses H1-H15. Correção do batimento herdado na restauração juntada (PR 292). **ROTEIRO ALTERADO (09/12, "ok" do responsável): E26 loja online passa na frente de E25.4-E25.7; o responsável mandou "fazer tudo da E26, E27 e terminar a E25".** **E26 parte 1 JUNTADA (PR 296, migração 0068, decisão 0051; revisor aprovou na 2ª rodada após barrar oráculo do estoque exato e nomes de produtos desativados):** `/cardapio` e `/pedir` na loja, revisão calculada no servidor (sem gravar), bairros com taxa, pausa, limites, "Pagar" desligado; `delivery.configurar`. Pendências para a E27 na 0051 (conferência exata de estoque/adicionais na transação, papel de banco restrito, `pedir` sem cache). **E26 parte 2 EM CONSTRUÇÃO** (`feat/e26-loja-parte2`, migração 0070: cliente leve/conta sem senha com porta+simulador de código, desconto de funcionário no delivery, convênio, PWA). **E25.4 CMS do site JUNTADA (PR 298, migração 0069, decisão 0052; `site.editar`/`site.publicar`; Gestão → Conteúdo do site; prévia por link de 30 min; selo provisório barra publicação em produção).** **E25.5 CMS completo EM AJUSTES** (`feat/e25-5-cms`, migração 0071, decisão 0054, permissão `almoco.escolher`: Quem somos, Cardápio no site, Agenda, Avisos, Almoço da semana, lembrete do Google; revisor aprovou com ajustes: escondido por id do produto, fuso único). **E26 parte 2 na 2ª revisão** (`feat/e26-loja-parte2`, migração 0070, decisão 0053; vínculo de convênio pelo delivery nasce PENDENTE e é aprovado em Convênios → Pedidos de vínculo; envio real do código por e-mail pendente de serviço). Pausas por limite de uso: o responsável pede para reduzir e retomar em horário marcado (send_later). Depois: E25.5 a 25.7 e a E27 (pagamento com porta+simulador; cartão sem provedor escolhido; Pix real espera o Itaú). **Página de andamento para o responsável (09/12): https://claude.ai/artifact/2atKSfMy6MTEsgudLaDde1** — barras por trabalho, linha do tempo, roteiro E01-E36, "Esperando você" (ele marca feito/responde), terceiros, homologação, caixa de pedidos e ideias (coleção `ideias`, ler e fazer triagem), faixa ao vivo (get_session pelo conector Claude Code Remote); cores e logo do ERP, tema claro por padrão. ATUALIZAR a cada mudança de etapa com ArtifactData (coleções obras, pendencias, terceiros, etapas, homologacao, resumo, ideias). O aviso automático de comentários não registrou: ler a página ao atualizar. As obras pararam uma vez por reinício do container e outra pelo limite de 5 h da conta e foram retomadas. E19 parte 1 Pix JUNTADA (PR 281); parte 2 (Itaú) espera o acesso do banco. CI: obras em paralelo devem exportar as senhas fictícias `ERP_SENHA_SITE`/`ERP_SENHA_SITE_ORCAMENTO`.
- **18/12, 21h (vale sobre os itens abaixo):** JUNTADOS: PR 350 (fiscal: caixa e supervisor emitem; só gerência cancela e emite de novo nota cancelada, H12 ok) e PR 353 (celular compartilhado: geração do aparelho, limpeza ao sair, abas e "Voltar"). Respostas: 0069 H10 aceita como limite (soma à mão por notas/histórico); H11 = SÓ SÓCIO DÁ CARGO DE SÓCIO (obra `fix/so-socio-da-socio`); 0068 histórico do navegador = em pedido com conta, endereço completo só dentro da conta, pelo link só o bairro (obra `fix/e28-endereco-so-na-conta`, depois da parte 2). PR 352 (sangria às cegas): rodada 3 do revisor reprovou (Resumo do dia mostrava dinheiro de caixa ABERTO); correção estrutural = caixa aberto é cego para não sócio, treino com terminal próprio, conferência espera o caixa deixar de estar cego; em andamento. E28 parte 2 (`feat/e28-aplicativo`, PWA) quase pronta (suíte 2335 em 2 sementes). Limite de 5 h bateu de novo às ~06h UTC.
- **18/12, noite (vale sobre os itens abaixo):** Respostas: 0069 H8 ok; **sócios (dono e gerente_geral) veem tudo sobre dinheiro e podem recontar**; administrador às cegas (H9); 0048 H12 ok. PR 350 (fiscal: caixa e supervisor emitem) com 2 rodadas do revisor, auto-merge ligado. PR 352 (sangria às cegas) em correção (dedução por fundo e troco, sócios veem tudo). PR 353 (celular compartilhado): rodada 1 reprovou (outras abas e "Voltar"); rodada 2 aprovou com ajustes baixos (corrida do Sair, geração dentro do carrinho), em andamento. Pergunta na página: no histórico do navegador, o "Voltar" mostra o pedido de quem saiu; recomendação = em pedido com conta, endereço completo só dentro da conta. Responsável pediu "faça todas as partes do E28": parte 2 (PWA) começa quando o PR 353 entrar; depois a parte 3 (Web Push).
- **18/12, mais tarde (vale sobre os itens abaixo):** JUNTADOS: PR 344 (E28 parte 1, acompanhamento do pedido, decisão 0068 aceita; 3 rodadas do revisor; H3 endereço completo na entrega) e PR 348 (contador sem o menu da loja). **Abertos:** PR 353 `fix/e28-aparelho-compartilhado` (4 itens baixos da rodada 3: `logado` no Pagar; Sair/Sair de todos/Apagar a conta/sessão terminada limpam carrinho inteiro e links da conta; marca "uma conta esteve aqui" protege o convidado) com o revisor; PR 350 `fix/fiscal-caixa-emite` (0048 H2: `fiscal.operar` virou `fiscal.emitir` para gerência, supervisor e caixa, e `fiscal.cancelar` para a gerência; caixa e supervisor veem só as notas de hoje sem valores), revisor APROVADO COM AJUSTES (MÉDIO: caixa podia emitir de novo nota cancelada pela gerência; agora exige `fiscal.cancelar`, H12 para o responsável; fuso da unidade; meia-noite; teste do corte de hoje), ajustes em andamento; PR 352 `fix/sangria-cega` (decisão 0069, migração 0085; responsável aprovou H1 a H7 com "ok para tudo"), revisor REPROVOU: o valor era deduzível por fundo, troco e dinheiro recebido (provado no banco); correção = esconder também os números de dinheiro do caixa até todos os envelopes recontados (H8 na página, aguardando o "ok"), mais teste de corrida da última recontagem, supervisor "Ver o valor" gravado, volta e ida da 0085, `search_path` nos gatilhos. Limite de 5 h bateu às ~01h UTC de 18/12; agentes retomados com SendMessage. Próximo pela ordem: E28 parte 2 (PWA), parte 3 (Web Push), S12 Clube, E29, Portão 3.
- **18/12 (vale sobre os itens abaixo):** PR 343 (contador sem desconto, 0084) e PR 345 (cérebro) JUNTADOS. Respostas do responsável na página: 0068 H3 MUDA (o link mostra o endereço de entrega completo; telefone e funcionário fora), H7 já atendida (devolução automática na hora), as outras ok; 0062 H7 = tirar o menu da loja do contador (PR 348, sem migração; revisor reprovou por teste antigo não atualizado, corrigido em 3a53af1, suíte 2294/2294, auto-merge ligado); sangria = ESCONDER o valor até a recontagem em relatório, auditoria e Autorizações (obra `fix/sangria-cega`, decisão nova 0069 ou próxima); E20 (0048): 1, 3 e 4 ok; 2 MUDA: caixa e supervisor emitem, reenviam e reimprimem a nota; cancelar continua com a gerência (obra `fix/fiscal-caixa-emite`). Domínio: perguntou se dá para pegar com o servidor da Hostinger; resposta na página (só se o .com.br aparecer na tela de pagamento, em nome da empresa; senão Registro.br). Mensagem da nota fiscal reescrita em linguagem simples na página. PR 344 (E28 parte 1): revisor APROVADO COM AJUSTES (M1 Pagar repetido com link vencido dá 500; M2 sair da conta não apaga links guardados; M3 dois pontos sem teste; B1 spec depende de outro; B2 consulta sem fim na entrega; B4 incerto), ajustes + H3 em andamento. Lição: agente que rodou só os arquivos afetados deixou passar um teste quebrado; sempre rodar a suíte inteira antes do PR.
- **17/12 (vale sobre os itens abaixo):** página de andamento corrigida (E24 e E25 feitas, E25 7 de 7 na homologação; falta domínio, texto da história e "Publique tudo"). **PR 343** (`fix/contador-sem-desconto`, migração 0084, decisão 0062 item 9): regra ESTRITA, quem tem qualquer cargo vigente de contador nunca tem desconto (função, gatilho, domínio, API, tela); dar/tirar cargo, desligar e readmitir travam a chave do desconto; ordem de travas **estação → chave → pessoa** (a ordem estação → pessoa → chave dava impasse com caixa, mudança da chave e ligação pelo código). Commit 0f9418f; revisor rodada 2 e CI em andamento. H7 da 0062 (tirar o menu "Ligar minha conta da loja online" do contador?) na página. **PR 344** (`feat/e28-acompanhamento`, decisão 0068, sem migração): E28 parte 1, acompanhamento do pedido online pelo mesmo link secreto da E27 (`/pedido/<segredo>`), leitura a cada 5 s, "Meu pedido" e "Seus pedidos"; H1 a H10 na página esperando o "ok"; revisor em andamento. Próximo: E28 parte 2 (PWA instalável), parte 3 (Web Push), depois S12 Clube, E29, Portão 3.
- **16-17/12 (vale sobre os itens de 16/12 abaixo):** JUNTADOS na main: PR 320 (matrícula e CPF, 0081/0063; 3 rodadas do revisor + revisão da junção com a 0080; H1-H10 aprovadas; **H11 pendente**: quem volta mantém a chave de desconto como estava, inclusive contador com "sim"; reversível), PR 338 (ensaio do backup espera o HTTPS do Caddy), PR 340 (CI usa `mirror.gcr.io/library/` em vez do Docker Hub, que recusou downloads em 16/12 ~20h30 UTC; servidor sem mudança, hash do compose igual), PR 341 (ensaios Docker tentam baixar e montar até 4 vezes: `infra/homologacao/ensaio-comum.sh`). PR 321 (permissões/cafeteria, 0064): **APROVADO na 6ª rodada** (ordem de travas estação → pessoa via `naOrdemDosTablets` em entrada, tirar cargo e desligar; releitura de ativo/cargo; `turno_acabou` 401; nenhum impasse nas provas R-X, D, K). Ficou em conflito com o PR 320; junção em andamento. Itens baixos para PR próprio: teclado do tablet não fecha em 404/409 da entrada; comentário da prova S; entrada em tablet revogado; `marcarPrioridade` sem releitura; desligar não trava a chave de desconto; recusar `ERP_ENSAIO_ESPELHO` nos segredos do servidor; funções do site com `search_path` sem `pg_temp`; `has_any_column_privilege` nas conferências da loja; auditoria por `db` dentro de transação em caixa-autorizacao/caixa-fechamento/pedidos; 6 itens baixos do PR 333. Próximo assunto pela ordem combinada: E28 (acompanhamento e aplicativo), depois S12 Clube, E29, Portão 3.
- **16/12, 20h UTC (vale sobre os itens de 16/12 abaixo):** JUNTADOS: PR 335 (0083, a loja não cancela pedido de convênio enviado nem sem estorno; `search_path` fixo em 25 funções que a loja alcança; TEMP tirado do PUBLIC e da loja em `permissoesDaLoja()`; revisor APROVADO na 2ª rodada). Com a 0080, isso fecha a condição antes do "Publique tudo" da loja online. PR 336 (teste fiscal: limite por sinal; testes do relógio de 10 s com relógio simulado; `limiteEsgotado` ignorado em produção). PR 333 (atualizador). Em andamento: PR 338 (ensaio do backup espera o HTTPS do Caddy; causa reproduzida: curl 35 antes do certificado local; auto-merge); PR 320 (matrícula: junção com a 0080 aprovada; ajustes finais = teste e tela da readmissão com a chave; pergunta H11 na página: contador que volta mantém o "sim"?); PR 321 (permissões: 5ª rodada APROVADO COM AJUSTES; corrigindo o impasse que ainda resta na entrada, com releitura das estações e de ativo/cargos depois de travar a pessoa). Pendências para PR próprio, além das já listadas: funções do site com `search_path = pg_catalog, public` sem `pg_temp`; conferência por coluna (`has_any_column_privilege`) no teste e no ensaio da loja; `marcarPrioridade` sem releitura; comentários da 0080 dizem que "desligar ao mesmo tempo espera", mas não espera (desconto pode valer para quem foi desligado no mesmo segundo); 6 itens baixos do PR 333. **CI sem Docker Hub (20h30 UTC):** o Docker Hub recusou os runners ("authentication required", 429) e derrubou todo o CI dos PRs 320 e 321 antes dos testes; branch `fix/ci-espelho-imagens`: `postgres:16` do CI pelo `mirror.gcr.io/library/` e, com `ERP_ENSAIO_ESPELHO`, Node, banco e Caddy dos ensaios da homologação, treino e atualizador também (servidor sem a variável: igual; registrado na 0014, item 8). **Espelho também deu 429 (21h08 UTC, PRs 320 e 321, job 153801205550):** branch `fix/ensaios-tentar-baixar-de-novo` (sem PR ainda): `infra/homologacao/ensaio-comum.sh` (`ensaio_tentar`, `ensaio_baixar`, `ensaio_imagens_de`) baixa banco e Caddy ANTES do compose e monta a imagem com 4 tentativas (esperas 10, 30 e 60 s), nos ensaios local, treino, atualizador e backup (o Caddy do `restaurar.sh`); todas falhando = ensaio vermelho com mensagem; nada do servidor mudou.
- **16/12, 18h40 UTC (vale sobre os itens de 16/12 abaixo):** JUNTADOS e na homologação: PR 328 (chave "Desconto de funcionário", 0080/0062; implantação a59ca7a com sucesso, CONFERIDA) e PR 333 (atualizador passa a vez antes de implantar, volta pelo pai se o novo quebrar, testes `conferir-atualizador.sh`/`ensaio-atualizador.sh`; 0067; revisor APROVADO na 2ª rodada; 6 itens baixos para depois: texto 0067:106, casos opcionais, recusa na 4ª tentativa sem volta (antigo), texto "migração só de adicionar"). Em andamento: PR 320 (matrícula, aprovada na 3ª rodada; juntando a main com a 0080, conflitos em usuarios.ts/Funcionarios.tsx/rotas.ts); PR 321 (permissões; 4ª rodada do revisor sobre c41ad24: área do tipo tira quem não opera, ordem de travas tipos → estações por id → usuário → presenças → itens; risco antigo: tirar cargo/desligar trava usuário antes da estação); PR 335 (loja não cancela enviado, 0083; revisor APROVADO COM AJUSTES: funções sem `search_path` enganáveis por tabela temporária — barrado na homologação pelo REVOKE de TEMP, mas sem teste; corrigindo também `caixa_recebimento_na_sessao` e REVOKE TEMPORARY para `erp_loja`; condição real antes do "Publique tudo" da loja = 0080 + 0083); PR 336 (teste fiscal: limite por sinal em vez de 300 ms de relógio; revisor em andamento). Pendências para PR próprio: auditoria gravada por `db` dentro de transação em caixa-autorizacao.ts:282, caixa-fechamento.ts:262/408/412/427, pedidos.ts:852 (prende 2 conexões por recusa); `definirCodigo` sem regra de alcance/unidade; `notas-fiscais-dados.ts` com limite de 2000 ms. Limite de 5 h da conta atingido às ~18h e liberado às 18h30 UTC (agentes retomados). Disco: muitas obras paralelas encheram 99%; limpar `docker builder prune` e worktrees de obras juntadas.
- **16/12, 17h UTC (vale sobre os itens de 16/12 abaixo):** HOMOLOGAÇÃO DESTRAVADA pelo responsável (comando de uma linha) e no ar 0779bbe; treino atualizado ("Treino na versão 0779bbe", avisos de senha do site no treino são esperados: o treino não tem site). Prevenção no PR 333 (`fix/atualizador-se-troca-antes`, decisão 0067: o atualizador passa a vez ao da versão nova antes de implantar; testes `conferir-variaveis.sh` e `ensaio-atualizador.sh`), revisor em andamento. Respostas do responsável em 16/12: 0061 ok (PR 331), 0063 ok com H4 revista (só números = matrícula; login antigo só de números vira `antigo.N`), 0064 H6 e H7 ok (ninguém desbloqueia o próprio código; supervisor desbloqueia o de gerente), H1/H4/H5 da 0064 valem por não terem sido corrigidas, 0065 H6 ok (tablet "Tudo" conta nas duas áreas; PR 332). Obras: PR 328 (chave de desconto, 0080/0062) 3ª rodada APROVADO COM AJUSTES (juntar main por conflito no ensaio, prazo na folga da meia-noite, registrar risco do preço no convênio pago pela pessoa), ajustes finais em andamento; PR 320 (matrícula) correção do travamento em andamento; PR 321 (permissões) 3ª rodada do revisor em andamento (cabeça 982b96c); NOVO `fix/loja-nao-cancela-enviado` (migração 0083, seção na 0059): a loja comprometida cancelava pelo banco pedido de convênio já enviado e zerava o uso do mês; condição antes do "Publique tudo" da loja, em construção. Próximos números livres: decisão 0068, migração 0084.
- **HOMOLOGAÇÃO TRAVADA DESDE 10/12/2026 (achado em 16/12, URGENTE):** no ar continua 93bf440 (PR 302). Toda implantação desde o PR 305 (E27 parte 1) falha ("não mostrou a versão em 30 minutos"). CAUSA: o atualizador do servidor (`/opt/erp/bin/atualizar.sh`) é a cópia antiga e só troca a si mesmo DEPOIS de uma implantação dar certo; o `compose.yml` novo exige `ERP_PIX_SIMULADOR_*` e `ERP_SENHA_LOJA` (`:?`), que só o atualizador NOVO cria. Ovo e galinha. Tudo que foi dito como "na homologação" desde a E27 (E27 1-3, condições, PR 322) está só na main. CONSERTO (responsável, terminal do servidor, uma linha): `git -C /opt/erp/codigo fetch -q origin +refs/heads/main:refs/remotes/origin/main && git -C /opt/erp/codigo show origin/main:infra/homologacao/atualizar.sh > /opt/erp/bin/atualizar.sh.novo && bash -n /opt/erp/bin/atualizar.sh.novo && cp /opt/erp/bin/atualizar.sh /opt/erp/bin/atualizar.sh.anterior && install -m 755 /opt/erp/bin/atualizar.sh.novo /opt/erp/bin/atualizar.sh && erp atualizar --de-novo`; depois `erp situacao` e `erp treino atualizar` (o treino ligado em 16/12 está na versão antiga). PREVENÇÃO (a fazer, com revisor): o atualizador deve se trocar ANTES de implantar (pegar o da main, `bash -n`, reexecutar), e o ensaio da homologação deve testar a subida a partir do atualizador da versão anterior. **Prevenção no PR 333 (`fix/atualizador-se-troca-antes`, decisão 0067):** passa a vez ao atualizador da versão nova antes de implantar (como processo filho; se ele quebrar no meio, o anterior volta a versão no ar) e a CI ganha `conferir-variaveis.sh` e `ensaio-atualizador.sh` (inclui as conferências de segurança e o contrato da trava). Revisor: APROVADO COM AJUSTES; ajustes feitos em 16/12, falta a conferência final do revisor.
- **16/12, tarde:** PR 322 (capacidade por quem entrou, migração 0082, decisão 0065) JUNTADO na main (revisor aprovou na 2ª rodada). PR 321 (permissões, 0064): 2ª rodada APROVADO COM AJUSTES (corrida entrar no tablet x trocar tela; teste que não exercita a cozinheira virar ativa; presença vencida vira "tela trocada"), correção em andamento; supervisor já na cafeteria; H6 (ninguém desbloqueia o próprio código) e H7 (supervisor desbloqueia código de gerente) para o "ok". PR 320 (matrícula): 2ª rodada BLOQUEADO por travamento (auditoria gravada por outra conexão dentro da transação com FOR UPDATE: CPF recusado trava; 9 cliques esgotam o pool), correção em andamento. PR 328 (chave de desconto): 2ª rodada APROVADO COM AJUSTES (loja comprometida repete a linha do convênio e zera o uso do mês; `pg_trigger_depth` contornável), correção em andamento. Decisão dos totens renumerada de 0062 para 0066 (PR 329; próxima livre 0067; migração livre 0083). Ensaio-local.sh usa nomes fixos de projeto: obras em paralelo se misturam (usar cópia com outro nome). **Loja cancelando pedido enviado (achado do revisor, média, dinheiro, desde a 0077):** **PR 335**, branch `fix/loja-nao-cancela-enviado`, migração **0083** (próxima livre 0084), seção nova na decisão 0059. O `erp_loja` cancelava pedido do convênio já na cozinha e zerava o uso do mês, e a fatura ficava (3 voltas de R$ 20 com limite de R$ 30 = R$ 60). Agora o fim "cancelado" pela loja (papel ou autor técnico) é conferido no fim da transação: recusado com rodada enviada ou com Pago sem estorno. O "fechado" pela loja é recusado sempre. 2ª rodada (ajustes do revisor): `search_path` fixo nas funções que a loja alcança (tabela temporária com o mesmo nome enganava o gatilho) e a loja sem TEMP em toda implantação e nos testes. Junto: o teste da 0080 "duas gravações ao mesmo tempo" deixava uma recusa sem tratamento (a suíte saía com erro com todos os testes passando, semente 27145); corrigido como os outros testes de trava. **Condição antes do "Publique tudo" da loja online: 0080 + 0083 juntas.**
- **SITUAÇÃO EM 16/12/2026 (vale sobre as anteriores):** as 2 condições da loja online JUNTADAS (PR 315 preço na fatura do convênio, 0078/0060; PR 316 código de uso único, 0079/0061). Ordem combinada com o responsável ("Ok, pode seguir essa ordem"): (1) chave de desconto + matrícula + ajustes das respostas de 15/12 + ligar o treino; (2) E28; (3) S12 Clube; (4) E29; (5) Portão 3. **Obras em revisão, nenhuma juntada:** (a) `feat/desconto-funcionario-escolhido` (migração 0080, decisão 0062): chave "Desconto de funcionário sim/não" no cadastro, mudada só por `dono`, `administrador` e `gerente_geral` (na tela "Sócio gerente"; pergunta H1 ao responsável: o Gerente não sócio também?), vale para caixa e loja, contador começa "não"; revisor APROVADO COM AJUSTES (loja comprometida grava `pedido_desconto` de qualquer tipo, autor forjável no gatilho da chave, histórico forjável por `erp_app`, testes de corrida no caixa e de auditoria por ordem, erro genérico no Pagar), correções em andamento, PR ainda não aberto. (b) PR 320 `feat/matricula-funcionario` (0081/0063): matrícula de 4 dígitos, login por matrícula ou usuário com limite por pessoa, CPF só como HMAC + criptografado (chave no cofre), readmissão com a mesma matrícula; revisor em andamento. (c) PR 321 `fix/permissoes-respostas-1512` (decisão 0064, sem migração): financeiro vê Custos do estoque (só leitura), cafeteria operada por cozinha, atendente, gerente e sócio gerente. (d) PR 322 `fix/capacidade-cozinha-logados` (0082/0065): capacidade = quem entrou nos tablets do tipo, mínimo 1, número fixo como reserva. Revisor nos PRs 321 e 322 em andamento. Hipóteses 0062 a 0065 estão na página de andamento esperando o "ok". Ligar o treino depende do responsável (`erp treino ligar` no terminal do servidor). Obras em paralelo usam `ERP_SENHA_LOJA=senha-local-paralela-loja` (o papel `erp_loja` é do PostgreSQL inteiro). **Respostas do responsável em 16/12:** TREINO LIGADO ("Feito. Tudo certo!", https://treino.187-53-114-38.sslip.io). Hipóteses 0062 aprovadas ("Ok para tudo!"; só sócio investidor, administrador e sócio gerente mudam a chave). 0065 aprovada. 0064: o SUPERVISOR também opera a cafeteria (ajustar no PR 321); "cafeteria é cafeteria, cozinha é cozinha" (não existe tablet misto). 0063 e 0061: a resposta chegou vazia na página, pedido para responder de novo. Revisor da matrícula (PR 320): BLOQUEADO (gerente transformava o usuário técnico da loja em conta com senha; CPF revelava nome de outra unidade; login só de números colide com matrícula; treino grava CPF com a chave de desenvolvimento; e menores), correção em andamento. Falha do CI no PR 320 vinha de teste dependente da ordem (`erp_app` não criado): corrigido no PR 325 (juntado). Rodar migrações de duas obras ao mesmo tempo no mesmo PostgreSQL pode dar "tuple concurrently updated" (papéis são do servidor inteiro). Ao juntar: conflitos esperados entre 0062 e 0063 em `usuarios.ts`, `Funcionarios.tsx`, `rotas.ts` e na decisão 0011.
- **SITUAÇÃO EM 15/12/2026 (vale sobre as anteriores):** SITE COMPLETO (E25.7 juntada, PR 306, migração 0075, decisão 0056; Privacidade v2 provisória para o jurídico; sem iFood no site). **E27 parte 2 JUNTADA (PR 308, migração 0076, decisão 0058; revisor barrou a 1ª rodada: cartão cobrado com atraso virava "nada foi cobrado" sem devolução, e aviso antes da resposta do cobrar virava devolução; aprovou com ajustes na 2ª):** cartão com porta + simulador (só token), estado `incerto` (consulta por 60 min, alerta), devolução automática idempotente pela porta (Pix e cartão; esperas 1-2-4-8 min, alerta na 5ª falha), gerência cancela pedido online pago com motivo (fim da H10), tela Devoluções online (`pagamento_online.ver_devolucoes`/`.devolver`), "Resolvido no painel do provedor", antigos "a devolver" ficam "a conferir". Hipóteses da 0057 e da 0058 APROVADAS ("ok" na página de andamento, 15/12). **E27 COMPLETA NA HOMOLOGAÇÃO (15/12/2026): parte 3 juntada no PR 311 após 3 rodadas do revisor (3ª: APROVADO COM AJUSTES). Duas condições antes do "Publique tudo" da loja online: código de uso único para ligar funcionário e conferência do preço do item na fatura do convênio. H15 (cargos com desconto de funcionário na loja) espera o "ok". Próximo: essas 2 condições, ajustes das respostas de 15/12 e ligar o treino.** **AS 2 CONDIÇÕES EM ANDAMENTO (15/12, pedido "Fazer as 2 condições"):** (1) PR 315 `fix/e27-preco-fatura-convenio`, migração 0078, decisão 0060: banco recalcula o preço exato do cardápio (tamanho, adicionais, combo) na fatura do convênio; revisor APROVADO COM AJUSTES (loja trocava itens depois da fatura conferida; teste de igualdade fraco; cobrança de 1 centavo no resto zero), ajustes em curso no mesmo PR. (2) PR 316 `feat/loja-codigo-uso-unico`, migração 0079, decisão 0061: código de uso único (8 caracteres, 10 min, SHA-256 com sal, tentativa em 2 etapas contra ROLLBACK, 5/15 min por conta e 50 no total), tela da gestão "Ligar minha conta da loja online", loja sem nenhum hash de senha; H15 revista pelo responsável: TODOS os funcionários têm desconto na loja; CI achou falta de EXECUTE de `loja_codigo_esquecer_conta` para `erp_app` (exclusão a pedido), em correção; revisor em andamento. Pendentes do responsável: hipóteses 0060 e 0061 (com a pergunta H9: sócios e administrador com desconto no caixa?), confirmar o contador externo na H15, ideia 18 (matrícula; PR 314). Histórico da parte 3 (PR 311, `feat/e27-pagamento-parte3`, migração 0077, decisão 0059):** convênio no pedido online (fatura da empresa, limite sob trava, compensatório; H13 só 1 unidade por pedido por padrão, ajustável no acordo; H14 empresa só paga pela loja com limite), papel restrito `erp_loja`, gatilhos (rodada online só enviada com pago + baixa; devolução só com o identificador gravado; `pedido_fim_da_loja`), teto geral de reserva 80%. Revisor: 1ª rodada BLOQUEADO (convênio pagava o carrinho inteiro + 9), 2ª rodada BLOQUEADO (regressão: `caixa_recebimento_na_sessao` virou SECURITY DEFINER e o `erp_loja` gravava Pago/estorno no caixa; fatura ainda forjável; teste dependente de ordem; hash de senha de mais cargos). Correções com o construtor; depois 3ª rodada. **Condição antes do "Publique tudo":** ligar funcionário na loja por código de uso único gerado na gestão (a loja não recebe hash de senha). Respostas de 15/12: financeiro vê Custos do estoque; capacidade da cozinha = quem está logado; cafeteria = cozinha, atendente e gerentes; treino autorizado (ajustes depois da E27). Página de andamento: a sessão precisa de `ArtifactComments watch` após troca de container (senão aparece "offline"). Container trocado em 15/12: trabalho sem push se perde (a 1ª tentativa da parte 3 se perdeu); agentes fazem push a cada commit. Na sessão nova: `ALTER ROLE erp SUPERUSER` para as migrações criarem os papéis do site; `.claude/worktrees/` no `.git/info/exclude`.
- **SITUAÇÃO EM 10/12/2026 (vale sobre o resumo acima):** E26 COMPLETA (partes 1 e 2 juntadas, PRs 296 e 301). E25.4, 25.5 e 25.6 juntadas (PRs 298, 300, 302). **E27 parte 1 JUNTADA (PR 305, migração 0074, decisão 0057; revisor barrou na 1ª rodada: equipe mandava pedido online não pago à cozinha, quitada com valor errado, semente quebrada, estoque preso sem pagar; aprovou com ajustes na 2ª):** porta do pagamento online + simulador (homologação com segredo e código de teste próprios; treino livre), reserva no Pagar, liberação só pela confirmação autenticada com uma baixa, conta igual ao pago (`conta_mudou` → a devolver), equipe fora do pedido online (H10), tetos (2 esperando por telefone/conta/IP, 30 unidades, 50% do livre, faixa conta pagos + esperando), "Pagar" recusado em produção sem IP (`CONFIAR_PROXY=1`, no checklist da skill `publicar`). Pendências na 0057: gatilho no banco + papel restrito (parte 3), teto geral reservado, fechar pedido online com Entregue (E28/E29). **E25.7 no PR 306** (`feat/e25-7-site-final`, migração **0075** — renumerada de 0073 porque "reverter a última" desfaz o maior número —, decisão 0056): medição sem cookie, `/site/visitas`, dados para o Google, kit em PDF, carga leve, Privacidade v2 provisória (revisar com o jurídico); revisor aprovou com ajustes (feitos). **E27 parte 2 EM CONSTRUÇÃO** (`feat/e27-pagamento-parte2`, migração 0076, decisão 0058): cartão com porta + simulador, estorno automático idempotente pela porta (Pix e cartão), fim da H10 (gerente cancela online pago com estorno), tela Devoluções online. Depois: E27 parte 3 (convênio no online + papel restrito). Backblaze B2: o responsável vai criar a conta (chave nunca pelo chat).
- **SITUAÇÃO EM 15/12/2026 (vale sobre as anteriores):** E27 parte 2 JUNTADA (PR 308, migração 0076, decisão 0058). **E27 parte 3 PRONTA NA BRANCH `feat/e27-pagamento-parte3`** (migração **0077**, decisão **0059**; sem PR ainda, por instrução): (1) convênio no pedido online pelo acordo da empresa (0047), só com vínculo aprovado (0053); limite da pessoa sob a MESMA trava do caixa no "Pagar" (caixa e loja somam); a parte da empresa vira Pago "fatura da empresa" sem caixa já no "Pagar" e não é cobrada no provedor; o cliente paga online só o resto (a tela confere `aPagarVistoCentavos`); **resto zero** = confirmado no próprio "Pagar" sem provedor (reserva → uma baixa, tickets, fatura do valor inteiro, quitada); falhou/venceu/incerto/a devolver/cancelado pela gerência → estorno da fatura (compensatório) e o limite volta. (2) Papel **`erp_loja`** no lugar do `erp_app` para a loja e a mesa: listas mínimas em `packages/banco/src/papeis-regras.ts` (`TABELAS_DA_LOJA`, `FUNCOES_DA_LOJA`), senha `ERP_SENHA_LOJA` (servidor: preparar/atualizar geram; treino: `ERP_TREINO_SENHA_LOJA`; dev/testes: `.env.site`); os testes da loja (API, convênio) e as telas rodam no `erp_loja`. Tabela nova que a loja usar precisa entrar na lista. (3) Gatilhos: rodada do pedido online só "enviada" com pagamento pago ou fatura do valor inteiro (adiado, fim da transação); devolução só confirmada pela função `loja_estorno_confirmar` (SECURITY DEFINER), passo "devolvido" só por ela, "resolvido à mão" só por pessoa ativa. (4) Teto geral: todos os pedidos online juntos reservam no máximo 80% do livre (configurável na Loja online). Hipóteses H1-H14 da 0059 APROVADAS pelo responsável ("ok", 15/12/2026); a H15 (segunda revisão) aguarda o "ok". **PR 311: o revisor bloqueou a primeira versão (a9eebe0)**; corrigido: H13 (pela loja o convênio cobre só N unidades da pessoa, campo novo no acordo, padrão 1), H14 (empresa paga pela loja só com limite), gatilho da fatura confere pessoa/vínculo/desconto, gatilho (a) exige Pago online e baixa, funções estreitas no lugar das leituras da senha da equipe e da lista do convênio, fim só de pedido online, trava do mês, total zero, devolução só com o identificador da rodada. **Segunda revisão bloqueou de novo (a6fd7e9)**; corrigido: trava do caixa voltou a SECURITY INVOKER (a loja gravava Pago de caixa), fatura online conferida no banco pelos itens reais e pelo limite (função loja_fatura_online_confere), autor técnico por função (a loja não lê login), resumo da senha só para atendente/caixa/supervisor/cozinha/motoboy (H15, lista CARGOS_COM_DESCONTO_PELA_LOJA com teste de igualdade com o banco). CONDIÇÃO antes do "Publique tudo": código de uso único no lugar da senha para ligar o funcionário. Achado no CI do a5dd658: a loja do treino não ligava (contava pessoas pelo login); corrigido no 08c52b5. Falta: terceira rodada do revisor.
- **E19 Pix integrado COMEÇOU (08/12/2026, "ok" do responsável), decisão 0043.** Respostas do responsável: a loja recebe Pix no Itaú, no Mercado Pago e na Unicred; aceita abrir conta em outro lugar; **escolheu o Itaú** para o primeiro adaptador (API Pix Recebimentos, padrão do Banco Central, sandbox, credenciais + certificado mTLS pedidos ao banco). O responsável vai pedir ao dono que solicite ao Itaú (mensagem pronta entregue em 08/12) e que pergunte à Unicred se há API Pix no padrão do Banco Central. Mercado Pago: a documentação diz que Pix não funciona com credenciais de teste. **Parte 1 construída** na `feat/e19-pix-nucleo` (1fb9df6; 1560 testes de regra e 505 de tela verdes): porta `ProvedorPix` + simulador (nunca em produção), migração 0059, cobrança com validade de 15 min, aviso idempotente pelo id do pagamento (também simultâneo), alertas (valor diferente, vencida, conta já paga, Pix sem cobrança), worker de 30 s, rota pública do aviso com limites, tela do Receber com QR e "Simular pagamento" só em teste. Em revisão. **Parte 2** (adaptador Itaú) espera o acesso do banco: credenciais e certificado nunca no chat; pedir pelo formulário seguro / cofre.
- **Novo layout da gestão (decisão 0042, 12 partes; "ok" do responsável em 07/12/2026).** As 22 telas de referência foram aprovadas com ajustes (`cerebro/frentes/layout-gestao/README.md`, PR 237). Promessa ao responsável: TODAS as 52 telas entram no layout novo (inventário na 0042; um teste falha se aparecer tela sem parte). Partes: 1 base; 2 Hoje; 3 alertas e busca Ctrl+K; 4 lista padrão (Produtos); 5 ficha técnica; 6 reposição; 7 fechamentos e cofre; 8 configurações; 9 funcionários e cargos; 10 relatório de vendas; 11 telas restantes nos 4 modelos; 12 aplicativos de função mais a conferência das 52. **Parte 1 pronta (PR 238, migração 0055, revisor aprovou e os 6 ajustes foram feitos):** menu agrupado para sócios, administrador, gerente e supervisor; favoritos, visitados e esconder do menu (`menu_preferencia`, `/api/eu/menu`); barra de baixo no celular; cores de situação; modo escuro. Escolhas a confirmar: "Visitados" embaixo dos grupos; botão principal claro em #b8470e (contraste). Ajuste para a parte 2: o nome do cargo corta no topo do celular ("Sócio investid…"). **Parte 2 pronta (PR 240, migração 0056, revisor aprovou em 2 rodadas):** tela Hoje com dados reais e permissão por bloco. O Mês exige `faturamento.ver`; o gerente vê Hoje, Ontem e 7 dias; o supervisor não vê valores, exceto o da autorização que ele aprova. "Vendas" = itens enviados à produção, sem os cancelados (hipótese na 0042). Semente com movimento fictício e trava contra produção. Ajuste pendente: "À venda 0 de 9" com o selo "Nada acabando" se contradiz quando não há ficha técnica (corrigir na parte 3). Sugestões do revisor: trava também antes do `semear`; a tela usa até 7 conexões (acompanhar). **Responsável pediu "fazer todas as partes" (07/12/2026): seguir de 3 a 12 sem parar, cada uma com revisor e PR.** **Parte 3 juntada (PR 242, migrações 0057 `aviso_resolucao` e 0058 `aviso_ciencia`):** central de alertas em `/avisos` (alerta só para quem abre a tela de destino; sino, bipe e Hoje com a mesma regra; dinheiro e autorização saem só com a ação; Desfazer por 10 min); "Dar ciência" com justificativa para envelope, contagem surpresa e vigia do caixa (exige `caixa.conferir`; hipótese minha, reversível); busca geral Ctrl+K (`/api/busca`, permissão por grupo, sem valores). Hipóteses a confirmar com o responsável: uma ciência vale para todos; sem ciência depois de vencido. **Parte 4 juntada (PR 244):** componentes da lista padrão em `apps/gestao/app/lista-padrao/` (para a parte 11) e Produtos refeito (visões, chips, colunas, ação em massa com Desfazer de 10 min, gaveta com abas; custo só com `custos.ver`; "Vende" = produto ativo, o RC-09 segue mandando). PENDENTE com o responsável: regra do "Ajustar preço" em massa (percentual ou valor, arredondamento, canais e tamanhos). **Parte 5 juntada (PR 246):** fichas na lista padrão; edição na página com painel de custo; revisão mostra só o que mudou; rota `/api/fichas/previa` (não grava). Pendências: embalagem separada na ficha; preço editável na ficha (ficou só leitura). **Parte 6 juntada (PR 247):** Reposição (aba de `/estoque/compras`) com selo de situação, dias até acabar e valor sugerido (`custos.ver`); "Gerar pedido" monta um pedido por fornecedor e baixa planilha, SEM gravar (não existe pedido de compra no sistema; pendência para o responsável decidir); estoque e entradas na lista padrão; `estimarValor` unificado. **Parte 7 juntada (PR 251; revisor aprovou em 2 rodadas):** Fechamentos do caixa e Cofre na lista padrão ("Para conferir" e "Para recontar" como abas iniciais, gaveta com relatório, "Caixas abertos agora" com contagem surpresa). Recontagem mais cega: o relatório não mostra número nem valor do envelope ainda não recontado. Pendências: conta do esperado em linhas (o servidor só grava o total); dá para deduzir o envelope pelos totais e cruzar pela hora nas Autorizações (limite da 0039, item 16). **Correção junto (PR 250):** o Desfazer em massa de Produtos ordenava o número da auditoria como texto ("10000" antes de "9999") e recusava a última ação; agora ordena pelo número, com teste. **Parte 8 juntada (PR 253; revisor aprovou em 2 rodadas):** tela única `/configuracoes` com seções Caixa, Loja e horários, Cozinha e previsão, Cardápio e site; busca; barra "Alterações não salvas"; os 6 endereços antigos redirecionam; menu e `Casca` aceitam lista de ações (cada seção exige a sua ação, sem mudar permissão). Revisor barrou: salvar só o limite regravava a tolerância antiga e gerava alerta falso (corrigido: tolerância só vai quando muda). Pendências: conferência de versão no servidor para blocos enviados inteiros; editar nome do terminal (sem rota); ordem da lista do turno; favoritos das telas antigas somem. **Parte 9 juntada (PR 255; revisor aprovou em 2 rodadas):** Funcionários na lista padrão com gaveta (Dados, Cargos, Acesso); aba Cargos com a tabela "Pode / Não pode" e "Dar cargos" geradas da matriz real (frases em `tabela-de-cargos.ts`; ação sem frase não compila); último acesso só para quem tem `auditoria.ver` (revisor barrou o supervisor vendo o dos sócios) e, para cargos com segundo fator, só entradas que passaram do código. Pendências: redefinir senha, editar nome/usuário, reativar, foto e senha bloqueada não existem no servidor; índices do último acesso (migração); último acesso olha os cargos de hoje. **Parte 10 juntada (PR 257; revisor aprovou, 4 menores corrigidos):** Relatório de vendas `/relatorios/vendas` (modelo Painel, montado no servidor, sem rota nova): abre com `caixa.fechamentos_ver`; Mês e Personalizado com `faturamento.ver` (gerente fora); pedidos, tíquete e mais vendidos com `pedidos.ver_todos` (financeiro vê só valores); supervisor não abre (hipótese). "Vendas" virou uma consulta só (`vendas-itens.ts`), a mesma do Hoje, com teste de paridade. Personalizado de 01/01/2020 a hoje, até 366 dias, tempo máximo de 15 s. Custos do estoque e Consumo dos funcionários no modelo Painel; Faturamento ficou (E21). **PENDENTE com o responsável: lucro bruto e margem por categoria (qual custo usar: baixa do estoque, ficha de hoje ou esperar a E32)**; nomes dos canais. **Parte 11 dividida em 11a (cadastros: ingredientes, adicionais, categorias, embalagens, fornecedores, importar) e 11b (alterações, auditoria, clube, comunicados, empresas, materiais, contábil, contas, minha conta). **Parte 11a juntada (PR 260; revisor aprovou sem bloqueantes, 8 menores corrigidos com teste; peça nova `atalhoLivre` barra atalhos com janela, gaveta ou menu aberto).** **Parte 11b juntada (PR 262; revisor aprovou sem bloqueantes, 6 menores corrigidos):** Alterações, Auditoria (Resultado virou visões; Ação/De/Até numa gaveta), Comunicados, Empresas (acima de 500 pedidos cada visão pede a situação ao servidor), Clube (Prêmios e Campanhas em lista; interruptor Ativo com Desfazer), Minha conta (modelo Configurações); Contas, Pacote contábil e Compras de materiais seguem "em construção" (sem dado nem rota). Pendências 11b na 0042 (contagens que pedem rota, ação em massa, paginação de comunicados). **Parte 12a juntada (PR 264; revisor aprovou sem bloqueantes):** app do caixa no visual novo (Início do turno com passos e resumo; caixa aberto sem valores; sangria, suprimento e fechar em gaveta; Receber com abas e selo por tempo; gaveta da conta com rodapé; estorno da quitação em gaveta; Mapa de mesas com carregando e erro); contagem cega preservada; trava contra clique duplo em estornos, Marcar Pago e desconto; Motoboys, Minhas entregas, Contas, Pacote contábil, Faturamento e Compras de materiais com aviso "Em construção". Pendências 12a na 0042 (total a receber, sangria no aviso de gaveta cheia, contagem em 2 colunas). **12b aprovada pelo revisor em 2 rodadas (PR 268, auto-merge ligado; ao voltar a procurar a comanda da mesa, a tela zera o que estava aberto do pedido fechado):** Novo pedido com gavetas e busca sem acento; Meus pedidos em lista padrão; Produção em painel; tablet da estação sem menu com cores de situação com palavra; Entrar e Segundo fator com a marca (peça `sem-casca.css`). Causa achada da falha intermitente do Novo pedido: tocar num produto antes de a comanda da mesa carregar duplicava a linha; agora o cardápio fica travado até a comanda chegar (teste falha sem a correção). Pendências 12b na 0042 (comanda como folha no celular, escuro no tablet pede rota, cor do item aberto do trilho). **Conferência final em paralelo (pergunta do responsável em 08/12 sobre mais agentes):** 3 revisores conferem as 47 telas já juntadas, cada um com um grupo e logins próprios, num sistema de teste único no ar (`scratchpad/conferencia/`, portas 3800-3802, banco `erp_conf_teste`); as 7 telas da 12b entram depois. Os agentes em paralelo bateram no limite de 5 h da conta uma vez (00:40 a 01:10 UTC) e foram retomados. **Resultado da conferência (08/12, retratos em `scratchpad/conferencia/a|b|c`):** reprovada nos 3 grupos. Grupo A: 4 telas NUNCA convertidas (Histórico, Pedido/linha do tempo, Autorizações, `/gestao`; o teste do inventário só garantia que cada tela tinha parte, não que foi feita). Grupo B: Custos do estoque inútil para o financeiro (o servidor exige área do estoque) e a gaveta do Consumo sem estilo. Grupo C: Configurações › Loja e horários no layout antigo e Tipos de produção com espaço vazio. Mais ~45 acabamentos (Tentar de novo faltando, topo "Início" fora do menu, busca estreita no celular, alvos < 44 px, nomes cortados, ícones repetidos, fundo da gaveta). **Correções em 3 obras paralelas:** `fix/layout-conferencia` (acabamentos dos 3 grupos e peças comuns: balcao.css, lista-padrao, horarios.css, Casca, gaveta, menu), `feat/layout-telas-faltantes` (as 4 telas) e `fix/layout-estoque` (estados do Estoque, abas Contagem e Dar entrada, Custos). Hipóteses e decisões para o responsável: o financeiro deve ver Custos do estoque? (o item sai do menu dele até decidir); Cofre só leitura no aplicativo Financeiro (o servidor já deixa). **LAYOUT NOVO TERMINADO (08/12/2026, 19h30 UTC):** todas as partes e correções na main: 12b (268), telas faltantes (269), Estoque (270), foco roubado em Configurações (272), CI à prova do apt lento (273 e 276: pacotes .deb guardados entre rodadas, job de tela 30 min), correções da conferência (274; revisor aprovou, 3 menores corrigidos) e acabamentos da segunda conferência (277). Segunda conferência rápida com 3 revisores em paralelo: A e B aprovados; C reprovou por um defeito antigo na barra de baixo do atendente (desde a E15 ela tem 3 itens e o botão redondo "Novo pedido" ficava no meio da tela, por cima de "Meus pedidos"); corrigido na 277 com teste que mede sobreposição e toque. Fotos de antes e depois em `scratchpad/layout-*/comparacao.html` (somem com o container). Decisões do responsável em `para-voce-fazer.md` (financeiro e Custos do estoque, hipóteses e pendências da 0042). Próximo assunto pelo roteiro: E19 Pix (esperar o ok; depende do provedor). **Falhas intermitentes do CI achadas em 08/12:** (1) `importar-planilha.teste.ts` procurava "5,25" no JSON inteiro da auditoria e achava dentro dos números dos produtos ([255,256,...]); corrigido na `fix/testes-intermitentes`; (2) Novo pedido (`abas-prototipo.spec.ts:294`, 3 linhas em vez de 2): entregue à 12b (hipótese: tocar produto antes de a comanda carregar duplica a linha); (3) horários (`horarios.spec.ts:158`, a cópia da terça não chegou à segunda): não repetiu em 40 voltas na sessão; a cópia passou a ler o dia do estado atual, o teste confere o aviso da cópia e o CI agora guarda retrato e contexto das falhas de tela (7 dias) para achar a causa se voltar. Cuidado ao rodar testes de tela em paralelo: o papel `erp_site` é do PostgreSQL inteiro e cada worktree tem senha local própria; use as mesmas `ERP_SENHA_SITE`/`ERP_SENHA_SITE_ORCAMENTO` fictícias nas obras paralelas. Na 11a: as 6 telas de cadastro na lista padrão; desativar/reativar de categorias, adicionais e embalagens virou interruptor com Desfazer; supervisor e cozinheira leem a gaveta da categoria; nenhuma rota, permissão ou migração mudou. Pendências 11a (na 0042): ação em massa nos cadastros (sem rota); "Ativo" na lista de ingredientes e fornecedores (as rotas gravam o cadastro inteiro); Importar continua página própria; contagem de produtos por categoria.
- **E25 (site, RC-07) COMEÇOU em 06/12/2026 ("pode construir o site"), decisão 0040.** Base: protótipo da rodada 2 versão 20 (`cerebro/frentes/site-prototipos/rodada-2.html`, diário em `cerebro/frentes/site.md`, concorrentes em `cerebro/frentes/site-concorrentes.md`). Sem conteúdo inventado no ar (avaliações, pessoas fictícias); pedido online, bairro e "Pedindo direto" só a partir da E26; preço por página ligado pelos gerentes (E25.2). Parte 1 juntada (PR 231; homologação https://site.187-53-114-38.sslip.io). Parte 2 juntada (PR 232: vitrine `erp_site`, cardápio, preço por página, migração 0052). Parte 3 juntada (PR 233: Para empresas, orçamentos, Gestão → Empresas, migração 0053). Próxima: E25.4 CMS base. E19 (Pix) segue esperando o provedor de pagamento.
- **E18 (fechamento, RC-13 §4 a §6) COMPLETA em 4 partes, decisão 0039 itens 1 a 25 ("Comece E18" e "faça todas as partes", 05/12/2026); revisor aprovou cada parte (2 rodadas nas partes 2, 3 e 4).** Parte 1 conferência do fechamento (PR 208, migração 0048): apuração cega, tolerância R$ 2,00 (hipótese), alerta natureza `alerta`, Gestão → Fechamentos do caixa, `caixa.fechamentos_ver` para gerente geral, `caixa.conferir`, evento `caixa.fechamento_conferido` para a E21. Parte 2 cofre (PR 210, migração 0049): envelope numerado, sangria além do esperado entra e alerta (teto 10x limite), Gestão → Cofre com recontagem cega. Parte 3 (PR 213, migração 0050): Pedir ao gerente pelo celular (Atendimento → Autorizações; operação exata, 10 min, uma vez, gasta na transação) e alertas de padrão (`caixa-vigia.ts`, worker 5 min). Parte 4 (branch `feat/e18-final`, migração 0051): contagem surpresa com início gravado pelo servidor, passagem de caixa, conta pela metade exige pendência, estorno de quitação, bloqueio por inatividade 5 min (camada própria), resumo do dia (tela + alerta 23h40). Fica para depois: reabrir conta fechada (depende da E20 fiscal), limite da auditoria com valores (item 16, decisão do responsável), hipóteses de limites. Próxima pelo roteiro: E19 Pix integrado (esperar o ok; depende de banco/provedor, perguntas 13 a 15).
- **E17 (caixa, RC-13) COMPLETA em 4 partes, todas juntadas na main (próxima pelo roteiro: E18 fechamento; esperar o ok do responsável), 04-05/12/2026 ("Faça toda a E17"), decisão 0038 (itens 1 a 29).** Parte 1 sessão de caixa (PR 202, migração 0044: abrir com lista do turno e fundo por cédula, uma sessão por operador e terminal, sangria/suprimento com senha de supervisor ou gerente, gaveta cheia sem revelar o esperado, fechar às cegas, terminais e Gestão → Ajustes do caixa; ação `caixa.configurar`). Parte 2 conta e recebimento (PR 203, migração 0045, `caixa-conta.ts`: pagamento misto com troco, Pix/cartão/vale com bandeira e comprovante, Pago = `pedido_conta_evento`, fecha com Pago + Entregue, conta paga trava o pedido e tira os celulares do QR, desconto/cortesia/estorno com senha, Pedir a conta, Caixa → Receber e mapa do caixa). Parte 3 dividir a conta (PR 204, migração 0046: `repartir` com resto para os primeiros, por item iguais/porcento/valor e conta em partes iguais, receber de cada um, parte paga não diminui nem no arredondamento, celular mostra a própria parte; só o caixa divide). Parte 4 desconto e conta do funcionário (PR 205, migração 0047, `caixa-funcionario.ts`: 15% com login e senha do próprio funcionário, vale o maior, percentual só do dono/adm, conta do funcionário com extrato e quitação em partes no caixa, Minha conta, Gestão → Consumo dos funcionários; ação `funcionarios.consumo`). Fica para depois: E18 (fechamento completo, maquininha por bandeira, passagem de caixa, bloqueio por inatividade, alertas, reabrir conta, estorno de quitação), caixa lançar pedido de balcão, recibo, dividir pelo celular com aceite, porcentagem/valor na tela, divisão pelo atendente, desconto em valor mexendo na parte paga, delivery com frete. Testes corrigidos de causa: fila de 200 tickets no `producao-entrega`, E16 telas e avisos que falhavam à noite/madrugada. Roteiro de testes E11-E16 em `docs/testes/` (PR 200).
- **E16 (estimativa de tempo, RC-10 §7, critério 7) completa em 04/12/2026, decisão 0037, PR 197 (parte 1, migração 0043) e PR 198 (parte 2).** Parte 1 (servidor): a conta feita à mão (o que está à frente ÷ quantos ao mesmo tempo; próprio pedido; área + 2 min de elevador; retirada + 2 min de embalagem), faixa e horário arredondados para cima ("10 a 15 min, previsto para 20:15"), prioridade manual na tela Geral, capacidade por turno, tempo real medido por loja (9 de cada 10 vezes, 20 medidas, 8 semanas), prometido gravado no envio, aviso de piora ao atendente (5 min, até 3 por rodada), parte esperando a outra (5 min), fila longa ao gerente (60 min). Parte 2 (telas): atendente vê a fila antes de lançar, "Se enviar agora" e a previsão de cada envio (vermelha se piorou); cliente da mesa (QR) vê faixa, horário, pedidos na frente, "a previsão mudou" e a etapa de cada item; tablet Geral com Dar prioridade e gargalo; Tipos de produção com capacidade por turno e ajustes da previsão; Produção com fila de agora e "Prometido x realizado" (sugere corrigir o tempo do cadastro). Ficou para depois: S13 (tempo no site), pausar a loja online e deslocamento (delivery), "estes itens antes" na cafeteria. Próxima: **Portão 1** (ensaio na loja, sem dinheiro).
- **E15 (aviso e entrega, RC-10 critérios 4 e 5, RC-17) completa em 04/12/2026, decisão 0036, PR 194 (parte 1, migração 0041) e PR 195 (parte 2, migração 0042).** Parte 1: o cliente escolhe como receber (tudo junto ou cada coisa quando ficar pronta); quando a área fica pronta nasce um aviso de retirada para quem enviou; sem "Peguei" em 60 s (hipótese) vai para todos os atendentes; faixa fixa "Pronto para buscar" no aparelho; só quem pegou marca Entregue; Entregue não é Pago (Pago só do caixa, E17); nada baixa estoque. Parte 2: aba Histórico de pedidos (busca por número, mesa, data e hora, atendente, cozinheira, cliente, produto, canal, situação e valor) e linha do tempo de cada pedido (hora, quem, tempo entre passos, atrasos em vermelho, Imprimir, Baixar planilha). Atendente vê os em que trabalhou (Atendimento); caixa pelo app Caixa; supervisor só os do salão; gerente e dono todos (Gestão). Migração 0042 (só índice). Ficou para depois: filtros de caixa, forma de pagamento e Pago (E17), motoboy (delivery), ajustar os 60 s pela tela. Próxima: E16 (feita).
- **E14 (telas da produção, RC-10) completa em 04/12/2026, decisão 0035, PR 192 (migração 0040).** Tablet: cartões por pedido com cor e relógio pela hora do servidor, Fila / Iniciar / Pronto / Tudo pronto / Desfazer (30 s, mesmo tablet), campainha que repete enquanto há item Novo, bipe de atraso, som de item tirado, aviso "Som desligado" com Ativar som, faixa "Sem conexão". Tela de cada tablet escolhida em Estações (Tudo, Geral da cozinha, Por tipo, Elevador); cafeteria = tela "Por tipo" com o tipo Cafeteria. Elevador agrupa por mesa e tem Enviar. Gestão → Produção mostra as colunas ao vivo (só ver); a comanda do atendente mostra a situação de cada item. Aviso urgente ao supervisor quando um pedido fica 5 min em Novo. Hipóteses ajustáveis: limites das cores (3/6 min de espera; 70%/100% do preparo), 5 min do pedido parado. Pergunta aberta: quem opera a cafeteria. Próxima: **E15**.
- **E13 (aplicativo do atendente) completa em 04/12/2026, decisão 0034, em 3 partes.** Parte 1 (comanda gravada, envio por partes, mesas ocupadas, Meus pedidos, taxa de serviço) no PR 188; parte 2 (alterar item enviado com motivo, só o próprio, aviso ao supervisor, aba Alterações de pedidos, desistir da comanda; migração 0038) no PR 189; parte 3 (comanda pelo QR da mesa, RC-20; migração 0039) no PR da branch `feat/e13-qr`: supervisor gera o QR no mapa de mesas, cliente entra pelo celular (loja `/mesa/<código>`), marca, Encerrei, chama o atendente; atendente vê os celulares, confere em letra grande e envia por cliente ou junto. A loja passou a usar o banco (papel erp_app; só apaga no contador `limite_publico`). Ficou para depois: foto e alérgenos na página da mesa, etapas do preparo (E14/E16), dividir a conta e derrubar o celular ao pagar (E17), papel do banco só da loja (agenda). Próxima: **E14** (produção).
- **Novo jeito de trabalhar (03/12/2026, decisão 0032): SUSPENSO pelo responsável no mesmo dia; segue tudo em um chat só.** Fica guardado para quando ele quiser (melhor momento: E13/E14). Continua valendo: consertar o teste instável `preferencias.spec.ts` (letra grande, 16px x 18px). Plano guardado: maestro + até 2 obras + conferência. O responsável abre só o maestro (prompt P0 em `cerebro/frentes/prompts-maestro-e-obras.md`); o maestro abre as obras sozinho e junta um PR por vez. Manual `docs/06-maestro-e-obras.md`, quadro `cerebro/frentes/quadro-de-obras.md`. Só a E11 por enquanto. Falhas do CI até 03/12: 23 de 500, 12 de chats paralelos sem raia, o resto testes instáveis; aberto: `preferencias.spec.ts` (letra grande, 16px x 18px), pacote 2 do quadro.
- **Novo visual "Balcão" (decisões 0028 e 0030), partes 1 a 4 feitas em 25/11/2026:** casca e acabamento iguais ao protótipo A; telas Produtos, Funcionários, Ingredientes, Estoque e Fichas no formato do protótipo; abas novas Mesas, Novo pedido e Produção; tema claro/escuro e letra normal/grande por pessoa (sol/lua no topo, "Letra grande" no menu da conta). Frente: `cerebro/frentes/visual-limpo.md`.
- **Junção automática ligada (25/11/2026):** regra `main protegida` com testes obrigatórios; todo PR é aberto com auto-merge (squash). CI em 3 trabalhos paralelos (~3,5 min).
- Fase: **E02 (fundação) feita** no PR #4: monorepositório, banco, login e permissões no
  servidor, CI. Comandos no `CLAUDE.md`; bibliotecas na decisão 0010.
- **E03 (cargos, login e auditoria) feita** no PR #5 (merge a853254): matriz de cargos testada pela
  tela e pela API, cargo ativo, bloqueios, segundo fator, estação da cozinha. Revisão independente
  aprovada na 2ª rodada. Hipóteses da 0011 respondidas em 14/11/2026: atendente altera pedido (avisa supervisores),
  financeiro compra materiais, caixa com mapa de mesas. Cozinha fecha 23h, loja 23h30;
  horários de venda por categoria e canal no RC-09 (seção 2a): segunda fechado; delivery e
  categorias sempre à mão (com padrão); checklist de início do turno (RC-13, ideia nº 2).
- Tablet da cozinha: sai às 00h30, a cozinha estende 30 min até 4x, com bipe (migração 0003).
- Regra do responsável: nunca ignorar falha (CLAUDE.md); testes rodam em ordem embaralhada.
- **Regra do responsável (15/11/2026): ele nunca altera textos para colar.** Todo texto ou script que ele deve
  colar (chat novo, terminal) vai inteiro e pronto; se mudar, reenviar inteiro na sequência.
- **Fotos dos produtos** (pasta "E-MOTION" do marketing, 19/11/2026): 67 fotos feitas com IA, **aceitas** pelo responsável, mesmo as que divergem do prato. Preço do prato do dia = o da arte (cardápio de 18/11 desatualizado nisso); executivos do dia escolhidos à mão (S2), sem escala fixa. Detalhe em `cerebro/empresa/fotos-dos-produtos.md`; nada no repositório ainda.
- **Drive** (pasta "Claude"): 00 Referências, 01 Cliente, 02 Fiscal e contador, 03 Equipamentos, 04 Exportações,
  05 Fichas técnicas (Prontas, Para atualizar), 06 Cardápio e produtos, 07 Identidade visual, 08 Compras e notas,
  09 Planilhas para importar, e o documento LEIA-ME (criados em 15/11/2026). Caixa de entrada; a verdade é o repositório.
- **E04 (base visual e cascas) feita** no PR #11 (merge 858ad9f; decisão 0012).
- **E05 (avisos) feita** no PR #12 (merge 5a3ceac; decisão 0013): avisos por cargo ativo, unidade e
  turno, comunicados com confirmação de leitura, sino em todo app.
- **Ajuste da E05: turnos da equipe** (migração 0005): Turno 1 08h-15h30, Turno 2 15h30-23h30;
  cada um tem o próprio login e é do turno em que entrou (15h10 = Turno 1); margem de troca de
  30 min que os gerentes mudam na tela Gestão → Turnos (ação `horarios.gerenciar`); botão
  "Continuo no turno" com senha. 169 testes + 64 de tela; revisão aprovou na 4ª rodada.
  154 testes + 63 de tela; revisão reprovou 1x (corrigido) e aprovou.
- **E06 (homologação) feita** (PRs #15 e #16; decisão 0014): servidor no ar em
  `https://gestao.187-53-114-38.sslip.io` (certificado válido), preparado pelo responsável em
  15/11/2026; cada merge na main com CI verde aparece lá sozinho (o servidor puxa a branch
  `homologacao`, migra, confere e volta se falhar; o fluxo do GitHub espera a versão em
  /api/saude). Papéis separados do banco (app não apaga). Login de dono do responsável
  (nomes de empresa e loja de teste; ainda sem tela para mudar, vem na E20).
- **E07 (cadastros) em andamento** (ok do responsável em 15/11/2026), em 3 PRs: (1) unidades,
  conversões, ingredientes, fornecedores, locais de estoque; (2) categorias com horários, tipos de
  pedido e produtos; (3) importação de planilha (.xlsx, .csv e também **.html** com tabela, pedido
  do responsável), com relatório de erros por linha na tela, sem gravar até estar certo.
  Cardápio inventado até chegar o real; o responsável pode mandar atualizações a qualquer momento.
  Hipóteses: `cadastros.gerenciar` para dono, administrador e gerente geral; custo só com `custos.ver`.
  **Parte 1 feita** (PR 26, merge 05a65b2, no ar na homologação; migração 0006, decisão 0015;
  diário `diario/2026-11-15-e07-cadastros.md`). **Ideia nº 4 feita** (PRs 32 e 34: ajuda em cada campo e
  cadastro rápido; no ar na homologação). **Reforma visual feita** (PR 37, merge 65352af, aprovada pelo
  responsável e no ar na homologação às 15:15 UTC: dados com rótulo, selos, fundo sempre claro). **Ideia nº 5 feita** (PR 41; embalagens num bloco só, aprovado, PR seguinte, merge 58f00a2, no ar na homologação; migração 0008, adendo na decisão 0015): lista pronta de unidades (kg, g, L, ml, un, dz); conta por dentro segue em g/ml/un. **Ideia nº 6 feita** (PR 46, merge eac6ff2, no ar na homologação; migração 0009, decisão 0015 item 10): aba Embalagens (catálogo por tipo, padrão por fornecedor) e bloco recolhido no ingrediente; telas em `apps/gestao/app/cadastros/embalagens/` com LEIA-ME. **Aba Ingredientes** com a lista primeiro e janela "Adicionar ingrediente" (Rápido/Comum) (PR 48, merge 77986a6, no ar na homologação em 17/11/2026). **Parte 2 em andamento (17/11/2026):** PR 1 de categorias e horários de venda feito (PR 51, merge 1ce59cb; migração 0010, decisão 0016; telas `/cadastros/horarios` e `/cadastros/categorias`). Os 11 itens de unidade a confirmar estão com asterisco (PR 52; resposta do responsável em 22/11, lembrete agendado). Diário `diario/2026-11-17-e07-parte2-horarios.md`. Janela deslocada corrigida (PR 54, merge edb9e7d). **PR 2 tipos de produção feito** (PR 57, merge d9fdea1; migração 0011, decisão 0017; tela `/cadastros/tipos-producao`). Posição na lista no lugar do número de ordem (PR 61, merge 92d157d; adendo 18/11 da decisão 0012: campo que depende do que já existe mostra a lista). **PR 3 produtos feito** (PR 76, merge adfa12d, na homologação; migração 0012, decisão 0018; tela `/cadastros/produtos`). **E07 terminada (19/11/2026):** unidades confirmadas, escolha da unidade no cadastro rápido e tipos Porções, Salgados e Almoço (PR 107, migração 0013); **importar planilha** .xlsx/.csv/.html com erros por linha (PR 108, migração 0014, decisão 0020; revisor aprovou na 2ª rodada). **Passo 3, produtos completos (19/11/2026):** parte 1 preço do delivery (vazio = igual à loja), tamanhos por acréscimo e grupos de adicionais com mínimo/máximo, tela `/cadastros/adicionais` (PR 111, migração 0015, decisão 0021); parte 2 foto do produto no PostgreSQL, refeita pelo servidor com sharp em WebP ≤1200 px e ≤1 MB, sem EXIF (PR 112, migração 0016, decisão 0022; revisor aprovou na 3ª rodada); parte 3 combos por partes e opções, combo sem tipo de produção, cada opção vai para a sua tela (PR 113, migração 0017, decisão 0023). Regra única do preço `precoDoItem` (tela e servidor) e `calcularPrecoDoItem` pronta para a E11. **Passo 4, base do Clube na gestão feito (19/11/2026)** (PR 115, merge a0825ba; migração 0018, decisão 0024; tela `/clube` no app Gestão; permissões `clube.ver`/`clube.gerenciar` para dono, administrador e gerente geral; desconto do app, categorias, teto, horário, pontos, prêmios, presentes e campanhas, tudo editável, Clube nasce desligado; revisor aprovou com ressalvas, corrigidas). **Repositório público desde 19/11/2026** (decisão do responsável, para ter minutos ilimitados no GitHub Actions; os minutos grátis do mês tinham acabado): tudo no Git e no cérebro é visível a qualquer pessoa; segredos continuam só nos cofres (varredura de 19/11 sem nenhum). **E08 fichas técnicas feita (19/11/2026)** (PRs 118, 119 e 120; migração 0019, decisão 0025; tela Cadastros → Fichas técnicas): fichas de produto, tamanho, adicional e preparo da casa; versões imutáveis; consumo direto (ingredientes e preparos, fração exata, é o que a E11 baixa) e expandido (custo); pendências (incompleta não baixa); custo de referência e margem por canal com alerta; versão para a cozinha (1x/2x/3x); comparar versões; importar por planilha (conferir, gravar tudo, pular as com erro). Revisor aprovou na 4ª rodada. **Fichas reais da casa** (59) viraram planilhas no Drive "09 Planilhas para importar" (ingredientes.csv 168, produtos.csv 30, fichas.csv 15 preparos + 44 produtos, 222+ pendências); NUNCA entram no Git (repositório público). Ordem para importar: ingredientes → produtos (Cadastros → Importar planilha) → fichas (Fichas técnicas → Importar, marcando "gravar as boas"). **Ideia nº 13 feita (20/11/2026, PR 124):** toda importação (cadastros e fichas) deixa corrigir os erros ali mesmo no painel ("Corrigir aqui", conferir de novo, baixar a planilha corrigida) e avisa quando a planilha parece de outro tipo; regra: toda importação nova já nasce assim (adendos 0020 e 0025). Pendência técnica: ler .xlsx com texto compartilhado ainda expande tudo na memória (pôr teto do total lido). **S1 alergênicos feita (24/11/2026, PR 127; migração 0020, decisão 0026):** catálogo editável (lista inicial = hipótese pela RDC 26/2015 e 136/2017, confirmar com o responsável e nutricionista); ingrediente marcado contém/traços/não contém e "conferido"; prato herda pela ficha (preparos, opcionais à parte); na dúvida "em conferência", nunca "não contém" (inclui alergênico novo na lista, troca de nome/fornecedor, tela com lista antiga); revisor aprovou na 3ª rodada. Pendente: aviso ao gerente, selos no site/delivery. **E09 estoque feita (25/11/2026), completa a pedido do responsável, em 5 PRs** (decisão 0027): PR 1 núcleo (PR 129, migração 0021: lotes, em uso/guardado com passagem automática, movimentos imutáveis, custo médio, chave contra repetição, `consumirNaTransacao` para a E11) e PR 2 compras (PR 130, migração 0022: nota, foto da nota, correção de custo pela média, lista de entradas, saldo inicial por planilha com correção no painel) **juntados na main**; PR 3 produção de preparo com rendimento real e desfazer (`estoque.desfazer`, PR 131) e PR 4 contagem cega/rápida/inventário (PR 132, migração 0023; cega também no painel e nas mensagens para quem não é da gestão) **juntados na main** (revisor aprovou na 3ª rodada); PR 5 telas, 23 rotas e relatórios (PR 137, merge 9abe633: painéis /estoque e /estoque/salao com "Dar entrada", mudar de lugar entre áreas com "quem recebeu", contagens, compras, /estoque/custos com perdas, diferenças pelo valor lançado no fechamento e valor por área, CSV). Hipóteses confirmadas em 25/11/2026 (custo médio; gestão vê quantidades na contagem; **quem recebe confirma**). **Recebimento feito (PR 146, merge ae8b9c8; migração 0024; decisão 0027):** transferência entre áreas vai para "a receber" no destino; a pessoa indicada ou a supervisão do destino confirma (em uso/guardado) ou recusa (volta à origem); quem mandou nunca confirma nem recusa; contagem do item bloqueada nas duas áreas enquanto pendente; envio, confirmação ou recusa lançados depois de contar pedem recontagem. Revisor aprovou na 4ª rodada. **E10 reposição (ok do responsável em 25/11/2026):** parte 1 só regras (PR 158, merge 04b5eaa; migração 0025, decisão 0029: linhas saudável/emergência/abastecimento por item e área, estado e um aviso por cruzamento em `Lancamento.fechar()`, `itensParaRepor`, `sugerirLinhas`, worker de hora em hora para lote vencido). **Parte 2 feita (26/11/2026):** PR 166 (merge 16e7247): telas no visual Balcão (selo Repor/Emergência/Esgotou e chip "Para repor" no painel; bloco "Linhas de reposição" na gaveta do item com "Usar sugestão" e "dura até"; aba "Para repor" primeira em Compras, com CSV) e começo calado do ingrediente que nunca teve saldo (a primeira carga de linhas não vira centenas de "esgotou"); PR 167 (merge 5a939ef; migração 0028): urgente do estoque não visto em 15 min sobe ao superior (cozinha/salão -> gerente geral -> dono; hipótese dos 15 min), uma vez só; vários "entrou em reposição" num cartão só no sino. Revisor aprovou os dois. Fica para depois: aviso de preparo acabando, sugestão por dia da semana, horário de silêncio, subir ao superior em todo urgente (RC-18, frente de avisos), situação no aviso durante contagem cega (decidir). **Parte 3 (26/11/2026), desperdício por vencimento (ideia nº 15: D1, D7, D4a; migração 0029; `estoque-validade.ts`; seção na decisão 0029):** dinheiro em risco em 3 e 7 dias no painel (custos.ver), aviso "perto do vencimento" e "vencido parado" uma vez por lote e área (worker, só em turno), validade mínima por ingrediente com alerta na entrada. Revisor aprovou. Fica para depois: botão de ação nos avisos (a lista de avisos não traz `dados`), validade mínima na criação de ingrediente (só ao editar), resumo do dia. **Com isso a E10 termina.** **Ideia nº 16 versão 1 feita (26/11/2026, PR 171, merge b03c1a5, na homologação; revisor aprovou na 2ª rodada; ok do responsável; migração 0030, `etiquetas.ts`, seção na decisão 0029):** código de cada ingrediente e preparo gerado pelo nome (BAC, QMI, BCN, BA1), editável no cadastro; etiqueta BAC-001 em cada lote de compra, saldo inicial e produção (pelo banco, número nunca repete); "usa etiqueta" por produto; achar pela etiqueta no painel; "Use primeiro o BAC-001" nos avisos. Fica para a versão 2: QR impresso e câmera (RC-04); contagem lote a lote. Contagem cega: a lista de pacotes da área contada some da gaveta (decisão do responsável em 03/12/2026, opção A); avisos de validade esperam a contagem fechar. Pistas fechadas (PR 174, 03/12/2026, revisor aprovou na 2ª rodada): durante a contagem, para quem conta, o histórico do item some, a lista de entradas e a foto da nota não mostram quanto entrou, a busca pela etiqueta responde "em contagem" para qualquer número e o aviso do estoque do item some do sino (volta ao fechar). Pendente (já existia): lançar perda/mudança/bloqueio aceita ou recusa conforme a quantidade (tentativas aproximam o saldo, tudo registrado); contagem rápida mostra "Faltou numa venda"; relatórios de perdas e de contagens antigas dão pistas parciais. **E11 iniciada (03/12/2026, ok do responsável):** decisão 0031 (proposta) divide em 4 partes: 1 enviar para a produção (pedido = comanda, rodada, item, baixa única, tickets por tipo, outbox; migração 0031); 2 worker de entrega; 3 alterar/cancelar e vender sem saldo autorizado; 4 reserva. Hipótese: item sem ficha ou com ficha pendente vai para a cozinha sem baixa (registrado). **Parte 1 feita (PR 176, merge 3fe1c25, 03/12/2026; revisor reprovou na 1ª rodada por mesa grande não enviar, aprovou na 2ª):** migração 0031, `pedidos.ts` (`abrirPedido`, `lancarItem`, `tirarItem`, `enviarRodada`), 16 testes. Respostas do responsável (03/12/2026): supervisor ou gerente libera venda sem saldo (com a senha; parte 3); item sem ficha completa vai sem baixa (confirmado). **Parte 2 entrega à produção (03/12/2026, branch `feat/e11-entrega-producao`; migração 0032, `producao-entrega.ts`, decisão 0031 itens 10-14):** worker a cada 1 s trata a outbox por consumidor (janela 12 h, 5 erros desiste e avisa), oferece o ticket às telas (canal `producao_ticket`), repete o mesmo ticket (10 s dobrando, até 8 ofertas), alerta supervisor e gerente 30 s depois de criado sem confirmação (1 aviso por unidade a cada 5 min); rotas da tela `GET /api/estacao/tickets` e `POST /api/estacao/tickets/recebidos`. Revisor reprovou a 1ª rodada (busca lenta com histórico, limite de 200 travava alertas), corrigido. Hipótese: qualquer tela confirma (E14 exige a do tipo). **Parte 2 juntada** (PR 180, merge 6d4256c, na homologação). **Parte 3a venda sem saldo liberada (03/12/2026, branch `feat/e11-alterar-cancelar`; migração 0033; decisão 0031 itens 15-19):** `enviarRodada` com `liberacao {login, senha}`; só supervisor ou gerente geral da unidade; mesmo bloqueio do login (`conferirLoginESenha` extraída de `entrar`); baixa o que há e registra a falta; `pedido_rodada_liberacao` com cargo; resultado só com nomes do que faltou; delivery não libera. Revisor reprovou a 1ª (tentativa sem autor; dono liberava sem 2º fator), aprovou a 2ª. Parte 3a juntada (PR 182). **Parte 3b cancelar item enviado (03/12/2026, branch `feat/e11-cancelar-item`; migração 0034; `pedidos-cancelar.ts` `cancelarItemEnviado`; decisão 0031 itens 20-25):** "material serve" devolve ao lote de onde saiu (movimento `devolucao`, conta acumulada, falta repartida entre os itens da rodada, lote bloqueado recebe bloqueado); "não serve" = perda, estoque igual; pedido fechado recusa; alterar = cancelar + lançar (hipótese). Nenhuma rota antes da E14 (a cozinha ainda não vê o cancelamento). Revisor reprovou a 1ª e a 2ª, aprovou a 3ª. **Juntada** (PR 183, merge 3529f68, 03/12/2026). Aceito: sobra de 0,0001 entre itens da mesma rodada; teste da reposição com devolução fica para quando a reposição mudar. **Parte 4 reserva (03/12/2026, branch `feat/e11-reserva`; migração 0035; `reservarRodada`, `soltarReserva`, `estoque-reserva-saldo.ts`; decisão 0031 itens 26-30):** L = F - B - R; venda e liberação não gastam o reservado; envio converte a reserva da rodada; prazo 15 min vence sozinho; rodada reservada trava itens. Exemplos do RC-01 testados. Revisor aprovou na 3ª conferência (liberação sem saldo agora recusa se a falta é do reservado; antes da E26 fechar quem reserva/solta, chave e limite: item 31). **Parte 4 juntada (PR 184). E11 TERMINADA (03/12/2026):** critérios 1 a 7 do RC-01 cobertos por testes contra PostgreSQL real; 8 (3 s no terminal) e 9 (demonstração e inventário) dependem da loja, depois da E13/E14. Nada da E11 aparece na tela ainda (é a regra no servidor; as telas ligam na E13/E14). **E12 disponibilidade feita (03/12/2026, PR 186; migração 0036, decisão 0033; revisor aprovou na 3ª rodada):** o estoque decide o que está à venda (porções = livre ÷ ficha, tamanhos, adicionais, combo; selo "últimas unidades" até 3); botão Acabou/Voltou só da cozinheira (sai de todos os canais, aviso de contagem); horário de venda barra o lançamento no servidor; margem do delivery por item (gaveta do Estoque, gerente geral), vale também no envio sem reserva; venda liberada sem saldo pede contagem; telas: selos no Novo pedido, "O que está à venda agora" na Produção. Pendente: Acabou no tablet da estação (E14). Lição: testes de tela não podem depender da hora; suítes ao mesmo tempo precisam de bancos próprios (primeiro-acesso agora usa um por processo). Próxima: **E13** (esperar o ok do responsável; conferir `cerebro/agenda-de-sugestoes.md`).  Regra do código copiada na tela (`CodigoDaEtiqueta.tsx`, `comum.ts`): se mudar no domínio, mudar lá. Lição: `pnpm -s tipos` esconde o erro; rodar sem `-s` e olhar o código de saída. **Homologação não tem os logins fictícios** (gerente.geral etc. só existem na semente local): para testar, o responsável usa o próprio login e cria funcionários de teste. Testes instáveis corrigidos: sufixo aleatório repetia entre arquivos (trocava dígito por x); 23505 desconhecido não vira mais "nome repetido". Lição: worktree com atalho de node_modules entra no commit (o .gitignore agora ignora `node_modules` sem barra); testes de sessões em paralelo usam bancos próprios (`erp_meu_teste` etc.). **Ideia nº 12 registrada (19/11/2026):** app do cliente e Clube de benefícios (desconto pelo app, cadastro no primeiro QR, saída da mesa ao pagar), requisito `docs/requisitos/RC-21-app-do-cliente-e-clube.md`. **Ideia nº 11 registrada (18/11/2026):** comanda compartilhada pelo QR da mesa, requisito `docs/requisitos/RC-20-comanda-compartilhada-pela-mesa.md`; entra na E13, dados já na E11 (roteiro). **Marca E-MOTION aplicada a todo o sistema** (PR 79, merge abbb7aa, na homologação; decisão 0019; `cerebro/empresa/identidade-visual.md`). Conector do Google Drive ligado em 15/11/2026.
- **Site emotionjf.com.br (18/11/2026): RC-07 v2 proposto, aguardando "ok".** Domínio a comprar; cardápio sem preço; para empresas: coffee break, almoço corporativo, eventos no espaço (portfólio + orçamento que vira oportunidade na gestão); botão iFood e WhatsApp até o delivery próprio (`pedir.`); começa depois da E07, em 7 PRs (E25.1 a E25.7); 13 sugestões S1 a S13 no RC-07. Skill nova `pagina-publica`. Ampliado (ideia nº 9): Quem somos (missão, visão, valores, história), equipe toda no site ligada ao cadastro com autorização de imagem, e CMS completo; E25 agora em 7 PRs. Confirmado: editam o site dono, administrador e gerente geral; publicam só dono e administrador. **Sugestões S1 a S13 todas aprovadas (18/11/2026)**, cada uma com gatilho em `cerebro/agenda-de-sugestoes.md` (o hook de início mostra as pendentes; 📌 no roteiro).
- **Regra real da casa (18/11/2026): funcionário tem 15% de desconto nos produtos da loja.** Entra na E17 (RC-13 seção 3a, ideia nº 10): vale também no delivery próprio (sobre o total com frete, 📌 E26) e na sorveteria; não acumula: vale sempre o maior desconto; pago na hora ou na conta do funcionário (📌 E21; limite e fechamento: o responsável vai confirmar).
- **Fato novo (18/11/2026): todo o caixa da E-MOTION usa hoje o Mollsales**, obrigatório para os sorvetes pela 60 Sabores. Afeta RC-11, RC-13 e o plano de virada: **tratar em sessão própria** (pergunta à franqueadora no para-você-fazer).
- **Frentes paralelas** (15/11/2026): outro chat, com o modelo que o responsável escolher, pode cuidar
  de uma função só e falar com este pelo `cerebro/frentes/mural.md` (regras em `cerebro/frentes/README.md`).
  Aberta: **lista-de-compras** (Central de Compras, proposta aprovada; começa a LC1 depois da E07;
  migrações 0100+; RC-19 reservado para ela) e **fichas-tecnicas** (lê as fichas do Drive, sem código;
  lista de ingredientes em `cerebro/empresa/fichas-tecnicas/ingredientes.md`, 11 unidades divergentes do catálogo).
- SSH do servidor só por chave desde 15/11/2026 (PR #18), conferido pelo responsável.
- Travas: reforçadas (decisão 0009). Proteção de branch do GitHub não vale no plano
  gratuito; a trava do repositório é a única barreira automática.
- Contexto: aviso a cada 10% (de 1 milhão); no aviso, atualizar o cérebro em silêncio e pedir `/compact` só junto da próxima mensagem útil.
- **Regra do responsável (17/11/2026): menos interrupção.** Mensagem só com entrega pronta ou decisão dele, completa, sem picotar; sem avisos de andamento; sem "nada desta vez" (CLAUDE.md regra 2).
- GitHub: Caminho A (14/11/2026): plano gratuito, sem proteção de branch; a trava do
  repositório é a barreira. Rever antes da E23.
- **Modelos: tudo no Opus 5.5** (decisão do responsável, 15/11/2026): sessão e todos os subagentes; outro modelo só se ele pedir (`docs/05-uso-dos-modelos.md`).
- Aguardando: respostas do dono da empresa ao questionário em PDF (previstas para 14/11/2026).
- No ar (produção): **nada**. Homologação: **no ar** em `https://gestao.187-53-114-38.sslip.io` (dados de teste).
- Infraestrutura: VPS de homologação contratada na Hostinger em 14/11/2026 (KVM 2, IP
  187.53.114.38, Ubuntu 26.04 LTS), configurada na E06 (comandos no servidor: `erp situacao`,
  `erp registros`, `erp atualizar`).
  Produção e domínio: não contratados. Integrações validadas: nenhuma.
- **Diretriz do responsável (14/11/2026): a passagem para o sistema oficial tem que ser segura e
  tranquila.** Já previsto: ensaio na loja em paralelo ao sistema atual (Portão 1), nada no ar sem
  "Publique tudo", ensaio de backup e restauração. Falta: um plano de virada próprio (data, quem faz
  o quê, como voltar atrás, cadastros e saldos iniciais conferidos) antes da E23. Tratar em sessão própria.
- Identidade visual: será enviada depois; usar tema neutro configurável até lá.

## O que será construído (resumo)
1. Gestão interna com aplicativos por função (caixa, atendimento, cozinha, estoque, gestor).
2. Site institucional com páginas de produtos e área de contato para empresas.
3. Delivery próprio pelo site e por aplicativo instalável, do pagamento à cozinha.
Tudo sobre um núcleo único. Detalhes em `docs/01-visao-e-escopo.md`.

## O que ler conforme o assunto
| Assunto da sessão | Ler |
|---|---|
| Primeira sessão (T01) | Tudo em `docs/` e `cerebro/` |
| Pedidos, estoque | `docs/requisitos/RC-01-...`, `RC-09-...`, `modulos.md`, `docs/02-arquitetura.md` |
| Telas de produção, estimativa de tempo, avisos | `docs/requisitos/RC-10-...`, `RC-01-...`, `RC-04-...`, `docs/decisoes/0007-...` |
| Sorveteria 60 Sabores | `docs/requisitos/RC-11-...` |
| Cargos, permissões, login | `docs/requisitos/RC-12-...`, `docs/decisoes/0008-...` |
| Caixa | `docs/requisitos/RC-13-...`, `RC-17-...` |
| Entregas e motoboy | `docs/requisitos/RC-14-...`, `RC-08-...` |
| Financeiro, contabilidade, calculadoras | `docs/requisitos/RC-15-...`, `RC-16-...` |
| Histórico, busca, comunicação | `docs/requisitos/RC-17-...`, `RC-18-...` |
| Delivery, app do cliente | `docs/requisitos/RC-08-...`, `RC-01-...`, `fluxos-criticos.md` |
| Site institucional | `docs/requisitos/RC-07-...`, `cerebro/empresa/identidade-visual.md` |
| Fiscal, pagamento, financeiro | `docs/requisitos/RC-06-...`, `fluxos-criticos.md` |
| Telas e aplicativos internos | `docs/requisitos/RC-03-...`, `qualidade-operacional.md` |
| TVs e mídia | `docs/requisitos/RC-02-...` |
| Equipamentos e rede | `docs/requisitos/RC-04-...` |
| Servidor, publicação, backup | `docs/02-arquitetura.md`, `docs/decisoes/0004-...`, `cerebro/automacoes.md` |
| Ideias do cliente | `cerebro/ideias-do-cliente.md`, `docs/01-visao-e-escopo.md` |

## Histórico de sessões
| Data | Assunto | Resultado | Diário |
|---|---|---|---|
| 31/12/2026 (tarde) | Coordenação: segurança da loja e do worker, conciliação, LGPD | 802, 805, 806, 807, 809 e 810 juntados; 812 aprovado (falta o M1); 811 e 814 em revisão | `diario/2026-12-31-coordenacao-tarde.md` |
| 31/12/2026 (tarde, complemento 2) | Coordenação: extrato, S8e, LGPD, CSP sandbox, testes; P3 e aporte respondidos | 787, 797, 800, 801, 803 e 804 juntados; 798 e 802 reprovados; 805, 806 e 807 em revisão | `diario/2026-12-31-coordenacao-manha.md` |
| 30/12 tarde a 31/12/2026 manhã | Coordenação: E30 PR 5 a 11, E33 PR 6 e 7, segurança S5 a S9, testes; 4 decisões do responsável | 29 PRs juntados (748 a 791); 784, 787, 789 e 792 abertos; fila S7b a S11 | `diario/2026-12-31-coordenacao-manha.md` |
| 29-30/12/2026 (noite e madrugada) | Coordenação: E30 PR 2 e 3, auditoria, Clube, mesa, testes; decisões da E30 e do chamado | 18 PRs juntados (710 a 739); 10 abertos; responsável deixou o coordenador decidir pela recomendação | `diario/2026-12-30-coordenacao-noite.md` |
| 30/12/2026 (manhã) | Coordenação: S4 (grave, no 760), E33 PR 4, travas do cancelamento, caixa, preço do cartão; decisões 12 a 14 | 7 PRs juntados (749 a 757); caixa 409 barrado pelo modo automático | `diario/2026-12-30-coordenacao-noite.md` |
| 30/12/2026 (madrugada, depois do 743) | Coordenação: totem, G2, S2, E30 PR 4, E33, caixa, chamado | 741, 743, 719, 715, 696 e 745 juntados; 5 aprovados à espera do CI; 7 decisões da noite para o responsável conferir | `diario/2026-12-30-coordenacao-noite.md` |
| 30/12/2026 (fim da madrugada, depois do 746) | Coordenação: E30 PR 4 e 5, E33 PR 2 e 3, S3, caixa, chamado, Pix pago visto | 10 PRs juntados (730 a 750); 753, 755 e 756 à espera do CI; 748, 751 e 752 em correção; decisões da noite 8 a 11 | `diario/2026-12-30-coordenacao-noite.md` |
| 29/12/2026 (tarde, parte 2) | Coordenação: E30-E34 PR 1, segurança da loja, CI, LGPD | 12 PRs juntados (690 a 713); 13 em revisão; GitHub Pro assinado | `diario/2026-12-29-coordenacao-tarde-2.md` |
| 29/12/2026 (tarde) | Coordenação: senha, mesa, planos E30-E34, sondagem de segurança, TVs | 10 PRs juntados (683 a 699); 9 abertos; E30-E34 aprovadas; backup em 6 s | `diario/2026-12-29-tarde.md` |
| 27/12/2026 | Totem: fila da manhã (desde o PR 655) | 17 PRs juntados (654 a 639); 660 em conserto, 662 em revisão, A6 e A7 em construção; chave do Mercado Pago espera decisão | `diario/2026-12-27-totem-fila-da-manha.md` |
| 24/12/2026 | Clube fechado (troca e cortesia só na loja), E29 começou, pessoas de teste | PR 398 pronto e em revisão; E29 parte 1 em construção; pessoas de teste criadas | `diario/2026-12-24-clube-troca-na-loja.md` |
| 23/12/2026 | Clube parte 4, backup ligado, pessoas de teste, fotos na loja, ajustes do Clube | PRs 385 (Clube 4, 3ª rodada), 393, 389, 391, 392, 390, 394 (fotos na loja) e 396 (H44 a H59) juntados; backup contínuo ligado na homologação; guia de testes publicado | `diario/2026-12-23-clube-p4-e-backup.md` |
| 22/12/2026 | Fechamento de PRs (E28, Programador, Clube, testes instáveis) | PRs 372, 374, 366 e 365 (Clube 1 e 2) juntados; 377 aprovado, auto-merge; 363 com a causa achada; 378 em ajustes; Clube parte 3 começou | `diario/2026-12-22-fechamento-de-prs.md` |
| 16/12/2026 | Totens de autoatendimento (auditoria e arquitetura) | Auditoria só de leitura com evidências; ideia nº 20; decisão 0066 proposta; frente `totens.md`; sem código | `diario/2026-12-16-totens-auditoria.md` |
| 03/12/2026 | E12 disponibilidade | PR 186: disponibilidade calculada, Acabou/Voltou, horário no servidor, margem do delivery, telas; revisor aprovou na 3ª | `diario/2026-12-03-e12-disponibilidade.md` |
| 03/12/2026 | Falhas do CI e trabalho em vários chats | Causas achadas; decisão 0032 (maestro e obras), skills `abrir-obra` e `conferencia-geral`, quadro e prompts | `diario/2026-12-03-maestro-e-obras.md` |
| 18/11/2026 | Site emotionjf.com.br (planejamento) | RC-07 v2, ideias 8 a 10 (site, equipe, CMS, desconto de funcionário), sugestões S1 a S13 aprovadas com agenda, skill `pagina-publica`; sem código | `diario/2026-11-18-site-emotionjf.md` |
| 17/11/2026 | E07 parte 2, PR 1: categorias e horários | PRs 51 e 52 juntados (horários, categorias, asterisco nos itens a confirmar) | `diario/2026-11-17-e07-parte2-horarios.md` |
| 15/11/2026 | E07: cadastros (parte 1) | Ingredientes, fornecedores, conversões; PR 26 juntado; revisão aprovou na 3ª rodada | `diario/2026-11-15-e07-cadastros.md` |
| 15/11/2026 | Mod "Salão" do Claude (ferramenta, fora do ERP) | Construído e **cancelado pelo responsável no mesmo dia**; tudo removido do repositório | `diario/2026-11-15-mod-salao.md` |
| 13/11/2026 | Preparação do projeto (F0) | Instruções, requisitos, cérebro, skills e travas criados | `diario/2026-11-13-preparacao-do-projeto.md` |
| 14/11/2026 | T01 parte 1 (E01): conferência e teste das travas | Estrutura juntada na `main` (PR #1); trava de `producao` bloqueou; 2 brechas e 3 propostas | `diario/2026-11-14-t01-conferencia.md` |
| 14/11/2026 | E06: homologação | Servidor por script, publicação automática, papéis do banco; revisão aprovou com ressalvas (corrigidas) | `diario/2026-11-14-e06-homologacao.md` |
| 14/11/2026 | E05: avisos | PR #12 juntado; avisos por cargo e turno, comunicados com leitura; 154 testes + 63 de tela | `diario/2026-11-14-e05-avisos.md` |
| 14/11/2026 | E04: base visual e cascas | Lançador e 7 aplicativos por cargo; 128 testes + 56 de tela | `diario/2026-11-14-e04-cascas.md` |
| 14/11/2026 | E03: cargos, login e auditoria | PR #5 juntado; 99 testes + 24 de tela; revisão reprovou 1x (corrigido) e aprovou | `diario/2026-11-14-e03-acessos.md` |
| 14/11/2026 | E02: fundação técnica | Monorepositório, banco, login/permissões, CI; revisão independente achou 1 defeito grave (corrigido) | `diario/2026-11-14-e02-fundacao.md` |
