/**
 * Aplicativos por função (RC-03, decisão 0012). Cada aplicativo é uma "casca": nome,
 * endereço, tela inicial e menu próprios, sobre o mesmo núcleo.
 *
 * Isto só decide o que APARECE. Quem decide se a ação acontece é sempre o servidor,
 * em cada rota, com `exigir(acao)`. Um item de menu nunca dá permissão.
 */
import { pode, type Acao } from "./permissoes";

export type ItemDoMenu = {
  /** Endereço da tela (dentro do aplicativo). */
  caminho: string;
  texto: string;
  /** Ação que o cargo ativo precisa ter para ver o item. */
  acao: Acao;
  /** Etapa em que a tela de verdade chega (enquanto isso, a tela diz isso). */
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
  // Menu agrupado (decisão 0042): grupos e barra de baixo de quem usa a gestão inteira.
  | "casa"
  | "sino"
  | "lupa"
  | "cofre"
  | "livro"
  | "engrenagem";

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

export const APLICATIVOS: readonly Aplicativo[] = [
  {
    codigo: "caixa",
    nome: "Caixa",
    caminho: "/caixa",
    descricao: "Abrir e fechar o caixa, receber, mapa de mesas e motoboys.",
    aparelho: "computador",
    itens: [
      {
        caminho: "/caixa",
        texto: "Início do turno",
        acao: "caixa.operar",
        etapa: "E17",
        icone: "relogio",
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
        etapa: "E15",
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
        etapa: "E18",
        icone: "moto",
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
        etapa: "E13",
        icone: "mesa",
      },
      {
        caminho: "/atendimento/novo-pedido",
        texto: "Novo pedido",
        acao: "pedidos.lancar",
        etapa: "E13",
        icone: "recibo",
      },
      {
        caminho: "/atendimento/pedidos",
        texto: "Meus pedidos",
        // Quem lança (atendente, supervisor, gerente): o supervisor vê todos e não tem ver_proprios.
        acao: "pedidos.lancar",
        etapa: "E13",
        icone: "lista",
      },
      {
        // Pedidos já atendidos e a linha do tempo de cada um (E15, RC-17): o atendente vê só os dele.
        caminho: "/historico",
        texto: "Histórico",
        acao: "pedidos.ver_proprios",
        etapa: "E15",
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
        etapa: "E14",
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
        caminho: "/estoque",
        texto: "Cozinha",
        acao: "estoque.cozinha",
        etapa: "E09",
        icone: "caixa",
      },
      {
        caminho: "/estoque/salao",
        texto: "Salão",
        acao: "estoque.salao",
        etapa: "E09",
        icone: "salao",
      },
      {
        caminho: "/estoque/compras",
        texto: "Compras do estoque",
        acao: "compras.gerenciar",
        etapa: "E10",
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
        texto: "Custos da área",
        acao: "custos.ver",
        etapa: "E08",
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
      {
        caminho: "/funcionarios",
        texto: "Funcionários",
        acao: "usuarios.ver",
        icone: "pessoas",
      },
      {
        caminho: "/auditoria",
        texto: "Auditoria",
        acao: "auditoria.ver",
        icone: "escudo",
      },
      {
        // Busca de pedidos e linha do tempo (E15, RC-17): quem supervisiona o salão (supervisor, gerente,
        // dono). O caixa também vê todos, mas acha o Histórico no aplicativo dele (não abre a Gestão).
        caminho: "/historico",
        texto: "Histórico de pedidos",
        curto: "Histórico",
        acao: "pedidos.cancelar",
        etapa: "E15",
        icone: "relogio",
      },
      {
        // Itens tirados depois de enviados (decisão 0011): lançado errado ou o cliente trocou.
        caminho: "/alteracoes",
        texto: "Alterações de pedidos",
        curto: "Alterações",
        acao: "auditoria.ver",
        icone: "recibo",
      },
      {
        caminho: "/comunicados",
        texto: "Comunicados",
        acao: "comunicados.enviar",
        icone: "megafone",
      },
      {
        caminho: "/turnos",
        texto: "Turnos",
        acao: "horarios.gerenciar",
        icone: "turno",
      },
      {
        // Site (E25.2, decisão 0040 item 4): ligar o preço no Início, no Cardápio e na página do Produto.
        caminho: "/site/precos",
        texto: "Preços no site",
        curto: "Preços",
        acao: "site.precos",
        icone: "moeda",
      },
      {
        // Para empresas (E25.3, RC-07 §3.3): pedidos de orçamento que chegam pelo site, com situação.
        caminho: "/empresas",
        texto: "Empresas",
        acao: "empresas.ver",
        icone: "maleta",
      },
      {
        caminho: "/estacoes",
        texto: "Estações",
        acao: "estacoes.ver",
        icone: "tablet",
      },
      {
        // Na Gestão o item aparece para quem tem auditoria.ver (dono, administrador, gerente geral; o
        // financeiro vê pelo aplicativo Financeiro); a página confere funcionarios.consumo.
        caminho: "/consumo-funcionarios",
        texto: "Consumo dos funcionários",
        curto: "Consumo",
        acao: "auditoria.ver",
        icone: "recibo",
      },
      {
        // Fechamentos do caixa (E18, decisão 0039): na Gestão para dono, administrador e gerente geral
        // (auditoria.ver); o financeiro vê pelo aplicativo Financeiro. A página confere caixa.fechamentos_ver.
        caminho: "/fechamentos-do-caixa",
        texto: "Fechamentos do caixa",
        curto: "Fechamentos",
        acao: "auditoria.ver",
        icone: "dinheiro",
      },
      {
        // Cofre (E18 parte 2): envelopes das sangrias e dos fechamentos para o gerente recontar às cegas.
        caminho: "/cofre",
        texto: "Cofre",
        acao: "auditoria.ver",
        icone: "dinheiro",
      },
      {
        caminho: "/ajustes-do-caixa",
        texto: "Ajustes do caixa",
        curto: "Caixa",
        acao: "caixa.configurar",
        icone: "dinheiro",
      },
      {
        caminho: "/clube",
        texto: "Clube E-MOTION",
        acao: "clube.ver",
        icone: "estrela",
        curto: "Clube",
      },
    ],
    naBarra: ["/gestao", "/funcionarios", "/turnos", "/comunicados"],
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
        curto: "Insumos",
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
        caminho: "/cadastros/tipos-producao",
        texto: "Tipos de produção",
        acao: "cadastros.ver",
        icone: "chama",
        curto: "Tipos",
      },
      {
        caminho: "/cadastros/horarios",
        texto: "Horários de venda",
        acao: "cadastros.ver",
        icone: "calendario",
        curto: "Horários",
      },
    ],
    naBarra: [
      "/cadastros/produtos",
      "/cadastros",
      "/cadastros/categorias",
      "/cadastros/horarios",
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
        caminho: "/financeiro",
        texto: "Contas",
        acao: "financeiro.ver",
        etapa: "E21",
        icone: "grafico",
      },
      {
        caminho: "/financeiro/faturamento",
        texto: "Faturamento",
        acao: "faturamento.ver",
        etapa: "E21",
        icone: "recibo",
      },
      {
        // No aplicativo Financeiro o item segue o acesso ao financeiro (o gerente geral vê pela Gestão e
        // não pode ganhar o aplicativo Financeiro); a página confere funcionarios.consumo.
        caminho: "/consumo-funcionarios",
        texto: "Consumo dos funcionários",
        curto: "Consumo",
        acao: "financeiro.ver",
        icone: "recibo",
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
        caminho: "/financeiro/contabil",
        texto: "Pacote contábil",
        acao: "contabil.ver",
        etapa: "E21",
        icone: "documento",
        curto: "Contábil",
      },
    ],
  },
  {
    codigo: "entregas",
    nome: "Entregas",
    caminho: "/entregas",
    descricao: "Entregas atribuídas a você, com o código de confirmação.",
    aparelho: "celular",
    itens: [
      {
        caminho: "/entregas",
        texto: "Minhas entregas",
        acao: "entregas.proprias",
        etapa: "E29",
        icone: "entrega",
        curto: "Entregas",
      },
    ],
  },
];

/** Itens do aplicativo que o cargo ativo pode ver. */
export function itensVisiveis(
  app: Aplicativo,
  cargoAtivo: string | null | undefined,
): ItemDoMenu[] {
  return app.itens.filter((i) => pode(cargoAtivo, i.acao));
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
