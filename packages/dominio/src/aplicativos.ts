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
  /**
   * Além da `acao`, pelo menos uma destas (o mesmo critério que o servidor usa na tela). Ex.: Custos do estoque pede
   * `custos.ver` e uma área do estoque ou `custos.ver_estoque` (`exigirAreasDosCustos`); sem nenhuma, a tela só diria
   * "Seu cargo não permite".
   */
  exigeUmaDe?: readonly Acao[];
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
  // Crachá: convênio de almoço das empresas (decisão 0047).
  | "cracha"
  | "sorvete"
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
        // Ícone do turno (relógio com a seta), não o relógio do Histórico (conferência final: dois ícones iguais).
        caminho: "/caixa",
        texto: "Início do turno",
        acao: "caixa.operar",
        etapa: "E17",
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
        etapa: "E29",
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
        // O nome inteiro é o título da tela (segunda conferência da decisão 0042: o topo dizia "Cozinha" e o título "Estoque
        // da cozinha"); na barra de baixo do celular fica o curto.
        caminho: "/estoque",
        texto: "Estoque da cozinha",
        curto: "Cozinha",
        acao: "estoque.cozinha",
        etapa: "E09",
        icone: "caixa",
      },
      {
        caminho: "/estoque/salao",
        texto: "Estoque do salão",
        curto: "Salão",
        acao: "estoque.salao",
        etapa: "E09",
        icone: "salao",
      },
      {
        // Potes de sorvete da 60 Sabores (E21 parte 2, RC-11, decisão 0045): o supervisor cuida; separado do estoque de
        // ingredientes (o sorvete fica fora do RC-01).
        caminho: "/estoque/sorvete",
        texto: "Potes de sorvete",
        curto: "Sorvete",
        acao: "estoque.salao",
        etapa: "E21",
        icone: "sorvete",
      },
      {
        // Fechamento do dia da sorveteria (E21 parte 3, RC-11 caminho 5, decisão 0046): o supervisor copia os números do
        // fechamento do sistema da franquia. Lançar não é ver o financeiro: o resultado só com o faturamento.
        caminho: "/estoque/sorvete/dia",
        texto: "Fechamento da sorveteria",
        curto: "Sorveteria",
        acao: "sorveteria.lancar",
        etapa: "E21",
        icone: "sorvete",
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
        texto: "Custos do estoque",
        acao: "custos.ver",
        // Os relatórios de custo pedem uma área do estoque ou, só para ler, custos.ver_estoque (servidor:
        // `exigirAreasDosCustos`). O financeiro não cuida de nenhuma área, mas vê os custos (responsável, 15/12/2026;
        // decisão 0064).
        exigeUmaDe: ["estoque.cozinha", "estoque.salao", "custos.ver_estoque"],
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
        // Para empresas (E25.3, RC-07 §3.3): pedidos de orçamento que chegam pelo site, com situação.
        caminho: "/empresas",
        texto: "Empresas",
        acao: "empresas.ver",
        icone: "maleta",
      },
      {
        // Painel do site (E25.4, decisão 0052): textos, fotos e páginas do site, com rascunho, prévia e publicar.
        caminho: "/site",
        texto: "Conteúdo do site",
        curto: "Site",
        acao: "site.editar",
        icone: "documento",
      },
      {
        // Almoço da semana (E25.5, S2 e P11, decisão 0054): os pratos do almoço de cada dia, que o site mostra na hora.
        caminho: "/site/almoco",
        texto: "Almoço da semana",
        curto: "Almoço",
        acao: "almoco.escolher",
        icone: "calendario",
      },
      {
        // Equipe no site (E25.6, decisão 0055): a autorização de imagem de cada funcionário; só com ela a pessoa vai ao site.
        caminho: "/site/equipe",
        texto: "Equipe no site",
        curto: "Equipe",
        acao: "equipe.site",
        icone: "pessoas",
      },
      {
        // Visitas do site (E25.7, decisão 0056): medição própria, sem cookies e sem dado pessoal (só contagens).
        caminho: "/site/visitas",
        texto: "Visitas do site",
        curto: "Visitas",
        acao: "site.editar",
        icone: "grafico",
      },
      {
        // Convênio de almoço para empresas (E21 parte 4, S9, decisão 0047): as regras de cada acordo e a lista de pessoas.
        // Sócios e administrador (convenios.gerenciar; hipótese). A fatura mensal fica no aplicativo Financeiro.
        caminho: "/convenios",
        texto: "Convênios de empresas",
        curto: "Convênios",
        acao: "convenios.gerenciar",
        icone: "cracha",
      },
      {
        // Na Gestão o item aparece para quem tem auditoria.ver E funcionarios.consumo (sócios e administrador; o
        // gerente não sócio não vê, decisão 0044; o financeiro vê pelo aplicativo Financeiro). A página confere
        // funcionarios.consumo.
        caminho: "/consumo-funcionarios",
        texto: "Consumo dos funcionários",
        curto: "Consumo",
        acao: "auditoria.ver",
        exigeUmaDe: ["funcionarios.consumo"],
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
        caminho: "/clube",
        texto: "Clube E-MOTION",
        acao: "clube.ver",
        icone: "estrela",
        curto: "Clube",
      },
      {
        // Clube: para conferir (decisão 0072, H44 e a reconferência de 24/12/2026): sócios, gerente e programador.
        caminho: "/clube/entradas",
        texto: "Clube: para conferir",
        acao: "clube.conferir_entradas",
        icone: "escudo",
        curto: "Conferir",
      },
      {
        // Clube: membros (decisão 0072, parte 7): a aba dos sócios, só consulta. Sócios e programador.
        caminho: "/clube/membros",
        texto: "Clube: membros",
        acao: "clube.ver_membros",
        icone: "pessoas",
        curto: "Membros",
      },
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
