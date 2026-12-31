/**
 * Aplicativos por função (RC-03, decisão 0012). Cada aplicativo é uma "casca": nome,
 * endereço, tela inicial e menu próprios, sobre o mesmo núcleo.
 *
 * Isto só decide o que APARECE. Quem decide se a ação acontece é sempre o servidor,
 * em cada rota, com `exigir(acao)`. Um item de menu nunca dá permissão.
 */
import { ITENS_DO_MENU_AGRUPADO } from "./menu-da-gestao";
import { pode, type Acao } from "./permissoes";

export type ItemDoMenu = {
  /** Endereço da tela (dentro do aplicativo). */
  caminho: string;
  texto: string;
  /** Ação que o cargo ativo precisa ter para ver o item. */
  acao: Acao;
  /**
   * Além da `acao`, pelo menos uma destas (o mesmo critério que o servidor usa na tela). Ex.: Custos do estoque pede
   * `custos.ver` e uma área do estoque ou `custos.ver_estoque` (`exigirAreasDosCustos`); sem nenhuma, a tela só diria
   * "Seu cargo não permite".
   */
  exigeUmaDe?: readonly Acao[];
  /** Só para tela ainda em construção (`paginaDoItem`): a etapa em que ela chega, que a página mostra. */
  etapa?: string;
  /** Ícone na barra de baixo do celular (desenhos em apps/gestao/app/icones-do-menu.ts). */
  icone: IconeDoMenu;
  /** Nome curto na barra de baixo do celular, quando o nome inteiro não cabe. */
  curto?: string;
};

/** Ícones da barra de baixo do celular (decisão 0019, adendo de 18/11/2026). */
export type IconeDoMenu =
  | "relogio"
  | "mesa"
  | "dinheiro"
  | "moto"
  | "lista"
  | "chama"
  | "caixa"
  | "salao"
  | "carrinho"
  | "ferramenta"
  | "moeda"
  | "painel"
  | "pessoas"
  | "escudo"
  | "megafone"
  | "turno"
  | "tablet"
  | "folha"
  | "pacote"
  | "caminhao"
  | "xicara"
  | "etiqueta"
  | "calendario"
  | "grafico"
  | "recibo"
  | "documento"
  | "entrega"
  | "adicional"
  | "estrela"
  | "receita"
  | "maleta"
  // Crachá: convênio de almoço das empresas (decisão 0047).
  | "cracha"
  | "sorvete"
  // Menu agrupado (decisão 0042): grupos e barra de baixo de quem usa a gestão inteira.
  | "casa"
  | "sino"
  | "lupa"
  | "cofre"
  | "livro"
  | "engrenagem"
  // Calculadoras (E32, decisão 0083).
  | "calculadora";

/** Ação principal do aplicativo: o botão redondo grande no meio da barra de baixo, no celular. */
export type AcaoPrincipal = { texto: string; caminho: string; acao: Acao };

export type Aplicativo = {
  codigo: string;
  nome: string;
  /** Endereço raiz do aplicativo (também é o escopo do atalho de instalação). */
  caminho: string;
  descricao: string;
  /** Para que serve o aparelho onde ele mais roda. */
  aparelho: "celular" | "tablet" | "computador";
  itens: readonly ItemDoMenu[];
  /**
   * Celular: os itens que ficam à vista na barra de baixo, na ordem (no máximo 4; o resto vai
   * para "Mais"). Sem isto, valem os primeiros da lista.
   */
  naBarra?: readonly string[];
  /** Celular: botão grande no meio da barra (pedido do responsável: "B no atendimento"). */
  principal?: AcaoPrincipal;
};

/** Os aplicativos de função, escritos à mão. A Gestão tem aqui só o Resumo. */
const ESCRITOS: readonly Aplicativo[] = [
  {
    codigo: "caixa",
    nome: "Caixa",
    caminho: "/caixa",
    descricao: "Abrir e fechar o caixa, receber, mapa de mesas e motoboys.",
    aparelho: "computador",
    itens: [
      {
        // Ícone do turno (relógio com a seta), não o relógio do Histórico (conferência final: dois ícones iguais).
        caminho: "/caixa",
        texto: "Início do turno",
        acao: "caixa.operar",
        icone: "turno",
        curto: "Turno",
      },
      {
        caminho: "/caixa/mesas",
        texto: "Mapa de mesas",
        acao: "pedidos.ver_todos",
        icone: "mesa",
        curto: "Mesas",
      },
      {
        // O caixa procura pedidos da loja (E15, RC-17) sem abrir a Gestão; só o caixa tem caixa.operar.
        caminho: "/historico",
        texto: "Histórico de pedidos",
        curto: "Histórico",
        acao: "caixa.operar",
        icone: "relogio",
      },
      {
        caminho: "/caixa/receber",
        texto: "Receber",
        acao: "pagamento.marcar_pago",
        icone: "dinheiro",
      },
      {
        caminho: "/caixa/funcionario",
        texto: "Conta do funcionário",
        curto: "Funcionário",
        acao: "pagamento.marcar_pago",
        icone: "pessoas",
      },
      {
        caminho: "/caixa/motoboys",
        texto: "Motoboys",
        acao: "motoboys.organizar",
        icone: "moto",
      },
      {
        // Notas fiscais (decisão 0048, H2 respondida em 18/12/2026): o caixa reenvia e emite de novo a nota. Só as notas
        // de hoje e sem valores (o caixa não pode somar o dia: fechamento cego, decisão 0039); cancelar é da gerência.
        // Só para quem opera o caixa: a gerência e o supervisor, que também emitem, veem pelo menu agrupado.
        caminho: "/notas-fiscais",
        texto: "Notas fiscais",
        curto: "Notas",
        acao: "fiscal.emitir",
        exigeUmaDe: ["caixa.operar"],
        icone: "lista",
      },
    ],
  },
  {
    codigo: "atendimento",
    nome: "Atendimento",
    caminho: "/atendimento",
    descricao: "Abrir mesa, lançar e alterar pedidos, avisos de pronto.",
    aparelho: "celular",
    itens: [
      {
        caminho: "/atendimento",
        texto: "Mesas",
        acao: "pedidos.lancar",
        icone: "mesa",
      },
      {
        caminho: "/atendimento/novo-pedido",
        texto: "Novo pedido",
        acao: "pedidos.lancar",
        icone: "recibo",
      },
      {
        caminho: "/atendimento/pedidos",
        texto: "Meus pedidos",
        // Quem lança (atendente, supervisor, gerente): o supervisor vê todos e não tem ver_proprios.
        acao: "pedidos.lancar",
        icone: "lista",
      },
      {
        // Pedidos já atendidos e a linha do tempo de cada um (E15, RC-17): o atendente vê só os dele.
        caminho: "/historico",
        texto: "Histórico",
        acao: "pedidos.ver_proprios",
        icone: "relogio",
      },
      {
        // Pedidos de autorização do caixa (E18 parte 3): o supervisor e o gerente aprovam pelo celular.
        caminho: "/autorizacoes",
        texto: "Autorizações",
        curto: "Autorizar",
        acao: "caixa.autorizar",
        icone: "escudo",
      },
    ],
    // Botão grande do celular: abre o Novo pedido (a comanda grava e envia desde a E13).
    principal: {
      texto: "Novo pedido",
      caminho: "/atendimento/novo-pedido",
      acao: "pedidos.lancar",
    },
  },
  {
    codigo: "producao",
    nome: "Produção",
    caminho: "/producao",
    descricao: "Telas da cozinha e da cafeteria: fila, preparo e pronto.",
    aparelho: "tablet",
    itens: [
      {
        caminho: "/producao",
        texto: "Visão geral",
        acao: "producao.ver",
        icone: "chama",
      },
    ],
  },
  {
    codigo: "estoque",
    nome: "Estoque e compras",
    caminho: "/estoque",
    descricao: "Semáforo do estoque, entradas, contagem, compras e custos.",
    aparelho: "celular",
    itens: [
      {
        // O nome inteiro é o título da tela (segunda conferência da decisão 0042: o topo dizia "Cozinha" e o título "Estoque
        // da cozinha"); na barra de baixo do celular fica o curto.
        caminho: "/estoque",
        texto: "Estoque da cozinha",
        curto: "Cozinha",
        acao: "estoque.cozinha",
        icone: "caixa",
      },
      {
        caminho: "/estoque/salao",
        texto: "Estoque do salão",
        curto: "Salão",
        acao: "estoque.salao",
        icone: "salao",
      },
      {
        // Potes de sorvete da 60 Sabores (E21 parte 2, RC-11, decisão 0045): o supervisor cuida; separado do estoque de
        // ingredientes (o sorvete fica fora do RC-01).
        caminho: "/estoque/sorvete",
        texto: "Potes de sorvete",
        curto: "Sorvete",
        acao: "estoque.salao",
        icone: "sorvete",
      },
      {
        // Fechamento do dia da sorveteria (E21 parte 3, RC-11 caminho 5, decisão 0046): o supervisor copia os números do
        // fechamento do sistema da franquia. Lançar não é ver o financeiro: o resultado só com o faturamento.
        caminho: "/estoque/sorvete/dia",
        texto: "Fechamento da sorveteria",
        curto: "Sorveteria",
        acao: "sorveteria.lancar",
        icone: "sorvete",
      },
      {
        caminho: "/estoque/compras",
        texto: "Compras do estoque",
        acao: "compras.gerenciar",
        icone: "carrinho",
        curto: "Compras",
      },
      {
        caminho: "/estoque/materiais",
        texto: "Compras de materiais",
        acao: "compras.materiais",
        etapa: "E10",
        icone: "ferramenta",
        curto: "Materiais",
      },
      {
        caminho: "/estoque/custos",
        texto: "Custos do estoque",
        acao: "custos.ver",
        // Os relatórios de custo pedem uma área do estoque ou, só para ler, custos.ver_estoque (servidor:
        // `exigirAreasDosCustos`). O financeiro não cuida de nenhuma área, mas vê os custos (responsável, 15/12/2026;
        // decisão 0064).
        exigeUmaDe: ["estoque.cozinha", "estoque.salao", "custos.ver_estoque"],
        icone: "moeda",
        curto: "Custos",
      },
    ],
  },
  {
    codigo: "gestao",
    nome: "Gestão",
    caminho: "/gestao",
    descricao: "Funcionários, cargos, auditoria e aparelhos.",
    aparelho: "computador",
    itens: [
      {
        caminho: "/gestao",
        texto: "Resumo",
        acao: "usuarios.ver",
        icone: "painel",
      },
      // O resto vem sozinho do menu agrupado (`APLICATIVOS`, no fim da lista): é onde se escreve uma aba nova da Gestão.
    ],
    // Turnos, Preços no site, Estações e Ajustes do caixa viraram seções de Configurações (decisão 0042, parte 8),
    // que fica no menu agrupado (quem tem essas ações usa o menu agrupado).
    naBarra: ["/gestao", "/funcionarios", "/comunicados"],
  },
  {
    codigo: "cadastros",
    nome: "Cadastros",
    caminho: "/cadastros",
    descricao:
      "Ingredientes, embalagens, fornecedores, produtos, fichas técnicas, categorias e horários de venda.",
    aparelho: "computador",
    itens: [
      {
        caminho: "/cadastros",
        texto: "Ingredientes",
        acao: "cadastros.ver",
        icone: "folha",
        curto: "Ingred.",
      },
      {
        caminho: "/cadastros/embalagens",
        texto: "Embalagens",
        acao: "cadastros.ver",
        icone: "pacote",
      },
      {
        caminho: "/cadastros/fornecedores",
        texto: "Fornecedores",
        acao: "cadastros.ver",
        icone: "caminhao",
      },
      {
        caminho: "/cadastros/produtos",
        texto: "Produtos",
        acao: "cadastros.ver",
        icone: "xicara",
      },
      {
        caminho: "/cadastros/fichas",
        texto: "Fichas técnicas",
        acao: "cadastros.ver",
        icone: "receita",
        curto: "Fichas",
      },
      {
        caminho: "/cadastros/adicionais",
        texto: "Adicionais",
        acao: "cadastros.ver",
        icone: "adicional",
      },
      {
        caminho: "/cadastros/categorias",
        texto: "Categorias",
        acao: "cadastros.ver",
        icone: "etiqueta",
      },
      {
        // Calculadoras (E32, decisão 0083): a cozinheira (que tem cadastros.ver e não usa o menu agrupado) chega por aqui;
        // cada calculadora confere a regra dela (H1). Quem usa a gestão inteira vê pelo menu agrupado.
        caminho: "/calculadoras",
        texto: "Calculadoras",
        curto: "Calcular",
        acao: "cadastros.ver",
        icone: "calculadora",
      },
      {
        // Horários de venda e Tipos de produção viraram seções de Configurações (decisão 0042, parte 8). Quem tem só
        // cadastros.ver (cozinheira, financeiro) vê nelas só o que já via, para ler.
        caminho: "/configuracoes",
        texto: "Configurações",
        acao: "cadastros.ver",
        icone: "engrenagem",
        curto: "Ajustes",
      },
    ],
    naBarra: [
      "/cadastros/produtos",
      "/cadastros",
      "/cadastros/categorias",
      "/configuracoes",
    ],
  },
  {
    codigo: "financeiro",
    nome: "Financeiro",
    caminho: "/financeiro",
    descricao: "Contas, faturamento, fechamentos do caixa e contabilidade.",
    aparelho: "computador",
    itens: [
      {
        // Ícones sem repetir no aplicativo (conferência final da decisão 0042): Contas com a moeda, Vendas com o gráfico,
        // Faturamento com o recibo e Consumo com as pessoas.
        // Contas a receber dos funcionários (E21 parte 1, decisão 0044); as contas a pagar vêm depois.
        caminho: "/financeiro",
        texto: "Contas",
        acao: "financeiro.ver",
        icone: "moeda",
      },
      {
        // Contas a pagar (E30 PR 5, decisão 0079): a agenda, lançar, aprovar, pagar, anexos e histórico.
        caminho: "/financeiro/contas-a-pagar",
        texto: "Contas a pagar",
        curto: "A pagar",
        acao: "financeiro.ver",
        icone: "dinheiro",
      },
      {
        // Valores a receber (E30 PR 12, decisão 0079): a agenda do que cai de cada venda no cartão e o cadastro das taxas.
        caminho: "/financeiro/valores-a-receber",
        texto: "Valores a receber",
        curto: "A receber",
        acao: "financeiro.ver",
        icone: "livro",
      },
      {
        // Conciliação do extrato (E30 PR 15, decisão 0079): importar o extrato do banco (OFX ou CSV) e conferir com os
        // pagamentos, os valores a receber, os depósitos do cofre e as transferências.
        caminho: "/financeiro/conciliacao",
        texto: "Conciliação do extrato",
        curto: "Conciliação",
        acao: "financeiro.ver",
        icone: "escudo",
      },
      {
        // Despesas fixas (E30 PR 7b, decisão 0079): o modelo de cada despesa de todo mês, o rateio e o "repetir todo mês".
        caminho: "/financeiro/despesas-fixas",
        texto: "Despesas fixas",
        curto: "Fixas",
        acao: "financeiro.ver",
        icone: "relogio",
      },
      {
        // Movimento dos sócios (E30 PR 9b, decisão 0079, resposta R6): aporte, retirada e pró-labore. Só os sócios e o
        // programador (`financeiro.socios`): o cargo financeiro não vê o item nem a tela.
        caminho: "/financeiro/socios",
        texto: "Movimento dos sócios",
        curto: "Sócios",
        acao: "financeiro.socios",
        icone: "maleta",
      },
      {
        // Faturas mensais das empresas conveniadas (E21 parte 4, decisão 0047): conta a receber, fechamento do mês e quitação.
        caminho: "/financeiro/faturas",
        texto: "Faturas das empresas",
        curto: "Faturas",
        acao: "financeiro.ver",
        icone: "calendario",
      },
      {
        // O que a casa deve aos motoboys pelas prestações de contas fechadas no caixa (E29 parte 3, decisão 0073). Só leitura.
        caminho: "/financeiro/motoboys",
        texto: "A pagar aos motoboys",
        curto: "Motoboys",
        acao: "financeiro.ver",
        icone: "moto",
      },
      {
        // Vem sozinho dos fechamentos de caixa conferidos (E21 parte 1, decisão 0044).
        caminho: "/financeiro/faturamento",
        texto: "Faturamento",
        acao: "faturamento.ver",
        icone: "recibo",
      },
      {
        // Resultado do mês (E30 PR 18, decisão 0079): por competência e por caixa, por frente; todo número abre a origem.
        caminho: "/financeiro/resultado",
        texto: "Resultado do mês",
        curto: "Resultado",
        acao: "financeiro.ver",
        icone: "folha",
      },
      {
        // Relatório de vendas (decisão 0042, parte 10). No aplicativo Financeiro o item segue o faturamento (o
        // gerente, que tem a ação da tela, não pode ganhar o aplicativo Financeiro; ele vê pelo menu agrupado).
        // A página confere caixa.fechamentos_ver, e Mês e Personalizado, faturamento.ver.
        caminho: "/relatorios/vendas",
        texto: "Relatório de vendas",
        curto: "Vendas",
        acao: "faturamento.ver",
        icone: "grafico",
      },
      {
        // Painéis (E33, decisão 0081). Como no Relatório de vendas, no aplicativo Financeiro o item segue o faturamento (o
        // gerente e o supervisor veem pelo menu agrupado); a página confere paineis.ver, e o financeiro vê o dinheiro sem os pedidos.
        caminho: "/relatorios/paineis",
        texto: "Painéis",
        acao: "faturamento.ver",
        icone: "painel",
      },
      {
        // No aplicativo Financeiro o item segue o acesso ao financeiro (o gerente geral vê pela Gestão e
        // não pode ganhar o aplicativo Financeiro); a página confere funcionarios.consumo.
        caminho: "/consumo-funcionarios",
        texto: "Consumo dos funcionários",
        curto: "Consumo",
        acao: "financeiro.ver",
        icone: "pessoas",
      },
      {
        // A mesma tela da Gestão (E18); no aplicativo Financeiro o item segue o acesso ao financeiro.
        caminho: "/fechamentos-do-caixa",
        texto: "Fechamentos do caixa",
        acao: "financeiro.ver",
        icone: "dinheiro",
        curto: "Fechamentos",
      },
      {
        // Cofre só para ver (conferência final da decisão 0042, hipótese reversível): o servidor já deixa o financeiro ver
        // os envelopes (a página e a rota conferem caixa.fechamentos_ver), mas o aplicativo dele não tinha o item: só
        // abria pelo endereço. Recontar continua com caixa.conferir, que o financeiro não tem.
        caminho: "/cofre",
        texto: "Cofre",
        acao: "financeiro.ver",
        icone: "cofre",
      },
      {
        // Calculadoras (E32, decisão 0083): no aplicativo Financeiro o item segue as calculadoras de negócio (o gerente, que
        // tem cadastros.ver, não pode ganhar o aplicativo Financeiro); a página confere cadastros.ver e cada calculadora a dela.
        caminho: "/calculadoras",
        texto: "Calculadoras",
        curto: "Calcular",
        acao: "calculadoras.negocio",
        icone: "calculadora",
      },
      {
        caminho: "/financeiro/contabil",
        texto: "Pacote contábil",
        acao: "contabil.ver",
        etapa: "E21",
        icone: "documento",
        curto: "Contábil",
      },
      {
        // Notas fiscais (E20 parte 1, decisão 0048): o financeiro e o contador só veem. No aplicativo Financeiro o item
        // pede também o financeiro ou o contábil (o gerente, que tem fiscal.ver, não ganha o aplicativo Financeiro: vê
        // pelo menu agrupado).
        caminho: "/notas-fiscais",
        texto: "Notas fiscais",
        curto: "Notas",
        acao: "fiscal.ver",
        exigeUmaDe: ["financeiro.ver", "contabil.ver"],
        // Ícone que não se repete no aplicativo (o recibo é do Faturamento, o documento do Pacote contábil).
        icone: "lista",
      },
      {
        // Devoluções online (E27 parte 2, decisão 0058): o financeiro só vê (sem Tentar de novo nem cancelar). No aplicativo
        // Financeiro o item pede também o financeiro (o gerente vê pelo menu agrupado).
        caminho: "/devolucoes-online",
        texto: "Devoluções online",
        curto: "Devoluções",
        acao: "pagamento_online.ver_devolucoes",
        exigeUmaDe: ["financeiro.ver"],
        icone: "entrega",
      },
    ],
  },
  {
    codigo: "entregas",
    nome: "Entregas",
    caminho: "/entregas",
    descricao: "Entregas atribuídas a você: aceitar, sair e entregar.",
    aparelho: "celular",
    itens: [
      {
        caminho: "/entregas",
        texto: "Minhas entregas",
        acao: "entregas.proprias",
        icone: "entrega",
        curto: "Entregas",
      },
    ],
  },
];

/**
 * Um catálogo só para as telas da Gestão (faxina, item 63): quem abre a Gestão (sócios, administrador, gerente, supervisor e
 * programador) usa o menu agrupado, então os itens dela são os de `menu-da-gestao.ts` que nenhum aplicativo de função tem.
 * Antes cada aba nova era escrita nos dois arquivos. Hoje e Alertas ficam de fora: são telas de todos, não da Gestão.
 * Se um cargo SEM menu agrupado ganhar a ação de um destes itens, ele passa a ver o aplicativo Gestão no lançador (a tela
 * nunca some), e a tabela por cargo de `aplicativos.teste.ts` quebra para a escolha ser consciente.
 */
const DE_FUNCAO = new Set(ESCRITOS.flatMap((a) => a.itens.map((i) => i.caminho)));
const SO_DA_GESTAO: readonly ItemDoMenu[] = ITENS_DO_MENU_AGRUPADO.flatMap(({ acao, ...i }) => (typeof acao === "string" && !DE_FUNCAO.has(i.caminho) ? [{ ...i, acao }] : []));

export const APLICATIVOS: readonly Aplicativo[] = ESCRITOS.map((a) => (a.codigo === "gestao" ? { ...a, itens: [...a.itens, ...SO_DA_GESTAO] } : a));

/** Itens do aplicativo que o cargo ativo pode ver. */
export function itensVisiveis(
  app: Aplicativo,
  cargoAtivo: string | null | undefined,
): ItemDoMenu[] {
  return app.itens.filter((i) => pode(cargoAtivo, i.acao) && (!i.exigeUmaDe || i.exigeUmaDe.some((a) => pode(cargoAtivo, a))));
}

/** O aplicativo aparece se o cargo ativo pode ver pelo menos um item dele. */
export function podeAbrir(
  app: Aplicativo,
  cargoAtivo: string | null | undefined,
): boolean {
  return itensVisiveis(app, cargoAtivo).length > 0;
}

export function aplicativosDoCargo(
  cargoAtivo: string | null | undefined,
): Aplicativo[] {
  return APLICATIVOS.filter((a) => podeAbrir(a, cargoAtivo));
}

export function aplicativoPorCodigo(codigo: string): Aplicativo {
  const app = APLICATIVOS.find((a) => a.codigo === codigo);
  if (!app) throw new Error(`Aplicativo desconhecido: ${codigo}`);
  return app;
}

/** Item que corresponde exatamente a um endereço (para a tela conferir a própria ação). */
export function itemDoCaminho(
  app: Aplicativo,
  caminho: string,
): ItemDoMenu | undefined {
  return app.itens.find((i) => i.caminho === caminho);
}

/**
 * Celular: o que fica à vista na barra de baixo e o que vai para "Mais". No máximo 4 itens à
 * vista; o item da ação principal (botão grande do meio) não se repete; com outros aplicativos no cargo, "Mais" também serve para trocar de aplicativo.
 */
export function itensDaBarra(
  app: Aplicativo,
  cargoAtivo: string | null | undefined,
): { naBarra: ItemDoMenu[]; noMais: ItemDoMenu[] } {
  // O item da ação principal já é o botão grande do meio: não se repete na barra nem no "Mais".
  const principal =
    app.principal && pode(cargoAtivo, app.principal.acao)
      ? app.principal.caminho
      : null;
  const visiveis = itensVisiveis(app, cargoAtivo).filter(
    (i) => i.caminho !== principal,
  );
  const ordem = app.naBarra ?? [];
  const preferidos = ordem
    .map((c) => visiveis.find((i) => i.caminho === c))
    .filter((i): i is ItemDoMenu => !!i);
  const ordenados = [
    ...preferidos,
    ...visiveis.filter((i) => !preferidos.includes(i)),
  ];
  const cabem = ordenados.length <= 4 ? ordenados.length : 4;
  return { naBarra: ordenados.slice(0, cabem), noMais: ordenados.slice(cabem) };
}
