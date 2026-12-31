# 2026-12-31: coordenação, de 30/12 à tarde a 31/12 de manhã

- Assunto da sessão: coordenação (E30 Financeiro, E33 Painéis, segurança da loja online, caixa, testes).
- Branch / PR: vários (lista abaixo). Nada publicado em produção.

## O que foi pedido
Seguir a fila da E30 e da E33, fechar a segurança da loja online (S5 a S9) e responder as perguntas do financeiro.

## O que foi feito
- **E30 Financeiro** (na `main`): 748 (PR 5, tela de contas a pagar), 765 (PR 5b, aviso de vencimento; 0205), 768 (PR 6, compra
  vira conta; 0212), 771 (PR 7, despesas fixas e rateio; 0214), 772 (PR 7b, tela), 774 (PR 8, motoboy vira conta; 0219), 775 (PR 9,
  sócios; 0220; não publicar sem o 9b), 782 (PR 9b, tela dos sócios), 780 (PR 10 / T6a, pagamentos sem caixa no Faturamento; 0224;
  cartão "Recebido no total"), 785 (PR 11, taxas e valores a receber; 0229), 786 (resumo do dia das contas atrasadas; 0230).
  Hipóteses na 0079: D33 a D99; D100 a D104 vêm no PR 789.
- **E33 Painéis**: 761 (PR 6, estoque), 766 (leves), 767 (PR 7, salão), 770 (textos). Falta só o PR 5 (margem), que depende da E32 (em pausa).
- **Disponibilidade**: 758 (mínimo do grupo; combo vende até zerar, H162). **Pix**: 753 (restos do pago visto; 0207).
- **Segurança da loja online**: 764 (S5; 0211), 769 (S6; 0213), 773 (S7a; 0215), 776 (volta manual da 0215 na skill `publicar`),
  777 (S8a; 0221), 778 (S8b; 0222), 781 (S8c; 0223), 788 (S8d; 0226), 790 (S9, sem migração).
- **Testes**: 779 (teto da senha numa loja só dele, virada UTC), 783 (contagem cega isolada), 791 (entrar espera o JavaScript).
- Achados graves fechados: a loja invadida encerrava o Pix de outro cliente (773); escondia a alergia (777, 778, 781, 788).

## O que foi decidido (e por quê)
- Responsável (31/12): contas atrasadas, "um aviso para cada e um aviso com resumo" (786); vencimento da compra sem data, "manual,
  combina com cada fornecedor" (prazo por fornecedor no 789; sem prazo, 30 dias e aviso); compra sem custo "pode gerar aviso" (789);
  correção do caixa "Pode sim!" (784, commit bbc3cf81 do maestro).
- Maestro (reversíveis, nas decisões): aporte do sócio só no banco ou cofre, retirada e pró-labore podem ser no cartão da empresa
  (aberto ao responsável); dia do pagamento sem caixa = dia da gravação do Pago (D70); sem "Vence em" nem prazo: 30 dias (D37);
  aporte em vigor conta como pagamento, trava a conta e tem de ser igual ao valor; S10 opção 1 (o worker sorteia e envia, o banco confere).
- 787 (extrato OFX/CSV): recusar CSV com coluna a mais ou a menos; recusar outro formato em período que se cruza; estorno da importação;
  recusar FITID igual com descrição diferente.
- 789: aviso da compra sem valor também ao gerente, prioridade normal, texto "não lance à mão"; custo zero = bonificação, sem aviso.

## O que ficou pendente
- Em andamento: 784 (caixa, 3ª rodada do revisor), 787 (reprovado, em correção; 0232), 789 (aprovado com leves; 0231), 792 (E30 PR 12, em revisão).
- Fila da segurança: S11 (0235 se precisar; o worker conseguia criar sessão de sócio), S8e (0227), S8f (0228), S10a (0233),
  S10b (0234; o e-mail real não pode ser ligado antes dele), S7b (0216), S7c (0217), S7d (0218). Teste: `migrar` até a versão N.
- A loja nova precisa subir junto com as migrações 0215, 0221, 0222, 0223 e 0226; a volta é manual (receita na skill `publicar`).

## O que deu errado ou surpreendeu
- Vigiar: `caixa.spec` "fechamentos e cofre no celular" (ERR_ABORTED uma vez, sem causa); `clube.spec` (uma falha no 748, hipótese
  corrida); `producao-telas` "histórico grande" (limite de 60 s); `migracao-0120` e `migracao-0151` (180 s, até o `migrar` até N).
- 787 reprovado: CSV com coluna a mais ou a menos gravava valor errado.

## 👉 Ficou para o responsável
Banco de cada cartão de crédito (P3); mais de uma maquininha com taxas diferentes (D71); maquininha devolve a taxa na devolução (D79);
cabeçalho do CSV do extrato (Itaú, Mercado Pago, Unicred; R2); confirmar aporte e retirada; vídeos TESTE1 a TESTE6 na TV; gerente
receber o aviso da compra sem custo. Detalhe em `para-voce-fazer.md`.

## Skills usadas / skill que valeria criar
`encerrar-sessao` (modo compactar).

## Complemento (31/12)
Depois do PR 793. Nada publicado em produção.
- **Entrou na `main`** (conferido no GitHub): 784 (caixa: 409 com código, aba antiga bloqueada, turno obrigatório no servidor;
  autorizado pelo responsável), 795 (caixa parte 2: turno e operador também no abrir, na quitação do funcionário e no Pago do
  motoboy; sem recusa falsa na auditoria), 794 (testes de migração até a versão N, cerca de 7x mais rápidos), 785 (E30 PR 11; 0229),
  792 (E30 PR 12, tela de valores a receber e taxas), 786 (resumo das atrasadas; 0230), 789 (prazo do fornecedor e aviso da compra
  sem valor; 0231; aviso também ao gerente, prioridade normal; custo zero = bonificação, sem aviso nem conta), 788 (S8d; 0226),
  790 (S9, worker sem senhas), 796 (S11a: worker sem escrita em identidade e sessão; funções SECURITY DEFINER negadas por padrão;
  fecha o A4, em que o worker conseguia criar sessão de sócio), 791 (entrar espera o JavaScript), 783 (contagem cega isolada).
- **787** (E30 PR 13, importar extrato; 0232): **ainda não entrou** (conferido em 31/12: aberto, auto-merge ligado depois da 3ª aprovação).
- **Em andamento**: 797 (S8e; 0227) reprovado: B1 `clube_entrada_conferir` e o gatilho de ofertas rodam como dono; B2 regressão no
  "Sair". S8g novo (0237), logo depois do S8e: `loja_pedido` com a conta da vítima (gasta os pontos dela), inscrição de aviso e funções
  que recebem só o número da conta. Fila da loja: S8e, S8g, S8f (0228), S10a (0233), S10b (0234), S7b (0216), S7c (0217), S7d.
  Worker (outro construtor): S11a-2 (0235; gatilhos em `cliente_codigo`, `loja_codigo_funcionario` e `mesa_sessao_evento`, privilégio
  padrão e procedure) e S11b (0238; `limite_tentativa` primeiro, depois as tabelas de dinheiro). E30 PR 14, conciliação (0239), depois
  do 787, leva os leves do 787. 798 (E30 PR 18, resultado do mês, só leitura, D111 a D128; sem migração) em revisão. Em construção:
  download de anexos e comprovantes sem `sandbox`; teste instável do totem (previsão em minutos).
- **Decisões do maestro** (reversíveis): S10 opção (b) para o `precisa_cadastro`, que fecha no S10b. Extrato: CSV com coluna a mais ou
  a menos é recusado; formato diferente em período que se cruza é recusado; estorno da importação por geração; reenviar o arquivo
  completa as linhas que faltam. Caixa: turno e operador obrigatórios nas rotas.
- **Perguntas abertas ao responsável**: as mesmas de antes (P3, D71 e D79, R2, aporte e retirada no cartão, gerente no aviso da compra
  sem custo). D71 e D79 ainda sem resposta.
- **Migrações**: na `main` até a 0231 (a 0232 entra com o 787). Reservas: 0216, 0217, 0218, 0227, 0228, 0232, 0233, 0234, 0235, 0237,
  0238, 0239. Livre: 0236 (o PR 18 não usou).

## Complemento 2 (31/12 tarde)
Depois do PR 799. Nada publicado em produção.
- **Entrou na `main`** (conferido no GitHub): 787 (E30 PR 13, importar extrato; 0232), 797 (S8e: a loja grava só em nome do próprio
  cliente; 0227), 800 (teste do totem), 801 (CSP sandbox nos arquivos enviados), 803 (LGPD: "Apagar a conta" só responde "apagada"
  depois de conferir no banco), 804 (teste dos downloads). 794 e 795 já estavam no complemento anterior.
- **Respostas do responsável**: P3, um cartão de crédito de cada banco (Itaú, Mercado Pago, Unicred). Aporte: o sócio põe dinheiro
  normalmente, para o fluxo de caixa e para pagar gastos, porque a empresa ainda não dá lucro; a regra do aporte fica como está.
- **Em andamento**: 798 (E30 PR 18, resultado do mês) reprovado na 2ª rodada pela D114 pedida pelo maestro, que contava em dobro;
  a D114 volta ao original (a compra do estoque só conta pela saída do estoque), com limite e aviso. 802 (E30 PR 14, conciliação;
  0239) reprovado: B1 sinal do par, B2 limite das sugestões. 805 (S11a-2; 0235), 807 (S11b; 0238) e 806 (S8g; 0237; ponto delicado
  `loja_e_quem_chama`) em revisão. **Regressão na `main` vinda do 796**: a conferência do Pix do caixa pelo worker falha (FOR SHARE em
  `caixa_sessao`); o 807 corrige. Fila da loja: S8f (0228), S10a (0233), S10b (0234), S8h (0241, contadores), S8i (leituras de
  qualquer conta), S7b (0216), S7c (0217), S7d. Depois do S8g: PR da LGPD `fix/lgpd-mudar-dados-corrida` (0240, função
  `loja_conta_esta_apagada`). PR 15 (tela da conciliação) depois do 802: mostra só o saldo informado pelo banco; a comparação com o
  saldo calculado fica para o PR 17. PR 6b (compras no cartão e fatura dos 3 cartões): destravado pela P3, ainda não começou.
- **Decisões do maestro** (reversíveis): D114 original (DECISÃO 34). Conciliação (DECISÃO 35): observação obrigatória no depósito do
  cofre, lista dos depósitos, novo par "aporte de sócio", L1 de cobertura, L2 de conferir de novo. Pró-labore: quem não tem
  `financeiro.socios` vê só até o resultado da operação (R6).
- **Perguntas abertas ao responsável**: D71 e D79 (maquininhas); R2 (primeira linha do CSV de cada banco); depósito do cofre (lançar
  antes ou marcar na hora); teste do vídeo na TV.
- **Migrações**: na `main` até a 0232. Reservas: 0216, 0217, 0218, 0225 (sem uso), 0228, 0233, 0234, 0235, 0237, 0238, 0239, 0240,
  0241. Livre: 0236.
- **O que deu errado**: o disco chegou a encher; o maestro removeu 26 worktrees antigos e o disco ficou em 36%.
