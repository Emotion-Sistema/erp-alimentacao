/**
 * Matriz de cargos e ações (RC-12, decisão 0011). A permissão é SEMPRE conferida no
 * servidor, em cada ação, pelo cargo ATIVO da pessoa.
 * Regra de ouro: o que não está listado para o cargo é recusado.
 *
 * Para mudar: siga a skill `matriz-de-permissoes` (muda aqui, no teste da matriz e na
 * tabela da decisão 0011, tudo no mesmo PR).
 */
export const CARGOS = [
  "dono",
  "administrador",
  "gerente_geral",
  "gerente",
  "financeiro",
  "supervisor",
  "atendente",
  "caixa",
  "cozinheira",
  "auxiliar_cozinha",
  "motoboy",
  "contador",
  // Decisão 0011 (responsável, 18/12/2026): o responsável técnico pelo sistema, que não é sócio. No fim da lista para não
  // mudar a ordem (e os dados fictícios) dos outros cargos.
  "programador",
] as const;
export type Cargo = (typeof CARGOS)[number];

export const NOME_DO_CARGO: Readonly<Record<Cargo, string>> = {
  // Decisão 0041 (06/12/2026): só o nome na tela muda; os códigos internos continuam os mesmos.
  dono: "Sócio investidor",
  administrador: "Administrador",
  gerente_geral: "Sócio gerente",
  gerente: "Gerente",
  financeiro: "Financeiro",
  supervisor: "Supervisor",
  atendente: "Atendente",
  caixa: "Caixa",
  cozinheira: "Cozinheira",
  auxiliar_cozinha: "Auxiliar de cozinha",
  motoboy: "Motoboy próprio",
  contador: "Contador externo",
  programador: "Programador",
};

/**
 * Catálogo de ações. Muitas ainda não têm tela: entram aqui já agora para a matriz ser
 * decidida e testada uma vez; cada etapa futura só liga a rota com `exigir(acao)`.
 */
export const ACOES = [
  // Pessoas e acesso
  "usuarios.ver",
  "usuarios.gerenciar", // criar, dar ou tirar cargo, definir código, desligar
  // "Definir nova senha" de OUTRA pessoa (senha perdida; responsável, 19/12/2026: "Programador pode conseguir excluir
  // qualquer um, inclusive em casos de perda de celular ou senha"; decisão 0011, seção 2): o sistema gera uma senha
  // provisória, mostrada uma vez só; a pessoa cria a dela no próximo login. Só o sócio investidor (fora da quarentena) e o
  // programador.
  "usuarios.nova_senha",
  "codigos.desbloquear",
  "estacoes.gerenciar", // cadastrar e revogar tablets da cozinha
  "estacoes.ver", // tela Geral: quem está em cada estação
  // Totens de autoatendimento (decisão 0066, PR T1a; HIPÓTESE H35): cadastrar, gerar o código de pareamento, ver e revogar
  // os totens da unidade (Configurações, Totens). Os sócios, o administrador e o programador; o gerente (não sócio), não.
  "totens.gerenciar",
  // A TV de retirada (decisão 0077; ideia 28, PR 4; HIPÓTESE H1 da 0077): cadastrar, gerar o código de pareamento, ver e
  // revogar as TVs da unidade (a tela Preparando e Pronto). Os mesmos do totem: os sócios, o administrador e o programador.
  "tvs.gerenciar",
  // Aparelho liberado pelo QR do sócio (ideia aprovada em 25/12/2026; decisão 0075, H2 aprovada em 26/12/2026): gerar o QR de liberação
  // (2 minutos, uma vez só) e, em preparação, "Liberar este aparelho"; e, à parte, ver a lista dos aparelhos liberados,
  // revogar e ligar ou desligar "Exigir aparelho liberado" (Configurações, Aparelhos). Os sócios, o administrador e o
  // programador; o gerente (não sócio), não.
  "aparelhos.liberar",
  "aparelhos.gerenciar",
  "auditoria.ver",
  "configuracao.gerenciar",
  // Horários (gerência para cima, 14/11/2026; decisão 0041): turnos e margem de troca
  "horarios.gerenciar",
  // Comunicação (RC-18): recados da gerência com confirmação de leitura
  "comunicados.enviar",
  // Cadastros (E07, decisão 0015): ingredientes, unidades, conversões, fornecedores, produtos
  "cadastros.ver",
  "cadastros.gerenciar",
  // Clube E-MOTION (RC-21, decisão 0024): regras do desconto, pontos, prêmios, presentes e campanhas
  "clube.ver",
  "clube.gerenciar",
  // Entradas no Clube para conferir (decisão 0072, H44, 23/12/2026): liberar ou recusar a entrada que bateu com outra conta.
  "clube.conferir_entradas",
  // A aba dos sócios (decisão 0072, parte 7; H25 mudada pelo responsável em 22/12/2026, H30): a lista dos membros do Clube e
  // a ficha de cada um (compras, pontos e carrinhos que não viraram compra). Só consulta; cada abertura vai para a auditoria.
  "clube.ver_membros",
  // As campanhas do Clube por notificação (decisão 0072, parte 6b, H138): ligar a chave geral, ver a prévia e enviar. Mandar
  // mensagem a clientes pede a confirmação dos sócios (CLAUDE.md).
  "clube.enviar_campanhas",
  // O Clube na mesa e no balcão (decisão 0072, parte 5b): identificar o membro na comanda pelo código do app (atendente,
  // caixa e acima) e, na comanda identificada, a troca de pontos por prêmio, a cortesia de aniversário e o "para outra
  // pessoa" de um item (quem lança: atendente e acima). Nenhuma delas recebe nem marca pagamento.
  "clube.identificar_na_comanda",
  "clube.atender_na_comanda",
  // Pedido e atendimento
  "pedidos.lancar",
  "mesas.numerar", // escolher o número de cada mesa do mapa (supervisor e acima, 25/11/2026)
  "pedidos.ver_proprios",
  "pedidos.ver_todos",
  "pedidos.alterar",
  "pedidos.cancelar",
  "pedidos.marcar_entregue",
  // Produção (telas da cozinha)
  "producao.ver",
  "producao.operar", // fila, iniciar, pronto
  "producao.sensivel", // "acabou" e "voltou" de um produto (pede o código de novo na estação)
  // Tela da cafeteria (decisão 0064; resposta do responsável em 15/12/2026: "cozinha, atendente e gerentes"): Fila,
  // Iniciar, Pronto e Desfazer no tablet cuja tela mostra só tipos da cafeteria. As outras telas seguem com producao.operar.
  "producao.cafeteria",
  // Estoque por área (decisão 0008, item 2)
  "estoque.cozinha",
  "estoque.salao", // bebidas do salão, cafeteria e potes de sorvete
  // Lançar o fechamento do dia da sorveteria 60 Sabores, copiado do sistema da franquia (E21 parte 3, decisão 0046):
  // supervisor e gerência. Lançar não é ver o financeiro: o valor lançado e o resultado só com `faturamento.ver`.
  "sorveteria.lancar",
  "compras.gerenciar", // compras do estoque (ingredientes, bebidas): gerência para cima
  "compras.materiais", // material físico, utensílios, eletrodomésticos (fora do estoque de comida)
  "custos.ver", // custos da área: compras, custo dos itens, perdas, custo do prato
  // Custos do estoque de todas as áreas SÓ PARA LER (decisão 0064; resposta do responsável em 15/12/2026: o financeiro vê
  // os Custos do estoque). Abre os relatórios (perdas, contagens e valor) sem cuidar de nenhuma área: não dá entrada, não
  // conta, não lança perda nem mexe em nada do estoque.
  "custos.ver_estoque",
  "estoque.desfazer", // desfazer um movimento de estoque lançado errado (movimento contrário; E09)
  // Caixa
  "caixa.operar", // a própria sessão e a movimentação do dia
  "pagamento.marcar_pago",
  "caixa.autorizar", // autorizações do caixa e do atendimento
  "caixa.configurar", // terminais, limite da gaveta e lista do início do turno (E17)
  // Consumo, saldo e extrato da conta dos funcionários (E17). É dado do financeiro (responsável, 08/12/2026; decisão
  // 0044): sócios, administrador e financeiro; o gerente (não sócio) não vê. Cada pessoa vê a própria conta em Minha conta.
  "funcionarios.consumo",
  // Definir o valor que gera o aviso da conta do funcionário: só os sócios (responsável, 08/12/2026; decisão 0044).
  "funcionarios.aviso_conta",
  // Ligar ou desligar a chave "Desconto de funcionário" no cadastro de cada pessoa (decisão 0062, responsável em
  // 15/12/2026): só os sócios (investidor e gerente) e o administrador. A chave vale para o caixa e para a loja online.
  "funcionarios.desconto",
  // Movimento do dia e fechamentos do caixa: gerente para cima e financeiro (E18, decisão 0039). O caixa
  // fecha às cegas e não vê.
  "caixa.fechamentos_ver",
  "caixa.conferir", // conferir o fechamento com diferença e justificar (gerente para cima; nunca o operador)
  "motoboys.organizar",
  // A regra de quanto o motoboy recebe (E29 parte 3, decisão 0073, H19 respondida em 24/12/2026: os sócios decidem): ver e
  // mudar o cadastro da regra (valor por entrega, por bairro ou diária), em versões. É dinheiro da empresa: só os sócios (e o
  // programador), como o valor do aviso da conta do funcionário. A prestação de contas no caixa usa motoboys.organizar.
  "motoboys.regra_pagamento",
  // Site (E25.2, decisão 0040 item 4): ligar ou desligar o preço em cada página do site.
  // Gerência para cima: sócios, administrador e gerente (decisão 0041).
  "site.precos",
  // Painel do site, o CMS base (E25.4, decisão 0052; confirmado pelo responsável em 18/11/2026, RC-07 §4.2): quem edita
  // (sócios, administrador e o gerente, que era o "gerente geral" de 18/11) grava rascunho, vê a prévia e pede a
  // publicação; quem publica (sócios e administrador) publica, agenda, tira do ar e tira o selo de provisório.
  "site.editar",
  "site.publicar",
  // "Hoje no almoço" (S2, E25.5, decisão 0054; HIPÓTESE do RC-07 estrutura §5: quem já muda os cadastros): escolher os pratos
  // do almoço de cada dia da semana. Vale na hora (é a rotina do dia, sem passar pela publicação), com autor e hora.
  "almoco.escolher",
  // Equipe no site (E25.6, decisão 0055; RC-07 §3.4; HIPÓTESE: os mesmos de site.publicar, porque é dado pessoal):
  // registrar e retirar a autorização de imagem de cada funcionário e o texto do modelo da autorização.
  "equipe.site",
  // Loja online (E26, decisão 0051; HIPÓTESE): área de entrega e taxa por bairro, pedido mínimo, frete grátis, limite de
  // pedidos por faixa e prazo a mais. Gerência para cima: sócios, administrador e gerente (como o preço no site). A
  // pausa e os horários do delivery seguem nas rotas de sempre (`horarios.gerenciar`, os mesmos cargos).
  "delivery.configurar",
  // Pagar na entrega (E29 parte 5, decisão 0073, H60): a chave geral da loja online e os limites contra pedido falso (valor
  // máximo, pedidos concluídos antes). Só os sócios e o programador: é dinheiro que sai da loja sem pagamento online.
  "delivery.pagar_na_entrega",
  // Pagamento online (E27 parte 2, decisão 0058; HIPÓTESE H7): ver a lista "Devoluções online" (gerência e financeiro) e
  // devolver: "Tentar de novo" a devolução pelo provedor e cancelar o pedido online pago (gerência: sócios, administrador
  // e gerente). O caixa não tem nenhuma das duas: ele nunca devolve pagamento online.
  "pagamento_online.ver_devolucoes",
  "pagamento_online.devolver",
  // "Ligar minha conta da loja online" (decisão 0061): a própria pessoa gera, na gestão, o código de uso único que liga o
  // desconto de funcionário na conta dela da loja online. Todos os cargos têm a ação, menos o contador externo (decisão
  // 0062, H7 respondida pelo responsável em 17/12/2026: ele é terceirizado e nunca tem o desconto, migração 0084; o item
  // some do menu, de Minha conta e da busca, e a rota recusa). Entre os outros, quem tem o desconto é decidido pela
  // chave "Desconto de funcionário" do cadastro (decisão 0062): com a chave "não", a pessoa não gera o código. Só da
  // própria pessoa: não dá para gerar o código de outra.
  "loja_online.ligar_minha_conta",
  // Para empresas (E25.3, RC-07 §3.3): ver os pedidos de orçamento que chegam pelo site e trocar a situação.
  // HIPÓTESE do RC-07 (a confirmar): sócios, administrador e gerente (decisão 0041).
  "empresas.ver",
  "empresas.gerenciar",
  // Entregas
  "entregas.proprias",
  // Liberar o código de confirmação de uma entrega na rua (E29 parte 2, decisão 0073, H23; autorização do responsável de
  // 24/12/2026, noite): depois de 3 erros seguidos, mais 3 tentativas; ou, com o cliente confirmando por telefone, a entrega
  // sem o código. Sempre com o motivo. Quem organiza os motoboys: o caixa e a gerência (sócios, administrador, gerente) e o
  // programador. Nunca o motoboy (ele não libera a própria entrega).
  "entregas.liberar_codigo",
  // Convênio de almoço para empresas (E21 parte 4, S9, decisão 0047): cadastrar e mudar as regras de cada acordo e a
  // lista de pessoas da empresa. HIPÓTESE da 0047: sócios e administrador (é dinheiro da empresa: fica entre as financeiras,
  // o gerente não sócio não tem). A fatura mensal usa financeiro.ver (ver) e financeiro.gerenciar (fechar e quitar).
  "convenios.gerenciar",
  // Notas fiscais (E20 parte 1, decisão 0048). Ver a lista, a situação, o motivo da rejeição e o histórico: gerência,
  // financeiro e contador. A configuração fiscal da loja e o cadastro fiscal dos produtos: só sócios e administrador
  // (tributação é assunto do contador; o caixa não altera tributação, RC-06).
  // H2 respondida pelo responsável em 18/12/2026 ("Supervisor e caixa podem emitir, já que são eles que recebem dos
  // clientes"): a antiga fiscal.operar virou duas.
  // - fiscal.emitir: reenviar a nota rejeitada e "Emitir de novo" (a última cancelada ou descartada, a conta paga). Gerência,
  //   supervisor e caixa. Quem tem só esta (sem fiscal.ver) vê na tela Notas fiscais só as notas de HOJE da loja (fuso da
  //   unidade), sem valores (nem total, nem venda, nem conversas com o emissor, nem valores no motivo): o supervisor não vê
  //   valores de venda (decisão 0042) e o caixa não pode somar o dia (fechamento cego, decisão 0039). Emitir de novo a
  //   nota que a gerência cancelou ou descartou pede também fiscal.cancelar (hipótese 12 da 0048, aprovada em 18/12/2026; revisão do
  //   PR 350): o supervisor e o caixa só emitem de novo a descartada pelo sistema.
  // - fiscal.cancelar: pedir o cancelamento dentro do prazo, descartar a nota nunca autorizada e emitir de novo a nota que
  //   a gerência cancelou ou descartou. Sócios, administrador e gerente. Os alertas do fiscal vão para quem tem esta (a
  //   gerência cancela; H3 da 0048).
  "fiscal.ver",
  "fiscal.emitir",
  "fiscal.cancelar",
  "fiscal.configurar",
  // Financeiro (nunca para caixa nem gerente; os sócios têm, decisão 0041)
  "financeiro.ver",
  "financeiro.gerenciar",
  // As contas onde o dinheiro fica (bancos, cartão de crédito da empresa e cofre) e o saldo inicial de cada uma (E30, decisão
  // 0079, D1 decidida pelo responsável em 29/12/2026: "Administrador e sócios"): cadastrar, mudar e lançar o saldo inicial.
  // Os sócios, o administrador e, como toda ação, o programador (decisão 0011). O cargo Financeiro NÃO (vê as contas com
  // financeiro.ver). Fica em ACOES_FINANCEIRAS: o gerente (não sócio) nunca tem.
  "financeiro.contas_gerenciar",
  // Aprovar a conta a pagar antes de ser paga (E30 PR 3, decisão 0079, H3; resposta R3 do responsável: "Só Sócios"). Só os
  // dois sócios e o programador (pergunta P1 do plano, respondida pelo responsável em 29/12/2026: "Programador aprova").
  // Quem lançou ou mudou a conta não a aprova (domínio e banco). Exclusiva: não vai ao administrador pelo TUDO.
  "financeiro.contas_pagar_aprovar",
  // O movimento dos sócios: aporte, retirada e pró-labore (E30 PR 9, decisão 0079, H19 e H26; resposta R6 do responsável:
  // "Somente sócios"): ver e lançar. Os dois sócios e o programador; nem o administrador nem o financeiro (que têm
  // financeiro.ver). Exclusiva: não vai ao administrador pelo TUDO. O banco confere a mesma lista (fin_pode_ver_socios, 0220).
  "financeiro.socios",
  // As despesas fixas e o rateio por frente (E30 PR 7, decisão 0079, H13 ajustada pela resposta R5 do responsável: "deixe de
  // forma manual para os sócios e ADM colocarem"): lançar e mudar o modelo e lançar a conta do mês à mão. Os sócios, o
  // administrador e, como toda ação, o programador (decisão 0011). O cargo Financeiro NÃO (vê as despesas fixas com
  // financeiro.ver). Fica em ACOES_FINANCEIRAS: o gerente (não sócio) nunca tem. Aprovar o modelo é `financeiro.contas_pagar_aprovar`.
  "financeiro.despesas_fixas",
  "faturamento.ver",
  "contabil.ver",
  // Painéis (E33, decisão 0081, H1): abrir a área "Painéis" (os indicadores do RC-16). O que cada cargo vê DENTRO dela vem
  // das ações que já protegem cada dado: o dinheiro com `caixa.fechamentos_ver`, os pedidos com `pedidos.ver_todos`, Mês e
  // Personalizado com `faturamento.ver` e a margem com `custos.ver` e `faturamento.ver`. Sócios, administrador, gerente,
  // financeiro, supervisor e programador; caixa, atendente, cozinha, motoboy e contador não.
  "paineis.ver",
  // Pacote contábil (E31, decisão 0082; H4 ajustada pela resposta do responsável de 29/12/2026: "quem gera e manda o pacote
  // é o administrador"). contabil.gerar: gerar o pacote do mês (nova versão só se algo mudou), marcar "Enviado" e marcar
  // "Recebido" quando o contador confirmar por fora (o contador não entra no sistema). contabil.anexar: anexar ao mês a guia
  // e o protocolo que o contador manda por fora. As duas: o administrador, os sócios, o financeiro e o programador. São
  // dinheiro da empresa (ficam em ACOES_FINANCEIRAS): nem o gerente (não sócio), nem o caixa. O contador continua só vendo
  // (contabil.ver), sem gerar nem anexar.
  "contabil.gerar",
  "contabil.anexar",
  // Calculadoras que usam o faturamento ou o dinheiro da empresa (E32, decisão 0083, H1; RC-16 "Quem vê"): CMV %, preço de
  // venda, preço por canal, margem de contribuição, simulador de promoção e combo, ponto de equilíbrio, custo de mão de obra
  // e custo da entrega. Só os sócios, o administrador, o financeiro e o programador (fica entre as financeiras: o gerente,
  // que não é sócio, nunca tem). As outras calculadoras usam as ações que já existem (`calculadoras-comum.ts`).
  "calculadoras.negocio",
] as const;
export type Acao = (typeof ACOES)[number];

/**
 * Dinheiro da empresa. Caixa e gerente (o que não é sócio) NUNCA recebem nenhuma destas. Os fechamentos
 * do caixa saíram daqui em 05/12/2026 (E18, decisão 0039): o gerente vê o movimento do dia e confere.
 * Os dois sócios (investidor = `dono`, gerente = `gerente_geral`) têm tudo (decisão 0041).
 */
export const ACOES_FINANCEIRAS: readonly Acao[] = [
  "financeiro.ver",
  "financeiro.gerenciar",
  "financeiro.contas_gerenciar",
  "financeiro.contas_pagar_aprovar",
  "financeiro.socios",
  "financeiro.despesas_fixas",
  "faturamento.ver",
  "contabil.ver",
  "contabil.gerar",
  "contabil.anexar",
  "calculadoras.negocio",
  "funcionarios.consumo",
  "funcionarios.aviso_conta",
  "convenios.gerenciar",
  "motoboys.regra_pagamento",
];

/**
 * Ações exclusivas de quem faz o trabalho. Nem o dono as tem pelo próprio cargo: quem
 * quiser marcar Pago precisa ter o cargo de caixa ATIVO. Assim cada registro diz quem
 * de fato recebeu, produziu ou entregou. A exceção é o programador (responsável, 19/12/2026, "Programador pode fazer
 * tudo!!!", ao ser perguntado se ele marca Pago e opera o caixa e a cozinha; decisão 0011): ele tem todas, pelo próprio
 * cargo. O registro continua dizendo quem fez: o nome e o cargo ativo dele (quem abre um caixa é o operador daquele caixa).
 */
export const ACOES_EXCLUSIVAS: Readonly<Partial<Record<Acao, readonly Cargo[]>>> = {
  "pagamento.marcar_pago": ["caixa", "programador"], // só o caixa (ou o programador) marca Pago (regra inegociável, 19/12/2026)
  "caixa.operar": ["caixa", "programador"],
  "producao.operar": ["cozinheira", "auxiliar_cozinha", "programador"], // supervisor não opera a produção
  "producao.sensivel": ["cozinheira", "programador"],
  // Decisão 0064: a tela da cafeteria é da cozinha, do atendente, do supervisor e dos gerentes (gerente e sócio gerente).
  // Fica entre as exclusivas para não ir sozinha ao sócio investidor nem ao administrador. O supervisor entrou com a
  // resposta do responsável de 16/12/2026 ("Supervisor também pode atuar na cafeteria"); a cozinha continua sem ele.
  "producao.cafeteria": ["cozinheira", "auxiliar_cozinha", "atendente", "supervisor", "gerente", "gerente_geral", "programador"],
  "pedidos.marcar_entregue": ["atendente", "motoboy", "programador"],
  "entregas.proprias": ["motoboy", "programador"],
  // Só os sócios definem o valor do aviso da conta do funcionário (responsável, 08/12/2026; decisão 0044): nem o
  // administrador (fica entre as exclusivas, como as de quem faz o trabalho, para não ir ao administrador pelo TUDO). O
  // programador também define (responsável, 18/12/2026: "Programador pode fazer tudo no sistema").
  "funcionarios.aviso_conta": ["dono", "gerente_geral", "programador"],
  // Aprovar a conta a pagar (decisão 0079, H3): os sócios e o programador (P1: "Programador aprova", 29/12/2026). A lista
  // do banco (fin_pode_aprovar_conta, migração 0200) é a mesma; o teste da 0200 confere as duas.
  "financeiro.contas_pagar_aprovar": ["dono", "gerente_geral", "programador"],
  // O movimento dos sócios (decisão 0079, PR 9; resposta R6: "Somente sócios"): ver e lançar.
  "financeiro.socios": ["dono", "gerente_geral", "programador"],
  // A regra de quanto o motoboy recebe (decisão 0073, E29 parte 3): só os sócios e o programador; nem o administrador nem o
  // gerente (não sócio). Fica entre as exclusivas pelo mesmo motivo do aviso da conta (não ir ao administrador pelo TUDO).
  "motoboys.regra_pagamento": ["dono", "gerente_geral", "programador"],
  // Ligar o pagar na entrega (decisão 0073, E29 parte 5, H60): só os sócios e o programador; nem o administrador nem o gerente
  // (não sócio), que continuam com o resto da loja online (`delivery.configurar`). Exclusiva para não ir ao administrador.
  "delivery.pagar_na_entrega": ["dono", "gerente_geral", "programador"],
  // Só os sócios mudam o Clube (responsável, 16 e 17/12/2026; adendo da 0024; decisão 0072, parte 2): percentual, pontos,
  // prêmios, presentes e campanhas mexem em dinheiro. Nem o administrador nem o gerente (não sócio); o programador também
  // ("Programador pode fazer tudo no sistema"). Ver (`clube.ver`) continua com a gerência.
  "clube.gerenciar": ["dono", "gerente_geral", "programador"],
  // Conferir as entradas no Clube que bateram com outra conta (H44 da 0072, hipótese do responsável de 23/12/2026: gerente,
  // sócios e programador). Fica entre as exclusivas para não ir ao administrador pelo TUDO. É quem atende a pessoa na loja
  // ("Fale com o gerente da loja").
  "clube.conferir_entradas": ["dono", "gerente_geral", "gerente", "programador"],
  // A aba dos sócios (decisão 0072, parte 7, H30, aprovada pela autorização de 24/12/2026): só os dois sócios e o
  // programador. Fica entre as exclusivas para não ir ao administrador pelo TUDO; nem o gerente (não sócio), nem o caixa.
  "clube.ver_membros": ["dono", "gerente_geral", "programador"],
  // As campanhas por notificação (decisão 0072, parte 6b, H138): mandar mensagem a clientes é decisão dos sócios. Só os dois
  // sócios e o programador; nem o administrador (exclusiva, fora do TUDO), nem o gerente.
  "clube.enviar_campanhas": ["dono", "gerente_geral", "programador"],
  // Definir nova senha de outra pessoa (19/12/2026, decisão 0011): só o sócio investidor e o programador (nem o
  // administrador nem o sócio gerente, que não mexem em quem é sócio investidor).
  "usuarios.nova_senha": ["dono", "programador"],
};

/**
 * As ações de quem faz o trabalho, que nem os sócios têm pelo cargo: marcar Pago e operar o caixa, operar a cozinha e a
 * cafeteria, a ação sensível da cozinha, marcar Entregue e as próprias entregas. Até 19/12/2026 o programador também não
 * as tinha; desde a resposta do responsável ("Programador pode fazer tudo!!!") ele tem todas (a lista dele é o catálogo
 * inteiro). Fica a lista para o teste da matriz conferir que nenhum sócio as ganha pelo cargo.
 */
export const ACOES_DE_QUEM_FAZ_O_TRABALHO: readonly Acao[] = [
  "pagamento.marcar_pago",
  "caixa.operar",
  "producao.operar",
  "producao.sensivel",
  "producao.cafeteria",
  "pedidos.marcar_entregue",
  "entregas.proprias",
];

const ehExclusiva = (a: Acao) => a in ACOES_EXCLUSIVAS;
const TUDO: readonly Acao[] = ACOES.filter((a) => !ehExclusiva(a));
const sem = (lista: readonly Acao[], ...tirar: (readonly Acao[] | Acao)[]) => {
  const fora = new Set(tirar.flat());
  return lista.filter((a) => !fora.has(a));
};

export const PERMISSOES: Readonly<Record<Cargo, readonly Acao[]>> = {
  dono: [...TUDO, "financeiro.contas_pagar_aprovar", "financeiro.socios", "funcionarios.aviso_conta", "motoboys.regra_pagamento", "delivery.pagar_na_entrega", "clube.gerenciar", "clube.conferir_entradas", "clube.ver_membros", "clube.enviar_campanhas", "usuarios.nova_senha"], // Sócio investidor
  administrador: TUDO,
  // Sócio gerente: o mesmo que o sócio investidor (decisão 0041), mais a tela da cafeteria (decisão 0064).
  gerente_geral: [...TUDO, "financeiro.contas_pagar_aprovar", "financeiro.socios", "funcionarios.aviso_conta", "motoboys.regra_pagamento", "delivery.pagar_na_entrega", "clube.gerenciar", "clube.conferir_entradas", "clube.ver_membros", "clube.enviar_campanhas", "producao.cafeteria"],
  // Gerente que não é sócio: tudo, exceto financeiro (RC-12, decisão 0008) e configuração do sistema.
  // É o que o gerente geral tinha até a decisão 0041.
  // Decisão 0048 (hipótese): nem a configuração fiscal da loja nem o cadastro fiscal dos produtos.
  // Decisão 0052 (RC-07 §4.2, 18/11/2026): edita o site, mas não publica.
  // Decisão 0062 (15/12/2026): a chave do desconto de funcionário é só dos sócios e do administrador.
  // Decisão 0064: opera a tela da cafeteria.
  // Decisão 0066 (H35, hipótese): não gerencia os totens. Decisão 0077 (H1, hipótese): nem as TVs de retirada.
  // Decisão 0075 (H2, aprovada em 26/12/2026): não gera o QR de liberação de aparelho nem revoga aparelhos.
  gerente: [...sem(TUDO, ACOES_FINANCEIRAS, "configuracao.gerenciar", "fiscal.configurar", "site.publicar", "equipe.site", "funcionarios.desconto", "totens.gerenciar", "tvs.gerenciar", "aparelhos.liberar", "aparelhos.gerenciar"), "producao.cafeteria", "clube.conferir_entradas"],
  financeiro: [
    "financeiro.ver",
    "financeiro.gerenciar",
    "faturamento.ver",
    "caixa.fechamentos_ver",
    "contabil.ver",
    "contabil.gerar", // o pacote contábil do mês: gerar, marcar Enviado e Recebido (decisão 0082, H4)
    "contabil.anexar", // a guia e o protocolo do mês, que o contador manda por fora (decisão 0082, H4)
    "calculadoras.negocio", // decisão 0083 (E32, H1): as calculadoras de preço, margem e negócio
    "custos.ver",
    "custos.ver_estoque", // decisão 0064: os Custos do estoque de todas as áreas, só para ler (sem nenhuma área)
    "compras.materiais",
    "cadastros.ver",
    "funcionarios.consumo",
    "fiscal.ver",
    "pagamento_online.ver_devolucoes", // decisão 0058 (hipótese H7): vê as devoluções, sem tentar de novo nem cancelar
    "loja_online.ligar_minha_conta",
    "paineis.ver", // decisão 0081 (H1): os painéis com o dinheiro, sem os pedidos (como no Relatório de vendas)
  ],
  supervisor: [
    "usuarios.ver",
    "codigos.desbloquear",
    "estacoes.ver",
    "cadastros.ver",
    "pedidos.lancar",
    "pedidos.ver_todos",
    "pedidos.alterar",
    "pedidos.cancelar",
    "producao.ver", // cozinha só para ver
    "producao.cafeteria", // a tela da cafeteria, no tablet, com o código (responsável, 16/12/2026; decisão 0064)
    "estoque.salao",
    "sorveteria.lancar", // o fechamento do dia da sorveteria (decisão 0046)
    "caixa.autorizar",
    "mesas.numerar",
    "loja_online.ligar_minha_conta",
    "fiscal.emitir", // reenviar e emitir de novo a nota (decisão 0048, H2 respondida em 18/12/2026)
    "clube.identificar_na_comanda", // o Clube na comanda (decisão 0072, parte 5b)
    "clube.atender_na_comanda",
    "paineis.ver", // decisão 0081 (H1): os painéis do salão em quantidade, sem valor em R$ (não tem caixa.fechamentos_ver)
  ],
  // Atendente altera pedido; os supervisores são avisados e o gerente vê numa aba própria (14/11/2026).
  // O Clube na comanda (decisão 0072, parte 5b): identifica o membro e lança a troca, a cortesia e o "para outra pessoa".
  atendente: ["pedidos.lancar", "pedidos.ver_proprios", "pedidos.alterar", "pedidos.marcar_entregue", "producao.cafeteria", "loja_online.ligar_minha_conta", "clube.identificar_na_comanda", "clube.atender_na_comanda"],
  // fiscal.emitir: reenviar e emitir de novo a nota (decisão 0048, H2 respondida em 18/12/2026).
  // entregas.liberar_codigo: o caixa libera o código da entrega depois de falar com o cliente (decisão 0073, H23).
  // O Clube na comanda (decisão 0072, parte 5b): o caixa identifica o membro (não lança troca nem cortesia).
  caixa: ["caixa.operar", "pagamento.marcar_pago", "motoboys.organizar", "entregas.liberar_codigo", "pedidos.ver_todos", "loja_online.ligar_minha_conta", "fiscal.emitir", "clube.identificar_na_comanda"],
  cozinheira: ["producao.ver", "producao.operar", "producao.cafeteria", "producao.sensivel", "estoque.cozinha", "cadastros.ver", "loja_online.ligar_minha_conta"],
  auxiliar_cozinha: ["producao.ver", "producao.operar", "producao.cafeteria", "loja_online.ligar_minha_conta"],
  motoboy: ["entregas.proprias", "pedidos.marcar_entregue", "loja_online.ligar_minha_conta"],
  // As notas fiscais só para ver (decisão 0048, hipótese). Sem "Ligar minha conta da loja online" (decisão 0062, H7:
  // o contador externo nunca tem o desconto de funcionário; responsável, 17/12/2026).
  contador: ["contabil.ver", "fiscal.ver"],
  // Programador (responsável, 18/12/2026; decisão 0011): o responsável técnico pelo sistema, que não é sócio. "Programador
  // pode fazer tudo no sistema" e, em 19/12/2026, "Programador pode fazer tudo!!!" (marca Pago, opera o caixa e a cozinha):
  // TODAS as ações do catálogo, inclusive as de dinheiro que só os sócios têm e as de quem faz o trabalho. A lista é o
  // próprio catálogo (ACOES): ação nova vai sozinha para ele.
  programador: ACOES,
};

/** Os cargos de sócio (decisão 0041): o sócio investidor e o sócio gerente. */
export const CARGOS_DE_SOCIO: readonly Cargo[] = ["dono", "gerente_geral"];

/**
 * Quem pode dar cada cargo (criar alguém com ele, acrescentar, tirar, readmitir ou desligar
 * quem o tem). Lista explícita, decidida na E03 (decisão 0011), no lugar da comparação de ações.
 * Responsável, 18/12/2026, ao rever a H11 da decisão 0069: "O sócio investidor e eu, programador, podemos dar o cargo de
 * sócio que quisermos. Os outros sócios não podem dar cargo de sócio, só cargos que não são de sócio." Por isso:
 * - cargo de sócio (e o de programador) só o sócio investidor e o programador dão: o sócio gerente, o administrador e os
 *   gerentes não dão, não tiram nem mexem em quem tem esses cargos;
 * - o programador dá, tira, readmite e desliga qualquer cargo, inclusive os de sócio e o próprio cargo Programador, menos
 *   mexer em si mesmo (a regra de sempre: ninguém mexe nos próprios cargos nem se desliga).
 * Vale pelo cargo ATIVO, que é sempre um cargo vigente da pessoa na unidade em que ela age.
 */
const SEM_SOCIO_NEM_PROGRAMADOR: readonly Cargo[] = CARGOS.filter((c) => !CARGOS_DE_SOCIO.includes(c) && c !== "programador");
export const QUEM_ATRIBUI: Readonly<Record<Cargo, readonly Cargo[]>> = {
  dono: CARGOS,
  administrador: SEM_SOCIO_NEM_PROGRAMADOR,
  // Sócio gerente: os mesmos cargos que o administrador, nenhum de sócio (18/12/2026; antes da resposta, dava o de sócio gerente).
  gerente_geral: SEM_SOCIO_NEM_PROGRAMADOR,
  gerente: ["supervisor", "atendente", "caixa", "cozinheira", "auxiliar_cozinha", "motoboy"],
  financeiro: [],
  supervisor: [],
  atendente: [],
  caixa: [],
  cozinheira: [],
  auxiliar_cozinha: [],
  motoboy: [],
  contador: [],
  programador: CARGOS,
};

/**
 * Cargos que exigem segundo fator (código do aplicativo autenticador) ao entrar. O programador entra junto (18/12/2026):
 * tem o poder do administrador e ainda dá cargo de sócio. O financeiro (vê o dinheiro da empresa) e o contador (vê as
 * notas) entraram em 26/12/2026 (Portão 3, revisão de segurança B, M4; resposta do responsável "Sim"; decisão 0041, item 9):
 * a gestão está na internet e, só com a senha, uma senha vazada abria essas contas.
 */
export const CARGOS_COM_SEGUNDO_FATOR: readonly Cargo[] = ["dono", "administrador", "gerente_geral", "programador", "financeiro", "contador"];

/**
 * Cargos que entram na estação da cozinha com o código pessoal. O programador entrou em 19/12/2026 (opera a cozinha,
 * decisão 0011): sem isso, `producao.operar` não teria onde ser usado (a fila da cozinha é só no tablet).
 */
export const CARGOS_DA_ESTACAO: readonly Cargo[] = ["cozinheira", "auxiliar_cozinha", "programador"];

/**
 * Cargos que operam a tela da cafeteria (decisão 0064): os da cozinha, o atendente e os gerentes. Quem não é da cozinha
 * entra com o código pessoal só no tablet cuja tela é a da cafeteria.
 */
export const CARGOS_DA_CAFETERIA: readonly Cargo[] = ACOES_EXCLUSIVAS["producao.cafeteria"]!;

/** Cargos que têm o código pessoal de 4 números (entram em algum tablet): a cozinha e quem opera a cafeteria. */
export const CARGOS_COM_CODIGO: readonly Cargo[] = [...new Set([...CARGOS_DA_ESTACAO, ...CARGOS_DA_CAFETERIA])];

export function ehCargo(v: string): v is Cargo {
  return (CARGOS as readonly string[]).includes(v);
}

/** Verdadeiro se o cargo ativo permite a ação. Cargo desconhecido ou ausente não dá nada. */
export function pode(cargoAtivo: string | null | undefined, acao: Acao): boolean {
  return !!cargoAtivo && ehCargo(cargoAtivo) && PERMISSOES[cargoAtivo].includes(acao);
}

/** Verdadeiro se quem está no cargo ativo `quem` pode dar ou tirar TODOS os cargos-alvo. */
export function podeAtribuir(quem: string | null | undefined, cargosAlvo: readonly string[]): boolean {
  if (!quem || !ehCargo(quem)) return false;
  return cargosAlvo.every((c) => ehCargo(c) && QUEM_ATRIBUI[quem].includes(c));
}

export function exigeSegundoFator(cargos: readonly string[]): boolean {
  return cargos.some((c) => (CARGOS_COM_SEGUNDO_FATOR as readonly string[]).includes(c));
}

/**
 * Quem entra com o código do aplicativo autenticador, para as mensagens da tela ("sócio investidor, administrador, ... e
 * contador externo"): sai de CARGOS_COM_SEGUNDO_FATOR, nunca escrito à mão (revisão do PR 473, B1).
 */
export const QUEM_TEM_SEGUNDO_FATOR: string = nomesDosCargos(CARGOS_COM_SEGUNDO_FATOR);

/** "sócio investidor, administrador e financeiro": os nomes dos cargos, em minúscula, para uma frase. */
function nomesDosCargos(cargos: readonly Cargo[]): string {
  const nomes = cargos.map((c) => NOME_DO_CARGO[c].charAt(0).toLowerCase() + NOME_DO_CARGO[c].slice(1));
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}` : (nomes[0] ?? "");
}

/**
 * O contador é de uma empresa terceirizada contratada, não é funcionário (responsável, 26/12/2026; decisão 0041, item 9):
 * não tem desconto nem conta de funcionário, e o cargo de contador não fica junto com outro cargo (quem tem outro cargo é
 * funcionário). O cadastro dele é só o acesso ao sistema, com o cargo de contador.
 */
export const CARGO_DO_CONTADOR_EXTERNO = "contador" satisfies Cargo;

/** A pessoa tem o cargo de contador (com ou sem outro cargo, de dado antigo): não é funcionário. */
export function ehContadorExterno(cargos: readonly string[]): boolean {
  return cargos.includes(CARGO_DO_CONTADOR_EXTERNO);
}

/**
 * Dar `cargo` a quem tem `atuais` juntaria o cargo de contador com outro cargo (recusado: o contador não é funcionário,
 * decisão 0041, item 9). Vale para os dois lados: o contador não ganha outro cargo, e quem tem outro cargo não ganha o de
 * contador. Usado no cadastro (`darCargo`) e nas pessoas de teste.
 */
export function juntaCargoComContador(atuais: readonly string[], cargo: string): boolean {
  return cargo === CARGO_DO_CONTADOR_EXTERNO ? atuais.some((c) => c !== CARGO_DO_CONTADOR_EXTERNO) : ehContadorExterno(atuais);
}

/**
 * Dos cargos com segundo fator, quem usa a conta de funcionário (comprar e pagar depois) com a senha e os 6 números do
 * celular: só o financeiro (decisão 0041, item 9). Sócios, administrador e programador continuam sem a conta (decisões
 * 0061 e 0062, H5); o contador não é funcionário.
 */
export const CARGOS_DA_CONTA_COM_CODIGO: readonly Cargo[] = ["financeiro"];

/** Quem digita o código do celular no desconto de funcionário: os cargos com segundo fator, menos o contador (sem desconto). */
export const QUEM_DIGITA_O_CODIGO_NO_DESCONTO: string = nomesDosCargos(CARGOS_COM_SEGUNDO_FATOR.filter((c) => c !== CARGO_DO_CONTADOR_EXTERNO));

/** Quem digita o código do celular na conta de funcionário (CARGOS_DA_CONTA_COM_CODIGO). */
export const QUEM_DIGITA_O_CODIGO_NA_CONTA: string = nomesDosCargos(CARGOS_DA_CONTA_COM_CODIGO);

/** Quem tem segundo fator e ainda não usa a conta de funcionário (para a mensagem da recusa). */
export const QUEM_NAO_USA_A_CONTA: string = nomesDosCargos(
  CARGOS_COM_SEGUNDO_FATOR.filter((c) => c !== CARGO_DO_CONTADOR_EXTERNO && !CARGOS_DA_CONTA_COM_CODIGO.includes(c)),
);
