/**
 * Tabela "Pode / Não pode" da aba Cargos de Funcionários (decisão 0042, parte 9; imagem `cargos-v1`).
 *
 * Só LEITURA da matriz de `permissoes.ts` (decisão 0011): nenhum valor é escrito aqui. Este arquivo guarda só a
 * FRASE de cada ação, em linguagem simples, e o grupo em que ela aparece. Quem pode cada coisa vem sempre de
 * `pode()` e de `QUEM_ATRIBUI`, então a tela nunca fica diferente do que o servidor confere.
 *
 * Ação nova na matriz: o TypeScript recusa este catálogo até a ação ganhar a frase (o tipo é `Record<Acao, ...>`),
 * e o teste `tabela-de-cargos.teste.ts` confere que toda ação aparece uma vez, com frase.
 */
import { ACOES, ACOES_EXCLUSIVAS, CARGOS, CARGOS_COM_SEGUNDO_FATOR, NOME_DO_CARGO, QUEM_ATRIBUI, pode, type Acao, type Cargo } from "./permissoes";

/** Grupos da tabela, nesta ordem (os mesmos nomes do menu agrupado, quando existem). */
export const GRUPOS_DA_TABELA_DE_CARGOS = [
  "Pessoas e acesso",
  "Vendas e atendimento",
  "Caixa",
  "Cozinha e estoque",
  "Cardápio e site",
  "Financeiro",
  "Configurações",
] as const;
export type GrupoDaTabelaDeCargos = (typeof GRUPOS_DA_TABELA_DE_CARGOS)[number];

/** A frase de cada ação da matriz, para quem não é programador, e o grupo dela. */
export const FRASE_DA_ACAO: Readonly<Record<Acao, { grupo: GrupoDaTabelaDeCargos; frase: string }>> = {
  // Pessoas e acesso
  "usuarios.ver": { grupo: "Pessoas e acesso", frase: "Ver os funcionários e os cargos" },
  "usuarios.gerenciar": { grupo: "Pessoas e acesso", frase: "Cadastrar funcionário, dar ou tirar cargo, definir o código do tablet (cozinha e cafeteria) e desligar" },
  "usuarios.nova_senha": { grupo: "Pessoas e acesso", frase: "Definir uma senha nova (provisória) para outra pessoa que perdeu a senha" },
  "codigos.desbloquear": { grupo: "Pessoas e acesso", frase: "Desbloquear o código do tablet (cozinha e cafeteria) de outra pessoa" },
  "loja_online.ligar_minha_conta": { grupo: "Pessoas e acesso", frase: "Gerar o código que liga o desconto de funcionário na própria conta da loja online" },
  "funcionarios.desconto": { grupo: "Pessoas e acesso", frase: "Ligar ou desligar o desconto de funcionário de cada pessoa (caixa e loja online)" },
  "estacoes.ver": { grupo: "Pessoas e acesso", frase: "Ver quem está em cada tablet da cozinha (estações)" },
  "estacoes.gerenciar": { grupo: "Pessoas e acesso", frase: "Cadastrar e desligar os tablets da cozinha (estações)" },
  "totens.gerenciar": { grupo: "Configurações", frase: "Parear, ver e revogar os totens de autoatendimento" },
  "tvs.gerenciar": { grupo: "Configurações", frase: "Parear, ver e revogar as TVs de retirada (senhas Preparando e Pronto) e gerar o vídeo do pendrive das TVs de produtos" },
  "aparelhos.liberar": { grupo: "Pessoas e acesso", frase: "Mostrar o QR que libera um aparelho novo para entrar na gestão" },
  "aparelhos.gerenciar": { grupo: "Pessoas e acesso", frase: "Ver e revogar os aparelhos liberados e ligar ou desligar \"Exigir aparelho liberado\"" },
  "auditoria.ver": { grupo: "Pessoas e acesso", frase: "Ver a auditoria: quem fez o quê e quando" },
  "comunicados.enviar": { grupo: "Pessoas e acesso", frase: "Mandar comunicados para a equipe" },
  // Vendas e atendimento
  "pedidos.lancar": { grupo: "Vendas e atendimento", frase: "Lançar pedido" },
  "pedidos.ver_proprios": { grupo: "Vendas e atendimento", frase: "Ver os próprios pedidos" },
  "pedidos.ver_todos": { grupo: "Vendas e atendimento", frase: "Ver todos os pedidos (histórico)" },
  "pedidos.alterar": { grupo: "Vendas e atendimento", frase: "Alterar um pedido" },
  "pedidos.cancelar": { grupo: "Vendas e atendimento", frase: "Cancelar um pedido" },
  "pedidos.marcar_entregue": { grupo: "Vendas e atendimento", frase: "Marcar o pedido como entregue" },
  "mesas.numerar": { grupo: "Vendas e atendimento", frase: "Escolher o número de cada mesa" },
  "entregas.proprias": { grupo: "Vendas e atendimento", frase: "Ver e fazer as próprias entregas (motoboy)" },
  "motoboys.organizar": { grupo: "Vendas e atendimento", frase: "Organizar os motoboys" },
  "entregas.liberar_codigo": { grupo: "Vendas e atendimento", frase: "Liberar o código da entrega depois de falar com o cliente" },
  "empresas.ver": { grupo: "Vendas e atendimento", frase: "Ver os pedidos de orçamento das empresas (site)" },
  "empresas.gerenciar": { grupo: "Vendas e atendimento", frase: "Mudar a situação dos pedidos de orçamento das empresas" },
  "paineis.ver": { grupo: "Vendas e atendimento", frase: "Abrir os Painéis (indicadores); o valor em R$ e a lista dos pedidos seguem as permissões de cada um" },
  // Caixa
  "caixa.operar": { grupo: "Caixa", frase: "Trabalhar no caixa: abrir, receber e fechar" },
  "pagamento.marcar_pago": { grupo: "Caixa", frase: "Marcar um pedido como pago" },
  "caixa.autorizar": { grupo: "Caixa", frase: "Autorizar sangria, desconto e estorno pedidos pelo caixa ou pelo atendimento" },
  "caixa.fechamentos_ver": { grupo: "Caixa", frase: "Ver os fechamentos do caixa, o cofre e o movimento do dia" },
  "caixa.conferir": { grupo: "Caixa", frase: "Conferir fechamento, recontar envelope e fazer contagem surpresa" },
  "caixa.configurar": { grupo: "Caixa", frase: "Configurar o caixa: terminais, limite da gaveta, tolerância do fechamento e a lista do início do turno" },
  // Cozinha e estoque
  "producao.ver": { grupo: "Cozinha e estoque", frase: "Ver a fila da cozinha (Produção)" },
  "producao.operar": { grupo: "Cozinha e estoque", frase: "Trabalhar na fila da cozinha: começar o preparo e marcar pronto" },
  "producao.cafeteria": { grupo: "Cozinha e estoque", frase: "Trabalhar na tela da cafeteria (no tablet da cafeteria, com o código): começar o preparo e marcar pronto. Não abre a tela da cozinha" },
  "producao.sensivel": { grupo: "Cozinha e estoque", frase: "Marcar que um item acabou ou voltou (no tablet, com o código)" },
  "estoque.cozinha": { grupo: "Cozinha e estoque", frase: "Cuidar do estoque da cozinha" },
  "estoque.salao": { grupo: "Cozinha e estoque", frase: "Cuidar do estoque do salão (bebidas, cafeteria e sorvete)" },
  "sorveteria.lancar": { grupo: "Vendas e atendimento", frase: "Lançar o fechamento do dia da sorveteria, copiado do sistema da franquia (sem ver o resultado)" },
  "compras.gerenciar": { grupo: "Cozinha e estoque", frase: "Fazer as compras do estoque e dar entrada de mercadoria" },
  "compras.materiais": { grupo: "Cozinha e estoque", frase: "Lançar compras de materiais (utensílios e equipamentos)" },
  "custos.ver": { grupo: "Cozinha e estoque", frase: "Ver os custos: do estoque, dos itens e do prato" },
  "custos.ver_estoque": { grupo: "Cozinha e estoque", frase: "Ver os Custos do estoque de todas as áreas (perdas, contagens e valor), só para ler, sem mexer no estoque" },
  "estoque.desfazer": { grupo: "Cozinha e estoque", frase: "Desfazer um movimento de estoque lançado errado e ver o saldo, inclusive durante uma contagem (para quem não tem, a contagem é cega)" },
  // Cardápio e site
  "cadastros.ver": { grupo: "Cardápio e site", frase: "Ver produtos, ingredientes, fichas técnicas e fornecedores" },
  "cadastros.gerenciar": { grupo: "Cardápio e site", frase: "Criar e mudar produtos, preços, ingredientes e fichas técnicas" },
  "clube.ver": { grupo: "Cardápio e site", frase: "Ver o Clube E-MOTION" },
  "clube.gerenciar": { grupo: "Cardápio e site", frase: "Mudar o Clube E-MOTION: desconto, pontos, prêmios e campanhas" },
  "clube.conferir_entradas": { grupo: "Cardápio e site", frase: "Conferir as entradas no Clube que bateram com outra conta: liberar ou recusar" },
  "clube.ver_membros": { grupo: "Cardápio e site", frase: "Ver os membros do Clube e a ficha de cada um (compras, pontos e carrinhos), só para consulta" },
  "clube.enviar_campanhas": { grupo: "Cardápio e site", frase: "Ligar a chave geral das campanhas do Clube, ver a prévia e enviar uma campanha por notificação aos membros que aceitaram ofertas" },
  "clube.identificar_na_comanda": { grupo: "Cardápio e site", frase: "Identificar o membro do Clube na comanda pelo código do app" },
  "clube.atender_na_comanda": { grupo: "Cardápio e site", frase: "Na comanda do Clube: trocar pontos por prêmio, lançar a cortesia de aniversário e marcar item para outra pessoa" },
  "site.precos": { grupo: "Cardápio e site", frase: "Mostrar ou esconder os preços no site" },
  "site.editar": { grupo: "Cardápio e site", frase: "Mudar textos, fotos e páginas do site (rascunho e prévia)" },
  "site.publicar": { grupo: "Cardápio e site", frase: "Publicar, agendar e tirar do ar as páginas do site" },
  "almoco.escolher": { grupo: "Cardápio e site", frase: "Escolher os pratos do almoço de cada dia (Hoje no almoço do site)" },
  "equipe.site": { grupo: "Cardápio e site", frase: "Registrar e retirar a autorização de imagem da equipe no site" },
  "delivery.configurar": { grupo: "Cardápio e site", frase: "Configurar a loja online: bairros e taxa de entrega, pedido mínimo, frete grátis e limite de pedidos" },
  "delivery.pagar_na_entrega": { grupo: "Cardápio e site", frase: "Ligar o pagar na entrega na loja online (dinheiro, cartão e Pix na maquininha) e os limites contra pedido falso" },
  "pagamento_online.ver_devolucoes": { grupo: "Caixa", frase: "Ver as devoluções dos pagamentos online (Pix e cartão da loja online)" },
  "pagamento_online.devolver": { grupo: "Caixa", frase: "Tentar de novo uma devolução online e cancelar um pedido online pago, devolvendo o dinheiro pelo provedor" },
  // Financeiro
  "financeiro.ver": { grupo: "Financeiro", frase: "Ver o financeiro (contas)" },
  "financeiro.gerenciar": { grupo: "Financeiro", frase: "Lançar, mudar e cancelar contas a pagar, mudar o plano de contas, fechar as faturas dos convênios e registrar o pagamento delas, e registrar a diferença em dinheiro da prestação do motoboy" },
  "financeiro.contas_gerenciar": { grupo: "Financeiro", frase: "Cadastrar os bancos, o cartão da empresa e o cofre, e lançar o saldo inicial de cada um" },
  "financeiro.despesas_fixas": { grupo: "Financeiro", frase: "Lançar e mudar as despesas fixas (com o rateio entre cozinha, cafeteria e delivery) e lançar a conta do mês" },
  "financeiro.socios": { grupo: "Financeiro", frase: "Ver e lançar o movimento dos sócios: aporte, retirada e pró-labore (só os sócios)" },
  "financeiro.contas_pagar_aprovar": { grupo: "Financeiro", frase: "Aprovar as contas a pagar antes do pagamento (nunca a que a própria pessoa lançou ou mudou)" },
  "faturamento.ver": { grupo: "Financeiro", frase: "Ver o faturamento do mês" },
  "calculadoras.negocio": { grupo: "Financeiro", frase: "Usar as calculadoras que mostram o faturamento ou o dinheiro da empresa (CMV %, preço, margem, promoção, ponto de equilíbrio, mão de obra e custo da entrega)" },
  "contabil.ver": { grupo: "Financeiro", frase: "Ver e baixar o pacote para o contador" },
  "contabil.gerar": { grupo: "Financeiro", frase: "Gerar o pacote do mês para o contador e marcar quando foi enviado e recebido" },
  "contabil.anexar": { grupo: "Financeiro", frase: "Anexar ao mês a guia e o protocolo que o contador mandou" },
  "funcionarios.consumo": { grupo: "Financeiro", frase: "Ver o consumo, o saldo e o extrato da conta dos funcionários" },
  "funcionarios.aviso_conta": { grupo: "Financeiro", frase: "Definir o valor que gera o aviso da conta do funcionário" },
  "motoboys.regra_pagamento": { grupo: "Financeiro", frase: "Definir quanto o motoboy recebe (por entrega, por bairro ou diária)" },
  "convenios.gerenciar": { grupo: "Financeiro", frase: "Cadastrar os convênios de almoço das empresas: regras do acordo e lista de pessoas" },
  // Notas fiscais (decisão 0048): a situação de cada nota não é dinheiro da empresa. H2 respondida em 18/12/2026: emitir
  // (supervisor e caixa também) e cancelar (só a gerência) são duas ações.
  "fiscal.ver": { grupo: "Caixa", frase: "Ver as notas fiscais: a situação, o motivo da rejeição e o histórico" },
  "fiscal.emitir": { grupo: "Caixa", frase: "Reenviar uma nota rejeitada e emitir de novo a nota de uma conta paga, menos a que a gerência cancelou ou descartou (quem não vê todas as notas vê só as de hoje, sem valores)" },
  "fiscal.cancelar": { grupo: "Caixa", frase: "Pedir o cancelamento de uma nota dentro do prazo, descartar uma nota que nunca foi autorizada e emitir de novo a que a gerência cancelou ou descartou" },
  // Configurações
  "fiscal.configurar": { grupo: "Configurações", frase: "Mudar a configuração fiscal da loja e o cadastro fiscal dos produtos (NCM, CFOP, CST e origem)" },
  "horarios.gerenciar": { grupo: "Configurações", frase: "Mudar os horários da loja e de venda, pausar a venda e mudar a margem de troca de turno" },
  "configuracao.gerenciar": { grupo: "Configurações", frase: "Mudar as configurações do sistema (taxa de serviço, desconto de funcionário e os dados da empresa: razão social e CNPJ)" },
};

/** Uma linha da tabela: a frase e, na ordem de `cargos`, se cada cargo pode. */
export type LinhaDaTabelaDeCargos = {
  /** A ação da matriz (ex.: `pagamento.marcar_pago`) ou `dar:<cargo>` na parte de quem dá cada cargo. */
  id: string;
  frase: string;
  /** Ação exclusiva (`ACOES_EXCLUSIVAS`): só quem faz o trabalho, nem os sócios; ou só os sócios. */
  soQuemFaz: boolean;
  /** A nota que a tabela mostra na ação exclusiva (curta no celular, longa no computador); nulo nas outras. */
  nota: { curta: string; longa: string } | null;
  pode: boolean[];
};
export type GrupoDaTabela = { nome: string; linhas: LinhaDaTabelaDeCargos[] };
export type TabelaDeCargos = {
  cargos: { codigo: Cargo; nome: string; comSegundoFator: boolean }[];
  grupos: GrupoDaTabela[];
};

/**
 * A nota da ação exclusiva: "Só os sócios e o programador" quando os únicos que têm são os dois sócios e o programador (o
 * valor do aviso da conta do funcionário, decisão 0044); senão, "Só quem faz o trabalho (nem os sócios)", como marcar Pago.
 */
function notaDaExclusiva(a: Acao): { curta: string; longa: string } | null {
  const quem = ACOES_EXCLUSIVAS[a];
  if (!quem) return null;
  // Definir nova senha de outra pessoa (19/12/2026): só o sócio investidor e o programador.
  if (quem.length > 0 && quem.every((c) => c === "dono" || c === "programador"))
    return { curta: "Só o sócio investidor e o programador", longa: "Só o sócio investidor e o programador (nem o sócio gerente nem o administrador)" };
  // O programador (18/12/2026: "pode fazer tudo no sistema") entra junto com os sócios.
  if (quem.length > 0 && quem.every((c) => c === "dono" || c === "gerente_geral" || c === "programador"))
    return { curta: "Só os sócios e o programador", longa: "Só os sócios e o programador (nem o administrador)" };
  // A tela da cafeteria (decisão 0064): quem trabalha nela, entre eles o sócio gerente, mas não todos os sócios.
  if (quem.includes("dono") || quem.includes("gerente_geral")) return { curta: "Só os cargos marcados", longa: "Só os cargos marcados (nem todos os sócios)" };
  // O programador tem também as de quem faz o trabalho (responsável, 19/12/2026: "Programador pode fazer tudo!!!").
  return { curta: "Só quem faz o trabalho", longa: "Só quem faz o trabalho e o programador (nem os sócios)" };
}

/** Grupo da tabela com a regra de quem dá cada cargo (`QUEM_ATRIBUI`), depois dos grupos das ações. */
export const GRUPO_DAR_CARGOS = "Dar cargos";

/**
 * Monta a tabela a partir da matriz real: cada linha pergunta a `pode()` (o mesmo que o servidor usa em cada rota)
 * e a parte "Dar cargos" lê `QUEM_ATRIBUI`. Só leitura; não toca no banco.
 */
export function tabelaDeCargos(): TabelaDeCargos {
  const grupos: GrupoDaTabela[] = GRUPOS_DA_TABELA_DE_CARGOS.map((nome) => ({
    nome,
    linhas: ACOES.filter((a) => FRASE_DA_ACAO[a].grupo === nome).map((a) => ({
      id: a,
      frase: FRASE_DA_ACAO[a].frase,
      soQuemFaz: a in ACOES_EXCLUSIVAS,
      nota: notaDaExclusiva(a),
      pode: CARGOS.map((c) => pode(c, a)),
    })),
  })).filter((g) => g.linhas.length > 0);
  grupos.push({
    nome: GRUPO_DAR_CARGOS,
    linhas: CARGOS.map((alvo) => ({
      id: `dar:${alvo}`,
      frase: `Dar ou tirar o cargo ${NOME_DO_CARGO[alvo]}`,
      soQuemFaz: false,
      nota: null,
      pode: CARGOS.map((c) => QUEM_ATRIBUI[c].includes(alvo)),
    })),
  });
  return {
    cargos: CARGOS.map((c) => ({ codigo: c, nome: NOME_DO_CARGO[c], comSegundoFator: CARGOS_COM_SEGUNDO_FATOR.includes(c) })),
    grupos,
  };
}
