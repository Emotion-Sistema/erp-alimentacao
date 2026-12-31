# 👉 Para você fazer

Lista viva do que depende do responsável. O Claude acrescenta e marca como feito.

## Faxina do código (25/12)

- [x] ✔ 26/12 (aprovadas as 44 melhorias e os 16 defeitos) Dizer os números que aprova no relatório da faxina.
- [x] ✔ 26/12 (12 px; apagar; sim; fazer todas as "talvez") Decidir quatro coisas pequenas da faxina:
  1. Espaçamento das telas da gestão: 12 ou 16 px (hoje muda conforme o caminho por onde a tela é aberta). Recomendação: 12, o da lista padrão.
  2. Os 19 arquivos de fotos antigas do layout, que o CI só pula (cerca de 1.900 linhas): apagar ou guardar. Recomendação: apagar, menos o que a
     skill `tela-da-gestao` usa.
  3. PR que só mexe em `cerebro/` ou `docs/` roda todos os testes do sistema e atrasa a fila: pode passar a rodar só o básico? Recomendação: sim.
  4. As melhorias "talvez" (45 a 73): fazer alguma? Recomendação: só a 65 (teste da ordem das migrações).

## Backup mais rápido (28/12, PR 679)

- [x] ✔ 29/12 (conferido no servidor: completo em 6 s; antes 22-24 min) Na segunda-feira de manhã, depois do backup completo de domingo, conferir o tempo que ele levou na homologação; o Claude pode olhar o log se você pedir.

## Testes e decisões de 29/12

- [ ] 👉 Testar a senha impressa com a impressora do balcão: fazer um pedido no balcão e ver se o papel de 80 mm sai com a senha e o QR do Acompanhe legíveis.
- [ ] 👉 Testar o aviso "Senha pronta" no celular, num Android e num iPhone:
  1. Fazer um pedido no balcão e abrir no celular o QR do Acompanhe da senha impressa (no iPhone, com o app instalado na Tela de Início).
  2. Tocar "Avisar no celular" e aceitar o aviso.
  3. Deixar a senha Pronta na cozinha e ver se chega "Senha ... pronta" e se o toque no aviso abre o Acompanhe.
- [ ] 👉 Testar o navegador da Smart TV das senhas:
  1. Abrir o navegador da TV e entrar em `/painel`; parear com o código que aparece.
  2. Ver se as senhas aparecem.
  3. Tirar a TV da tomada, religar e ver se o painel volta sozinho, ainda pareado. Se falhar, a alternativa é 1 aparelho Izy Play (pesquisa no PR 699).
- [ ] 👉 Testar os vídeos do pendrive numa TV de produtos (o coordenador mandou no chat o ZIP com 6 variantes, TESTE1 a TESTE6):
  1. Descompactar o ZIP e copiar os 6 vídeos para um pendrive; ligar o pendrive na TV de produtos.
  2. Abrir cada vídeo (TESTE1 a TESTE6) pelo reprodutor da TV e deixar tocar até o fim.
  3. Anotar, para cada um, se abriu, se travou e se as cores aparecem certas. Contar ao Claude o que viu.
- [ ] 👉 (Quando quiser) Dar o "ok" (ou corrigir) nas hipóteses H1 a H6 da decisão 0080 (vídeo do pendrive das TVs).
- [ ] 👉 (Quando quiser) Dar o "ok" (ou corrigir) na hipótese H-G4-1 da decisão 0034 (limites da página do QR inválido da mesa; texto no PR 710).
- [x] ✔ 29/12/2026 (respondidas pelo responsável) 4 perguntas:
  1. Clube: o presente de boas-vindas também entra quando o caixa marca Pago num pedido "pagar na entrega"? **SIM.**
  2. E30 D1: contas e saldo inicial: **só administrador e sócios.**
  3. E32/E33 H1: **confirmada** (o gerente vê o CMV em R$ da área dele e as vendas em R$ de Hoje, Ontem e 7 dias; Mês e período
     livre só os sócios).
  4. Chamado do garçom pela mesa: **aprovado** na versão nova: o primeiro chamado na hora; "pedir a conta" sempre na hora; outros
     motivos juntos a cada 2 min; sem resposta em 3 min, reaviso e supervisor/gerente; 6 min urgente; repetido conta como um; o
     cliente vê o estado verdadeiro do chamado.
- [x] ✔ 29-30/12/2026 (respondidas pelo responsável) 6 perguntas:
  1. E30 P1: quem aprova contas a pagar? **"Programador aprova"** (sócios e programador).
  2. Clube, caso raro do brinde de boas-vindas: **"Ganha no próximo".**
  3. Conta paga no cartão de crédito da empresa: **fica paga no dia** (a fatura do cartão vira outra conta a pagar).
  4. Quem pode estornar o registro de um pagamento de conta: **quem registrou**, com motivo.
  5. Chamado do garçom (H-G4-3): **"Normal no começo"** (1º aviso e reforço dos 3 min normais; urgente aos 6 min).
  6. Registrar a correção do caixa (sangria e suprimento sem lançar em dobro, PR 732): **autorizado** ("Pode registrar o caixa").
  Às ~03h de 30/12: "se aparecer alguma pergunta, responda o que vc recomendar e amanhã me fala".
- [x] ✔ 29/12/2026 (assinado pelo responsável; o limite de jobs do Actions ao mesmo tempo passa de 20 para 40, pela documentação do GitHub) 👉 (Opcional) Decidir se assina o GitHub Pro: hoje a conta Free roda 20 jobs ao mesmo tempo e cada PR usa 14; o Pro dá 40. O preço não foi confirmado.

## Decisões da noite de 30/12

- [ ] 👉 Conferir as decisões tomadas por mim durante a noite de 30/12 (você autorizou: "responda o que vc recomendar e amanhã me fala").
  Para cada uma, responda "ok" ou diga o que mudar (detalhe no diário `diario/2026-12-30-coordenacao-noite.md`, seções "Madrugada de 30/12", "Fim da madrugada de 30/12" e "Manhã de 30/12"):
  1. Brinde de boas-vindas: pedido pago enquanto o presente está de pé também ganha a marca; cancelado o 1º, o próximo pago ganha.
  2. Totem: "fim desta tela" só se a cobrança é do pedido exatamente como está; senão pergunta "Senha do pedido anterior… É seu?".
  3. Estorno do pagamento de conta: quem registrou OU os sócios e o programador.
  4. Pix do totem "aguardando" 30 min depois do pago visto: a gerência é avisada.
  5. Pago visto no totem espera no máximo 30 min; depois cancela o pedido, o pagamento tardio vai para devolução e o totem libera.
  6. Chamado do garçom: aceita normal ou urgente no chamado da loja; um par de reforços por chamado.
  7. Conta a pagar com desconto de 100%: aceita.
  8. Aviso de vencimento das contas a pagar também no dia em que a conta vence ("vence hoje").
  9. Tela das contas a pagar com a mesma proteção do caixa contra lançar em dobro; visões por parcela; nova parcela no último dia do mês.
  10. Cartão do público: cada adicional conta no máximo 1 vez no preço (o pendrive igual).
  11. Cancelamento: uma ordem única das travas em todos os caminhos (cobrança, pedido, estoque, fatura do convênio, conta do Clube).
  12. Caixa: sangria ou suprimento já lançado responde 409 com o código `ja_lancado`; a aba antiga fica bloqueada se o operador mudou.
  13. Venda perdida (E33): o tempo sem venda de um produto é a união dos intervalos (loja e delivery não contam em dobro); a estimativa
      soma os canais; período aberto termina na última ronda se ela tiver mais de 15 min; o financeiro vê só o tempo e o valor em R$.
  14. Mínimo do grupo obrigatório: conta "vezes por item" no balcão e no pendrive; 1 vez na loja, delivery, mesa e totem; nas porções
      vale a N-ésima melhor opção. O site recusa opção de combo inválida como o cardápio; o site sem estoque é aceito.
- [x] ✔ 31/12/2026 ("Pode sim!"; virou o PR 784) Autorizar registrar a correção do caixa (409 com código e aba antiga bloqueada): o modo automático barrou o registro.
- [ ] 👉 E33 pergunta 5: a casa lança a sobra de produção como perda "Sobra descartada"?

## Decisões e perguntas de 31/12

- [x] ✔ 31/12/2026 (respondidas pelo responsável) 4 decisões:
  1. Contas atrasadas: **"Um aviso para cada e um aviso com resumo."** Feito no PR 786.
  2. Vencimento da compra sem data: **"É possível isso ser manual? Daí combina direto com cada fornecedor."** Vira o prazo por
     fornecedor (PR 789). Sem prazo cadastrado, vale 30 dias e sai um aviso.
  3. Compra sem custo: **"Pode gerar aviso."** (PR 789).
  4. Correção do caixa: **"Pode sim!"** (PR 784).
- [x] ✔ 31/12/2026 (respondido: um cartão de crédito de cada banco, Itaú, Mercado Pago e Unicred; destrava o PR 6b) Dizer de qual
  banco é cada cartão de crédito da empresa (pergunta P3 do financeiro).
- [ ] 👉 Responder sobre as maquininhas de cartão do caixa (D71 e D79):
  1. O caixa usa mais de uma maquininha, com taxas diferentes? Responda "sim" ou "não"; se sim, quantas.
  2. Quando uma venda no cartão é devolvida, a maquininha devolve a taxa? Responda "sim", "não" ou "não sei".
- [ ] 👉 Mandar a primeira linha (o cabeçalho) do arquivo CSV do extrato de cada banco: Itaú, Mercado Pago e Unicred (R2):
  1. No site ou aplicativo de cada banco, baixe o extrato em CSV (qualquer período curto).
  2. Abra o arquivo e copie só a primeira linha, a dos nomes das colunas.
  3. Mande essa linha ao Claude. Não mande as outras linhas: elas têm valores e nomes reais.
- [x] ✔ 31/12/2026 (respondido: o sócio põe dinheiro normalmente, para o fluxo de caixa e para pagar gastos, porque a empresa
  ainda não dá lucro; a regra do aporte fica como está) Confirmar (ou mudar) a regra do aporte e da retirada dos sócios.
- [ ] 👉 Dizer como fica o depósito do dinheiro do cofre no banco, na conferência do extrato (conciliação, PR 802):
  1. Pense no dia em que alguém leva o dinheiro do cofre para depositar no banco.
  2. Escolha uma das duas formas: **"antes"** (o depósito é lançado no sistema antes, e depois só é conferido com o extrato) ou
     **"na hora"** (o depósito é marcado na hora em que aparece no extrato do banco).
  3. Responda ao Claude "antes" ou "na hora". Se não souber, diga "não sei".
- [ ] 👉 Confirmar se o gerente pode receber o aviso da compra sem custo (o aviso mostra só o fornecedor e a data, sem valor).
  Se não quiser que o gerente receba, avise; se estiver bom, não precisa fazer nada.
- Teste dos vídeos do pendrive na TV (TESTE1 a TESTE6): continua aberto, no item da seção "Testes e decisões de 29/12".

## Portão 3 (27/12)

- [ ] 👉 Nos primeiros dias de uso real, alguém da equipe acompanha de perto o totem e a cozinha (o ensaio do Portão 3 foi dispensado).

## Senha do dia no pedido do app (26/12)

- [ ] 👉 Dar o "ok" (ou corrigir) nas hipóteses H130 a H137 da decisão 0066 (PR `feat/senha-pedido-app`, migração 0147). A
  H133 (o pedido pago inteiro pela empresa do convênio também ganha senha) já foi decidida pela sessão principal em 26/12,
  como recomendado; dá para voltar atrás se quiser.

## Totem com a Mercado Pago Point (27/12)

- [ ] 👉 Mandar ao Mercado Pago a mensagem que está pronta na página "Andamento do ERP" (agora até a pergunta 11).
- [x] 👉 Decidir onde fica a chave do Mercado Pago (caminho 1, 2 ou 3; recomendado 2) — está na página Andamento do ERP. — respondido: caminho 2 (27/12)
- [ ] 👉 Ao escolher o aparelho do totem: garantir que o modo quiosque não apague cookies nem dados ao reiniciar (o totem perde o vínculo se apagar).
- [ ] 👉 Quando chegar a hora (a sessão avisa): criar no painel do Mercado Pago as credenciais `ERP_MP_POINT_TOKEN` e
  `ERP_MP_POINT_SEGREDO_AVISO` e guardá-las pelo formulário seguro que a sessão abrir. Nunca colar no chat.
- [ ] 👉 Acrescentar a linha `ERP_CHAVE_ACOMPANHE=` (sem valor) ao `.env.example`. Item para quem pode ler esse arquivo (as sessões do
  Claude não leem arquivos `.env*`).
- [ ] 👉 Responder se o totem deve aceitar só 1 cobrança aberta por vez (hoje são 2, hipótese H40; motivo: um caso raro do PR 645).
  Não precisa fazer nada agora: o coordenador pergunta na página.

## Agora (para começar)

- [ ] 👉 (24/12, GUARDADO PARA O FIM DO SISTEMA, decisão do responsável: "quando terminarmos tudo que está programado
  para o sistema eu vejo todas as pendências que cabem ao contador e retorno") Contador, lista consolidada:
  (1) Clube na nota: RESPONDIDO em 25/12 (desconto e prêmio como desconto no item: sim; pontos não usados: não).
  (2) Delivery em MG (RICMS/2023 Anexo V: art. 27 §5º NFC-e na entrega em domicílio só com operações internas; art. 29
  VIII a item 3 exige CPF e endereço do cliente na entrega; art. 29 VIII d forma de pagamento e troco; art. 32 nota não
  muda; art. 40 cancelamento só sem circulação, prazo do Ajuste SINIEF 19/16): precisa pedir CPF em todo pedido de
  entrega? quando emitir no pagar na entrega e o que fazer se o cliente pagar diferente na porta? MG aceita o evento de
  conciliação financeira (NT 2023.004)? como lançar a taxa de entrega? Pix na maquininha = Pix ou cartão?
  (3) A mensagem da nota fiscal ao dono e ao contador (regime, NCM/CFOP/CST, CSC, contingência, envio mensal).
  Ao terminar o sistema, o Claude junta tudo num documento só para o responsável mandar.
  (25/12) Lista única pronta para enviar no fim: `docs/contador/pendencias-consolidadas.md` (com o que já foi respondido).
- [x] ✔ 24/12 (H79 aceita pelo responsável, com o aval do jurídico; fonte: status da decisão 0072 e
  `00-estado-atual.md`, 24/12 fim da tarde) (24/12) Clube H79: "ok" (aceitar por ora) ou "impedir" (conta apagada e
  recriada com o mesmo CPF ganha a cortesia de novo no mesmo ano). Antes de ir ao ar.
- [x] ✔ 24/12 (respondido na página; fonte: status da decisão 0073 e `00-estado-atual.md`, 24/12 fim da tarde: H19 os
  sócios definem na gestão a regra do motoboy e a taxa/tempo por bairro, e o valor é calculado pela regra; H21 pagar na
  entrega: sim, dinheiro, maquininha e Pix na maquininha; H15 mapa: depois. Antes do ar os sócios ainda cadastram a regra
  e os bairros) (24/12) Entregas: quanto o motoboy recebe; bairros com taxa e tempo; pagar na entrega (sim/não, como);
  serviço de mapa (agora não). Na página de acompanhamento.
- [x] (24/12, noite) **E29 Entregas, decisão 0073:** hipóteses aprovadas pela autorização de 24/12 à noite ("Faça o que for
  melhor e o que recomenda"), menos H15, H19 e H21 (abertas, item acima; respondidas em 24/12, ver o item acima).
  Se quiser mudar alguma, diga o número.
  As principais, em palavras simples:
  1. H2: o atendente leva o pedido de entrega pronto ao caixa e toca "Levei ao caixa"; só então o caixa monta a saída.
  2. H3: o pedido de entrega só fecha quando o motoboy toca Entregue na porta do cliente.
  3. H5 e H6: só motoboy que entrou no aplicativo (no turno) recebe saída; até 6 pedidos por saída.
  4. H8: o caixa tira um pedido do motoboy só antes de ele sair.
  5. H11 e H12: o motoboy vê o endereço e os itens; o telefone só aparece depois do "Saí", com Ligar e WhatsApp.
  6. H14 e H15: o tempo de entrega continua o fixo por bairro (tela Loja online); nenhum serviço de mapa por enquanto.
  7. H16: a parte 1 só vai para o ar junto com a parte 2 (o código de 4 dígitos).
- [ ] 👉 (24/12) **E29 parte 2 (código da entrega), quando os PRs das partes 1 e 2 entrarem na homologação**: fazer um
  pedido de entrega pela loja, entrar como motoboy no celular e como caixa no computador. Depois do "Saí", a página do
  pedido mostra 4 números. No celular: Entregue, digitar um código errado (aparece "Restam 2 tentativas"), depois o certo
  (o pedido fecha). Num segundo pedido, errar 3 vezes: o caixa vê "Código travado" em Motoboys e libera com o motivo.
- [x] ✔ 24/12 ("Restante ok"; H75: ainda é teste) Clube: responder "ok" (ou o que mudar) às hipóteses H73 a H78 da decisão 0072 (pendência na página de
  acompanhamento).
- [ ] 👉 (24/12, opcional) O servidor da homologação pede reinício ("System restart required"): num momento calmo, no
  terminal do servidor, `reboot`; o sistema volta sozinho em 1 a 2 minutos.
- [x] ✔ 24/12 (feito; 12 pessoas criadas) (23/12) Pessoas de teste (PR 389 já na main e na homologação): no terminal do servidor da homologação, rodar
  `erp pessoas-de-teste` uma vez e mandar a foto da tabela que aparece (sem senha nenhuma na foto nem no chat).
- [ ] 👉 (23/12) Logo depois, entrar com **teste.administrador**, **teste.socio.gerente** e **teste.programador** e
  configurar o aplicativo autenticador em cada um (a senha de teste é conhecida e a homologação está na internet).
- [ ] 👉 (23/12) Usar o **Guia de testes** (página privada "Guia de testes", 58 tarefas, grupos A a E). Os códigos A1,
  B2, C1 e C2 abaixo são as tarefas do guia.
- [x] (19/12) Hipóteses H1 a H10 da decisão 0071 (avisos no celular): respondidas em 19/12, "de resto tudo ok", com a H8
  mudada ("Treino deve simular tudo": o treino passa a ter os avisos no celular, com chaves só dele).
- [x] (22/12) H11 da decisão 0071 (a chave recusada pelo serviço de push): "ok" ao texto final, com o programador entre
  quem recebe o alerta.
- [ ] 👉 (22/12, noite; guia A1) A E28 parte 3 (avisos no celular, PR 363) já está na homologação. Testar num celular Android de
  verdade, no Chrome:
  1. Abrir a loja da homologação e fazer um pedido para **retirada**.
  2. Na página do pedido, no cartão "Avisos no celular", tocar **"Avisar no celular"**. O celular pergunta se pode mostrar
     notificações: tocar **Permitir**. Deve aparecer "Pronto: você vai receber um aviso neste aparelho a cada etapa do
     pedido." (Abrir a página não pode perguntar nada; a pergunta só vem no toque.)
  3. Digitar o "Código de teste da homologação" (o mesmo do teste do pagamento online; ele fica no servidor), tocar
     "Simular pagamento (teste)" e fechar a página. Chega o aviso "E-MOTION" com "Pedido de (seu primeiro nome):
     pagamento confirmado".
  4. Na gestão, no tablet da cozinha, tocar **Iniciar** no item: chega "... em preparo". Tocar **Pronto** e, no
     atendimento, **Peguei**: chega "... pronto para retirada".
  5. Tocar no aviso: abre a página do pedido.
  6. Fazer outro pedido, agora para **entrega**, e ligar os avisos de novo. Os avisos são: pagamento confirmado, em
     preparo, pronto e saiu para entrega. Desde a E29 (decisão 0073, quando o PR da parte 1 entrar), o "saiu para entrega"
     vem quando o **motoboy toca Saí** no aplicativo dele (o Entregue do atendente nesse pedido virou "Levei ao caixa").
  7. Num terceiro pedido, ligar os avisos e tocar **"Parar os avisos"**: aparece "Os avisos deste pedido foram desligados
     neste aparelho." e não chega mais nada desse pedido.
  8. Se quiser, repetir no treino (loja-treino), que tem os avisos com chaves só dele.
  - As chaves do Web Push da homologação **não são tarefa sua**: o `atualizar.sh` cria as duas sozinho, uma vez, no
    arquivo de segredos do servidor (o treino cria as dele do mesmo jeito). Se o cartão "Avisos no celular" não aparecer
    no Android, as chaves estão faltando: me avise, sem mandar nenhuma chave nem senha no chat.
  - No iPhone, os avisos só funcionam com o aplicativo na Tela de Início (Compartilhar, Adicionar à Tela de Início) e
    aberto pelo ícone.

- [x] ✔ 22/12/2026: Clube (0072) respondido: H1 a H12, H16, H18 a H24, H26 e H27 "ok"; H3 (5% e teto de R$ 10,00) fica
  como sugestão, os sócios mudam; H13 a H15 "Sócios decidem, deixe para ser manual" (sem valor padrão; pontos desligados
  até os sócios definirem; parte 3); H17 mudou: pontos usados num pedido devolvido não voltam, e o regulamento diz isso
  (parte 3); H25 mudou: os sócios veem a lista e a ficha dos membros numa aba própria (parte 7, não construída agora);
  ideia nova da H11: perguntar se o pedido é para o titular ou para outra pessoa antes do alerta de alergia (parte 5).
- [x] ✔ 24/12 (H29, H30, H31 e H32 a H34 aprovadas como recomendado pela autorização de 24/12, noite; fonte: status da
  decisão 0072) (22/12) Clube, hipóteses novas da decisão 0072 (responder "ok" ou o número que quer mudar):
  **Parte 7 (aba de membros dos sócios):** ✔ 22/12: só consulta; nome, endereço, telefone, compras, pontos e carrinhos
  sem compra (sem CPF inteiro e sem alergias); carrinhos guardados 6 meses (H28 respondida); quem apaga a conta sai de
  tudo; quem sai do Clube continua com a marca "saiu" **só se o jurídico aceitar (H35; até lá, sair do Clube apaga o
  cadastro, como hoje)**; ✔ H17 complemento "A": pontos já gastos de um pedido devolvido deixam o saldo negativo, e os
  próximos pontos cobrem. Abertas: (H29) apagar a conta também apaga os carrinhos; (H30) só sócio
  investidor, sócio gerente e programador veem, cada ficha aberta fica registrada, o CPF sempre mascarado e as alergias
  nunca aparecem na aba; (H31) o aceite do Clube ganha um texto novo dizendo que os sócios veem compras, pontos e
  carrinhos (vai ao jurídico; quem já é membro aceita de novo).
  **Parte 5 (alergia de quem pede para outra pessoa):** (H32) a pergunta é por item do carrinho ("para mim" ou "para outra
  pessoa"), com o atalho "tudo para mim", e na dúvida fica "para mim" (a cozinha é avisada); (H33) a cozinha vê só nos
  itens do titular "ALERGIA: glúten, ovos" (nunca o nome da pessoa), e "outra alergia" vira "ALERGIA: perguntar ao
  cliente"; (H34) a escolha fica gravada no item do pedido, com a hora, e não muda depois de ir para a cozinha.
- [x] ✔ 22/12/2026: respondido "todas OK" (H36 a H43; a H40 já mudou o texto do cancelamento na parte 4). Clube, **parte 3 (pontos)**, hipóteses H36 a H43 da decisão 0072 (responder "ok" ou o número que quer
  mudar): (H36) ganha pontos todo pedido online pago de membro, seja qual for o desconto que valeu (inclusive o de
  funcionário), sobre o que a pessoa paga em produtos, sem a entrega e sem a parte da empresa; alternativa: funcionário com
  o desconto dele não ganha pontos; (H37) vale a regra do momento do "Pagar", e os pontos entram na confirmação do
  pagamento; (H38) validade de 1 a 36 meses, obrigatória para ligar os pontos, e mudar a validade só vale para os pontos
  novos; (H39) sem aviso antes de vencer por enquanto (a conta mostra quando vencem); (H40) pedido cancelado depois do
  vencimento tira só o que não venceu; (H41) a gestão não vê saldo de ninguém nesta parte, e o valor de referência do
  ponto fica para a parte 4; (H42) sem pontos retroativos; (H43) mesa e totem usam o mesmo extrato quando chegarem.
- [x] ✔ 24/12 (H60 a H70 e H72 aprovadas; H71 mudou: a cortesia de aniversário só vale se a pessoa pedir; fonte: decisão
  0072, seção "Decisões finais do responsável (24/12/2026)") (23/12, na main pelo PR 396) Clube, **hipóteses novas H60 a H72** da decisão 0072 (responder "ok" ou o
  número que quer mudar). As principais: (H60) quem nasceu em 29/02 ganha o presente em 28/02 nos anos sem esse dia;
  (H61) o endereço comparado é CEP + número + complemento, ignorando também a pontuação; (H62) o telefone comparado é o da
  conta, pelo DDD e os últimos 8 números (com ou sem o 9); (H63) compara só com quem está no Clube agora, e só na entrada;
  (H64) CPF igual também vai para a lista do gerente, e liberar fica travado enquanto o CPF estiver em outra conta do Clube;
  (H65) com uma entrada esperando, nova tentativa não confere nada; (H66) toda resposta de bloqueio demora pelo menos 1
  segundo; (H67) a entrada espera 30 dias e depois vence; (H68) conferem os sócios, o gerente e o programador (o
  administrador não); (H69) liberada, a pessoa vira membro na hora; (H70) o aceite do Clube ganhou uma frase (versão
  2026-12-23) e quem já é membro não aceita de novo; (H71) entrar na semana do aniversário dá o presente na hora; (H72) o
  presente em R$ guardado do cadastro antigo fica desligado e só vira pontos.
- [x] ✔ 24/12 (reconferência aprovada; fonte: decisão 0072, seção "Decisões finais do responsável (24/12/2026)"; feita no
  PR 398) (23/12) Clube, **reconferência**: hoje, se o membro troca o endereço ou o telefone depois de entrar, o sistema não
  confere de novo, e a regra dos 2 entre 3 pode ser contornada. Recomendação: conferir de novo e mandar para a lista do
  gerente como "alteração para conferir", sem bloquear. Responder "ok" ou o que prefere.
- [ ] 👉 (23/12) Testar as **fotos na loja** na homologação (PR 394): abrir o cardápio da loja no celular e ver se os
  produtos com foto cadastrada mostram a foto com "Imagem ilustrativa", e os sem foto ficam como antes.
- [x] ✔ 23/12/2026: Clube parte 4, H44 a H59 DECIDIDAS: aprovadas H46 a H54, H56, H58 e H59; H57 mantida (valor de
  referência só na gestão; "não existe prêmio em dinheiro"); H45 "nunca prêmio em dinheiro, sempre em pontos ou desconto em
  produtos" (desconto em produto na parte 6; R$ proibido para sempre); H55 aniversário na semana do aniversário; H44
  proteção contra cadastro repetido (CPF, ou 2 entre nascimento, endereço e telefone; a entrada fica para o gerente
  conferir). Juntado na main pelo PR 396 (141afde, migração 0097).
- [x] (era) 👉 (22/12; parte 4 na main desde 23/12, PR 385) Clube, **parte 4 (prêmios, troca de pontos e presentes)**, hipóteses H44 a H59 da decisão 0072
  (responder "ok" ou o número que quer mudar). As principais: (H44) o presente de boas-vindas vai uma vez por conta e nada
  do CPF fica guardado depois que a pessoa sai do Clube, até o jurídico responder (risco: quem sai, cria outra conta com o
  mesmo CPF e ganha de novo); (H45) presentes só em pontos por enquanto; (H46) o prêmio é 1 unidade de um produto do
  cardápio do delivery; (H47) até 3 prêmios por pedido, sempre junto de um item pago; (H48) no carrinho e na nota o prêmio
  aparece como item e a troca como desconto, e o desconto do Clube/funcionário/convênio vale só sobre os itens pagos; (H49)
  os pontos saem no Pagar e voltam se o pedido não for feito (feito e devolvido, não voltam); (H50) se o grupo de pontos
  vencer nesse meio tempo, os pontos voltam e vencem; (H51) ao usar, vão primeiro os pontos que vencem primeiro; (H52 a
  H58) Clube ligado e membro ativo para trocar, preço do dia, boas-vindas no primeiro pedido pago, aniversário no mês,
  sentimos sua falta, valor de referência só na gestão, "pedir de novo" sem o prêmio. (H59, decisão do coordenador em 23/12:
  se o pedido que deu as boas-vindas for cancelado ou devolvido, os pontos do presente saem junto e o presente volta a valer
  no próximo pedido pago.)
- [ ] 👉 (22/12) Quando quiser testar a parte 4 na homologação (já está lá desde 23/12): na gestão, aba Clube, "Pontos e prêmios",
  criar um prêmio ligado a um produto (ex.: um café) com os pontos; na loja, com uma conta do Clube que já tenha pontos,
  pôr um item no carrinho, tocar "Trocar" no prêmio, conferir as linhas "Prêmio do Clube" e "Troca de pontos", pagar com o
  simulador e ver o extrato ("Troca por prêmio"). Os presentes só aparecem se você ligar algum (em pontos).
- [x] ✔ 25/12 (seção existe; hoje com P1 a P15, conferido em `docs/juridico/clube-premios/modelo.html`)
  (22/12, do Claude; nada para você fazer) Dossiê do jurídico ganhou a seção dos prêmios e presentes
  (`docs/juridico/clube-premios/`; desde 23/12, P1 a P9: a P1 reescrita com a regra dos 2 entre 3 e o pedido de ok para
  guardar um resumo dos dados depois da saída; P8 os membros atuais e o aceite novo; P9 o que o gerente vê e o cliente lê). Lista única: `docs/juridico/pendencias-consolidadas.md`.
- [x] ✔ 25/12 (seção existe, P1 a P6, conferido em `docs/juridico/clube-pontos/modelo.html`)
  (22/12, do Claude; nada para você fazer) Dossiê do jurídico ganhou a seção dos pontos (`docs/juridico/clube-pontos/`,
  perguntas P1 a P6), para ir no arquivo único do fim do sistema.
- [x] ✔ 25/12 (contador respondeu: (1) sim, desconto do Clube e prêmio como desconto no item; (2) não, pontos não usados
  não vão à contabilidade; fonte: `00-estado-atual.md`, 25/12, 1h25, e o item do contador no topo desta lista. O envio
  ao jurídico segue no item "Jurídico: no final do sistema, enviar ao jurídico um arquivo único", abaixo)
  (19/12) Clube: mandar ao jurídico os 3 textos provisórios (aceite do Clube, das alergias e das ofertas, versão
  2026-12-19, em `packages/dominio/src/clube-membro-comum.ts` ou na tela "Sua conta" da loja) e perguntar ao contador:
  (1) o desconto do Clube e o prêmio trocado por pontos aparecem na nota como desconto no item? (2) os pontos em aberto
  (com o valor que os sócios definirem, H14) precisam aparecer na contabilidade? (22/12: o PDF para o jurídico está sendo
  preparado por outra frente; os textos no código não mudam até a resposta.) Lista única: `docs/contador/pendencias-consolidadas.md`. Lista única: `docs/juridico/pendencias-consolidadas.md`.
- [ ] 👉 (22/12) Jurídico: no final do sistema, enviar ao jurídico um arquivo único com todas as seções de
  `docs/juridico/`. O PDF do Clube já foi enviado a ele como prévia. Lista única: `docs/juridico/pendencias-consolidadas.md`.
- [x] ✔ 25/12 (respondido: desconto do Clube e prêmio como desconto no item; fonte: `00-estado-atual.md`, 25/12, 1h25;
  o ajuste da nota está no PR 428) (22/12) Clube (PR 365): perguntar ao contador como fica a nota com o desconto do Clube e com o prêmio por pontos.
- [ ] 👉 (18/12) Responder às hipóteses da decisão 0070 (aplicativo instalável da loja, E28 parte 2): "ok" ou o
  número que quer mudar. H5 e H6 já respondidas em 18/12 ("Ok, usar o botão": o endereço do convidado não preenche
  sozinho, o botão "Usar o último endereço (bairro Y)" mostra só o bairro e a rua aparece depois do toque; fica 30 dias).
  Faltam: (H1) tela cheia sem a barra do navegador, a do celular fica; (H2) ícones da marca do site
  e atalhos Cardápio e Meu pedido; (H3) o aviso sem internet e o "Pagar" travado também quando a rede não responde; (H4)
  3,5 s de espera pela rede, nova tentativa a cada 5 s; (H7) "Pedir de novo" troca o carrinho, não soma; (H8)
  vale para os pedidos de "Meu pedido" e "Seus pedidos" (até 7 dias); (H9) a quantidade pedida e o mesmo jeito de receber (o pedido cancelado depois volta inteiro);
  (H10) pedido não pago também; (H11) limites 10 por minuto por link e 30 por aparelho; (H12) o bloco da conta vira
  "Último carrinho".
- [ ] 👉 (18/12) Depois de juntar a E28 parte 2, testar na homologação com o celular: (1) abrir a loja, tocar Instalar (ou,
  no iPhone, Compartilhar e Adicionar à Tela de Início) e abrir pelo ícone; (2) pôr o celular em modo avião e abrir o
  ícone: o cardápio aparece com o aviso "Sem internet" e o "Pagar" não funciona; tocar "Meu pedido": aparece "Sem
  internet"; (3) tirar o modo avião: o aviso some sozinho; (4) fazer um pedido de entrega sem conta e, no próximo, ver que
  o endereço NÃO vem preenchido, só o botão "Usar o último endereço (bairro ...)"; tocar nele e ver a rua aparecer;
  (5) em "Meu pedido", tocar "Pedir de novo".

### Itens técnicos para outro PR (do Claude; nada para você fazer)
- [x] ✔ 28/12 (PR 679: cada arquivo era um envio; agora vão agrupados) Investigar por que o 1º backup completo da homologação levou 22 min para 58 MB.

- [x] (respondida em 18/12: "ok") 👉 (18/12) Responder à H8 da decisão 0069 na página: esconder também fundo, troco e dinheiro recebido até a recontagem? "ok" ou "não esconder".
- [ ] 👉 (18/12) Testar na homologação o acompanhamento do pedido (E28 parte 1): pedido pelo celular, página do link aberta, tablet da cozinha, Peguei e Entregue.

- [x] (respondido 17/12: H3 muda, endereço completo na entrega; H7 a devolução já é automática; as outras ok) 👉 (17/12) Responder às hipóteses H1 a H10 da decisão 0068 (acompanhar o pedido online) na página de andamento: "ok" ou o número que quer mudar.
- [x] (respondido 17/12: "não", tirar; PR 348) 👉 (17/12) Responder à H7 da decisão 0062: o contador externo continua vendo o menu "Ligar minha conta da loja online"? "tirar" ou "deixar".

- [x] ✔ 15/12/2026 (página de andamento): hipóteses das decisões **0057** (pagamento online, parte 1) e **0058** (cartão e devolução) aprovadas com "ok".
- [ ] 👉 Layout novo (decisão 0042, terminado em 08/12/2026): olhar as fotos de antes e depois e passear na homologação com um sócio, o gerente, o caixa, o atendente e a cozinheira (no computador e no celular).
- [x] ✔ 15/12/2026 (página de andamento): **Sim**, o financeiro vê os Custos do estoque. **Ajuste feito em 16/12/2026** na branch `fix/permissoes-respostas-1512` (decisão 0064, ação `custos.ver_estoque`, só para ler; o item voltou ao menu dele). Pergunta era: o **financeiro** deve ver os **Custos do estoque**? Hoje o servidor exige uma área do estoque, então o item saiu do menu dele.
- [x] ✔ 16/12/2026: H2 e H3 da decisão 0064 respondidas: "Supervisor também pode atuar na cafeteria. Não tem tablet que mostra cafeteria dentro da cozinha. Cafeteria é cafeteria, cozinha é cozinha." Feito na mesma branch: o supervisor opera a tela da cafeteria (não a da cozinha); a tela mista continua só da cozinha (não existe na loja).
- [x] ✔ 16/12/2026: H6 e H7 da decisão 0064 aprovadas ("ok"): ninguém desbloqueia o próprio código de 4 números (outro supervisor ou o gerente desbloqueia, e fica registrado); o supervisor desbloqueia o código de qualquer pessoa da unidade, inclusive o do gerente e o do sócio gerente.
- [x] ✔ 16/12/2026: H1, H4 e H5 da decisão 0064 ficam valendo: foram enviadas junto com H2 e H3 ("responda ok ou o que mudar") e o responsável corrigiu só H2 e H3. (H1) financeiro vê só a tela Custos do estoque; (H4) sócio gerente pode ter o código de 4 números; (H5) no tablet da cafeteria, quem está ativo é quem toca.
- [x] ✔ 16/12/2026: hipóteses H1 a H5 da decisão 0065 (capacidade por quem entrou) aprovadas com "Ok!": (H1) "logado" = entrou no tablet com o código; (H2) cada pessoa faz 1 item ao mesmo tempo, e quem está num tablet com vários tipos (ex.: Geral) conta em cada um; (H3) com gente nos tablets da cozinha, um tipo sem ninguém fica com 1; sem ninguém nos tablets da área, vale a capacidade do turno (reserva); (H4) quem está só no Elevador não conta; (H5) atendente e gerentes (e, desde 16/12, o supervisor) no tablet da cafeteria contam na cafeteria.
- [x] (respondida em 16/12: "ok", o tablet "Tudo" conta nas duas áreas; PR 332) 👉 Decisão 0065, hipótese nova H6 (16/12/2026): o tablet ainda sem tela escolhida ("Tudo") mostra também a cafeteria, e quem está nele conta na cozinha e na cafeteria. Deve contar só na cozinha ("cafeteria é cafeteria, cozinha é cozinha")? Responda "sim" para mudar ou "ok" para manter.
- [ ] 👉 Layout novo, confirmar as hipóteses: Cofre só para ver no aplicativo Financeiro; "Visitados" embaixo dos grupos do menu; botão principal claro em #b8470e; nome curto "Ingred." na barra de baixo; "Vendas" = itens enviados à produção sem os cancelados.
- [ ] 👉 Layout novo, decidir as pendências anotadas na 0042 (cada uma é trabalho novo): regra do "Ajustar preço" em massa; pedido de compra gravado; embalagem e preço editável na ficha; lucro bruto e margem (qual custo usar); conta do esperado em linhas no fechamento; editar nome do terminal; redefinir senha, editar, reativar e foto de funcionário; ação em massa nos cadastros, comunicados, empresas e clube; comanda como folha de baixo no celular; tema escuro no tablet da estação; abrir outro pedido no Histórico sem reler a lista.
- [ ] 👉 Site (E25.2 e E25.3), conferir as hipóteses: mais pedidos pelas vendas de 30 dias; almoço 11h às 15h; noite a partir das 18h; selo "Imagem ilustrativa" em todas as fotos; pacotes para empresas, prazos (2 dias; noite 7), plano recorrente, resposta seg a sáb 9h às 18h, dados de orçamento guardados 2 anos; pedidos de orçamento vistos por dono, administrador e gerente geral.
- [ ] 👉 Testar na homologação: Gestão → Preços no site (ligar o preço do Cardápio e ver no site) e Gestão → Empresas (mandar um pedido de orçamento pelo site e ver o aviso no sino).
- [ ] 👉 Site (E25): mandar o **texto da história** ("vem depois"). Já confirmados em 06/12/2026: Av. Rui Barbosa, 1426; e-mail emotionjf@gmail.com; Instagram @emotionjf; aberto desde 2026; horários do cérebro; lugares = cadeiras do mapa de mesas.; WhatsApp (32) 98511-6507; bairro Santa Terezinha, CEP 36046-000.
- [x] 👉 (liberado pelo responsável em 06/12/2026) Pedir à franqueadora da Sorvetes 60 Sabores a autorização para usar o nome e o logo no site (RC-07 §9; decisão 0040). Sem ela, a seção sai antes de ir ao ar.
- [ ] 👉 Confirmar as autorizações de imagem de quem aparece nas fotos do site (por exemplo, o braço tatuado em `evento-3`).
- [ ] 👉 Testar os cargos novos (06/12/2026, decisão 0041): entrar como `gerente.geral` (configura o autenticador, aparece "Sócio gerente", o financeiro abre) e como `gerente` (sem financeiro).
- [ ] 👉 Testar o fechamento do caixa (E18) na homologação (05/12/2026): (1) como caixa, sangria com número de envelope e fechar contando R$ 20,00 a menos; (2) como gerente geral, ver o alerta, Gestão → Fechamentos do caixa → conferir com justificativa, e Gestão → Cofre → recontar o envelope; (3) caixa pede uma sangria "pelo celular" e o gerente aprova em Atendimento → Autorizações; (4) Fechamentos do caixa → Caixas abertos → Contagem surpresa; (5) deixar o caixa parado 5 minutos e ver o bloqueio.
- [x] Decidir (E18, decisão 0039 item 16): o gerente pode ver o valor das sangrias antes de recontar o envelope? **Respondido em 17/12/2026: esconder.** Feito na branch `fix/sangria-cega` (decisão 0069, migração 0085). Hipóteses H1 a H7 aprovadas pelo responsável em 18/12/2026 ("ok para tudo").
- [x] H8 e H9 da decisão 0069 respondidas em 18/12/2026 ("ok"; "Administrador às cegas"); sócios veem tudo sobre dinheiro.
- [x] (respondidas em 18/12/2026) H10 da decisão 0069 aceita como limite ("faça o que você recomendar"); H11: "somente sócio pode dar cargo de sócio" (ajuste no PR da branch `fix/so-socio-da-socio`).
- [ ] 👉 (PR 352 juntado na main em 22/12) Depois de juntada a decisão 0069 (sangria cega) na homologação, testar: (1) como caixa, pedir uma sangria "pelo celular"; (2) como gerente, em Atendimento → Autorizações, ver "Sangria" sem valor, tocar em "Ver o valor" e aprovar; (3) fechar o caixa; (4) como outro gerente, conferir que Fechamentos do caixa mostra "Recontar o envelope antes", sem os números de dinheiro (só Pix e cartão); (5) como sócio gerente, ver o mesmo fechamento com todos os números; (6) recontar no Cofre e ver os números aparecerem para o gerente.
- [ ] 👉 Conferir (E18) as hipóteses: tolerância R$ 2,00; alertas (3 diferenças em 30 dias, 5 descontos/estornos no dia, estorno até 10 min, caixa aberto 12 h, conta pedida 30 min sem pagar); bloqueio com 5 min parado; autorização pelo celular vale 10 min e vai a supervisor e gerente.
- [ ] 👉 Testar o caixa (E17) na homologação: criar um funcionário Caixa, abrir o caixa, receber um pedido (Pix + dinheiro com troco), dividir uma conta e dar o desconto de funcionário (passos nos PRs 202 a 205 e na decisão 0038).
- [ ] 👉 Fazer o roteiro de testes da E11 à E16 (04/12/2026): `docs/testes/roteiro-de-testes-e11-a-e16.md` (usuários, aparelhos, passo a passo e perguntas para a gerência). Substitui os itens "Testar a E12... E16" abaixo.
- [ ] 👉 Testar a E16 na homologação (04/12/2026): (1) como atendente, Novo pedido: no topo aparece a fila de agora ("Cozinha: 10 a 15 min"); lançar um hambúrguer e ver "Se enviar agora: ..., pronto por volta de HH:MM"; enviar e ver a previsão no envio; (2) no tablet da tela Geral, tocar "Dar prioridade" num pedido: ele sobe para o topo com a etiqueta Prioridade; (3) no celular pela mesa (QR), ver "previsto para HH:MM" e a etapa de cada item; (4) como gerente geral, Tipos de produção → "Capacidade em cada turno" → Ajustar; e Produção → "Prometido x realizado".
- [ ] 👉 Conferir (E16) os números da previsão (todos mudam na tela Tipos de produção → "Previsão de tempo"): 2 min de conferência e elevador; 2 min de embalagem na retirada; avisar o atendente quando a previsão piorar 5 min; avisar o gerente com fila de 60 min; "tudo junto" avisa quando uma parte espera 5 min. Diga se quer outros.
- [x] ✔ 15/12/2026: a capacidade vai **de acordo com quem está logado no momento** na cozinha. **Ajuste feito em 16/12/2026** na branch `fix/capacidade-cozinha-logados` (decisão 0065, migração 0082 só com uma função de contagem): a previsão conta quem entrou nos tablets de cada tipo (no mínimo 1); a capacidade de cada turno virou a reserva, para quando ninguém entrou. Pergunta era (E16): a capacidade de cada turno fica fixa (ex.: Hambúrgueres 2 no Turno 2 todo dia) ou a casa prefere informar "quantos estão na cozinha hoje" a cada dia? Hoje está fixa por turno.
- [ ] 👉 Testar a E15 na homologação (04/12/2026): (1) como atendente, lançar um Café expresso numa mesa e enviar; (2) noutro aparelho, como cozinha, marcar Pronto: no aparelho do atendente aparece a faixa "Pronto para buscar"; tocar Peguei e depois Entregue; (3) no menu do atendente, Histórico: tocar no pedido e ver a linha do tempo; (4) como gerente, Gestão → Histórico de pedidos, buscar pelo número, abrir, Imprimir e Baixar planilha.
- [ ] 👉 Conferir (E15) o tempo de 60 s: se ninguém tocar Peguei nesse tempo, o aviso vai para todos os atendentes. Diga se prefere outro tempo.
- [ ] 👉 Testar a E14 na homologação (04/12/2026): (1) como gerente geral, Estações → no cartão de um tablet, "Escolher a tela" → "Por tipo de produto" → marcar Hambúrgueres → Salvar; (2) no tablet, a cozinheira toca na foto, digita o código e toca em "Ativar som"; (3) como atendente, lançar um X-Salada numa mesa e enviar: o cartão aparece no tablet com campainha; tocar Iniciar, depois Pronto; (4) como gerente, Produção mostra o pedido andando; (5) opcional: escolher "Elevador" noutro tablet e tocar Enviar.
- [x] ✔ 15/12/2026: operam a cafeteria **cozinha, atendente e gerentes**. **Ajuste feito em 16/12/2026** na branch `fix/permissoes-respostas-1512` (decisão 0064, ação `producao.cafeteria`; atendente e gerentes entram com o código só no tablet da cafeteria). Pergunta era (E14): quem opera a tela da cafeteria? Hoje é quem tem cargo da cozinha (cozinheira ou auxiliar). Se for outra pessoa (ex.: barista), criamos o cargo.
- [ ] 👉 Conferir (E14) os tempos das cores e do aviso: amarelo com 3 min de espera e vermelho com 6; em preparo, amarelo a 70% do tempo e vermelho ao passar; supervisor avisado com 5 min sem ninguém tocar. Diga se quer outros números.
- [ ] 👉 Testar a E13 na homologação (04/12/2026): (1) como atendente, Mesas → tocar numa mesa → Abrir pedido, lançar, enviar só parte (caixa "Enviar agora"), Alterar um item enviado com motivo; (2) como supervisor, Mesas → mesa → "Gerar QR Code da mesa"; abrir o link no celular, entrar com um nome, marcar itens e tocar Encerrei; no aparelho do atendente, Conferir e "Enviar os de ..."; (3) como gerente geral, Gestão → Alterações de pedidos.
- [ ] 👉 Testar a E12 na homologação (03/12/2026): como cozinheira, Produção → "O que está à venda agora" → Acabou num prato; como atendente, Novo pedido mostra o selo "Acabou" e não lança; voltar como cozinheira e tocar em Voltou.
- [x] (suspenso pelo responsável em 03/12/2026: segue com um chat só) Abrir o maestro (03/12/2026): chat novo no claude.ai/code neste repositório, colar o prompt P0 de `cerebro/frentes/prompts-maestro-e-obras.md` e dar o "ok" no plano do ciclo 1 da E11.
- [ ] 👉 (Opcional) Parar os e-mails de falha do GitHub Actions: github.com → foto → Settings → Notifications → Actions → desmarcar Email. O maestro passa a vigiar o CI.
- [x] Taxa de serviço: a casa não cobra; o sistema deixa ligar numa configuração (respondido em 25/11/2026)
- [ ] Trazer os números reais das mesas (lugares já respondidos em 25/11/2026)
- [x] 👉 Conferir o PR #4 e dar o "ok" para a E03 (feito em 14/11/2026).
- [x] 👉 Dar o "ok" para a E04 (dado em 14/11/2026).
- [x] 👉 Dar o "ok" para a E05 (dado em 14/11/2026).
- [x] 👉 Hipóteses da decisão 0013 (respondidas em 14/11/2026: dois turnos, 08h-15h30 e 15h30-23h30; ninguém de madrugada; só a gerência manda comunicados).
- [x] 👉 Margem de troca de 30 min confirmada (14/11/2026); gerentes podem mudar na tela Turnos.
- [x] 👉 Dar o "ok" para a E06 (dado em 14/11/2026).
- [x] 👉 Responder às 6 hipóteses de cargos da decisão 0011 (respondido em 14/11/2026).
- [x] 👉 Dizer a que horas a cozinha fecha (23h; loja 23h30; respondido em 14/11/2026).
- [x] 👉 Horários: segunda fechado; delivery e categorias inseridos à mão (respondido em 14/11/2026).
- [ ] 👉 Em claude.ai/code, conectar o GitHub e instalar o app do Claude neste repositório.

## Assim que possível (destrava o trabalho)
- [x] ✔ 16/12/2026: Totens (decisão 0066): H1 a H10 aprovadas pelo responsável.
- [x] ✔ 18/12/2026: Totens ligados à conta do app (ideia nº 21): H11 a H16 aprovadas.
- [ ] 👉 (sem resposta por agora, 18/12/2026) Sorveteria no totem (ideia nº 22): perguntar à franqueadora se a E-MOTION pode vender o sorvete pelo próprio totem/sistema, qual é o modelo exato da balança do self-service e se ela imprime etiqueta com código de barras.
- [x] ✔ 22/12/2026: Totens: H24 a H34 do padrão alto aprovadas ("Aprovo H24 a H34").
- [ ] 👉 Totens: mandar `cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md` ao comercial de 2 ou 3 adquirentes (sugestão: Mercado Pago e Cielo) e trazer as respostas por escrito, com os links da documentação.
- [ ] 👉 Totens (relatório de alto padrão, 22/12/2026): ler `cerebro/frentes/totens-pesquisa/reports/Totem de alto padrão no Brasil.md` e decidir: adquirente (Mercado Pago Point ou Cielo Conecta têm documentação pública de totem), vale-refeição, piloto só com Pix fora do almoço ou esperar o cartão, nível de acessibilidade, nota impressa ou por QR, "pagar no caixa" pelo totem, quantos totens e quem cadastra alérgenos.
- [ ] 👉 Totens: perguntar ao dono qual maquininha a loja usa (operadora e modelo) e se aceita uma que se ligue ao sistema (mesmas perguntas 13 a 15 de `docs/testes/roteiro-de-testes-e11-a-e16.md`). Sem isso, o totem começa só com Pix.
- [ ] 👉 Totens (sobremesa depois, H23): perguntar ao contador se a nota pode sair no pagamento já com a sobremesa que será entregue depois. Lista única: `docs/contador/pendencias-consolidadas.md`.
- [ ] 👉 Totens: perguntar ao contador como a nota deve ser entregue ao cliente no totem (impressa ou na tela) e se pede CPF na nota. Lista única: `docs/contador/pendencias-consolidadas.md`.
- [x] 👉 Novo visual: escolhido o A (Balcão) em 25/11/2026.
- [ ] 👉 Dar o "ok" (ou ajustar) o plano de implantação do novo visual (`cerebro/frentes/visual-limpo.md`, 25/11/2026).
- [ ] 👉 Testar a versão 10 do A ("Ver como" cada cargo, tema claro/escuro, tela Mesas)
- [ ] 👉 Mapa das mesas: trazer os números reais das mesas e dizer quantos lugares tem a Bancada (lugares, dentro, Mesão 8 e banheiro já respondidos em 25/11/2026). (https://claude.ai/artifact/EQbaPod1viKPCjoQjPKZbL): Produtos → Novo produto, Fichas técnicas → X-Burger → Editar receita, Produção e Estoque; dizer o que ajustar.
- [ ] 👉 Importar as fichas reais na homologação (19/11/2026): baixar do Drive "09 Planilhas para importar" ingredientes.csv, produtos.csv e fichas.csv; importar nessa ordem (os dois primeiros em Cadastros → Importar planilha; o terceiro em Fichas técnicas → Importar, marcando "Gravar as boas"). Depois responder as perguntas 3 a 30 do relatório das fichas para as pendências sumirem.
- [x] 👉 GitHub Actions parado (19/11/2026) ✔ resolvido: repositório tornado público: conferir em github.com → Settings → Billing and plans se acabaram os minutos do mês ou há limite de gastos; decidir se espera virar o mês ou libera um limite (serviço pago: só com o seu ok). Trava o PR 115 (Clube) e tudo o que vier depois.
- [x] 👉 Perguntas 1 e 2 das fichas ✔ 19/11/2026: fruta e alface em unidade; bife moído em g e bife pronto em disco em unidade; açaí, leite condensado, chantilly, creme de leite e molho de tomate em ml; sempre poder escolher a unidade no cadastro.
- [x] ✔ 17/12/2026: Clube: percentual, pontos e prêmios ficam com os SÓCIOS na gestão (só eles mudam; cada troca vale daqui para frente; adendo da 0024). ✔ 18/12/2026: resgate pelo preço do prêmio no dia do resgate (confirmado).
- [ ] 👉 Clube E-MOTION (RC-21, ideia nº 12): **19/11/2026: sem respostas ainda; o responsável pediu os campos já criados e totalmente personalizáveis pela equipe** (percentual, categorias, pontos, prêmios). (1) percentual do desconto de quem pede pelo app e se vale para tudo; ✔ 19/11/2026: código de entrada por **e-mail**; Clube a partir de **18 anos**; (3) quanto vale cada real em pontos e quais prêmios; (4) pedir ao jurídico ou contador o texto de privacidade e como o desconto aparece na nota. Lista única: `docs/contador/pendencias-consolidadas.md`. Lista única: `docs/juridico/pendencias-consolidadas.md`.
- [x] 👉 Comanda pela mesa (RC-20): ✔ 19/11/2026 preço na mesa sim; cada celular é um cliente com o próprio pedido, enviado junto ou separado, e conta paga só a sua, juntando ou a mesa toda; QR opcional.
- [x] 👉 Tipos de produção (0017) ✔ 19/11/2026: capacidade ajustável pelos gerentes; porções, salgados e almoço viram tipos próprios (mesma cozinha, locais diferentes).
- [x] 👉 Horários da decisão 0016 ✔ 19/11/2026: o horário de venda é o de funcionamento já passado (uma janela por dia, nada passa da meia-noite).
- [ ] 👉 Testar na homologação Cadastros → Horários de venda e Cadastros → Categorias.
- [x] 👉 Enviar logo, cores e identidade visual da empresa ✔ 18/11/2026 (aplicadas: decisão 0019).
- [ ] 👉 Responder às perguntas de `docs/04-pendencias.md` com o cliente (comece pelas de número 1, 5, 13 e 14).
- [ ] 👉 Enviar cardápio, 1 a 3 fichas técnicas de exemplo, ingredientes e unidades.
- [x] Domínio escolhido: emotionjf.com.br (18/11/2026).
- [x] Sugestões S1 a S13 aprovadas, todas, na ordem sugerida (18/11/2026); agenda em `cerebro/agenda-de-sugestoes.md`.
- [ ] 👉 Dar o "ok" para a E25 (site) quando a E07 terminar.
- [x] Desconto de funcionário respondido (18/11/2026): delivery próprio com frete, sorveteria, não acumula (vale o maior), na hora ou na conta. Sorvete hoje no Mollsales.
- [ ] 👉 Perguntar à franqueadora 60 Sabores: quando o caixa da E-MOTION sair do Mollsales, o sorvete precisa continuar sendo vendido no Mollsales? (Mollsales é o sistema por assinatura da Mollbyte, confirmado no site; perguntar à Mollbyte se existe API ou exportação de vendas, e se emite nota fiscal; lista em `docs/referencias/mollsales.md`.)
- [ ] 👉 Conta do funcionário: fecha no fim do mês? Tem limite de valor? Alguém já desconta do salário (se sim, confirmar com o contador)? Lista única: `docs/contador/pendencias-consolidadas.md`.
- [x] 👉 (guia B2) Comprar o domínio emotionjf.com.br no Registro.br (feito em 26/12/2026).
- [x] ✔ 29/12/2026 (respondido "tudo certo!": titular é o CNPJ, verificação em duas etapas ligada no Registro.br, login guardado em cofre de senhas; o DNS continua parado até o "Publique tudo") 👉 Domínio: conferir no Registro.br que o titular é o CNPJ da empresa, ligar a verificação em duas etapas da conta e guardar o login num cofre de senhas; não mexer no DNS até a publicação (os registros vêm junto do "Publique tudo").
- [ ] 👉 Fotos da pasta "E-MOTION": pedir ao marketing para renomear as 16 "IMG_" com o nome do produto (e o sabor dos sucos) e fotografar os produtos que faltam. ✔ 19/11/2026: fotos com IA aceitas, divergências ficam, preço do prato do dia é o da arte, executivos do dia escolhidos à mão (S2).
- [ ] 👉 Juntar para o site: fotos da casa, dos pratos e de eventos feitos; texto da história; links do iFood, WhatsApp e Instagram; endereço; autorização das empresas que aparecerem no portfólio (pasta do Drive "06 Cardápio e produtos" ou nova "10 Site").
- [x] ✔ 25/12 (missão, visão e 8 valores recebidos no documento de cultura do RH; no site pelo PR 433, juntado em 25/12,
  e em `cerebro/empresa/cultura.md`; fonte: `00-estado-atual.md`, 25/12, 9h45. A história da casa continua aberta no
  item "Site (E25): mandar o texto da história", acima) Pedir ao dono os textos de missão, visão e valores (pode ser rascunho; o Claude ajuda a lapidar) e os marcos da história da casa com ano.
- [ ] 👉 Pedir ao jurídico ou ao contador da empresa um modelo de autorização de uso de imagem e nome para os funcionários assinarem (site e redes). Lista única: `docs/juridico/pendencias-consolidadas.md`.
- [x] Quem edita e quem publica o site: edita dono, administrador e gerente geral; publica só dono e administrador (confirmado em 18/11/2026).
- [ ] 👉 Perguntar ao dono, para os serviços de empresas: quantidade mínima de pessoas, antecedência, capacidade do salão para eventos e até onde entrega.
- [x] 👉 Hipóteses da E09 respondidas em 25/11/2026: custo médio ok; quem recebe confirma (feito no PR 146); gestão vê quantidades na contagem ok.
- [ ] 👉 E09 estoque: testar na homologação (entrada, mudar de lugar, contagem, relatórios) e o recebimento: com o próprio login, criar o funcionário "Teste Supervisor" (cargo Supervisor), mandar um item para a Cafeteria indicando-o; entrar como ele e confirmar/recusar em Estoque → Salão.
- [ ] 👉 E10 reposição (26/11/2026): na homologação, abrir um item no Estoque, definir as linhas em "Linhas de reposição" (pode usar "Usar sugestão"), lançar uma perda para ele cair abaixo da linha e ver o selo "Repor" e o aviso no sino; conferir Compras → "Para repor".
- [ ] 👉 Desperdício (26/11/2026): na homologação, editar um ingrediente e pôr "Validade mínima na entrada" 5 dias; dar entrada dele com validade daqui a 2 dias e ver o alerta amarelo; no painel do Estoque, ver o bloco "Dinheiro em risco".
- [ ] 👉 Etiqueta do lote (26/11/2026): na homologação, em Cadastros → Ingredientes ver o código de cada ingrediente (ex.: BAC); dar entrada e escrever no pacote o que aparece em "Escreva na etiqueta" (ex.: BAC-001 · vence 30/11); no painel do Estoque, digitar a etiqueta na busca e abrir o item; desligar "Usa etiqueta" no sal e ver que a entrada dele não pede etiqueta.
- [ ] 👉 Ideia nº 3 (nota pelo QR do cupom): pôr 3 ou 4 fotos de cupons na pasta "08 Compras e notas" do Drive, para testar a leitura antes de prometer.
- [ ] 👉 Levantar com o cliente: quem cuida do estoque em cada turno, quem cuida das compras, prazo de entrega dos fornecedores e os itens que não podem faltar (pendências 20, 21, 23 e 31).
- [ ] 👉 Pedir ao cliente a lista de produtos com tempo de preparo e tipo (hambúrguer, prato/grelhado, cafeteria), e quantas pessoas trabalham em cada tipo por turno (pendências 29 e 35).
- [ ] 👉 Perguntar à franqueadora 60 Sabores: nome exato do sistema, se exporta relatórios ou tem API, e se o contrato permite integração (pendências 32 a 34).
- [ ] 👉 Levar o questionário em PDF ("Perguntas para o dono") ao dono da empresa e trazer as respostas.
- [ ] 👉 Abrir as sessões do Claude Code sempre em Opus 5.5.
- [ ] 👉 Pedir à contabilidade a lista do que ela precisa receber todo mês e em que formato. Lista única: `docs/contador/pendencias-consolidadas.md`.

- [x] (respondido em 03/12/2026: supervisor ou gerente libera; sim) E11: responder quem autoriza vender um prato quando o estoque do sistema diz que acabou, e se o prato sem ficha completa pode ir para a cozinha sem baixar estoque.

## Antes de pagamento e fiscal (etapas E19 e E20)
- [x] 👉 Provedor do Pix escolhido: Itaú (08/12/2026; a loja também recebe no Mercado Pago e na Unicred).
- [ ] 👉 (guia C2) Mandar ao dono a mensagem pronta (08/12/2026) para ele pedir ao gerente do Itaú a "API Pix Recebimentos" com sandbox (contato técnico: você) e perguntar à Unicred se há API Pix no padrão do Banco Central. Quando o banco responder, avisar o Claude; credenciais e certificado nunca no chat.
- [ ] 👉 Cartão online (E27): escolher o provedor depois.
- [x] ✔ 15/12/2026: CONDIÇÃO ANTES DO "PUBLIQUE TUDO" da loja online (decisão 0059) **feita na branch `feat/loja-codigo-uso-unico`** (decisão 0061, migração 0079): o funcionário liga o desconto com um código de uso único gerado na gestão; a loja não recebe mais nenhum dado de senha da equipe. Falta só o caminho de sempre (PR, revisão, main). Era: trocar a ligação pela senha do sistema por um código de uso único gerado na gestão.
- [x] ✔ 15/12/2026 (branch `fix/e27-preco-fatura-convenio`, migração 0078, decisão 0060; PR 315, ajustes da revisão feitos): CONDIÇÃO ANTES DO "PUBLIQUE TUDO" da loja online (E27 parte 3, decisão 0059, 3ª revisão): o banco passa a conferir o preço de cada item da fatura do convênio contra o cardápio (preço exato do delivery, com tamanho, adicionais e combo; no resto zero, todos os itens e a soma do pedido), para que uma loja invadida não lance valor alto na fatura de uma empresa. Falta a revisão e juntar na main.
- [ ] 👉 Dar o "ok" (ou ajustar) as hipóteses H1 a H7 da decisão 0060 (preço do cardápio na fatura do convênio): preço exato (qualquer centavo diferente recusa); no resto zero todo item no preço do cardápio; pedido pago online não reconfere o preço na confirmação; cardápio mudado no meio do "Pagar" mostra "O preço mudou agora"; a volta da migração é recusada com fatura gravada; depois do "Pagar" os itens do pedido online não mudam mais (para mudar, cancela e faz de novo); se o banco recusar o preço sem o cardápio ter mudado, o cliente lê que nada foi cobrado e a gerência recebe um alerta.
- [x] E27 parte 3: "ok" do responsável às hipóteses H1-H14 da decisão 0059 (15/12/2026, na página de andamento) (H13: pela loja o convênio cobre só a compra da pessoa, 1 unidade por padrão; H14: a empresa só paga pela loja com limite no acordo): a parte da empresa entra na fatura já no "Pagar" e sai por estorno se o pedido não for feito; com a empresa pagando tudo, o pedido vai para a cozinha sem pagamento online; o convênio do delivery vale também para a retirada pela loja; teto geral de 80% do estoque livre para todos os pedidos online juntos; a loja pública com o papel restrito do banco também no treino.
- [x] ✔ 15/12/2026: H15 da decisão 0059 **revista pelo responsável: todos os funcionários** têm o desconto pela loja online (inclusive sócios, administrador, gerente, financeiro e contador); feito na decisão 0061. Era: o desconto pela loja só para atendente, caixa, supervisor, cozinheira, auxiliar de cozinha e motoboy.
- [x] (respondidas em 16/12: "ok", PR 331) 👉 Código de uso único (decisão 0061, 15/12/2026): dar o "ok" (ou corrigir) nas hipóteses H1-H8: (H1) o funcionário gera o código na gestão, em "Ligar minha conta da loja online" (menu da conta, Minha conta e busca), todos os cargos; (H2) o código aparece uma vez só, 10 caracteres em dois grupos de 5 (ex.: ABCDE-FGHJK), 10 minutos, uso único; (H3) ligar outra conta tira o desconto da de antes; (H4) 5 erros em 15 minutos bloqueiam a conta e 50 no total bloqueiam todas por até 15 minutos, com alerta no sino para a gerência e os sócios; (H5) até 20 códigos por hora por pessoa; (H6) guardado só o resumo com sal; (H7) os vencidos são marcados a cada minuto; (H8) uma mensagem só para qualquer erro, menos o formato.
- [x] ✔ 15/12/2026 (respondida: quem decide é a chave; feito na decisão 0062): Pergunta (decisão 0061, H9): no **caixa**, sócios e administrador continuam sem o desconto e sem a conta de funcionário, porque lá a pessoa se identifica só com a senha e eles exigem o segundo fator. Agora, com a chave "sim", eles têm o desconto no caixa digitando a senha e o código do aplicativo autenticador (a conta de funcionário continua sem eles).
- [x] ✔ 16/12/2026: **ideia 19 (desconto de funcionário escolhido a dedo pela gerência) PRONTA** no PR 328 (branch `feat/desconto-funcionario-escolhido`; 2ª rodada do revisor corrigida em 16/12) (decisão 0062, migração 0080): **em homologação assim que o PR entrar na main** (até lá, só na branch).
- [x] ✔ 16/12/2026 ("Ok para tudo!"; observação: na revisão, a H2 passou a valer também para quem estava sem cargo na migração e ganha cargo depois): Decisão 0062: dar o "ok" (ou corrigir) nas hipóteses: (H1) quem muda a chave é sócio investidor, administrador e sócio gerente; o Gerente (não sócio) só vê; (H2) quem for cadastrado depois começa com "sim", menos o contador; (H3) ninguém muda a própria chave; (H4) desligar a chave não desfaz a conta da loja já ligada: o desconto só deixa de valer e volta sozinho se ligar de novo; (H5) no caixa, sócios e administrador usam a senha e o código do autenticador; a conta de funcionário continua sem eles; (H6) um pedido da loja que já estava sendo pago quando a chave foi desligada sai com o desconto (o próximo, não).
- [ ] 👉 Testar na homologação (depois que o PR da decisão 0062 entrar): 1) entre como sócio gerente, abra Pessoas → Funcionários e veja a coluna "Desconto" (o contador aparece "Sem desconto"); 2) abra um atendente de teste, aba Dados, e desligue "Desconto de funcionário"; 3) no caixa, tente dar o desconto de funcionário a ele: o sistema recusa; 4) ligue de novo e o desconto passa.
- [ ] 👉 E20 (08/12/2026; guia C1): mandar ao dono a mensagem pronta (dados da empresa; contato do contador; sistema que emite nota hoje, série e último número; CNPJ da sorveteria; certificado A1 — nunca por e-mail/WhatsApp/chat) e o pedido ao contador (regime e tipo de nota por venda; emissor de notas por API; cadastro fiscal dos produtos: NCM, CFOP, situação tributária; habilitação NFC-e e CSC de homologação e produção; cancelamento e contingência; formato do XML e relatórios para o escritório). Nada contratado sem comparar custos. Lista única: `docs/contador/pendencias-consolidadas.md`.
- [x] E21 (09/12/2026, "ok para as duas"): dar o "ok" (ou corrigir) nas escolhas do lançamento do dia da sorveteria (decisão 0046, H1 a H9: formas de pagamento da franquia, até 31 dias para trás, quem lança) e do convênio de almoço (decisão 0047, H1 a H11: cadastro separado de Empresas, limite por pessoa, fatura cobre só os itens da pessoa, 5 erros bloqueiam o caixa, alerta a partir de 20 convênios no dia por caixa).
- [ ] **Refazer o kit de recuperação (depois do PR 465 chegar à homologação; eu aviso o dia):** rodar `erp backup kit` e trocar o kit guardado. O novo tem 5 linhas (agora com a chave do Clube e a da entrega); com o kit antigo, uma restauração perderia os CPFs do Clube e os códigos das entregas.
- [x] ✔ 23/12/2026: E22, backup contínuo LIGADO na homologação (Backblaze B2, US East), kit guardado pelo responsável. Era: escolher o destino, criar o balde com chave só dele, `erp backup ligar` e `erp backup kit`.
- [ ] 👉 E22: responder H1-H12 da decisão 0049 ("ok" ou o número que quer mudar).
- [x] (respondidas em 18/12: 1, 3 e 4 "ok"; a 2 mudou, caixa e supervisor emitem, PR 350; H12 "ok") 👉 E20 (09/12/2026): dar o "ok" (ou corrigir) nas hipóteses da decisão 0048 (nota nasce no Pago; quem opera; estorno não cancela sozinho; números "a inutilizar" com o contador).
- [x] ✔ 15/12/2026: **treino autorizado** pelo responsável ("Autorizado!"); falta ligar no servidor de homologação. Era: E24 (09/12/2026): dar o "ok" às hipóteses H1-H15 da decisão 0050 e autorizar ligar o treino no servidor de homologação (`erp treino ligar`, passo a passo em `docs/treinamento/servidor.md`); depois a equipe faz os roteiros até "10 de 10 cargos completos".
- [x] ✔ 23/12/2026 (conta criada, B2 Cloud Storage, US East): Backup (09/12/2026): recomendação = Backblaze B2 na faixa gratuita (alternativa com dados no Brasil: AWS S3 São Paulo). Criar a conta em nome da empresa, com 2 etapas; a chave nunca no chat.

## Agora (E06)
- [x] 👉 Preparar o servidor de testes e criar o login (feito em 15/11/2026).
- [x] 👉 Entrar na homologação com o próprio login (feito em 15/11/2026; critério da E06).
- [x] "Ok" para a E07 (cadastros), 15/11/2026.
- [ ] 👉 Listar os locais onde a empresa compra hoje: mercados, atacados, feira, fornecedores (sem pressa; frente lista-de-compras, LC1).
- [x] Chave SSH cadastrada e testada (15/11/2026).
- [x] SSH só com chave conferido (15/11/2026): senha recusada, terminal do navegador abre.
- [ ] 👉 Guardar uma cópia da chave privada (o arquivo `id_ed25519` sem `.pub`, na pasta `.ssh` do seu usuário) num pendrive ou cofre de senhas.

## Antes de mostrar ao cliente (homologação)
- [ ] 👉 Confirmar com o dono o domínio antes de usar o "domínio grátis" da Hostinger (pergunta 56 do questionário).
- [ ] 👉 Gerar o token da API da Hostinger e guardá-lo como segredo (o Claude dirá onde colar; nunca no chat).
- [ ] 👉 Autorizar o conector da Hostinger quando a sessão pedir.

## Antes de ir para o ar
- [ ] 👉 Decidir se o repositório passa para um plano pago do GitHub (Team) para a proteção de `main` e `producao` valer; no plano gratuito ela não é aplicada em repositório privado (decisão 0009).
- [ ] 👉 Criar a branch `producao` protegida (o Claude orienta) e os segredos de produção no GitHub.
- [ ] 👉 Testar na homologação o roteiro que o Claude entregar.
- [ ] 👉 Logo depois de publicar: cada sócio gerente (Anderson, Daniela, Gilson) troca a senha e configura o aplicativo autenticador na primeira entrada (decisão 0041).
- [ ] 👉 Enviar a mensagem: **Publique tudo**

## Matrícula e CPF do funcionário (ideia 18; decisão 0063)
- [x] (16/12) Hipóteses H1 a H10 da decisão 0063 aprovadas ("ok" na página de andamento, inclusive a H4 revista e a busca pela matrícula exata). Eram: matrícula com 4 dígitos (0001), na ordem de cadastro; entrar com só números = sempre a matrícula (um usuário antigo só de números vira `antigo.N`, registrado); CPF obrigatório só para quem é cadastrado agora (os de antes ficam "CPF pendente"); quem cadastra funcionários vê e informa o CPF (inclusive o próprio, pela mesma regra); na volta de uma pessoa desligada, ela recomeça o código da cozinha e o segundo fator; "a gestão é avisada" = aviso na própria tela do cadastro.
- [x] (respondida em 17/12/2026: "o contador externo não tem desconto; é terceirizado"; regra absoluta na migração 0084, branch `fix/contador-sem-desconto`) Decisão 0063, hipótese H11: responder "ok" ou corrigir. Quando alguém desligado volta ("Trazer de volta"), a chave "Desconto de funcionário" fica como estava. Caso que pede atenção: quem tinha "sim" e volta como contador externo continua com "sim", mas um contador novo nasce com "não". A tela avisa na volta, e a gerência pode desligar a chave na ficha. A outra opção seria: quem volta como contador fica sempre com "não".
- [x] (respondida em 17/12: "tirar"; PR 348) 👉 (17/12, sem pressa) Decisão 0062, hipótese H7: o contador externo deve continuar vendo o menu "Ligar minha conta da loja online"? Ele não consegue gerar o código (não tem desconto), então a página não serve para ele. Responda "tirar" (some do menu do contador) ou "deixar".
- [ ] 👉 Depois que for para a homologação: entrar com a matrícula (está em Minha conta e no alto da tela) e informar o CPF de cada pessoa que aparecer com o selo "CPF pendente" em Funcionários. Se alguém entrava com um usuário só de números (ex.: 1234), avise essa pessoa: agora ela entra pela matrícula ou pelo usuário `antigo.1234` (aparece na lista de Funcionários).

## Feito
- [x] Escolher o Caminho A para a proteção de branch (14/11/2026)
- [x] Dar o "ok" para a E02 (14/11/2026)
- [x] Responder às perguntas da conferência da T01 (14/11/2026)
- [x] Abrir a primeira sessão e pedir a tarefa T01 (14/11/2026)
- [x] Criar repositório privado no GitHub (13/11/2026)
- [x] Criar pasta do projeto no Drive (13/11/2026)
- [x] Contratar a VPS de homologação na Hostinger (14/11/2026)
- [x] Ideia 18 (código único por pessoa, ligado ao CPF): versão menor (matrícula) aprovada pelo responsável em 15/12/2026; construída em 16/12/2026 na branch `feat/matricula-funcionario` (migração 0081, decisão 0063).

- [x] (respondida em 16/12: 0061 "ok") (16/12) Responder de novo na página de andamento as hipóteses da 0061 (código de uso único): a resposta chegou vazia. (As da 0063, matrícula e CPF, foram respondidas: "ok" em 16/12.)
- [x] (16/12) Ligar o treino na homologação: feito.
- [x] (16/12) Hipóteses 0062 e 0065: "ok". 0064: supervisor também na cafeteria.

- [x] (feito pelo responsável em 16/12; no ar 0779bbe) 👉 (16/12, URGENTE) Destravar a homologação: comando de uma linha no terminal do servidor (está na página de andamento, item "URGENTE", e em 00-estado-atual.md). Depois `erp situacao` e `erp treino atualizar`.
- [x] (respondidas em 16/12: todas "ok") (16/12) Hipóteses novas: 0064 H6 e H7 (desbloqueio de código), 0065 H6 (tablet "Tudo" conta onde), 0063 H4 revista.

- [x] (16/12; respondida em 17/12/2026, veja o item da H11 acima) Responder a H11 da decisão 0063 na página de andamento: contador que volta a trabalhar mantém o desconto que tinha? ("ok" ou "contador volta com não").
