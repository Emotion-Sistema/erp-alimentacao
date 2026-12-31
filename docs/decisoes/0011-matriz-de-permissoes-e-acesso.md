# 0011: matriz de permissões, cargo ativo, bloqueios, segundo fator e estação da cozinha

- Data: 14/11/2026
- Status: aceita (E03). Hipóteses respondidas pelo responsável em 14/11/2026 (seção própria).
- Assunto da sessão: E03, cargos, login e auditoria
- Complementa: RC-12, decisões 0008 e 0010
- Atualizada pela decisão 0041 (06/12/2026): `dono` = Sócio investidor, `gerente_geral` = Sócio
  gerente (as mesmas ações do sócio investidor, com segundo fator) e cargo novo `gerente` (o que o
  gerente geral tinha antes). As tabelas abaixo já estão no estado novo.
- Atualizada pela decisão 0064 (16/12/2026): o financeiro vê os Custos do estoque de todas as áreas, só para ler
  (`custos.ver_estoque`), e a tela da cafeteria é operada pela cozinha, pelo atendente, pelo supervisor (resposta do
  responsável em 16/12/2026) e pelos gerentes (`producao.cafeteria`).
- Atualizada em 18/12/2026 pela resposta do responsável à hipótese H11 da decisão 0069 (sangria às cegas):
  **"Somente sócio pode dar cargo de sócio."** No mesmo dia o responsável detalhou: **"O sócio investidor e eu,
  programador, podemos dar o cargo de sócio que quisermos. Os outros sócios não podem dar cargo de sócio, só cargos que
  não são de sócio."** Ficou assim: cargo de sócio só o sócio investidor dá; o sócio gerente e o administrador deixaram de
  dar o de sócio gerente e, com isso, de mexer em quem é sócio gerente: zerar o segundo fator, definir o código da
  cozinha, ver ou mudar o CPF (seção 2). A nota de que a H11 foi respondida fica aqui, e não na 0069, porque a 0069 ainda
  está só no PR 352 (aberto).
- Atualizada em 18/12/2026 com o **cargo novo `programador` ("Programador")**, resposta do responsável à pergunta "com
  que cargo o programador entra": um cargo só para ele, o responsável técnico pelo sistema, que não é sócio. Na mesma
  noite ele corrigiu o alcance: **"Programador pode fazer tudo no sistema"** (seções 1 e 2). Migração 0086.
- Atualizada em 19/12/2026 com três respostas do responsável (literais):
  1. Se o programador marca Pago e opera caixa e cozinha: **"Programador pode fazer tudo!!!"** O programador passa a ter
     o catálogo inteiro, inclusive as 7 ações de quem faz o trabalho (seção 1, "Programador").
  2. Sobre as travas do sócio investidor: **"Programador mexe em tudo! Ok para o que falou. Programador pode conseguir
     excluir qualquer um, inclusive em casos de perda de celular ou senha."** O programador sai da H2 e da quarentena (o programador NOVO cumpre a quarentena, H7, aprovada em 22/12/2026); H1,
     H3, H4, o aviso e "ninguém mexe em si mesmo" continuam (o "ok para o que falou"); e nasce "Definir nova senha"
     (seção 2, H2, H5, H6 e "Definir nova senha"). Migração 0089.
  3. A chave "Desconto de funcionário" de um sócio: **"deixar como está"** (seção 2, pergunta respondida).
- Atualizada em 22/12/2026: o responsável respondeu **"A"** à pendência "programador-caixa-cego": aceita que o fechamento
  às cegas do programador não seja totalmente cego; o que continua protegendo é a conferência feita por outra pessoa da
  gerência (seção 1, "Caixa").
- Atualizada em 22/12/2026: o responsável respondeu **"ok"** à H7 (o Programador novo espera 24 h). Na 2ª rodada da
  revisão do PR 366 a H7 ficou mais dura (quem está em quarentena também não mexe em quem é sócio gerente ou Programador e
  não define a senha de ninguém), sem mudar o sentido do que foi aprovado (seção 2, H7).

- Atualizada em 22/12/2026 (decisão 0072, parte 2; adendo da 0024, responsável em 16 e 17/12/2026): **mudar o Clube
  (`clube.gerenciar`) passa a ser só dos sócios (sócio investidor e sócio gerente) e do programador**. O administrador e o
  gerente (não sócio) continuam vendo o Clube, só para ler.
- Atualizada em 23/12/2026 (decisão 0072, H44; hipótese do responsável: "gerente, sócios e programador"): ação nova
  **`clube.conferir_entradas`** (ver e decidir as "Entradas no Clube para conferir": a entrada que bateu com outra conta do
  Clube; liberar ou recusar). Exclusiva de sócio investidor, sócio gerente, gerente (não sócio) e programador; o
  administrador não tem (fica entre as exclusivas para não ir a ele pelo TUDO).
- Atualizada em 24/12/2026 (decisão 0072, a reconferência; H77): a mesma **`clube.conferir_entradas`** também vê e decide as
  **alterações** (o membro trocou o endereço ou o telefone e bateu com outra conta do Clube: "Está certo" ou "Tirar do
  Clube"). A tela passou a se chamar "Clube: para conferir". Nenhum cargo mudou.
- Atualizada em 24/12/2026, noite (decisão 0072, parte 7; H30 aprovada pela autorização do responsável de 24/12/2026): ação
  nova **`clube.ver_membros`** (a aba "Clube: membros", só consulta: a lista dos membros, inclusive quem saiu, e a ficha de
  cada um com compras, pontos e carrinhos que não viraram compra; o CPF e as alergias nunca aparecem; cada abertura da lista
  e da ficha vai para a auditoria). Exclusiva de **sócio investidor, sócio gerente e programador**: nem o administrador
  (fica entre as exclusivas para não ir a ele pelo TUDO), nem o gerente (não sócio), nem o caixa.
- Atualizada em 24/12/2026, noite (decisão 0073, E29 parte 5, H60; aprovada pela autorização de 24/12, noite): ação nova
  **`delivery.pagar_na_entrega`** (ligar e desligar o pagar na entrega da loja online e mudar os limites contra pedido falso).
  Exclusiva dos sócios (investidor e gerente) e do programador; nem o administrador nem o gerente (não sócio), que continuam
  com o resto da loja online (`delivery.configurar`). O banco confere de novo o cargo de quem grava a chave. O Pago do pedido
  para pagar na entrega continua só com **`pagamento.marcar_pago`** (caixa e programador), na prestação de contas; a falta de
  dinheiro do motoboy é registrada por quem organiza os motoboys (`motoboys.organizar`). Quem entregou nunca marca Pago nem
  registra a falta do pedido que entregou (domínio e banco).
- Atualizada em 29/12/2026 (decisão 0079, financeiro completo, **D1 decidida pelo responsável em 29/12/2026: "Administrador e
  sócios"**): ação nova **`financeiro.contas_gerenciar`**: cadastrar e mudar as contas onde o dinheiro fica (bancos, cartão de
  crédito da empresa e cofre) e lançar o saldo inicial de cada uma. Os sócios, o administrador e, como toda ação, o
  programador; **o cargo Financeiro não** (vê as contas com `financeiro.ver`). Fica em `ACOES_FINANCEIRAS` (o gerente não
  sócio nunca tem). O plano de contas continua com `financeiro.gerenciar` (H1 do plano da E30: "editável pelos sócios e pelo
  financeiro").
- Atualizada em 29/12/2026 (decisão 0079, contas a pagar, PR 3; resposta R3 do responsável, "Só Sócios", e a pergunta P1,
  respondida por ele em 29/12/2026: **"Programador aprova"**): ação nova e exclusiva **`financeiro.contas_pagar_aprovar`**:
  aprovar a conta a pagar antes do pagamento. Só os sócios (investidor e gerente) e o programador; nem o administrador, nem o
  financeiro, nem o gerente (não sócio). Quem lançou ou mudou a conta não a aprova. O banco confere de novo o cargo
  (`fin_pode_aprovar_conta`, migração 0200).
- Atualizada em 29/12/2026 (decisão 0082, pacote contábil; H4 do plano da E31 ajustada pela resposta do responsável de
  29/12/2026: **"quem gera e manda o pacote é o ADMINISTRADOR"**; o contador recebe por fora, sem login): duas ações novas,
  **`contabil.gerar`** (gerar o pacote do mês, marcar "Enviado" e "Recebido") e **`contabil.anexar`** (anexar ao mês a guia e
  o protocolo que o contador manda por fora). As duas: administrador, sócios, financeiro e programador; ficam em
  `ACOES_FINANCEIRAS` (nem o gerente não sócio, nem o caixa, nem o supervisor). O contador continua só vendo (`contabil.ver`).
- Atualizada em 26/12/2026 (decisão 0077, a porta da TV de retirada; **HIPÓTESE H1 da 0077**, a confirmar pelo
  responsável): ação nova **`tvs.gerenciar`** (cadastrar a TV, gerar o código de pareamento, ver e revogar; por enquanto só
  pela API `/api/tvs`). Fica no TUDO (sócios, administrador e, como toda ação, o programador); o gerente (não sócio) não tem,
  como no totem.
- Atualizada em 29/12/2026 (E34, decisão 0080; mudança de escopo do responsável): **nenhuma ação nova.** O vídeo
  do pendrive das TVs de produtos usa **`tvs.gerenciar`**, a mesma das TVs de senhas (sócios, administrador e programador): é
  cuidar das TVs, com os mesmos cargos que o plano da E34 previa para `midia.publicar` (H5). A frase da tabela de cargos ganhou
  "e gerar o vídeo do pendrive das TVs de produtos".
- Atualizada em 26/12/2026 (decisão 0075, aparelho liberado pelo QR do sócio; H2 **APROVADA pelo responsável em
  26/12/2026**): duas ações novas. **`aparelhos.liberar`** (gerar o QR de liberação de 2 minutos e, em preparação, "Liberar
  este aparelho") e **`aparelhos.gerenciar`** (Configurações, Aparelhos: ver os liberados, revogar e ligar ou desligar
  "Exigir aparelho liberado"). Ficam no TUDO (sócios, administrador e, como toda ação, o programador); o gerente (não sócio)
  não tem nenhuma das duas.
- Atualizada em 25/12/2026 (decisão 0066, PR T1a; **HIPÓTESE H35**, a confirmar pelo responsável): ação nova
  **`totens.gerenciar`** (Configurações, Totens: cadastrar o totem, gerar o código de pareamento, ver e revogar). Fica no
  TUDO (sócios, administrador e, como toda ação, o programador); o gerente (não sócio) não tem.
- Atualizada em 24/12/2026, noite (decisão 0072, parte 6b; H138 aprovada pela autorização do responsável de 24/12/2026):
  ação nova **`clube.enviar_campanhas`** (ligar ou desligar a chave geral "Campanhas do Clube", ver a prévia de quantos
  recebem e tocar em "Enviar agora"; mandar mensagem a clientes é decisão dos sócios, CLAUDE.md). Exclusiva de **sócio
  investidor, sócio gerente e programador**: nem o administrador (fora do TUDO), nem o gerente (não sócio). Montar e agendar
  a campanha continua com `clube.gerenciar` (os mesmos três cargos).
- Atualizada em 24/12/2026, noite (decisão 0073, E29 parte 3; aprovada pela autorização de 24/12, noite): ação nova
  **`motoboys.regra_pagamento`** (ver e mudar o cadastro da regra de quanto o motoboy recebe: valor por entrega, por bairro
  ou diária; H19 continua aberta, o valor é do responsável). Exclusiva dos sócios (investidor e gerente) e do programador;
  nem o administrador nem o gerente (não sócio); fica entre as financeiras. A **prestação de contas** no caixa usa a ação
  que já existia, **Organizar motoboys** (`motoboys.organizar`), e o caixa confere só as entregas, sem valores (revisão do PR
  409); o que a casa deve aos motoboys ("A pagar aos motoboys") usa **`financeiro.ver`** e a diferença em dinheiro de uma
  prestação, **`financeiro.gerenciar`** (o caixa e o gerente não sócio não veem nem ajustam; ninguém ajusta a própria).
- Atualizada em 24/12/2026, noite (decisão 0072, parte 5b; autorização do responsável para seguir as recomendações): duas
  ações novas para o Clube na mesa e no balcão. **`clube.identificar_na_comanda`** (digitar o código do Clube que o cliente
  mostra no app e ver o primeiro nome e o alerta de alergia da comanda; tirar o Clube da comanda): atendente, caixa,
  supervisor, gerentes, sócios, administrador e programador. **`clube.atender_na_comanda`** (na comanda identificada: trocar
  pontos por prêmio, lançar a cortesia de aniversário, marcar um item "para outra pessoa"): os mesmos, menos o caixa (quem
  lança é quem atende). Nenhuma delas recebe nem marca pagamento ("só o caixa marca Pago" continua).

## Decisão

### 1. Matriz (fonte: `packages/dominio/src/permissoes.ts`)
A permissão vem **só do cargo ativo**. O que não está listado é recusado e registrado.

| Ação | Sócios (investidor e gerente) / Adm. | Gerente (não sócio) | Financeiro | Supervisor | Atendente | Caixa | Cozinheira | Auxiliar | Motoboy | Contador |
|---|---|---|---|---|---|---|---|---|---|---|
| Ver funcionários | ✓ | ✓ | | ✓ | | | | | | |
| Gerenciar funcionários | ✓ | ✓ (cargos de operação) | | | | | | | | |
| Ver (mascarado; inteiro só no "Mostrar CPF", registrado) e informar o CPF do funcionário (decisão 0063; a mesma ação `usuarios.gerenciar`, só de quem ele alcança: dá todos os cargos da pessoa e todos são da sua unidade; "Mostrar CPF" por POST). A matrícula, todos que veem funcionários | ✓ | ✓ (cargos de operação) | | | | | | | | |
| Desbloquear código | ✓ | ✓ | | ✓ | | | | | | |
| Ligar minha conta da loja online: gerar o próprio código de uso único do desconto de funcionário (decisão 0061; `loja_online.ligar_minha_conta`; todos os cargos têm a ação, menos o contador externo, decisão 0062, H7 de 17/12/2026; só gera quem está com a chave "Desconto de funcionário" em "sim", decisão 0062) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Ligar ou desligar o desconto de funcionário de cada pessoa (chave do cadastro, vale no caixa e na loja online; decisão 0062; `funcionarios.desconto`; ninguém muda a própria) | ✓ | | | | | | | | | |
| Cadastrar estações / ver estações | ✓ / ✓ | ✓ / ✓ | | – / ✓ | | | | | | |
| Totens de autoatendimento: cadastrar, gerar o código de pareamento, ver e revogar (`totens.gerenciar`; decisão 0066, PR T1a; **hipótese H35**; e o programador) | ✓ | | | | | | | | | |
| TVs de retirada (senhas Preparando e Pronto): cadastrar, gerar o código de pareamento, ver e revogar; e fazer o vídeo do pendrive das TVs de produtos (E34, decisão 0080) (`tvs.gerenciar`; decisão 0077; **hipótese H1**; e o programador) | ✓ | | | | | | | | | |
| Aparelho liberado pelo QR: gerar o QR de liberação e, em preparação, liberar o próprio aparelho (`aparelhos.liberar`); ver os liberados, revogar e ligar ou desligar "Exigir aparelho liberado" (`aparelhos.gerenciar`) (decisão 0075; H2 aprovada em 26/12/2026; e o programador) | ✓ | | | | | | | | | |
| Ver auditoria | ✓ | ✓ | | | | | | | | |
| Configuração do sistema | ✓ | | | | | | | | | |
| Enviar comunicados e ver quem leu (E05, decisão 0013) | ✓ | ✓ | | | | | | | | |
| Horários: turnos e margem de troca (E05, decisão 0013) | ✓ | ✓ | | | | | | | | |
| Ver cadastros: ingredientes, fornecedores (E07, decisão 0015) | ✓ | ✓ | ✓ | ✓ | | | ✓ | | | |
| Mudar cadastros (E07, decisão 0015) | ✓ | ✓ | | | | | | | | |
| Ver as regras do Clube E-MOTION (`clube.ver`; decisão 0024) | ✓ | ✓ | | | | | | | | |
| Mudar as regras do Clube E-MOTION: desconto, pontos, prêmios, presentes, campanhas, agendar e cancelar uma troca (`clube.gerenciar`; adendo da 0024, decisão 0072 parte 2): **só os sócios (investidor e gerente) e o programador**; o administrador só vê | ✓ (sócios; adm. não) | | | | | | | | | |
| Conferir as entradas no Clube que bateram com outra conta: ver a lista (o critério e a conta, sem dado pessoal) e liberar ou recusar (`clube.conferir_entradas`; decisão 0072, H44, 23/12/2026; e o programador) | ✓ (sócios; adm. não) | ✓ | | | | | | | | |
| Ver a aba "Clube: membros" (sócios): a lista dos membros e a ficha de cada um, com compras, pontos e carrinhos sem compra; só consulta, cada abertura na auditoria (`clube.ver_membros`; decisão 0072, parte 7, H30; e o programador) | ✓ (sócios; adm. não) | | | | | | | | | |
| Identificar o membro do Clube na comanda pelo código do app e ver o nome e o alerta de alergia (`clube.identificar_na_comanda`; decisão 0072, parte 5b) | ✓ | ✓ | | ✓ | ✓ | ✓ | | | | |
| Na comanda do Clube: trocar pontos por prêmio, lançar a cortesia de aniversário, marcar item "para outra pessoa" (`clube.atender_na_comanda`; decisão 0072, parte 5b) | ✓ | ✓ | | ✓ | ✓ | | | | | |
| Enviar as campanhas do Clube por notificação: ligar a chave geral, ver a prévia e "Enviar agora" (`clube.enviar_campanhas`; decisão 0072, parte 6b, H138; e o programador) | ✓ (sócios; adm. não) | | | | | | | | | |
| Lançar pedido (inclui ler o cardápio para lançar, `GET /api/cardapio`: nome, categoria, preço da loja, foto e tempo; nunca custo; 25/11/2026) | ✓ | ✓ | | ✓ | ✓ | | | | | |
| Ver os próprios pedidos / todos | ✓ | ✓ | | – / ✓ | ✓ / – | – / ✓ | | | | |
| Alterar pedido | ✓ | ✓ | | ✓ | ✓ (avisa os supervisores) | | | | | |
| Cancelar pedido | ✓ | ✓ | | ✓ | | | | | | |
| **Marcar Entregue** | | | | | ✓ | | | | ✓ | |
| Ver a produção | ✓ | ✓ | | ✓ | | | ✓ | ✓ | | |
| **Operar a produção** (fila, iniciar, pronto) | | | | | | | ✓ | ✓ | | |
| **Operar a tela da cafeteria** no tablet, com o código (decisão 0064; `producao.cafeteria`; dos sócios, só o sócio gerente; o supervisor entrou em 16/12/2026) | ✓ (só o sócio gerente) | ✓ | | ✓ | ✓ | | ✓ | ✓ | | |
| **Ação sensível na cozinha** (perda, ajuste, "acabou") | | | | | | | ✓ | | | |
| Estoque da cozinha / do salão | ✓ / ✓ | ✓ / ✓ | | – / ✓ | | | ✓ / – | | | |
| Lançar o fechamento do dia da sorveteria 60 Sabores, copiado do sistema da franquia (E21 parte 3, decisão 0046; `sorveteria.lancar`; o valor e o resultado só com o faturamento) | ✓ | ✓ | | ✓ | | | | | | |
| Compras do estoque (comida, bebida) | ✓ | ✓ | | | | | | | | |
| Compras de materiais (utensílios, eletrodomésticos) | ✓ | ✓ | ✓ | | | | | | | |
| Custos da área | ✓ | ✓ | ✓ | | | | | | | |
| Custos do estoque de todas as áreas, só para ler: perdas, contagens e valor, sem cuidar de nenhuma área (decisão 0064; `custos.ver_estoque`) | ✓ | ✓ | ✓ | | | | | | | |
| Desfazer movimento de estoque lançado errado (decisão 0027) | ✓ | ✓ | | | | | | | | |
| **Operar o caixa** / **marcar Pago** | | | | | | ✓ / ✓ | | | | |
| Autorizações do caixa e do atendimento | ✓ | ✓ | | ✓ | | | | | | |
| Ajustes do caixa: terminais, limite da gaveta, lista do início do turno (E17, decisão 0038) | ✓ | ✓ | | | | | | | | |
| Consumo e conta dos funcionários: relatório mensal e extratos (E17, decisão 0038) | ✓ | ✓ | ✓ | | | | | | | |
| Organizar motoboys (inclui a prestação de contas do motoboy no caixa: por saída ou no fim do turno, só as entregas, sem valores; decisão 0073, E29 parte 3; e, na parte 5, ver o dinheiro dos clientes com os motoboys e registrar a falta) | ✓ | ✓ | | | | ✓ | | | | |
| Cadastrar quanto o motoboy recebe: valor por entrega, por bairro ou diária, em versões (`motoboys.regra_pagamento`; decisão 0073, E29 parte 3): **só os sócios (investidor e gerente) e o programador** | ✓ (sócios; adm. não) | | | | | | | | | |
| **Entregas próprias** | | | | | | | | | ✓ | |
| Liberar o código da entrega na rua depois de falar com o cliente: mais 3 tentativas (travado) ou entregar sem o código, com o motivo (`entregas.liberar_codigo`; E29 parte 2, decisão 0073, H23; o supervisor só recebe o aviso) | ✓ | ✓ | | | | ✓ | | | | |
| Fechamentos do caixa e movimento do dia: ver (E18, decisão 0039) | ✓ | ✓ | ✓ | | | | | | | |
| Abrir os Painéis (E33, decisão 0081; `paineis.ver`; H1 confirmada pelo responsável em 29/12/2026; e o programador). Dentro, o valor em R$ pede `caixa.fechamentos_ver` (o supervisor vê em quantidade), a lista dos pedidos pede `pedidos.ver_todos` (o financeiro vê a soma por dia), Mês e Personalizado pedem `faturamento.ver`, e o supervisor vê só o salão | ✓ | ✓ | ✓ | ✓ | | | | | | |
| Nos Painéis, ver o desempenho de cada pessoa da equipe pelo nome: a tabela por atendente, "por quem cancelou", "por quem autorizou", o filtro de atendente e o texto escrito nos motivos de cancelamento e de desconto (E33 PR 2, decisão 0081 seção 5; a mesma ação `usuarios.gerenciar` de quem já gerencia a equipe, sem ação nova; o gerente só com os cargos de operação na gestão de funcionários, mas nos Painéis vê a equipe toda da unidade) | ✓ | ✓ | | | | | | | | |
| Conferir fechamento com diferença, com justificativa (E18, decisão 0039) | ✓ | ✓ | | | | | | | | |
| Ligar ou desligar o preço em cada página do site (E25.2, decisão 0040 item 4; `site.precos`) | ✓ | ✓ | | | | | | | | |
| Painel do site: mudar textos, fotos e páginas, rascunho, prévia, pedir a publicação (E25.4, decisão 0052; `site.editar`) | ✓ | ✓ | | | | | | | | |
| Painel do site: publicar, agendar, tirar do ar, devolver o pedido e tirar o selo de provisório (E25.4, decisão 0052; `site.publicar`) | ✓ | | | | | | | | | |
| "Hoje no almoço": escolher os pratos do almoço de cada dia da semana (E25.5, S2, decisão 0054; `almoco.escolher`; hipótese) | ✓ | ✓ | | | | | | | | |
| Equipe no site: registrar e retirar a autorização de imagem de cada funcionário e o texto do modelo (E25.6, decisão 0055; `equipe.site`; hipótese) | ✓ | | | | | | | | | |
| Loja online: área de entrega e taxa por bairro, pedido mínimo, frete grátis, limite por faixa e prazo a mais (E26, decisão 0051; `delivery.configurar`; hipótese) | ✓ | ✓ | | | | | | | | |
| Ligar o pagar na entrega na loja online e mudar os limites (valor máximo, pedidos concluídos antes) (`delivery.pagar_na_entrega`; decisão 0073, E29 parte 5, H60): **só os sócios (investidor e gerente) e o programador** | ✓ (sócios; adm. não) | | | | | | | | | |
| Ver os pedidos de orçamento de empresas, com os contatos (E25.3, RC-07 §3.3; `empresas.ver`; hipótese) | ✓ | ✓ | | | | | | | | |
| Trocar a situação de um pedido de orçamento, com histórico (E25.3; `empresas.gerenciar`; hipótese) | ✓ | ✓ | | | | | | | | |
| Financeiro e faturamento | ✓ | | ✓ | | | | | | | |
| Contas do financeiro (bancos, cartão de crédito da empresa e cofre): cadastrar, mudar e lançar o saldo inicial (`financeiro.contas_gerenciar`; decisão 0079, D1 decidida pelo responsável em 29/12/2026: "Administrador e sócios"; o cargo Financeiro só vê) | ✓ | | | | | | | | | |
| Despesas fixas e o rateio por frente: lançar e mudar o modelo, lançar a conta do mês (`financeiro.despesas_fixas`; decisão 0079, PR 7; H13 ajustada pela resposta R5 do responsável: "deixe de forma manual para os sócios e ADM colocarem"; o cargo Financeiro só vê; aprovar o modelo é dos sócios e do programador) | ✓ | | | | | | | | | |
| Movimento dos sócios (aporte, retirada e pró-labore): ver e lançar (`financeiro.socios`; decisão 0079, PR 9; resposta R6 do responsável: **só os sócios (investidor e gerente) e o programador**; nem o administrador nem o financeiro) | ✓ (sócios; adm. não) | | | | | | | | | |
| Contas a pagar: aprovar antes do pagamento, nunca a que a própria pessoa lançou ou mudou (`financeiro.contas_pagar_aprovar`; decisão 0079, PR 3; respostas R3 e P1 do responsável: **só os sócios (investidor e gerente) e o programador**) | ✓ (sócios; adm. não) | | | | | | | | | |
| Calculadoras que usam o faturamento ou o dinheiro da empresa: CMV %, preço de venda, preço por canal, margem de contribuição, simulador de promoção e combo, ponto de equilíbrio, custo de mão de obra e custo da entrega (`calculadoras.negocio`; E32, decisão 0083, H1 confirmada pelo responsável em 29/12/2026). A tela Calculadoras pede `cadastros.ver`; as outras calculadoras usam as ações que já existem (decisão 0083) | ✓ | | ✓ | | | | | | | |
| Convênios de almoço das empresas: cadastrar e mudar as regras e a lista de pessoas (E21 parte 4, decisão 0047; `convenios.gerenciar`; hipótese) | ✓ | | | | | | | | | |
| Faturas dos convênios: ver (`financeiro.ver`); fechar o mês e registrar o pagamento da empresa (`financeiro.gerenciar`) (decisão 0047) | ✓ | | ✓ | | | | | | | |
| Pacote contábil: ver e baixar (`contabil.ver`) | ✓ | | ✓ | | | | | | | ✓ |
| Pacote contábil: gerar o pacote do mês, marcar "Enviado" e "Recebido" (decisão 0082; `contabil.gerar`; quem gera e manda é o administrador, resposta do responsável de 29/12/2026) | ✓ | | ✓ | | | | | | | |
| Pacote contábil: anexar ao mês a guia e o protocolo que o contador manda por fora (decisão 0082; `contabil.anexar`) | ✓ | | ✓ | | | | | | | |
| Notas fiscais: ver a lista inteira, a situação, o motivo da rejeição, a venda e o histórico (E20 parte 1, decisão 0048; `fiscal.ver`; o caixa vê também a situação na conta do pedido) | ✓ | ✓ | ✓ | | | | | | | ✓ |
| Notas fiscais: reenviar a nota rejeitada e "Emitir de novo" (decisão 0048, H2 respondida pelo responsável em 18/12/2026; `fiscal.emitir`). Sem `fiscal.ver` (supervisor e caixa): só as notas de hoje da loja (fuso da unidade), sem valores (sem total, sem a venda, sem as conversas com o emissor e com os valores do motivo escondidos); "Emitir de novo" só da nota descartada pelo sistema (a cancelada ou descartada pela gerência pede `fiscal.cancelar`, hipótese 12 revista e aprovada pelo responsável em 18/12/2026) | ✓ | ✓ | | ✓ | | ✓ | | | | |
| Notas fiscais: pedir o cancelamento dentro do prazo e descartar a nota nunca autorizada; emitir de novo a nota que a gerência cancelou ou descartou; recebe os alertas do fiscal (decisão 0048, H2 e H3 de 18/12/2026, hipótese 12 aprovada em 18/12/2026; `fiscal.cancelar`) | ✓ | ✓ | | | | | | | | |
| Devoluções online: ver a lista (o dinheiro da loja online que volta ao cliente pelo provedor; E27 parte 2, decisão 0058; `pagamento_online.ver_devolucoes`; hipótese) | ✓ | ✓ | ✓ | | | | | | | |
| Devoluções online: "Tentar de novo" e cancelar o pedido online pago, devolvendo pelo provedor (decisão 0058; `pagamento_online.devolver`; hipótese). O caixa nunca devolve pagamento online | ✓ | ✓ | | | | | | | | |
| Configuração fiscal da loja e cadastro fiscal dos produtos: NCM, CFOP, CST e origem (decisão 0048; `fiscal.configurar`; hipótese) | ✓ | | | | | | | | | |

**Em negrito: ações exclusivas de quem faz o trabalho.** Nem o dono as tem pelo próprio
cargo: quem quiser marcar Pago precisa ter o cargo de caixa **ativo**. Assim cada registro
diz quem de fato recebeu, produziu ou entregou (regra "só o caixa marca Pago"). Desde 19/12/2026 a exceção é o
**Programador**, que tem todas pelo próprio cargo (a regra virou "só o caixa, ou o Programador, marca Pago"; abaixo).

**Programador (`programador`, 18/12/2026; atualizado em 19/12/2026).** O responsável técnico pelo sistema, que não é
sócio. Responsável, 18/12/2026: **"Programador pode fazer tudo no sistema."** E, em 19/12/2026, perguntado se isso inclui
marcar Pago e operar caixa e cozinha: **"Programador pode fazer tudo!!!"** Tem ✓ em **todas** as linhas da tabela acima,
inclusive as de dinheiro que só os sócios têm e as **linhas em negrito**: marcar Pago e operar o caixa, operar a cozinha e
a tela da cafeteria, a ação sensível da cozinha, marcar Entregue e as entregas próprias. A lista dele é o **catálogo
inteiro** (`ACOES`): ação nova vai sozinha para ele, e toda lista de `ACOES_EXCLUSIVAS` tem o programador. A regra
inegociável do CLAUDE.md virou **"só o caixa (ou o Programador) marca Pago"** (o mesmo texto nos requisitos RC-03, RC-12,
RC-13, RC-14, `modulos.md`, `01-visao-e-escopo.md` e nas decisões 0038, 0041 e 0047). Os sócios continuam sem essas 7
ações pelo cargo. Segundo fator obrigatório, como os sócios e o administrador.
O que isso muda (19/12/2026):
- **Caixa.** Quem abre um caixa é o **operador** daquele caixa, também o programador: a sessão, cada pagamento e a
  auditoria ficam em nome dele; ele fecha às cegas (a tela e a resposta do fechamento não dizem o esperado) e, como
  qualquer operador, não confere o próprio fechamento, não reconta o próprio envelope, não faz a contagem surpresa do
  próprio caixa e não autoriza a própria sangria (essas regras já comparavam a pessoa, não o cargo). **Limite aceito
  pelo responsável em 22/12/2026 (resposta "A" à pendência "programador-caixa-cego"):** o fechamento cego do programador
  não é cego de verdade: pelo mesmo cargo ele vê os fechamentos, o movimento do dia e o relatório de vendas
  (`caixa.fechamentos_ver`) e pode deduzir quanto deveria haver na gaveta. O que continua protegendo é a conferência
  feita por outra pessoa da gerência. As telas não são escondidas dele (a opção B, recusada).
- **Cozinha e cafeteria.** O programador entra no tablet da cozinha e no da cafeteria com o código pessoal
  (`CARGOS_DA_ESTACAO`; por isso ele aparece nas fotos dos tablets da unidade dele e tem código de 4 números). Ele **não
  conta** na capacidade da estimativa de tempo (função `capacidade_por_quem_entrou`, 0082, sem mudança; revisão do PR
  366): ele entra no tablet para testar ou dar suporte, e contá-lo deixaria a previsão otimista. A ação sensível
  ("acabou" e "voltou") pede o código de novo no tablet, como para a cozinheira.
- **Liberação e autorizações do caixa** (revisão do PR 366). O programador também libera a venda sem saldo e aprova as
  autorizações do caixa (`CARGOS_QUE_LIBERAM`; migração 0089 na regra do banco da liberação). A separação de funções
  continua por **pessoa**: quem opera o caixa nunca autoriza a si mesmo, e quem tem segundo fator (ele tem) só libera na
  própria sessão, nunca digitando a senha no aparelho de outra pessoa.
- **Menu.** No menu agrupado (que só o programador, entre os cargos dele, tem com essas ações) entram "Caixa: início do
  turno", "Receber", "Conta do funcionário" e "Minhas entregas"; o aplicativo Entregas também aparece para ele.
- **RC-01 não muda:** marcar Pago, iniciar o preparo e reimprimir continuam sem baixa nova nem ticket novo (teste
  `packages/dominio/testes/programador-no-caixa.teste.ts`).

### 2. Quem dá cada cargo (lista explícita, no lugar da comparação de ações da 0010)
Dar, aqui, vale para tudo: criar alguém já com o cargo, dar o cargo a quem já trabalha, tirar o cargo, readmitir com
ele e desligar quem o tem. Quem dá um cargo é também quem pode tirá-lo.

| Cargo | Quem pode dar, tirar, readmitir com ele ou desligar quem o tem |
|---|---|
| Sócio investidor (`dono`) | dar: sócio investidor e programador; tirar, dar outro cargo a quem é sócio investidor, desligar e readmitir quem é (ou foi) sócio investidor, zerar o segundo fator, trocar o código do tablet e definir senha nova de quem é sócio investidor: outro sócio investidor fora da quarentena de 24 h ou o programador (fora da H2 desde 19/12/2026), e nunca desligar nem tirar o cargo do último (H1, H2 e H5, abaixo) |
| Sócio gerente (`gerente_geral`) | sócio investidor e programador (18/12/2026, H11 da 0069 e a resposta seguinte) |
| Programador (`programador`, 18/12/2026) | sócio investidor e programador |
| Administrador, gerente, financeiro, contador | sócio investidor, administrador, sócio gerente e programador |
| Supervisor, atendente, caixa, cozinheira, auxiliar, motoboy | sócio investidor, administrador, sócio gerente, gerente e programador |

**Cargo de sócio só o sócio investidor e o programador dão** (responsável, 18/12/2026: primeiro "Somente sócio pode dar cargo de
sócio", resposta à H11 da decisão 0069; depois, no mesmo dia, "O sócio investidor e eu, programador, podemos dar o cargo
de sócio que quisermos. Os outros sócios não podem dar cargo de sócio, só cargos que não são de sócio."). Até então o
administrador e o sócio gerente davam o cargo de sócio gerente e, com ele, podiam criar uma conta de sócio e ver por ela
tudo o que só os sócios veem. O sócio gerente continua dando todos os cargos que não são de sócio (os mesmos que o
administrador). A regra vale pelo cargo **ativo** (como toda permissão): o sócio investidor que está agindo com outro
cargo troca para o de sócio investidor antes. O cargo ativo é sempre um cargo vigente da pessoa, e ela só mexe em gente da
unidade desse cargo.

**Respondida (18/12/2026): com que cargo o programador entra no sistema?** Com um cargo novo, só para ele:
**Programador** (`programador`). O responsável: criar o cargo Programador, "o responsável técnico pelo sistema, que não é
sócio"; e depois: **"Programador pode fazer tudo no sistema."** Por isso o programador dá, tira, readmite e desliga
**qualquer** cargo, inclusive os de sócio e o próprio cargo Programador (de outra pessoa). O cargo Programador só o sócio
investidor e o programador dão. As exceções são a regra de sempre (**ninguém mexe nos próprios cargos nem se desliga**,
nem o programador) e as travas de segurança do sócio investidor que continuam valendo para ele (H1, H3, H4 e o aviso,
logo abaixo): desde 19/12/2026 ("Programador mexe em tudo!") o programador desliga, dá e tira cargo, readmite, zera o
segundo fator, troca o código do tablet e define a senha nova de **qualquer** pessoa, inclusive do sócio investidor, sem
quarentena; só não desliga nem tira o cargo do **último** sócio investidor ativo (H1). O administrador
continua sem dar cargo de sócio nem o de programador.
- Como o programador alcança quem tem cargo de sócio, ele também zera o segundo fator, define o código da cozinha e vê
  ou muda o CPF de um sócio gerente; o sócio gerente, o administrador e o gerente não fazem nada disso com quem é
  programador (403).
- Primeiro acesso de um servidor novo: continua criando só o sócio investidor (`scripts/primeiro-acesso.ts`); o sócio
  investidor cria o programador pela tela Funcionários. Dados fictícios: a semente e o treino têm um login por cargo, então
  ganharam `programador` sozinhos (senha de sempre de cada um). O programador não tem roteiro de treino (como o motoboy e
  o contador): ele cuida do sistema, não opera a loja.
- Banco (migração 0086): o cargo entra no catálogo `perfil`; o aviso de orçamento pelo site vai também ao programador
  (tem `empresas.ver`); e a regra do banco da chave "Desconto de funcionário" aceita o programador (tem
  `funcionarios.desconto`). Nada é apagado; a reversão recusa se o cargo já foi usado.
- **HIPÓTESES ((a) e (c) a confirmar; (b) aprovada):** (a) os alertas da operação (worker parado, backup, disco;
  `CARGOS_DA_OPERACAO`) vão também ao programador, porque são o trabalho dele; (b) **aprovada pelo responsável em
  22/12/2026 ("A, continua assim"):** os alertas que saem de uma ação (fiscal, site, orçamento) vão a ele como a quem
  tem a ação; os que têm lista escrita à mão (caixa, Pix, devolução online, tolerância, aviso da conta,
  limite de códigos da loja) continuam sem ele, para não encher a tela dele com a rotina da loja; (c) a chave "Desconto
  de funcionário" do programador nasce "sim", como a de todos os cargos menos o contador, e quem a muda é a gerência.
- **Pendência resolvida (PR 377, migração 0092, 22/12/2026):** na sangria às cegas (0069), o programador conta como
  sócio. Ele entrou em `CARGOS_QUE_VEEM_TUDO` (junto de `dono` e `gerente_geral`) e na função do banco `caixa_ve_tudo`.

**Travas de segurança do sócio investidor (H1 a H6, 19/12/2026; respondidas pelo responsável no mesmo dia: "Programador
mexe em tudo! Ok para o que falou. Programador pode conseguir excluir qualquer um, inclusive em casos de perda de celular
ou senha." O programador saiu da H2 e da quarentena, menos o programador novo, que espera as 24 h (H7, revisão do PR
366); o resto ficou como estava).** A revisão do
PR 357 achou um caminho para o programador tirar do ar o sócio investidor e ficar com a conta dele: desligar o único
sócio investidor e readmiti-lo pelo CPF, com usuário e senha escolhidos pelo programador e o segundo fator zerado (a volta
troca os dois). Até a resposta, valem estas regras, no servidor (`packages/dominio/src/socio-investidor.ts`, usado por
`usuarios.ts`, `segundo-fator.ts` e `estacao.ts`), com o banco travando para não haver corrida. Cada recusa é 403, nada
muda e a recusa fica na auditoria (`usuarios.gerenciar`; ao zerar o segundo fator, `segundo_fator.reiniciar`; ao trocar o
código do tablet, `codigo.definir`; sempre com a operação e o motivo):
- **H1, o último sócio investidor (continua, também para o programador):** ninguém desliga nem tira o cargo de sócio
  investidor do **último** sócio investidor ativo da empresa (de qualquer unidade), nem o programador. Vale só para
  desligar e tirar o cargo: zerar o segundo fator, trocar o código e definir a senha nova do último, o programador faz
  (é o caso do celular ou da senha perdidos). Quem está na quarentena (H5) não conta: uma conta de sócio
  investidor criada agora não faz o de verdade deixar de ser "o último". Motivo `ultimo_socio_investidor`.
- **H2, quem mexe no sócio investidor:** só **outro sócio investidor** (agindo com esse cargo e fora da quarentena, H5)
  **ou o programador** (respondida em 19/12/2026: "Programador mexe em tudo!"; o programador saiu da H2, sem quarentena)
  desliga, dá ou tira cargo (qualquer cargo) de quem é sócio investidor, e só ele readmite quem é ou **já foi** sócio
  investidor (o histórico de cargos conta, mesmo que o cargo tenha saído antes do desligamento; o aviso "Esta pessoa já
  trabalhou aqui", que mostra o nome, também é recusado). Motivo `socio_investidor`. "Dar cargo" entrou na 2ª rodada da
  revisão (dar o cargo de contador ao sócio investidor tira o desconto dele). Desde 19/12/2026 a H2, na prática, só
  recusa a conta de sócio investidor em quarentena (os únicos cargos que alcançam o sócio investidor são o sócio
  investidor e o programador): o programador faz tudo isso, sempre com o aviso urgente (H5). Leitura adotada: "é ou era"
  vale para a volta; para desligar e dar ou tirar cargo, vale quem é sócio investidor hoje (uma pessoa que deixou de ser
  sócia e hoje é caixa é desligada pela gerência, como qualquer caixa). **Na volta, a recusa não entrega que a pessoa foi
  sócia:** quem nem dá o cargo de sócio investidor (sócio gerente, administrador, gerente) recebe a mesma resposta genérica
  do CPF de quem não se alcança (decisão 0063, 409, sem nome; na auditoria, `sem_alcance`). A recusa específica só aparece
  para quem já poderia saber: o sócio investidor em quarentena (a mensagem da quarentena); o programador readmite.
  **3ª rodada da revisão do PR 357: zerar o segundo fator e trocar o código do tablet também.** O programador (e até a
  conta fantoche em quarentena) zerava o segundo fator do sócio investidor quantas vezes quisesse: as sessões dele caíam,
  não saía aviso e, zerando de novo enquanto ele configurava o celular, ele nunca terminava de entrar. Agora zerar o
  segundo fator de quem é sócio investidor (`reiniciarSegundoFator` em `packages/dominio/src/segundo-fator.ts`, operação
  `reiniciar_segundo_fator`) segue H2: só outro sócio investidor fora da quarentena (e, desde 19/12/2026, o programador);
  dentro da mesma trava (H4, com H3), com
  a pessoa travada e os cargos relidos (quem vira sócio investidor enquanto o pedido espera é conferido de novo); e com o
  aviso urgente (H5), feito ou recusado. O mesmo para **trocar o código do tablet** de quem é sócio investidor
  (`definirCodigo` em `packages/dominio/src/estacao.ts`, operação `definir_codigo`): quem troca passa a saber o código e o
  antigo deixa de valer, então tira o acesso dele ao tablet e deixa entrar no tablet como ele. De quem não é sócio
  investidor, as duas continuam como antes (quem dá todos os cargos da pessoa), só que já dentro da trava.
- **H3, quem age precisa continuar podendo:** criar, readmitir, dar cargo, tirar cargo, desligar, zerar o segundo fator de
  outra pessoa e trocar o código do tablet de outra pessoa são recusados se, entre o
  começo do pedido e a gravação, quem age foi desligado ou perdeu o cargo com que está agindo (motivo `quem_age_saiu`), ou
  se a sessão dele deixou de valer: foi encerrada (por exemplo, o segundo fator dele foi zerado, o que encerra as sessões;
  ou ele saiu em outra aba) ou venceu, conferido pelo relógio da hora da conferência (`clock_timestamp()`), não pelo
  começo da transação (motivo `sessao_encerrada`, 2ª rodada da revisão; os dois casos têm teste desde a 3ª rodada).
  Caso típico: dois programadores (ou dois sócios investidores, ou dois administradores) que se desligam um ao outro no
  mesmo instante: só um sai, o outro é recusado. A estação da cozinha nunca muda cargo nem acesso (motivo `sem_sessao`,
com teste desde a 3ª rodada).
- **H4, a trava:** essas operações (e, desde 19/12/2026, "Definir nova senha") tomam, logo no começo da transação, uma trava única da empresa
  (`pg_advisory_xact_lock`, chave `usuarios:mudancas_de_cargo`) e só então conferem H1 a H3 e H5. Duas mudanças de cargo nunca
  correm juntas: a segunda espera a primeira e já vê o que ela fez (zerar o segundo fator de quem tem um pedido de mudança
de cargo esperando passa depois dele; se chegar antes, encerra a sessão e o pedido é recusado por H3). Mudança de cargo é
rara; a espera não pesa na loja. Só
  essas operações tomam a trava, sempre antes de qualquer outra (sem impasse com o caixa, a cozinha ou a chave do desconto).
- **H5, a conta "fantoche": aviso imediato e quarentena de 24 h** (2ª rodada da revisão do PR 357). O caminho achado: o
  programador cria uma conta de sócio investidor com um CPF inventado, entra com ela (ele escolheu a senha), desliga o
  sócio investidor de verdade (H1 deixava: eram dois) e o readmite com usuário e senha dele. Como o responsável quer que o
  programador **dê** o cargo de sócio investidor, não há como bloquear isso por inteiro sem contrariar a decisão dele. A
  saída é ver e atrasar:
  - **Aviso imediato no sino.** Criar alguém como sócio investidor, dar esse cargo, dar ou tirar cargo de um sócio
    investidor, desligá-lo e readmitir quem é ou foi sócio investidor, e também cada uma dessas tentativas recusada por H1,
    H2 ou pela quarentena, avisam na hora **todos** os sócios investidores ativos, de qualquer unidade (inclusive quem fez),
    e a pessoa mexida (o sócio investidor desligado, ou que perdeu o cargo). O aviso diz quem fez (nome, usuário e cargo),
    o quê, em quem (nome e matrícula) e quando (dia e hora de Brasília); é urgente, fica 7 dias e vale para qualquer cargo
    com que a pessoa entre (tipo `usuarios.socio_investidor`). O aviso da mudança feita nasce na mesma transação dela; o da
    tentativa recusada, logo depois. **Não há e-mail:** o sistema não envia e-mail de alerta (nenhum serviço contratado; o
    código da conta do cliente só tem o simulador), então o aviso é só o do sino. Limite: quem foi desligado não entra e só
    vê o aviso se voltar; por isso o que importa é o aviso de quando a conta nova nasceu, que chega ao sócio investidor
    ainda ativo, 24 h antes de ela poder agir. Desde a 3ª rodada, zerar o segundo fator e trocar o código do tablet de um
    sócio investidor também avisam (feito e recusado).
  - **Avisos de recusa agrupados** (3ª rodada da revisão: trinta tentativas geravam trinta avisos urgentes e enterravam o
    que importa). Para cada destinatário, no máximo **um aviso de recusa por autor, por tipo de operação e por pessoa
    mexida a cada 10 minutos**, contados do primeiro, **e só enquanto ele não viu o aviso**. As tentativas seguintes entram
    numa tabela só de inserção (`aviso_repeticao`, migração 0088; o aviso em si não muda) e o sino, a central de alertas e
    o painel Hoje mostram o contador: "Até agora: tentou 30 vezes desde as 14h02 (a última às 14h09)". Passados os 10
    minutos, ou **depois que o destinatário viu o aviso**, a próxima tentativa abre outro aviso, que acende o sino de novo
    (4ª rodada: o aviso visto escondia as tentativas seguintes). **A pessoa mexida faz parte da chave** (4ª rodada: a
    tentativa contra outra pessoa caía no aviso da primeira, e o segundo alvo recebia um aviso com o nome do primeiro):
    quem é o alvo sempre recebe um aviso que diz que o alvo é ele, e saiu o "contra 2 pessoas". Duas recusas ao mesmo
    tempo esperam uma trava por autor e operação e viram um aviso e uma repetição. **O aviso de uma mudança que deu certo
    (criar, dar cargo, desligar, zerar o segundo fator...) nunca é agrupado nem suprimido:** cada uma tem o seu.
  - **Em todas as unidades** (3ª rodada da revisão). A caixa de avisos é a da unidade com que a pessoa entra. O aviso ia
    só à primeira unidade em que ela tinha o cargo, e quem tinha cargo em duas unidades e entrava pela outra não via. Agora
    vai um aviso em **cada** unidade em que o destinatário tem algum cargo vigente; aparece qualquer que seja a unidade com
    que ele entre (e, se ele trocar de unidade, vê lá também).
  - **Quarentena.** O sócio investidor que recebeu o cargo (ao ser criado, ao ganhar o cargo ou ao ser readmitido com ele)
    há menos de 24 h não é "outro sócio investidor": não desliga, não dá nem tira cargo e não readmite outro sócio
    investidor (motivo `socio_investidor_em_quarentena`), e não conta para H1. Conta a hora em que o cargo foi dado
    (`usuario_perfil.criado_em`; vale o cargo de sócio investidor mais antigo que a pessoa ainda tem). O cargo que nasceu
    fora do sistema, sem autor (o primeiro acesso pelo terminal do servidor e os dados fictícios), não tem quarentena:
    quem chega lá já tem o servidor. O tempo é configurável no servidor, `ERP_QUARENTENA_SOCIO_HORAS` (de 1 a 720 horas;
    vazio ou inválido, 24), e não por uma tela: nem o programador o muda por dentro do sistema. **A quarentena não vale
    para o programador que já passou dela** (19/12/2026): ele age sem esperar; o programador **novo** espera as mesmas
    horas para mexer em quem é sócio ou Programador e para definir a senha de qualquer pessoa (H7, revisão do PR 366). Ela continua valendo para o sócio investidor novo que age como
    "outro sócio investidor" (e, em "Definir nova senha", para qualquer pessoa: a senha nova entrega a conta de quem a
    recebe) e para a conta dos sócios investidores na H1 (o recém-chegado não tira do outro a condição de "último").
  - **Dito com honestidade:** um cargo que "pode fazer tudo" sempre consegue, com tempo, tomar o sistema. Passadas as 24 h,
    a conta fantoche desliga e readmite o sócio investidor de verdade (o teste confere que passa). O aviso e a quarentena
    tornam isso **visível e lento**, não impossível: o sócio investidor fica sabendo na hora e tem 24 h para desligar a
    conta nova (ele pode: está fora da quarentena) e falar com o programador. Fechar de vez só tirando do programador o
    poder de dar o cargo de sócio investidor (ou exigindo a confirmação de um sócio investidor para isso), o que muda a
    decisão do responsável. **Respondida (19/12/2026):** "Programador mexe em tudo! Ok para o que falou." Fica assim
    (aviso + 24 h para a conta nova), e o próprio programador nem precisa da conta fantoche: ele age direto, sempre com o
    aviso na hora a todos os sócios investidores e à pessoa mexida, e só não desliga nem tira o cargo do último (H1).
- **O que fica como estava, e por quê** (revisão de todas as operações que atingem outra pessoa, 3ª rodada da revisão do
  PR 357). Seguem H2 as que podem **tirar o acesso** do sócio investidor: desligar, tirar ou dar cargo, readmitir (troca
  usuário e senha), zerar o segundo fator (encerra as sessões) e trocar o código do tablet. Ficam como estavam:
  - **Encerrar as sessões de outra pessoa:** não há rota para isso. Só desligar e zerar o segundo fator encerram as
    sessões de outra pessoa, e as duas seguem H2. "Sair" encerra só a própria sessão.
  - **Trocar a senha de outra pessoa:** desde 19/12/2026, "Definir nova senha" (abaixo), do sócio investidor fora da
    quarentena e do programador, com aviso. Antes não havia rota; a senha de outra pessoa só mudava na volta (readmitir).
  - **Bloquear ou desbloquear o login de outra pessoa:** não há rota (desligar é o único jeito, e segue H2). O bloqueio de
    15 minutos depois de 5 senhas erradas (ou 5 códigos errados do autenticador, inclusive no caixa, no desconto de
    funcionário) pode ser provocado por qualquer um que saiba o usuário ou a matrícula: é a proteção contra adivinhar a
    senha, vale para todos, dura 15 minutos e não dá a conta a ninguém. Quem já está dentro com o segundo fator não cai
    por isso. Repetido a cada 15 minutos, mantém a pessoa fora: no sócio investidor e no programador, agora com **aviso
    urgente** aos sócios investidores (H6, abaixo).
  - **Desbloquear o código do tablet** (supervisor, gerente e quem mais tem `codigos.desbloquear`, H7 da 0064): devolve o
    acesso, não tira; o código continua o mesmo, que só a pessoa sabe.
  - **Ver ou corrigir o CPF:** o programador continua vendo e corrigindo o CPF do sócio investidor (fica na auditoria). Não
    tira o acesso: a entrada é por usuário ou matrícula, senha e segundo fator; o CPF só liga a pessoa à matrícula na
    volta, que segue H2.
  - **A chave "Desconto de funcionário":** não tira o acesso (respondida em 19/12/2026: "deixar como está", mais abaixo).
  - **Desligar um tablet da cozinha** (`estacoes.gerenciar`): tira do tablet todo mundo que estava nele, não a pessoa; ela
    entra de novo em outro tablet com o mesmo código.
  - **Dar o cargo de sócio investidor a uma pessoa de confiança do programador:** continua (decisão do responsável), com
    o aviso imediato e a quarentena de H5.
- **H6, limites que o responsável precisa conhecer (3ª rodada da revisão do PR 357; "ok" em 19/12/2026):**
  - **O aviso só aparece no sino.** Não há e-mail nem mensagem no celular (nenhum serviço contratado). Se o sócio
    investidor não abrir o aplicativo nas 24 h da quarentena, a conta fantoche passa: depois disso ela é "outro sócio
    investidor" e pode desligar e readmitir o de verdade. Fechar isso pede um canal fora do sistema (e-mail ou mensagem),
    que é serviço a contratar, ou um sócio investidor que abra o aplicativo todo dia.
  - **Quem tem acesso ao servidor pode mudar `ERP_QUARENTENA_SOCIO_HORAS`** (por exemplo, para 1 hora) e encurtar a
    quarentena. Não há tela para isso, nem o programador muda por dentro do sistema; mas quem entra no servidor (o painel
    da hospedagem ou o terminal) muda essa e qualquer outra configuração. A defesa aqui é quem tem o acesso ao servidor.
  - **Se houver um só sócio investidor e ele perder o celular ou a senha:** desde 19/12/2026 o **programador** zera o
    segundo fator dele e define a senha nova pelo sistema, com aviso (o programador saiu da H2; H1 não vale para isso).
    Sem programador no sistema (ou com o programador também sem acesso), fica o caminho pelo terminal do servidor
    (4ª rodada): `erp zerar-segundo-fator <login>`, como o `erp primeiro-acesso`. Roda no contêiner de
    ferramentas da homologação (`scripts/zerar-segundo-fator.ts`, `zerarSegundoFatorPeloServidor` em
    `packages/dominio/src/socio-investidor.ts`): na trava das mudanças de cargo, o segredo do autenticador sai, as sessões
    abertas da pessoa caem, a auditoria registra (`segundo_fator.reiniciar`, sem autor, `via: terminal_do_servidor`) e
    todos os sócios investidores ativos e a própria pessoa recebem na hora um aviso urgente, sem agrupar ("pelo terminal
    do servidor (comando erp zerar-segundo-fator), o segundo fator de ... foi zerado"). Só o nome de usuário (não a
    matrícula), uma pessoa por vez, só quem está ativo. **Não há tela nem rota:** só quem tem acesso ao servidor (o
    terminal como root) usa, e quem tem esse acesso já pode tudo (a defesa é o acesso ao servidor, como no item acima).
    Vale para qualquer pessoa, não só o sócio investidor (é o caminho de quem não tem mais ninguém no sistema para zerar).
    Manual: `infra/homologacao/LEIA-ME.md`. Mesmo assim, o recomendado continua: dois sócios investidores com o segundo
    fator configurado.
  - **Pessoas de teste pelo terminal da homologação (`erp pessoas-de-teste`, 23/12/2026; pedido do responsável, revisão
    do PR 389).** Cria uma pessoa de teste por cargo, menos o sócio investidor (nome "Teste " + o nome do cargo, usuário
    `teste.` + o cargo; `packages/dominio/src/pessoas-de-teste.ts`, `scripts/pessoas-de-teste.ts`), todas com a senha
    que quem roda digita no terminal (duas vezes, sem eco, pelo menos 10 caracteres; o repositório é público e não guarda
    senha nenhuma), sem troca no primeiro acesso. Quem já existe com o mesmo usuário ganha essa senha e o cargo, se
    faltar; não é duplicado e fica com a matrícula. Limites:
    - **só usuários que começam com `teste.`**; ninguém de teste ganha o cargo de sócio investidor, e quem é sócio
      investidor (ou está desligado) não é mexido;
    - **só na homologação**: recusa sem `ERP_AMBIENTE=homologacao` no contêiner (produção, vazio, desenvolvimento e
      treino; o treino tem as pessoas da semente dele) e recusa antes do Docker se o `erp.env` do servidor declarar
      `ERP_AMBIENTE=producao` (com ou sem `export`);
    - **o segundo fator não muda**: sócio gerente, administrador e programador configuram o autenticador no primeiro
      acesso;
    - **quarentena**: o cargo dado pelo comando grava a própria pessoa como quem deu (`criado_por`), então conta como
      cargo dado pelo sistema e o Programador de teste começa na quarentena de 24 h (H5/H7), como o criado pela tela; com
      `criado_por` vazio ele nasceria fora dela e poderia mexer no sócio investidor na hora. O Programador de teste que
      já passou da quarentena e não configurou o autenticador não tem a senha trocada (o comando pula e diz por quê);
    - na trava das mudanças de cargo (H4), auditoria sem autor com `via: terminal_do_servidor` e o comando (nunca a
      senha nem o código), aviso urgente aos sócios investidores a cada mudança no Programador (ou na senha e no código de
      quem a quarentena protege). Nada é apagado; a segunda rodada com a mesma senha não muda nada.
    Mesma defesa dos outros comandos do terminal: só quem tem acesso ao servidor usa.
  - **Login do sócio investidor (ou do programador) bloqueado por senhas erradas: aviso urgente** (4ª rodada da revisão do
    PR 357). Qualquer pessoa que saiba o usuário ou a matrícula erra a senha 5 vezes e bloqueia o login por 15 minutos;
    repetindo a cada 15 minutos, mantém o sócio investidor fora, e antes ninguém ficava sabendo. Agora, quando o bloqueio
    é marcado (pelo 5º erro, ou pelo pedido que encontra a contagem presa no limite), os sócios investidores ativos e a
    própria pessoa recebem um aviso urgente ("o login de ... com o cargo de Sócio investidor foi bloqueado por 15 minutos
    depois de 5 senhas erradas seguidas"; o endereço de quem tentou fica na auditoria, não no aviso). Agrupado pela mesma
    regra das recusas (só num aviso ainda não visto, da mesma pessoa), mas com a janela de **24 h**: com a de 10 minutos,
    cada bloqueio (a cada 15 minutos) seria um aviso urgente novo, 96 por dia. O contador: "Até agora: bloqueado 5 vezes
    desde 19/12 às 14h02 (o último em 19/12 às 15h17)". Os outros cargos bloqueiam como sempre, sem aviso.
    **Escolha: o bloqueio continua valendo para a conta inteira, não só para o endereço (IP) que errou.** Avaliado:
    - A favor do bloqueio por IP: o sócio investidor em casa entraria mesmo com alguém errando a senha dele de outro lugar.
    - Contra, e por isso fica para depois (pergunta ao responsável): (1) na loja, todos os aparelhos saem para a internet
      pelo mesmo endereço; quem mantém o sócio bloqueado de dentro da loja (o caso mais provável: alguém da equipe)
      continuaria bloqueando quem entra da loja; (2) quem tem vários endereços (celular, VPN) ganha 5 tentativas por
      endereço, e o limite por conta somando todos os IPs, mais alto, também pode ser atingido de propósito: o bloqueio
      só fica mais caro, não some; (3) o endereço só existe atrás do proxy da homologação (`CONFIAR_PROXY=1`); sem ele, é
      vazio, e o bloqueio teria de cair na conta inteira do mesmo jeito; (4) muda a entrada de todos os cargos e da
      liberação no caixa, e pede uma tabela nova de tentativas (migração), regra crítica que não vai junto neste PR
      (roteiro: duas regras críticas não vão no mesmo PR). Com o aviso, o sócio investidor fica sabendo na hora; quem tem
      o servidor vê na auditoria de onde vêm as tentativas.
- **H7, a quarentena também para o Programador novo (revisão do PR 366, 19/12/2026; APROVADA pelo responsável em
  22/12/2026: "ok", o Programador novo espera 24 h; endurecida na 2ª rodada da revisão, abaixo).**
  O revisor achou um caminho: a conta de sócio investidor em quarentena criava um Programador (sem nenhum aviso) e esse
  Programador, fora da H2, zerava o segundo fator e definia a senha nova do sócio investidor de verdade na mesma hora; a
  quarentena não servia para nada. Na 2ª rodada, outro: o Programador novo zerava o segundo fator e definia a senha do
  Programador ANTIGO (sem aviso), entrava como ele, cadastrava o próprio celular e mexia no sócio investidor na hora. Agora:
  - **Aviso:** criar alguém como Programador, dar o cargo de Programador ou readmitir alguém com ele avisa na hora, no
    sino, todos os sócios investidores e a pessoa, como o cargo de sócio investidor. **Zerar o segundo fator** ou
    **definir a senha nova** de um sócio (investidor ou gerente) ou de um Programador também avisa sempre, e, desde a 3ª
    rodada da revisão, **trocar o código do tablet** dele também (sem o código no texto).
  - **O sócio investidor em quarentena não dá o cargo de Programador** (criar, dar ou readmitir com ele): 403, nada
    muda, auditoria (motivo `socio_investidor_em_quarentena`) e, quando há pessoa mexida, aviso da tentativa.
  - **O Programador novo também espera as 24 h** (as mesmas de `ERP_QUARENTENA_SOCIO_HORAS`, contadas de quando recebeu o
    cargo; quem é desligado e readmitido como Programador começa a contar de novo).
  - **Quem está em quarentena (o sócio investidor novo e o Programador novo) tem a mesma restrição:** não define senha
    nova para **ninguém**; e não desliga, não dá nem tira cargo, não readmite, não zera o segundo fator e não troca o
    código de quem tem (ou, na volta, teve) cargo de **sócio** (investidor ou gerente) ou de **Programador**
    (`CARGOS_PROTEGIDOS_PELA_QUARENTENA`). Recusa 403 com auditoria (motivo `socio_investidor_em_quarentena` ou
    `programador_em_quarentena`) e aviso aos sócios. Nas outras pessoas, age desde o primeiro dia. O programador que nasceu
    fora do sistema (sem autor) não tem quarentena, e o programador atual (o responsável) já passou dela: para ele nada
    muda.
  - Em linguagem simples: **quem acabou de ganhar o cargo de Programador (ou de sócio investidor) espera um dia antes de
    poder mexer nos sócios e nos outros Programadores, e nesse dia não define a senha de ninguém; todos os sócios
    investidores já sabem que ele existe e podem desfazer.**
- A tela Funcionários mostra os botões "Dar cargo", "Tirar", "Desligar", zerar o segundo fator, definir o código e
  "Definir nova senha" na linha de um sócio investidor; para o programador eles funcionam (19/12/2026; o programador
  novo, só depois da quarentena, H7). Ao sócio
  investidor em quarentena ~~também aparecem, e o servidor recusa com a mensagem da quarentena (esconder para ele fica para
  depois; a quarentena dura 24 h)~~ não aparecem desde 29/12/2026 (nem ao Programador novo, H7): na linha de quem é sócio
  ou Programador, a gaveta mostra só a frase da quarentena; "Definir nova senha" não aparece para ninguém; e o sócio
  investidor em quarentena não vê o cargo de Programador em "Dar cargo" nem no cadastro. A página pergunta ao domínio
  (`quarentenaDeQuemVe`); o servidor continua conferindo cada ação.

**Definir nova senha (19/12/2026; perda de senha).** Responsável: "Programador pode conseguir excluir qualquer um,
inclusive em casos de perda de celular ou senha." Antes não havia rota para a senha de outra pessoa (só a readmissão
trocava). Agora, na tela Funcionários, gaveta da pessoa, aba Acesso, seção "Senha": **"Definir nova senha"**, com
confirmação (`POST /api/usuarios/<id>/nova-senha`, `definirNovaSenha` em `packages/dominio/src/usuarios.ts`, ação nova
`usuarios.nova_senha`, exclusiva do **sócio investidor** e do **programador**; nem o sócio gerente nem o administrador,
que não mexem em quem é sócio investidor). O servidor:
- confere a ação, o alcance de sempre (todos os cargos da pessoa, da unidade de quem age; nunca a conta técnica), que não
  é a própria pessoa e que ela está ativa (a desligada volta pela readmissão, que já define a senha);
- dentro da trava única (H4, com H3: quem age ainda vale), relê os cargos; o sócio investidor em **quarentena** é recusado
  para **qualquer** pessoa (a senha nova entrega a conta de quem a recebe); o Programador novo também (H7, 2ª rodada da
  revisão do PR 366); o programador que já passou da quarentena não espera;
- sorteia uma **senha provisória** (12 letras e números sem os que se confundem, em três grupos de 4, como
  `k7m2-q9xa-4tfr`), devolvida **uma vez só** na resposta (sem cache) e mostrada só ali na tela; só o hash fica no banco;
  nunca vai para a auditoria nem para o aviso;
- liga a marca `usuario.senha_provisoria` (migração 0089), zera o bloqueio por senhas erradas e **encerra as sessões**
  da pessoa; o segundo fator não muda (celular perdido é o "Reiniciar segundo fator", à parte);
- grava a auditoria (`usuarios.nova_senha`, com quantas sessões caíram) e manda o **aviso urgente** (sino) a todos os
  sócios investidores ativos e à própria pessoa ("definiu uma senha provisória nova para ...").
**No próximo login** a provisória não abre sessão: a resposta é 409 `trocar_senha` e a tela de entrada pede "Sua senha
nova" e "Repita a senha nova" (pelo menos 10 caracteres, diferente da provisória). O segundo envio leva a provisória e a
senha nova: com a pessoa travada, a provisória é conferida de novo (se outra provisória foi definida no meio, 401), a
senha nova entra, a marca desliga e a entrada segue (com o segundo fator, para quem tem). Cada passo fica na auditoria
(`sessao.entrar` recusado com `trocar_senha`; `sessao.trocar_senha`). Enquanto a senha é provisória, ela **não autoriza
nada** no aparelho de outra pessoa (a liberação do caixa e da venda sem saldo; motivo `senha_provisoria`): quem a definiu
a conhece. Não existia "trocar a senha no primeiro acesso" para reaproveitar: o cadastro novo continua com a senha que a
gestão digita (o limite da seção 5 continua). Testes: `apps/gestao/testes/nova-senha.teste.ts`.
**Login no mesmo instante** (revisão do PR 366): a sessão só nasce numa transação que trava a pessoa e confere de novo,
já com a trava, que ela está ativa, sem senha provisória e com o mesmo hash que a senha conferiu. "Definir nova senha" e
"Desligar" travam a mesma linha: ou a sessão nasce antes (e eles a encerram), ou eles vêm antes (e a entrada é recusada,
401, com a recusa `senha_mudou` na auditoria). E nenhuma sessão vale enquanto a pessoa está com a senha provisória. A
troca recusada (a provisória mudou no meio, a pessoa foi desligada ou já trocou) também fica na auditoria, com o motivo.
**Limite conhecido:** quem define a senha provisória sabe qual é. Numa conta **sem segundo fator** (caixa, atendente,
cozinha...), essa pessoa pode entrar antes do dono da conta, criar ela mesma a "senha nova" e ficar com a conta até ele
reclamar. O aviso urgente vai aos sócios investidores e à própria pessoa, e tudo fica na auditoria; nas contas com
segundo fator (sócios, administrador, programador), a senha sozinha não basta. A defesa é entregar a provisória em mãos
e a pessoa trocar na hora.

Testes: `apps/gestao/testes/so-socio-da-socio.teste.ts` ("travas de segurança do sócio investidor"), contra o PostgreSQL:
cada regra com a recusa (403), nada mudado e a linha na auditoria com o motivo; as corridas (dois programadores, dois
sócios investidores, o programador que perde o cargo ou é desligado enquanto dá um cargo ou cria alguém) seguram a trava
por uma conexão do teste até os dois pedidos estarem esperando, e conferem que só um passa. Mutações conferidas: sem H1,
sem H2 (no desligar, no tirar ou na volta), H2 só com os cargos vigentes, sem H3, H3 sem conferir o cargo, sem a trava,
com a conferência antes da trava e sem a trava no criar ou no dar: cada uma faz um teste falhar.
Da 2ª rodada ("H5: aviso e quarentena do sócio investidor"): o cenário do fantoche inteiro (recusado na quarentena, com
aviso no sino do sócio investidor de verdade e a auditoria; passadas as 24 h, simuladas no banco, passa), a quarentena
configurável, o aviso em cada operação (a todos os sócios investidores e à pessoa mexida; nada nas operações sem sócio
investidor), a sessão encerrada no meio do pedido, a resposta genérica na volta de quem foi sócio, H2 no dar cargo e H1
com o sócio investidor de outra unidade. Mutações conferidas, cada uma derruba um teste: sem a quarentena de quem age; H1
sem a quarentena; a quarentena sem olhar a hora; sem a isenção do cargo sem autor; H1 só na unidade de quem age; as horas
fixas, sem a configuração; sem o aviso no criar, no readmitir, no dar cargo, no tirar, no desligar e na tentativa recusada;
o aviso sem a pessoa mexida; o aviso só para quem entra como sócio investidor; H3 sem conferir a sessão ou sem ver se foi
encerrada; a recusa específica na volta para todos; sem H2 no dar cargo.
Da 3ª rodada ("3ª rodada: ..."): o programador não zera o segundo fator do sócio investidor, nem repetindo (sonda P1 do
revisor: 403, o segredo e as sessões ficam, a recusa na auditoria e um aviso só, com o contador); a conta fantoche em
quarentena também não, e passadas as 24 h zera, com aviso (P2); o sócio investidor que está configurando o celular termina
de entrar mesmo com o programador tentando zerar de novo (P6); quem vira sócio investidor enquanto o zerar espera a trava é
conferido de novo; o zerar espera a mudança de cargo em andamento, e o que chega antes encerra a sessão de quem pede
depois; o código do tablet do sócio investidor (recusado ao programador, feito pelo sócio investidor, os dois com aviso, e
o código nunca no texto); 30 recusas viram um aviso com "tentou 31 vezes" no sino e na central, outro tipo tem o seu, e
duas mudanças feitas do mesmo tipo têm dois avisos; a janela de 10 minutos; outro autor; dez recusas ao mesmo tempo; duas
recusas que esperam a trava do agrupamento viram um aviso e uma repetição; "contra 2 pessoas"; o aviso em cada unidade
do sócio investidor, visto ao entrar pela outra; a sessão que venceu enquanto o pedido esperava a trava; a estação da
cozinha recusada (`sem_sessao`) no dar cargo e no zerar. Mutações conferidas, cada uma derruba ao menos um teste: zerar
sem H2; o zerar conferindo os cargos de antes da trava; o zerar sem a trava; o zerar sem aviso; o código sem H2; o código
sem aviso; sem agrupar; sem a janela de 10 minutos; agrupar sem separar por tipo; agrupar sem separar por autor; sem a
trava do agrupamento; agrupar também a mudança feita; o aviso só na primeira unidade; a sessão sem conferir o vencimento;
o vencimento pela hora do começo da transação; a estação sem recusa; a caixa de avisos sem o contador; a central sem o
contador; o contador sem "contra N pessoas" (este saiu na 4ª rodada).
Da 4ª rodada ("4ª rodada: ..."): visto o primeiro aviso, a próxima recusa abre outro e o sino acende de novo, e quem não
viu continua com um só, com o contador; a tentativa contra outra pessoa tem o seu aviso, e o alvo recebe o que diz que o
alvo é ele; o painel Hoje mostra o aviso encurtado com o contador; 5 senhas erradas de um sócio investidor ou de um
programador bloqueiam e avisam (urgente, sem a senha no texto), repetido agrupa enquanto não visto, visto abre outro, os
outros cargos não avisam; pela matrícula também; numa rajada, um bloqueio e um aviso; a contagem presa no limite também
avisa; a janela de 24 h do bloqueio; dois avisos de bloqueio ao mesmo tempo esperam a trava; o zerar pelo terminal do
servidor (segredo, sessões, auditoria sem autor, aviso sem agrupar; login inexistente, desligado ou só números
recusados, sem nada gravado). Mutações conferidas, cada uma derruba ao menos um teste: agrupar mesmo visto; a chave sem a
pessoa mexida; o bloqueio sem aviso; a contagem presa sem aviso; o aviso de bloqueio para todo cargo; sem o programador;
a janela de 10 minutos no bloqueio; o painel cortando o contador; o zerar pelo servidor sem aviso, sem encerrar as
sessões, sem dizer na auditoria que foi pelo terminal ou aceitando quem está desligado; o contador do bloqueio com o texto
da recusa; o aviso de bloqueio sem a trava; e, em `infra/homologacao/conferir-zerar-segundo-fator.sh`, o comando `erp`
sem conferir o login. O ensaio da homologação roda o comando de verdade no contêiner.
Das respostas de 19/12/2026 ("Programador pode fazer tudo!!!", "Programador mexe em tudo! Ok para o que falou..."):
matriz (o programador tem o catálogo inteiro, inclusive marcar Pago; toda lista de exclusivas tem o programador; "Definir
nova senha" só do sócio investidor e do programador; os sócios continuam sem as 7 de quem faz o trabalho); API contra o
PostgreSQL (`so-socio-da-socio.teste.ts`: o programador desliga, tira e dá cargo, readmite, zera o segundo fator e troca o
código do sócio investidor, sem quarentena e com um aviso para cada mudança; não desliga nem tira o cargo do último, mas
zera o segundo fator dele; as recusas, agora provocadas pela conta em quarentena, continuam com auditoria e aviso
agrupado; `nova-senha.teste.ts`: a senha provisória uma vez só, sessões encerradas, bloqueio zerado, auditoria e aviso sem
a senha, o login que pede a senha nova, a troca, a provisória que não autoriza no caixa, a quarentena, os outros cargos
com 403, a própria pessoa, a desligada, outra unidade, a readmissão e H3 com a trava; `programador-no-caixa.teste.ts`: o
programador opera o caixa, marca Pago, sem pagar duas vezes, sem baixa nem ticket novo, fecha às cegas e não confere o
próprio fechamento nem faz a contagem surpresa do próprio caixa); telas (`funcionarios.spec.ts`: "Definir nova senha" na
gaveta, a provisória uma vez só, a pessoa cria a senha na entrada, o sócio gerente sem o botão; `caixa.spec.ts`: o
programador abre o caixa pelo menu, recebe e marca Pago, o pagamento em nome dele, fecha às cegas; `cargos.spec.ts`: o
menu dele com Caixa, Receber e Minhas entregas). Mutações conferidas, cada uma derruba ao menos um teste: o programador
sem marcar Pago; o programador de volta na H2; H1 sem valer para o programador; a quarentena também para o programador;
"Definir nova senha" sem a quarentena do sócio investidor, sem encerrar as sessões, sem a marca de provisória, sem aviso,
sem a trava única, da própria pessoa, sem zerar o bloqueio; o login com a provisória abrindo sessão; a senha nova igual à
provisória; a provisória autorizando no caixa; a troca sem desligar a marca; a readmissão mantendo a marca; a nova senha
fora das exclusivas (iria ao sócio gerente e ao administrador); o programador fora da estação; o menu sem "Receber" para
ele; o programador sem a exclusiva da cafeteria; a recusa da quarentena na nova senha sem aviso.
Da revisão do PR 366 (rodada 1): a conta em quarentena não cria, não dá nem readmite com o cargo de Programador (403,
auditoria, aviso; passadas as 24 h, dá); criar, dar e readmitir com o cargo de Programador avisam todos os sócios
investidores e a pessoa; o Programador novo recebe 403 (motivo `programador_em_quarentena`, auditoria e aviso) ao zerar o
segundo fator, definir a senha, trocar o código, tirar e dar cargo e desligar um sócio investidor, age nas outras pessoas
e, passadas as 24 h, age também no sócio investidor; o login no mesmo instante de "Definir nova senha" (a pessoa travada
por uma conexão do teste, os dois pedidos esperando) não abre sessão; a sessão só nasce com a pessoa travada (com a
trava só para escrita da chave, a conferência da senha passa e a abertura da sessão espera; a senha muda no meio: 401);
a sessão de quem está com a senha provisória não vale; a provisória que muda no meio da troca: 401 e a recusa na
auditoria com o motivo; o programador entre os que aprovam as autorizações do caixa; o programador fora da capacidade.
Mutações conferidas, cada uma derruba ao menos um teste: sem o aviso ao criar, ao dar e ao readmitir com o cargo de
Programador; a conta em quarentena criando, dando e readmitindo com ele; o Programador novo sem quarentena; a quarentena
do Programador sem olhar a hora; a quarentena do Programador olhando o cargo de sócio; a sessão sem conferir de novo a
senha; a sessão sem travar a pessoa; a sessão valendo com a provisória; a troca recusada sem auditoria; a entrada
recusada sem auditoria.
Da 2ª rodada da revisão do PR 366: os passos do revisor (o Programador novo tenta zerar o segundo fator e definir a senha
do Programador antigo: 403 nos dois; também desligar, dar e tirar cargo e trocar o código de um Programador ou de um
sócio gerente: 403, nada muda, auditoria e aviso; nas outras pessoas age; passadas as 24 h, zera, com aviso a todos os
sócios investidores e ao antigo); o sócio investidor em quarentena com a mesma restrição; zerar o segundo fator de um
sócio gerente ou de um Programador avisa (o de um administrador, não); quem está em quarentena não traz de volta quem
já foi Programador (mesmo com o cargo já tirado); a contagem recomeça para o Programador desligado e readmitido. A espera
dos testes de corrida conta só a trava da linha da tabela usuario neste banco (ou a transação do teste que a segura).
Mutações conferidas, cada uma derruba ao menos um teste: os protegidos sem o Programador; sem o sócio gerente; a
quarentena só para o sócio investidor; a senha nova sem a quarentena do Programador; zerar, desligar, dar cargo, tirar
cargo, trocar o código e readmitir sem a trava do protegido; zerar o segundo fator do Programador sem aviso; a volta
olhando só os cargos de agora.
Da 3ª rodada: trocar o código de um sócio gerente ou de um Programador avisa os sócios investidores e a pessoa (o de uma
cozinheira, não); e ficam na auditoria (RC-17), sem senha nenhuma, duas recusas que não ficavam: "Definir nova senha" de
pessoa desligada (motivo `desligado`) e a senha nova curta ou igual à provisória na entrada (`sessao.trocar_senha`,
motivos `senha_nova_invalida` e `senha_nova_igual_a_provisoria`). Mutações conferidas, cada uma derruba um teste: o código
sem esse aviso; as duas recusas sem auditoria.

Para mexer em alguém é preciso poder dar **todos** os cargos dele. Por isso o sócio gerente, o administrador e o gerente
também não tiram o outro cargo de quem é sócio, não o desligam e não o readmitem: para readmitir quem era sócio, com
qualquer cargo, a resposta é a genérica do CPF de quem não se alcança (decisão 0063), sem nome. Ninguém mexe nos próprios
cargos nem se desliga. O teste confere que quem dá um cargo já tem todo o poder dele, exceto as ações exclusivas.

**Tudo o que o sócio gerente e o administrador perderam sobre quem é sócio gerente** (18/12/2026). É a mesma regra de
"poder dar todos os cargos da pessoa", e vale também para o gerente (não sócio). Cada pedido é recusado (403), nada muda e
a recusa fica na auditoria:
- dar o cargo de sócio gerente, tirá-lo, readmitir com ele e desligar quem o tem; tirar o outro cargo de quem é sócio;
- **zerar o segundo fator** do sócio gerente (celular perdido; `reiniciarSegundoFator` em `packages/dominio/src/segundo-fator.ts`);
- **definir o código da cozinha** (4 números) do sócio gerente (`definirCodigo` em `packages/dominio/src/estacao.ts`);
- **ver o CPF** inteiro ("Mostrar CPF") e **informar ou corrigir o CPF** do sócio gerente (`conferirAlvoDoCpf` em
  `packages/dominio/src/usuarios.ts`). Isso inclui o próprio CPF do sócio gerente: quem informa ou corrige é o sócio
  investidor (a mensagem diz "Peça ao sócio investidor").

**Se o sócio gerente perder o celular, só o sócio investidor resolve:** ele zera o segundo fator do sócio gerente. Nem
outro sócio gerente nem o administrador conseguem (403). Ninguém zera o próprio.

**Continua igual (H7 da decisão 0064):** o supervisor desbloqueia o código de 4 números de qualquer pessoa da unidade,
inclusive o do sócio gerente; o gerente e o administrador também. O desbloqueio não compara cargos; ninguém desbloqueia
o próprio.

**Respondida pelo responsável (19/12/2026): "deixar como está".** O código não mudou. O administrador continua ligando e desligando a chave
"Desconto de funcionário" de um sócio (`funcionarios.desconto`, decisão 0062); o sócio gerente também, inclusive a do
sócio investidor. A regra da chave (`mudarChaveDoDesconto` em `packages/dominio/src/funcionario-desconto.ts`) confere a
ação, a unidade, que não é a própria chave, que a pessoa não foi desligada e o caso do contador; não compara cargos.
A pergunta era se a chave de um sócio passaria a ser só do sócio investidor: fica como está.

Testes destas operações: `apps/gestao/testes/so-socio-da-socio.teste.ts` (sócio gerente, administrador e gerente recebem
403 ao zerar o segundo fator, definir o código e ver ou mudar o CPF de um sócio gerente; o sócio investidor consegue; o
supervisor desbloqueia o código de um sócio gerente).

Regra no servidor (`QUEM_ATRIBUI` e `CARGOS_DE_SOCIO` em `packages/dominio/src/permissoes.ts`, usados por
`packages/dominio/src/usuarios.ts`); a tela só esconde o que o servidor recusaria. Não há regra de quem dá cargo no banco
(a migração 0086 só põe o cargo Programador no catálogo e nas duas regras do banco citadas acima). Testes:
`packages/dominio/testes/matriz.teste.ts` ("quem atribui cada cargo", "só o sócio investidor e o programador dão, tiram ou
mexem em quem tem cargo de sócio" e "programador: toda ação do catálogo"), `apps/gestao/testes/so-socio-da-socio.teste.ts`
(pela API, contra o PostgreSQL: 403 e recusa na auditoria; o programador dá e tira cargo de sócio; ninguém além do sócio
investidor e do programador dá o cargo Programador; o programador não mexe em si mesmo nem zera o próprio segundo fator;
o administrador não define o código nem vê ou muda o CPF de um programador; dois programadores mexem um no outro; as
travas H1 a H5) e
`apps/gestao/testes-tela/funcionarios.spec.ts` (a tela do sócio gerente, a do administrador e a do programador).

### 3. Cargo ativo
Quem tem mais de um cargo escolhe com qual está agindo (troca registrada). Cada sessão tem
o seu. Cargo tirado enquanto a pessoa está dentro: o poder some na hora. Tirar cargo não
apaga: a linha ganha data e autor.

### 4. Bloqueios
- **Senha:** 5 erros seguidos bloqueiam por 15 minutos (nem a senha certa entra). A tentativa é
  reservada no banco antes de conferir a senha: com rajada simultânea, no máximo 5 conferências.
- **Código da cozinha:** 3 erros seguidos bloqueiam até o supervisor, gerente ou administrador
  desbloquear; registra e gera um aviso para supervisor e gerente (uma vez só, mesmo com
  tentativas simultâneas). A central de avisos e o aviso no aparelho são a E05.
- Código: 4 números, sem repetição (1111) nem sequência (1234). Só para quem é da cozinha.
  Guardado como hash (Argon2id), nunca vai para a auditoria.

### 5. Segundo fator (sócios, administrador e programador)
Código de 6 números de um aplicativo autenticador (padrão TOTP, biblioteca `otpauth`).
Vale para quem **tem** cargo de sócio investidor, sócio gerente (decisão 0041), administrador ou
programador (18/12/2026), mesmo agindo com outro cargo. Para eles, login e senha digitados no aparelho de outra pessoa não
autorizam nada (venda sem saldo, autorização do caixa, desconto e conta de funcionário).
Sem confirmar, o servidor recusa tudo. A semente fica cifrada (AES-256-GCM) com a chave
`ERP_CHAVE_SEGREDOS`, que em produção vem do cofre. Código já usado não vale de novo.
Os erros contam por pessoa (todas as sessões, reservados antes de conferir): 5 erros bloqueiam
por 15 minutos e encerram as sessões. Entrar de novo com a senha não dá mais chances.
Celular perdido: zera o segundo fator quem pode dar todos os cargos da pessoa, nunca a própria pessoa (seção 2). O do
administrador: **outro** administrador, o sócio gerente ou o sócio investidor. O do sócio gerente: **só o sócio
investidor** ou o programador (nem outro sócio gerente nem o administrador, desde 18/12/2026). O do sócio investidor:
outro sócio investidor fora da quarentena ou o programador (H2; o programador voltou a zerar em 19/12/2026, também o do
último sócio investidor, com aviso); sem nenhum dos dois, pelo terminal do servidor (H6). O do programador: o sócio
investidor ou outro programador; o sócio gerente e o administrador não (403). O programador também tem o segundo fator
obrigatório (18/12/2026) e não zera o próprio, como ninguém.
Limite conhecido: no primeiro acesso, quem tem a senha configura o segundo fator. Por isso
a senha inicial deve ser entregue em mãos e trocada no primeiro acesso.

### 6. Estação da cozinha (RC-12, "quem está nesta tela")
O gestor cadastra o tablet uma vez, pelo próprio tablet (o aparelho guarda um cookie; o banco
guarda só o hash). A pessoa toca na foto e digita o código no início do turno; um toque na
foto troca quem está ativa; sozinha na tela, tudo sai em nome dela. Entrar em outra estação
tira da anterior. Saída automática no fim do turno da unidade (padrão 23:30, no máximo 16 h).
Ação sensível pede o código de novo. Desligar a pessoa ou a estação tira todo mundo na hora.
Quem sobra sozinha na tela vira a ativa. Cadastrar o tablet encerra, na mesma resposta, a
sessão do gestor que fez o cadastro. A própria pessoa troca o código, mas não se desbloqueia.
Cada gestor só mexe em gente da própria unidade (criar, dar cargo, desligar, desbloquear, listar).

### 7. Auditoria sem o financeiro (29/12/2026; achado de uma sondagem, regras das decisões 0041, 0044, 0047 e 0073)
Quem vê a Auditoria e não tem `financeiro.ver` (hoje, só o gerente que não é sócio) lê todo registro (quem, o quê,
quando, o resultado), mas sem os detalhes quando eles são dinheiro da empresa. Regras (`packages/dominio/src/consultas.ts`):
- **Pela ação:** registro permitido de uma ação de `ACOES_FINANCEIRAS` (regra de pagamento do motoboy, ajuste da
  prestação em `financeiro.gerenciar`, financeiro, contábil, convênio, conta do funcionário e as que vierem) sai sem os
  detalhes para quem não tem `financeiro.ver` **e** a própria ação. Por isso o administrador, que tem o financeiro mas
  não a regra do motoboy ("só os sócios e o programador", tabela acima), também não lê essa regra na Auditoria. A
  recusa continua com o cargo e o motivo (quem tentou o quê).
- **Pelo alvo:** `fin_*` (financeiro completo, 0079); a conta do funcionário (0044, item 10) e o convênio (0047, item 7),
  agora também pela forma do estorno pedido pelo celular; o valor de referência do ponto do Clube
  (`clube_ponto_referencia`), pela mesma regra da tela do Clube (`veDinheiroDoClube`: só `clube.gerenciar`, sócios e
  programador; o gerente e o administrador não).
- **Guarda** (`packages/dominio/testes/guarda-auditoria.ts`): no fim de cada rodada da suíte (`scripts/testes-preparar.ts`)
  e no `auditoria-sem-financeiro.teste.ts`, a auditoria inteira é lida como o gerente; um campo em centavos, um campo
  "valor..." ou um texto com "R$" num par ação e alvo fora da lista aprovada faz a rodada falhar. A lista aprovada é o
  que a decisão 0041 deixa o gerente ver, cada par com o motivo (o caixa: abertura, fechamento, conferência, contagem
  surpresa, recontagem dos envelopes, sangria e suprimento, cegos até a recontagem pela 0069; o pedido e a resposta da
  autorização pelo celular e a senha de quem autoriza; a tolerância e o limite da gaveta; pagamento, estorno e desconto do
  pedido comum (e o Pix simulado do totem na homologação); preços do cardápio e dos adicionais; o custo do ingrediente
  (`custos.ver`, 0025); taxas,
  mínimos e limites da loja online; regras e presentes do Clube; o recebimento e a falta do motoboy; a devolução do
  pedido online, com a parte da fatura como incoerência conhecida da 0047). A conta do funcionário e a fatura da
  empresa (pela forma ou pelo resumo) contam como vazamento mesmo num par aprovado. Par novo com dinheiro só entra na
  lista com a decisão que deixa o gerente ver; senão, a Auditoria esconde. Alvos que chegam ao gerente **sempre** só com a
  operação e o aviso, seja qual for o nome dos campos (o valor em `{antes, depois}` não tem cara de dinheiro):
  `clube_ponto_referencia`, `entrega_regra`, `funcionario_conta`, `convenio`, `convenio_fatura` e todo `fin_*`.
  Limite: a guarda lê só o banco de teste principal de cada rodada; os arquivos com banco só deles (cerca de 36) ficam de fora.
- **Hipótese do coordenador (29/12/2026, revisão do PR 728):** o histórico do limite do aviso da conta do funcionário
  (gravado como `caixa.configurar`, alvo `funcionario_conta_aviso`, com `{antes, depois}` em centavos) continua visível
  ao gerente: ele já lê o limite atual em Configurações (0044 H7), então o histórico não é vazamento novo. O par fica
  aprovado na guarda. Espera o "ok" do responsável.

## Respostas do responsável (14/11/2026)
1. **Atendente altera pedido** (não cancela). Toda alteração feita por atendente **avisa os
   supervisores** e aparece para o gerente numa **aba própria de alterações**, para ele entender
   se o pedido foi lançado errado ou se o cliente trocou (motivo obrigatório). Tela e aviso: E13 e E15.
2. **Financeiro compra**, mas fora do estoque de comida: material físico, utensílios,
   eletrodomésticos (ação `compras.materiais`). Compras do estoque continuam com o gerente geral.
   O gerente geral também compra materiais (confirmado em 14/11/2026).
   *Alterado pela decisão 0041:* as compras do estoque e de materiais ficam com o sócio gerente e o gerente (`gerente`).
3. Segundo fator só para dono e administrador: ok. *Alterado pela decisão 0041:* o sócio gerente também tem.
4. Supervisor vê funcionários e desbloqueia código, sem criar nem desligar: ok.
5. **Caixa vê todos os pedidos**: sim. Tela com **mapa visual das mesas**, mostrando quais estão
   livres e ocupadas; um toque na mesa abre as funções dela. Tela: E13 e E17 (RC-13).
6. Senha: 5 erros e 15 minutos: ok. **Cozinha fecha às 23h e a loja às 23h30** (14/11/2026). A saída
   automática do tablet fica às **00h30**, com opção de a cozinha estender 30 min (até 4 vezes) e
   aviso sonoro 15 min antes (migração 0003). Horários de venda
   por categoria e canal: RC-09, seção 2a.

## Limites conhecidos
- Pela porta pública (a tela de entrada), o login que existe e o que não existe respondem igual:
  4 recusas "Usuário ou senha incorretos" e, da 5ª em diante, "bloqueado" (o teto de 5 por
  endereço e pessoa, `LIMITE_DE_FORA.alvoEndereco10min`, conta também o login digitado que não
  existe; conferido em `conferirLoginESenha`, 29/12/2026). O aviso "bloqueado" só aparece para
  login que existe nos caminhos de quem já está dentro (a liberação na hora no caixa e no pedido,
  o desbloqueio da tela do caixa) e na porta pública sem o endereço de quem pede (fora do nosso
  proxy): ali, com 5 tentativas, dá para saber se um login existe. Aceito para o sistema interno
  (precisa de alguém já logado; logins seguem o nome das pessoas). ~~Medir a
  diferença de tempo de resposta continua pendente (0010).~~ **Medido em 29/12/2026** (função
  `entrar` do domínio, banco de teste com a semente, senha errada, contadores zerados a cada
  tentativa, 100 a 150 tentativas intercaladas por caso): o login que não existe já confere a
  senha contra um hash falso do mesmo argon2 (`hashParaTempoConstante`), que é quase todo o tempo
  da resposta. Pela porta pública (a tela de entrada) a mediana ficou em 26 a 32 ms para o login
  que existe e 28 a 36 ms para o que não existe (o que não existe é 2 a 3 ms MAIS lento, pela
  conta do teto dos inexistentes), com variação de 9 a 19 ms entre o 1º e o 3º quartil na mesma
  máquina. O revisor mediu de novo (120 tentativas por caso, outra carga na máquina): mediana de
  68,9 ms (existe) e 69,5 ms (não existe), com uns 26 ms entre os quartis. Pelos caminhos de
  dentro (liberação no caixa, com alguém já logado) o que existe é 3 a 4 ms mais lento (a reserva
  do erro). Conclusão: risco baixo; nada mudou no código. A diferença é menor que a variação de
  uma mesma resposta, antes ainda da rede, e de fora cada login aceita no máximo 20 tentativas por
  hora e 50 por dia (`LIMITE_DE_FORA`): as 50 amostras de um dia não separam 2 a 3 ms. Somadas
  por muitos dias (o mesmo login tentado por semanas), em teoria poderiam separar. O que isso
  revelaria é no máximo que um login existe (não a senha, nem acesso). Medir de novo se o argon2
  ou os tetos mudarem.
- O gerente geral não dá cargo a si mesmo, mas pode criar um login de caixa com senha que ele
  conhece. A auditoria registra quem criou; a conferência é do dono.
- Recusas anônimas (sem sessão, tablet não cadastrado) são registradas; sem o limite de
  requisições (E06), um script poderia encher a auditoria.

## Fica para depois
- Ajustes pontuais de permissão por pessoa, com autor e motivo (RC-12): quando aparecer o
  primeiro caso real.
- "Aplicativo interno só abre em aparelho cadastrado" para os outros aplicativos (hoje só a
  estação da cozinha): com a casca dos aplicativos (E04) e a homologação (E06).
- Foto real das pessoas na estação (hoje: iniciais).
- Gerente geral vê toda a auditoria; quando houver ações do financeiro, filtrar o que ele vê.
  *Alterado pela decisão 0041:* o filtro vale para o Gerente (`gerente`); o Sócio gerente vê tudo.
- Pendências da 0010 para a E06 continuam (papéis do PostgreSQL, limite de requisições, HTTPS).

## Alternativas descartadas
- Somar as permissões de todos os cargos da pessoa: perde-se quem agiu em qual papel e o
  caixa-dono poderia marcar Pago sem estar no caixa.
- Comparar ações para decidir quem dá cargo (0010): impedia o gerente de criar caixa assim
  que o caixa ganhou "marcar Pago".
- Código da cozinha a cada toque: inviável com as mãos ocupadas (RC-12).

## Critério de aceite e evidência
Teste da matriz por cargo no domínio e pela API (cada cargo x cada rota: 403 e registro),
cobertura de rotas (rota nova sem teste quebra o CI), bloqueios com tentativas simultâneas,
segundo fator e estação contra PostgreSQL real.

## Adendo S9 (31/12/2026): os segredos da equipe e dos resumos só para quem precisa (revisão do PR 775)

**O achado.** No banco de teste, e também na implantação (o `GRANT SELECT, INSERT, UPDATE ON ALL TABLES` de
`PERMISSOES_DAS_TABELAS`, reaplicado a cada implantação pelo papeis.ts), o `erp_worker` lia a tabela `usuario` inteira, com a
senha (`senha_hash`), o código de entrada (`codigo_hash`) e o segundo fator (`totp_segredo`, `totp_pendente`,
`totp_ultimo_passo`). Com o `totp_segredo`, quem tivesse o worker geraria o código do segundo fator de qualquer pessoa da
equipe. A loja e o totem já liam só `id`, `nome` e `ativo`; os papéis do site, nada.

**A correção** (só nas regras de permissão, `packages/banco/src/papeis-regras.ts`; sem migração, porque as permissões são
reaplicadas a cada implantação e os testes aplicam as mesmas):
- De `usuario`, o worker lê só `COLUNAS_DE_USUARIO_DO_WORKER` (`id`, `nome`, `login`, `ativo`) e não grava. O `login` é preciso
  porque o worker acha pelo login o usuário técnico da loja e do totem (o autor da confirmação do pagamento). Os 129 arquivos
  de teste que usam o papel do worker passaram com isso.
- Os segredos do login (`SEGREDOS_DE_USUARIO`) ficam só na gestão (`erp_app`), que faz o login.
- Outros segredos que o worker não usa (`SEGREDOS_FORA_DO_WORKER`) também saíram do SELECT dele; o resto de cada tabela
  continua lido e gravado como antes:
  - o sal e os resumos do CPF e do código do convênio (com o sal, os resumos do CPF se desfazem por tentativa);
  - o resumo e o sal do código do desconto de funcionário;
  - os resumos dos tokens da estação, da prévia do site e da autorização do caixa;
  - os resumos do código de entrada, do aparelho e do e-mail da conta do cliente, e o da sessão dele;
  - os resumos do link do pedido, do QR da mesa e da sessão do celular na mesa.
- O worker continua lendo as chaves de envio dos avisos no celular (`auth`, `p256dh`): é ele quem envia.
- A loja continua lendo os resumos que ela usa para achar o pedido, a sessão, a mesa e o código (a busca é pelo resumo).

**Testes e ensaio.**
- `packages/dominio/testes/papeis-segredos.teste.ts` confere coluna por coluna, com as permissões da implantação:
  - o que cada papel lê de `usuario`;
  - que só a gestão lê os segredos;
  - que o worker não grava em `usuario`;
  - de verdade, no papel do worker, os segredos recusados e o que ele usa lido;
  - cada segredo da lista fora do worker, com as outras colunas lidas, e a gestão ainda lendo.
- O ensaio da homologação (`infra/homologacao/ensaio-local.sh`) confere o mesmo no banco montado pelo papeis.ts, coluna por
  coluna. Rodado nesta sessão, no Docker, com o worker e os aplicativos de pé: "tudo certo", com a linha nova "segredos da
  equipe e dos resumos: cada papel lê só as colunas dele".
- Os 129 arquivos de teste com o papel do worker: 1504 testes verdes.
- **Sabotagens** (cópia de segurança, cada uma desfeita): 4, vermelhas:
  - o worker lendo `usuario` inteira;
  - a senha na lista do worker;
  - o worker gravando em `usuario`;
  - sem tirar os outros segredos.

**Revisão do PR 790, B1: nem pelas funções.** O worker ainda lia o sal do convênio pela função `loja_convenio_para_conferir`
(SECURITY DEFINER) e, com a `loja_convenio_pessoa_do_resumo`, confirmaria CPFs por tentativa. As duas são só da loja: REVOKE
EXECUTE para o worker (com a condição de existirem, para os testes das migrações de antes). O teste também procura qualquer
função SECURITY DEFINER que o worker executa e que devolva um sal, um resumo, um token ou um segredo (nenhuma); o ensaio
confere as duas. Sabotagem (sem o REVOKE): vermelha. As outras funções que o worker executa e não usa (por exemplo as do código
de funcionário da loja) saem na S11, quando a regra das funções se inverte (só as que ele usa).

**Para o futuro.** Uma coluna nova de `usuario` que o worker precise entra em `COLUNAS_DE_USUARIO_DO_WORKER`. Um segredo novo
numa tabela que o worker lê entra em `SEGREDOS_FORA_DO_WORKER`. O teste e o ensaio conferem os dois.

## Adendo S11a (31/12/2026): o worker sem identidade, sessão e permissão, e só com as funções dele (achado da revisão do PR 790)

**O achado (grave).** Como `erp_worker`, o revisor inseriu em `sessao` uma sessão para o gerente geral, com token próprio e
`segundo_fator_ok = true`, e a gestão a aceitou como sessão de sócio. Com o worker invadido, dava para entrar como qualquer
pessoa da equipe, sem senha. A causa: `PERMISSOES_DAS_TABELAS` dá ao worker `SELECT, INSERT, UPDATE ON ALL TABLES`. Ele gravava
em 277 das 387 tabelas, e 32 delas são de identidade, sessão ou permissão. Nas funções valia o mesmo: o worker executava todas,
menos as tiradas uma a uma. Eram 176 SECURITY DEFINER, 70 delas fora de gatilho. Entre elas estavam as que ligam a conta do
cliente a um funcionário (`loja_codigo_tentar`, `loja_codigo_usar`), as da prévia do site e o registro de orçamento.

**A correção** (só nas regras de permissão, `packages/banco/src/papeis-regras.ts`, aplicadas no fim de `PERMISSOES_DAS_TABELAS`
a cada implantação; sem migração, e a 0235 ficou livre):
- **Tabelas (`IDENTIDADE_SEM_ESCRITA_DO_WORKER`, 32).** O worker não grava nelas: a sessão da equipe, os cargos (`perfil`,
  `usuario_perfil`), a estação, a conta, a sessão e os dados do cliente, a mesa (QR e sessão), as autorizações do caixa e da
  equipe, a sessão do caixa e os códigos. Ficam só as 3 escritas que as tarefas dele fazem (`ESCRITAS_DE_IDENTIDADE_DO_WORKER`),
  cada uma na operação e nas colunas que usa:
  - `DELETE` em `cliente_codigo` (a limpeza dos códigos de mais de um dia);
  - `UPDATE (encerrado_em, encerramento)` em `loja_codigo_funcionario` (o código que venceu);
  - `INSERT (sessao_id, tipo, por)` em `mesa_sessao_evento` (o "enviado" do celular quando o pedido da mesa pago pelo Pix vai
    à cozinha; `enviarRodadaNaTrx`, RC-20).
- **Funções (a regra invertida, `FUNCOES_DO_WORKER`, 27).** A cada implantação o worker perde o EXECUTE em toda função
  SECURITY DEFINER que não é de gatilho, menos as da lista dele, e recebe o das que estão nela. Uma função nova nasce sem ele.
  As comuns (sem SECURITY DEFINER) continuam: rodam com as permissões do próprio worker e não dão nada a mais. As de gatilho não
  se chamam direto. Saíram 43 que ele executava e não usa.
- **Como a lista foi achada.** Primeiro uma bateria-sonda: tiradas a escrita nas 32 tabelas e todas as 70 funções, os 143
  arquivos com o papel do worker rodaram e o PostgreSQL registrou cada recusa. Depois, o caminho do código: tudo que o worker
  chama, de `apps/worker/src` para dentro do domínio, e as funções chamadas pelos gatilhos comuns das tabelas em que ele grava
  (ex.: `loja_fatura_online_confere`, no gatilho do pagamento online). As da maquininha que só o totem e a gestão usam (pedir,
  enviar, gravar a ordem) ficaram fora.

**Testes e ensaio.**
- `packages/dominio/testes/worker-sem-identidade.teste.ts` (5):
  - o ataque: a sessão inventada abriria a gestão (gravada pelo dono, no banco de teste), e o worker não grava, não estica e
    não confere o segundo fator de sessão nenhuma, nem mexe em cargos;
  - a lista exata do que o worker grava nas 32 (só as 3 escritas, coluna por coluna);
  - as tarefas de verdade continuam;
  - o worker executa exatamente as funções da lista;
  - uma função SECURITY DEFINER nova nasce sem ele.
- `clube-presentes-travas.teste.ts`: a medida "antes" da rotina antiga (`clube_presentes_dar`, trocada na 0210) passou a rodar
  pelo dono do banco. O worker não a executa mais; a trava que ela segura é a mesma.
- O ensaio da homologação confere:
  - a lista exata das funções SECURITY DEFINER do worker;
  - as comuns que ele não executa;
  - a lista exata de onde ele grava, tabela por tabela (operação, ou as colunas quando é só por coluna).
- **Sabotagens** (cópia de segurança, cada uma desfeita): 6, todas vermelhas:
  - sem tirar a escrita das tabelas;
  - `sessao` fora da lista;
  - o código de funcionário inteiro;
  - inserir códigos de entrada;
  - sem inverter as funções;
  - uma função a mais na lista.

**Limite (S11b).** Nas outras 245 tabelas em que o worker grava, ele ainda tem a escrita que `ALL TABLES` dá, mesmo onde não
usa. Inclui dinheiro: `caixa_*`, `fin_*`, `pedido_pagamento`, `convenio_fatura*`, `funcionario_conta_quitacao`. A análise
desta sessão achou 240 tabelas com alguma operação sem uso no caminho do código. Ela ainda não enxerga os métodos das classes
dos provedores (maquininha, Pix, emissor fiscal), que gravam nas tabelas deles. Por isso isso fica para a S11b, com o mesmo
método: a sonda, o caminho do código e a lista exata no ensaio.

**Para o futuro.** Uma tarefa nova do worker que chame uma função SECURITY DEFINER entra em `FUNCOES_DO_WORKER`. Uma escrita
nova em identidade entra em `ESCRITAS_DE_IDENTIDADE_DO_WORKER`, só com as colunas. O teste e o ensaio conferem as duas listas.

## Adendo S11a-2 (31/12/2026): as escritas que sobraram ao worker olham a linha (pontos da revisão do PR 796; migração 0235)

**O achado.** O S11a deixou ao worker 3 escritas em identidade, na operação e nas colunas certas. Mas a permissão do PostgreSQL
não olha a linha. Com o worker invadido, dava para:
- apagar o código de entrada de qualquer cliente, até o que acabou de chegar no e-mail;
- marcar como "vencido" (ou "trocado") o código de funcionário que ainda vale;
- gravar no celular da mesa "removida", "encerrou", "voltou" e "atendido" em nome de qualquer pessoa, o gerente inclusive.

Havia mais três pontos:
- **L1:** o padrão das funções novas (`ALTER DEFAULT PRIVILEGES` do papeis.ts) dava ao worker o EXECUTE de toda função nova do
  dono, até as permissões rodarem;
- **L2:** a regra das funções olhava só as funções, e não as procedures;
- as duas limpezas do Clube que só o worker executa aceitavam prazo de 1 dia.

**A correção.**
- **Migração 0235.** Um gatilho em cada tabela, só para `current_user = 'erp_worker'`:
  - `cliente_codigo`: apaga só o código de mais de um dia (a regra de `limparDadosCurtosDaLoja`);
  - `loja_codigo_funcionario`: só "vencido", e só do código que já venceu;
  - `mesa_sessao_evento`: só "enviado", com o autor técnico (`sistema.loja_online` ou `sistema.totem`) e um item daquela sessão
    numa rodada que esse autor mandou à cozinha nesta transação (hora do envio não anterior ao começo dela).
- **O prazo mínimo das limpezas** (30 dias, o da regra) fica dentro de `clube_entradas_vencer` e de
  `pedido_item_para_quem_limpar`.
- **L1:** o padrão (`PADRAO_DAS_FUNCOES_NOVAS` em `papeis-regras.ts`) dá o EXECUTE só à gestão e TIRA o worker de um servidor que
  já tinha a regra antiga (o padrão fica gravado no banco). O worker recebe as funções comuns na reaplicação das permissões.
- **L2:** a regra invertida das funções vale também para as procedures (`prokind IN ('f', 'p')`, `REVOKE ... ON ROUTINE`).

**Observação.** No caminho de verdade, o worker manda à cozinha só o pedido online e o do totem, que não têm celular de mesa.
O INSERT do "enviado" (`enviarRodadaNaTrx`) roda sem linha: o worker precisa da permissão, e o gatilho só é chamado num ataque.

**Testes e ensaio.**
- `packages/dominio/testes/worker-escritas-exatas.teste.ts` (9). Roda com o LOGIN do worker (`loginDoWorker` em `apoio.ts`):
  `session_user` é o `erp_worker`, e `RESET ROLE` não volta a ser superusuário. O `bancoDoPapel` só troca de papel. Testa:
  - os 3 ataques recusados e as tarefas de verdade passando;
  - o prazo mínimo das limpezas;
  - L1: num banco à parte, com a regra antiga e o padrão de hoje, uma função comum, uma SECURITY DEFINER e uma procedure novas
    do dono não executam pelo worker antes da reaplicação;
  - L2: uma procedure SECURITY DEFINER sai do worker na reaplicação.
- `packages/banco/testes/migracao-0235.teste.ts`: ida, volta exata e ida de novo.
- O ensaio da homologação confere os 3 gatilhos e as limpezas com prazo menor recusadas (com o login do worker). Confere também
  que o padrão gravado no banco não tem o worker e tem a gestão.
- **Sabotagens** (cópia de segurança, cada uma desfeita): 9, todas vermelhas:
  - os gatilhos do código de entrada e do código de funcionário sem a condição;
  - no celular da mesa, sem conferir o tipo, a hora do envio ou o autor;
  - o prazo de volta a 1 dia;
  - o padrão como antes (o worker nele);
  - o padrão sem o REVOKE do servidor antigo;
  - a regra das funções sem as procedures.

**Para o futuro.** Uma escrita nova do worker em identidade ganha também o gatilho que olha a linha, não só a coluna.

## Adendo S11b (31/12/2026): o worker grava só onde as tarefas dele gravam; tabela nova nasce sem ele (migração 0238)

**O achado (o limite do S11a).** O worker gravava em 252 tabelas (INSERT e UPDATE de `ALL TABLES`, e mais algumas). A maioria
ele não usa, inclusive dinheiro. O revisor do PR 796 classificou por risco:
- `limite_tentativa`: o worker apagava e mudava qualquer contador de tentativa (o login da equipe, o código de entrada);
- `loja_pedido_link`: criava um link com segredo próprio para qualquer pedido;
- `convenio_pessoa` e `convenio_pessoa_versao`: incluía ou reativava alguém num convênio;
- `site_previa`: criava uma prévia do site;
- dinheiro: `caixa_*`, `fin_*`, `pedido_pagamento`, `convenio_fatura*`, `loja_estorno`, e a função `loja_estorno_confirmar`,
  que aceitava qualquer `p_por`.

**A correção.**
- **A regra invertida nas tabelas (L3), em `papeis-regras.ts`.** `ESCRITAS_DO_WORKER` é a lista exata de onde o worker grava:
  123 tabelas, operação por operação, e por coluna quando já era por coluna. No fim de `PERMISSOES_DAS_TABELAS`, a cada
  implantação, sai do worker toda escrita (INSERT, UPDATE, DELETE, também por coluna) que a lista não tem. Fica o que as
  permissões de cima deram E a lista tem: num banco de antes (os testes das migrações de antes) vale a condição de cada uma.
  Uma tabela nova, fora da lista, nasce sem escrita para ele, mesmo depois da reaplicação. Ele continua lendo como antes.
- **Como a lista foi achada.**
  - O caminho do código: tudo o que `apps/worker/src` alcança, pelos símbolos do TypeScript, com os métodos de todas as
    classes que implementam a mesma interface (os provedores: maquininha, Pix, emissor fiscal). Depois, o SQL desses trechos e
    das funções comuns do banco que esse SQL chama, e os gatilhos comuns das tabelas em que ele grava. `SELECT ... FOR UPDATE`
    (ou `FOR SHARE`), `LOCK` e `ON CONFLICT DO UPDATE` contam como UPDATE.
  - Uma bateria-sonda: os 142 arquivos de teste com o papel do worker, com a lista no lugar. Ela achou o `FOR UPDATE OF e` da
    fila das notas na outbox (`outbox_evento` UPDATE), que a primeira leitura deixou passar.
  - Conferido à mão: o worker não usa os tetos do envio do código da loja nem o limite da entrada; só tem o mesmo nome de
    método.
  - A revisão do PR 807 (B1) achou uma que a leitura deixou passar: o cancelamento do emissor fiscal simulado grava com
    `ON CONFLICT DO UPDATE` (o texto do SQL tinha outra crase dentro, e a leitura parou nela). Sem o UPDATE em
    `fiscal_simulador_cancelamento`, a nota ficava presa em "cancelamento pedido". Entrou na lista, com um teste do
    cancelamento pelo login do worker em `fiscal.teste.ts`. Uma nova procura por `ON CONFLICT DO UPDATE` e `FOR UPDATE` em
    todo o código, sem parar nas crases, não achou outra no caminho do worker.
- **Saíram 328 escritas sem uso** (uma tabela e uma operação), de 197 tabelas; 130 ficam sem escrita nenhuma. Entre elas:
  - em `limite_tentativa`, o INSERT e o UPDATE (fica só o DELETE);
  - `loja_pedido_link`, `convenio_pessoa`, `convenio_pessoa_versao` e `site_previa`, inteiras;
  - dinheiro: todo o `caixa_*` (fica só o alerta da vigia), o UPDATE de `pedido_pagamento`, toda a `convenio_fatura*`, o
    INSERT de `loja_estorno` e `funcionario_conta_quitacao`;
  - no financeiro, fica só o que as tarefas do worker lançam, já por coluna (as contas da compra, do motoboy e da despesa
    fixa, os lançamentos sem caixa, os valores a receber e os avisos).
- **Um furo do S11a (PR 796) que a análise achou, e que já está na main.** A conferência do Pix do caixa pelo worker
  (`conferirCobrancasPix` -> `tratarPagamentoPix` -> o Pago no caixa) trava o caixa da cobrança com `SELECT ... FOR SHARE`, no
  código e no gatilho `caixa_recebimento_na_sessao`. O PostgreSQL pede UPDATE em ao menos uma coluna para isso, e o S11a tirou
  do worker toda escrita em `caixa_sessao`. Resultado: o Pix do caixa pago sem o aviso do banco não entrava pela conferência
  ("permission denied for table caixa_sessao"); o aviso, que roda na gestão, continuava. Os testes do Pix rodam a conferência
  pelo dono do banco, por isso não pegaram. A correção: o worker tem UPDATE só na coluna `id` de `caixa_sessao` (identidade
  sempre gerada: só iria para DEFAULT), para travar, e um gatilho da 0238 recusa qualquer mudança ou exclusão por ele. Ele trava,
  nunca muda. Entrou em `ESCRITAS_DE_IDENTIDADE_DO_WORKER` com o motivo.
- **Migração 0238, as escritas que ficam e olham a linha:**
  - `limite_tentativa`, apagar: um gatilho só para o worker aceita só o contador de mais de 2 dias (a regra de
    `limparDadosCurtosDaLoja`);
  - `caixa_sessao`, mudar ou apagar: o gatilho só para o worker recusa sempre (ele só trava);
  - `loja_estorno_confirmar`: pelo login do worker (`session_user`, porque a função roda como o dono), só a origem "worker"
    e só com o autor técnico da loja online (`sistema.loja_online`). A gestão (o "Tentar de novo", com a pessoa) e a rota do
    aviso do provedor (que roda na gestão) continuam como antes.

**Testes e ensaio.**
- `packages/dominio/testes/worker-escritas.teste.ts` (8), com o LOGIN do worker (`loginDoWorker`):
  - o worker grava exatamente onde a lista diz;
  - toda escrita fora da lista é recusada, em todas as tabelas e cada operação (mais de 900 tentativas, sem mexer em linha);
  - uma tabela nova nasce sem escrita, antes e depois da reaplicação;
  - os ataques do revisor recusados (contador zerado ou criado; o contador recente apagado; link, convênio e prévia; o
    dinheiro), e a limpeza de verdade continua;
  - `loja_estorno_confirmar` pelo worker só com a origem dele e o autor técnico;
  - o caminho de verdade: a conferência do Pix do caixa pelo worker entra na conta (vermelho sem o UPDATE da coluna `id`, como
    na main de hoje), e ele não muda nem apaga o caixa.
- `packages/banco/testes/migracao-0238.teste.ts`: ida, volta exata e ida de novo.
- `loja-avisos.teste.ts`: o fim da inscrição, que o worker só grava, agora nem ele muda (a recusa é de permissão; o gatilho
  continua conferido pelo dono).
- Os 144 arquivos com o papel do worker: verdes.
- O ensaio da homologação confere a lista exata nova (tabela por tabela), o gatilho dos contadores e, com o login do worker,
  o contador que ele não zera nem cria, o caixa que ele trava e a devolução que ele não confirma em nome de uma pessoa.
- **Sabotagens** (cópia de segurança, cada uma desfeita): 10, todas vermelhas:
  - sem a regra invertida;
  - uma tabela nova sem o REVOKE;
  - o link do pedido de volta à lista;
  - os contadores com INSERT e UPDATE;
  - o gatilho dos contadores sem a condição;
  - a devolução com qualquer `p_por`;
  - o UPDATE do pagamento de volta;
  - sem o UPDATE da coluna `id` do caixa (o furo da main);
  - o gatilho do caixa deixando mudar;
  - o cancelamento do emissor simulado sem o UPDATE (revisão do PR 807).

**Para o futuro.** Uma tarefa nova do worker que grave numa tabela entra em `ESCRITAS_DO_WORKER` (e na lista do ensaio), só
com a operação e, quando der, só com as colunas. Uma tabela nova que o worker precise gravar também. Sem isso o teste da tarefa
com o papel do worker fica vermelho ("permission denied"). O teste e o ensaio conferem a lista.

## Adendo S11c (31/12/2026): o worker grava só a linha que a tarefa dele grava (migração 0242; sonda da revisão do PR 807)

**O achado.** Depois da S11b, o worker grava só nas tabelas das tarefas dele, mas a permissão não olha a linha. Com o login
dele, a sonda do revisor ainda conseguia:
- um Pago em dinheiro no caixa em nome do operador, e um estorno de caixa em nome do gerente. Isso fura "só o caixa marca
  Pago";
- mudar produto, categoria, tipo de produção e sabor de sorvete;
- encerrar qualquer pedido e gravar auditoria em nome de qualquer pessoa;
- uma entrada de estoque falsa, que mexe no livre para venda (RC-09).

**Como as regras foram achadas.** Primeiro, os testes das tarefas do worker passaram a entrar com o login dele (item 5,
abaixo): 82 arquivos verdes. Depois, uma sonda temporária, que não entrou no Git, registrou no log do servidor cada linha que
o worker gravou nessas tabelas:
- pedido_pagamento: só com o pagamento online (558) ou com a cobrança Pix do caixa (1), sempre sem autor;
- pedido_pagamento_estorno: só sem caixa, com o autor técnico (3);
- estoque_movimento: só "consumo" do pedido, com o autor técnico (555);
- pedido_fim: só "cancelado", com o autor técnico (196);
- cardápio: nenhuma mudança (o worker só trava as linhas);
- auditoria: sem autor, ou em nome de uma pessoa em duas tarefas:
  - a conta a pagar automática, em nome de quem fez o ato de origem (a compra recebida, a prestação do motoboy, a
    despesa fixa aprovada);
  - o código de funcionário vencido, em nome do dono.

O caminho do código mostrou mais uma: o fechado do pedido pago pelo Pix do caixa (`fecharPedidoNaTransacao`, sem autor,
com a cobrança).

**A correção (migração 0242).** Um gatilho em cada tabela, só para `current_user = 'erp_worker'`, que aceita só isso:
1. `pedido_pagamento`: só com `pix_cobranca_id` (forma Pix) ou `loja_pagamento_id`, sem autor. `pedido_pagamento_estorno`:
   só sem caixa, com o autor técnico.
2. `produto`, `categoria`, `tipo_producao`, `sorvete_sabor`: o UPDATE dele fica só na coluna `id` (sempre gerada; só para
   travar), e o gatilho recusa qualquer mudança. É o molde do caixa (0238).
3. `pedido_fim`:
   - "cancelado", só de pedido da loja online ou do totem, com o autor técnico;
   - "fechado", só sem autor, pela cobrança Pix daquele pedido já marcada "paga" (L1; a tarefa marca a cobrança antes de
     fechar) e com o pagamento dela.
   `auditoria`: aceita sem autor ou com o autor técnico. Em nome de uma pessoa, só nas duas tarefas acima (revisão do PR
   812, M1):
   - a conta a pagar automática. A ação e a operação têm de ser as que as tarefas usam (conferidas no código):
     - `custos.ver` com lançar ou mudar;
     - `estoque.desfazer` com cancelar;
     - `motoboys.organizar` com lançar;
     - `financeiro.gerenciar` com mudar ou cancelar;
     - `financeiro.despesas_fixas` com lançar;
     - `financeiro.contas_pagar_aprovar` com aprovar. Esta faltava na lista do revisor: é a aprovação herdada da despesa fixa.

     A pessoa tem de ser quem fez o ato de origem: o autor da entrada, da correção do custo ou do estorno da entrada; quem
     fechou a prestação ou registrou a diferença; quem fez a versão ou aprovou o modelo da despesa fixa. E a linha da conta
     (a conta, a versão, o cancelamento ou a aprovação) tem de ter sido gravada NESTA transação (`xmin`) por essa pessoa.
   - o código de funcionário vencido nesta transação, em nome do dono, com `operacao = 'vencido'` e uma vez só (um índice
     parcial ajuda a procurar).
4. `estoque_movimento`: só "consumo" de um pedido que existe (L2), com o autor técnico. Nunca entrada, perda, ajuste ou
   transferência. A `estoque_entrada_*` já não tinha escrita do worker desde a S11b. O resto do estoque segue o molde da loja
   (0208, revisão do PR 812, M2):
   - a linha, o item do movimento e o total do item só pela baixa desta transação. Só a saída do em uso e a passagem
     automática do guardado para o em uso; o item novo nasce vazio;
   - no fim da transação (gatilhos de restrição adiados), o pedaço do saldo é a soma das linhas dele, o item do movimento é
     a soma das linhas do item, o total do item é a soma dos saldos e a passagem automática fecha em zero.
   Coube neste PR; não precisou da S11d (0244).

   "Nesta transação" é conferido por `worker_desta_transacao(xmin)`, e não por `xmin = pg_current_xact_id()`. O worker manda
   o pedido online à cozinha dentro de um ponto de volta (SAVEPOINT), e a linha gravada ali tem o xmin do ponto de volta. A
   primeira versão das regras do estoque recusou a baixa de verdade de 14 arquivos de teste por causa disso. Como a linha de
   outra transação ainda aberta nem aparece, um xmin "em andamento" numa linha que se vê só pode ser desta transação.
5. **Testes:** `bancoDoPapel(db, "erp_worker")` passou a entrar com o login do worker (`loginDoWorker`). Os testes que
   montavam o papel à mão (`-c role=erp_worker`) também passaram a usar o login (`urlDoLoginDoWorker`). Assim nenhum teste
   esconde mais o que só o login recusa, como aconteceu com o Pix do caixa e com o cancelamento da nota. O conferente dos
   testes de tela (`testes-tela/conferente.ts`) também entra com o login (L3), pelo `ligarLoginDoWorker` de `@erp/banco`,
   que os testes também usam.

**Testes e ensaio.**
- `packages/dominio/testes/worker-linhas.teste.ts` (11 testes), com o login do worker: cada ataque recusado, a trava do
  cardápio funcionando e o `bancoDoPapel` com o login. `migracao-0242.teste.ts`: ida, volta exata e ida de novo.
- Os 84 arquivos com o papel do worker (mais a migração 0242), todos com o login dele: verdes na main mais recente. O `loja-convenio-travas` caiu uma vez numa
  trava de estoque ocupada, com a máquina sobrecarregada (carga perto de 10 em 4 processadores). Rodado de novo 3 vezes,
  passou nas 3.
- O ensaio confere a lista exata dos gatilhos do worker (14) e, com o login dele, que não grava Pago de caixa, entrada de
  estoque nem auditoria em nome de uma pessoa, e que trava o produto.
- **Revisão do PR 812:** os ataques do revisor (a conta montada pelo worker em nome de quem não deu a entrada; a pessoa certa
  com outra ação ou operação; a conta de outra transação; o código vencido em nome de outro, com outra operação ou duas vezes),
  o fechado com a cobrança ainda esperando, a baixa de pedido que não existe e o estoque mexido fora da baixa, todos recusados
  com o login do worker. A bateria toda (84 arquivos com o worker, mais a 0242): 86 arquivos e 1797 testes, verdes.
  Sabotagens desta rodada, 9, vermelhas:
  - sem o ato de origem;
  - sem "a linha gravada agora";
  - o código vencido sem "uma vez só";
  - o código vencido sem `operacao = 'vencido'`;
  - o total do item mudando fora da baixa;
  - o saldo sem fechar no fim;
  - a linha fora da baixa desta transação;
  - o fechado sem a cobrança paga;
  - a baixa de pedido que não existe.
- **Sabotagens** (cópia de segurança, cada uma desfeita), primeira rodada: 8, todas vermelhas:
  - o Pago sem a regra;
  - o estorno sem a regra;
  - o cardápio deixando mudar;
  - o fim do pedido sem a regra;
  - a auditoria aceitando qualquer autor;
  - a auditoria da conta a pagar sem conferir "nesta transação";
  - o estoque sem a regra;
  - o `bancoDoPapel` de volta à troca de papel.

**Para o futuro.** Uma tarefa nova do worker que grave pagamento, fim de pedido, auditoria em nome de uma pessoa ou
movimento de estoque de outro tipo precisa da linha dela no gatilho da 0242. Sem isso, o teste dela (com o login do worker)
fica vermelho.

## Adendo S11d (31/12/2026): o estoque conferido pela diferença desta transação, sem somar o histórico (migração 0244)

**O achado (3ª rodada da revisão do PR 812).**
- **M1, desempenho.** No fim da transação, as regras do estoque do worker (0242) e da loja (0208) somavam todas as linhas do
  pedaço do saldo e todos os saldos do item. Na hora, procuravam o item do movimento em todo o histórico do item. O custo
  crescia com o histórico de cada ingrediente.
- **L1.** O worker gravava o movimento e o item do movimento com -10, sem linha e sem mudar o total.
- **L2.** `worker_desta_transacao` não tratava a volta do contador de xid (2^32).

**A correção.**
- **As anotações da transação** (`estoque_diferenca`). Gatilhos SECURITY DEFINER, um para o worker e um para a loja, anotam
  cada mudança de saldo, linha, total do item e item do movimento:
  - no pedaço do saldo: a mudança do saldo menos as linhas desta transação nele;
  - no item: a mudança do total menos a dos saldos dele.

  No fim da transação (gatilho adiado), cada anotação tem de fechar em zero e então sai. O item do movimento do worker tem de
  ser a soma das linhas dele no movimento (L1). Nenhum papel grava nem lê a tabela.
- **Sem histórico.** O total do item é conferido na hora pelo item do movimento desta transação, achado pela anotação e não
  pelo histórico do item. As somas que ficaram são só as das linhas do próprio movimento.
- **A loja.** A regra da 0208 tinha as mesmas somas e passou a usar as anotações. O comportamento ficou o mesmo, com as
  mesmas mensagens, inclusive a conferência da ficha (0213) recusando primeiro o item do movimento sem linha.
- **L2.** O xid8 do xmin agora sai da diferença com sinal, nos 32 bits, até o xid8 atual (`worker_xid8_do_xmin`, testável
  sozinho). O xmin da volta anterior tira uma volta (2^32). O xid de um ponto de volta (SAVEPOINT), um pouco maior que o da
  transação, fica na mesma volta. A primeira tentativa, que só tirava a volta quando passava do atual, recusava a baixa de
  verdade do worker, feita dentro de um ponto de volta.

**Medidas** (o cenário do revisor: 40 ingredientes com 30 mil movimentos anteriores cada; a baixa do worker, com o login dele,
como a do `Lancamento`; mediana de 5 a 7 rodadas, numa máquina com outras sessões):

| | 30 mil movimentos por ingrediente | 60 mil | 90 mil |
|---|---|---|---|
| sem os gatilhos (o dono) | 6 ms | 6 a 10 ms | |
| antes (0242) | 752 ms | 1468 ms (1954 ms com a máquina mais carregada) | |
| depois (0244) | 44 ms | 42 a 60 ms | 61 a 63 ms |

A segunda linha do "depois" é da versão final, com a máquina carregada (carga de 15 a 27 em 4 processadores).
O tempo não depende mais do histórico.

**Testes.** `worker-linhas.teste.ts` ganhou:
- a baixa certa passando pela conferência do fim (e voltando, para não mexer no estoque dos outros arquivos);
- L1, nas duas formas: o item do movimento sem linha; e com o total mudado sem saldo;
- o saldo mexido além da linha;
- L2, com o cálculo sozinho: a mesma volta, a anterior, o ponto de volta e antes da primeira.

`migracao-0244.teste.ts`: ida, volta exata e ida de novo. O ensaio confere a lista exata dos 22 gatilhos do worker.

**Para o futuro.** Uma regra nova que confira o estoque no fim da transação usa as anotações (`estoque_diferenca`), nunca
uma soma do histórico.
