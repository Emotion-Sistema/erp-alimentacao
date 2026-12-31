/**
 * Menu agrupado da gestão (decisão 0042, layout novo, parte 1). Para quem usa a gestão inteira
 * (sócios, administrador, gerente e supervisor) os 8 "aplicativos" viram um menu só, por assunto.
 * Os aplicativos de função (caixa, atendente, cozinha, motoboy) continuam com o menu simples
 * (`aplicativos.ts`, decisão 0012).
 *
 * Isto só decide o que APARECE. Cada item pede a mesma ação que a página confere no servidor; quem
 * decide se a ação acontece é sempre o servidor, em cada rota, com `exigir(acao)`.
 * Nenhum endereço muda: o menu só reorganiza as telas que já existem.
 */
import type { IconeDoMenu } from "./aplicativos";
import { ACOES_DAS_CONFIGURACOES } from "./configuracoes-comum";
import { pode, type Acao, type Cargo } from "./permissoes";

export type ItemDoMenuAgrupado = {
  /** Endereço da tela (o mesmo de sempre). Também é a chave do item nas preferências da pessoa. */
  caminho: string;
  texto: string;
  /**
   * Ação que o cargo ativo precisa ter para ver o item (a mesma que a página confere). Null: todos do menu.
   * Uma lista: basta ter UMA delas (tela de Configurações, decisão 0042 parte 8: cada seção pede a ação da
   * tela antiga, e quem não tem nenhuma não vê o item).
   */
  acao: Acao | readonly Acao[] | null;
  icone: IconeDoMenu;
  /** Nome curto (barra de baixo do celular), quando o inteiro não cabe. */
  curto?: string;
};

export type GrupoDoMenu = {
  codigo: string;
  nome: string;
  icone: IconeDoMenu;
  itens: readonly ItemDoMenuAgrupado[];
};

/** Quem vê o menu agrupado: quem usa a gestão inteira (pedido do responsável, layout novo; o programador desde 18/12/2026). */
export const CARGOS_DO_MENU_AGRUPADO: readonly Cargo[] = ["dono", "gerente_geral", "administrador", "gerente", "supervisor", "programador"];

export function usaMenuAgrupado(cargoAtivo: string | null | undefined): boolean {
  return !!cargoAtivo && (CARGOS_DO_MENU_AGRUPADO as readonly string[]).includes(cargoAtivo);
}

/** Grupos e itens, na ordem do menu (cerebro/frentes/layout-gestao/03-nova-organizacao.md). */
export const GRUPOS_DO_MENU: readonly GrupoDoMenu[] = [
  {
    codigo: "hoje",
    nome: "Hoje",
    icone: "casa",
    itens: [
      // Tela Hoje: a página inicial (painel do dia, decisão 0042 parte 2).
      { caminho: "/", texto: "Hoje", acao: null, icone: "casa" },
      { caminho: "/autorizacoes", texto: "Autorizações", acao: "caixa.autorizar", icone: "escudo" },
      { caminho: "/avisos", texto: "Alertas", acao: null, icone: "sino" },
    ],
  },
  {
    codigo: "vendas",
    nome: "Vendas e caixa",
    icone: "dinheiro",
    itens: [
      { caminho: "/historico", texto: "Histórico de pedidos", curto: "Pedidos", acao: "pedidos.cancelar", icone: "relogio" },
      { caminho: "/atendimento", texto: "Mesas", acao: "pedidos.lancar", icone: "mesa" },
      { caminho: "/atendimento/novo-pedido", texto: "Novo pedido", acao: "pedidos.lancar", icone: "recibo" },
      { caminho: "/atendimento/pedidos", texto: "Meus pedidos", acao: "pedidos.lancar", icone: "lista" },
      // As telas de quem faz o trabalho (caixa e entregas): no menu agrupado, só o programador as tem (responsável,
      // 19/12/2026: "Programador pode fazer tudo!!!"; decisão 0011). Os sócios e a gerência não veem (não têm a ação).
      { caminho: "/caixa", texto: "Caixa: início do turno", curto: "Caixa", acao: "caixa.operar", icone: "turno" },
      { caminho: "/caixa/receber", texto: "Receber", acao: "pagamento.marcar_pago", icone: "dinheiro" },
      { caminho: "/caixa/funcionario", texto: "Conta do funcionário", curto: "Funcionário", acao: "pagamento.marcar_pago", icone: "pessoas" },
      { caminho: "/entregas", texto: "Minhas entregas", curto: "Entregas", acao: "entregas.proprias", icone: "entrega" },
      { caminho: "/fechamentos-do-caixa", texto: "Fechamentos do caixa", curto: "Fechamentos", acao: "caixa.fechamentos_ver", icone: "dinheiro" },
      // O fechamento do dia da sorveteria 60 Sabores, copiado do sistema da franquia (decisão 0046).
      { caminho: "/estoque/sorvete/dia", texto: "Fechamento da sorveteria", curto: "Sorveteria", acao: "sorveteria.lancar", icone: "sorvete" },
      { caminho: "/cofre", texto: "Cofre", acao: "caixa.fechamentos_ver", icone: "cofre" },
      { caminho: "/caixa/motoboys", texto: "Motoboys", acao: "motoboys.organizar", icone: "moto" },
      { caminho: "/empresas", texto: "Empresas", acao: "empresas.ver", icone: "maleta" },
      { caminho: "/convenios", texto: "Convênios de empresas", curto: "Convênios", acao: "convenios.gerenciar", icone: "cracha" },
      // Notas fiscais (E20 parte 1, decisão 0048): a situação de cada nota, reenviar e cancelar. O supervisor (só
      // fiscal.emitir; H2 respondida em 18/12/2026) vê as notas de hoje, sem valores, e reenvia.
      { caminho: "/notas-fiscais", texto: "Notas fiscais", curto: "Notas", acao: ["fiscal.ver", "fiscal.emitir"], icone: "documento" },
      // Devoluções online (E27 parte 2, decisão 0058): o dinheiro da loja online que volta ao cliente pelo provedor.
      { caminho: "/devolucoes-online", texto: "Devoluções online", curto: "Devoluções", acao: "pagamento_online.ver_devolucoes", icone: "moeda" },
      { caminho: "/financeiro", texto: "Contas", acao: "financeiro.ver", icone: "grafico" },
      { caminho: "/financeiro/contas-a-pagar", texto: "Contas a pagar", curto: "A pagar", acao: "financeiro.ver", icone: "dinheiro" },
      // Valores a receber (E30 PR 12, decisão 0079): o que cai de cada venda no cartão e o cadastro das taxas, em versões.
      { caminho: "/financeiro/valores-a-receber", texto: "Valores a receber", curto: "A receber", acao: "financeiro.ver", icone: "livro" },
      // Conciliação do extrato (E30 PR 15, decisão 0079): importar o extrato do banco e conferir com o sistema.
      { caminho: "/financeiro/conciliacao", texto: "Conciliação do extrato", curto: "Conciliação", acao: "financeiro.ver", icone: "escudo" },
      // Despesas fixas (E30 PR 7b, decisão 0079): o aluguel, a energia, a internet; o rateio e o "repetir todo mês".
      { caminho: "/financeiro/despesas-fixas", texto: "Despesas fixas", curto: "Fixas", acao: "financeiro.ver", icone: "relogio" },
      // Movimento dos sócios (E30 PR 9b, decisão 0079, resposta R6): aporte, retirada e pró-labore; só os sócios e o programador.
      { caminho: "/financeiro/socios", texto: "Movimento dos sócios", curto: "Sócios", acao: "financeiro.socios", icone: "maleta" },
      { caminho: "/financeiro/faturas", texto: "Faturas das empresas", curto: "Faturas", acao: "financeiro.ver", icone: "calendario" },
      { caminho: "/financeiro/motoboys", texto: "A pagar aos motoboys", curto: "Motoboys", acao: "financeiro.ver", icone: "moto" },
      { caminho: "/financeiro/faturamento", texto: "Faturamento", acao: "faturamento.ver", icone: "recibo" },
      // Resultado do mês (E30 PR 18, decisão 0079): por competência e por caixa, por frente; todo número abre a origem.
      { caminho: "/financeiro/resultado", texto: "Resultado do mês", curto: "Resultado", acao: "financeiro.ver", icone: "folha" },
    ],
  },
  {
    codigo: "cozinha",
    nome: "Cozinha e estoque",
    icone: "caixa",
    itens: [
      { caminho: "/producao", texto: "Produção agora", curto: "Produção", acao: "producao.ver", icone: "chama" },
      { caminho: "/estoque", texto: "Estoque da cozinha", curto: "Estoque", acao: "estoque.cozinha", icone: "caixa" },
      { caminho: "/estoque/salao", texto: "Estoque do salão", curto: "Salão", acao: "estoque.salao", icone: "salao" },
      { caminho: "/estoque/sorvete", texto: "Potes de sorvete", curto: "Sorvete", acao: "estoque.salao", icone: "sorvete" },
      { caminho: "/estoque/compras", texto: "Compras do estoque", curto: "Compras", acao: "compras.gerenciar", icone: "carrinho" },
      { caminho: "/estoque/materiais", texto: "Compras de materiais", curto: "Materiais", acao: "compras.materiais", icone: "ferramenta" },
      // Calculadoras (E32, decisão 0083): as 16 do RC-16; a tela pede cadastros.ver e cada calculadora confere a regra dela (H1). Fica
      // aqui, e não em Relatórios, porque o supervisor também usa (conversor, escala, rendimento e desperdício).
      { caminho: "/calculadoras", texto: "Calculadoras", curto: "Calcular", acao: "cadastros.ver", icone: "calculadora" },
    ],
  },
  {
    codigo: "cardapio",
    nome: "Cardápio",
    icone: "livro",
    itens: [
      { caminho: "/cadastros/produtos", texto: "Produtos", acao: "cadastros.ver", icone: "xicara" },
      { caminho: "/cadastros/fichas", texto: "Fichas técnicas", curto: "Fichas", acao: "cadastros.ver", icone: "receita" },
      { caminho: "/cadastros/adicionais", texto: "Adicionais", acao: "cadastros.ver", icone: "adicional" },
      { caminho: "/cadastros/categorias", texto: "Categorias", acao: "cadastros.ver", icone: "etiqueta" },
      { caminho: "/cadastros", texto: "Ingredientes", curto: "Ingred.", acao: "cadastros.ver", icone: "folha" },
      { caminho: "/cadastros/embalagens", texto: "Embalagens", acao: "cadastros.ver", icone: "pacote" },
      { caminho: "/cadastros/fornecedores", texto: "Fornecedores", acao: "cadastros.ver", icone: "caminhao" },
      { caminho: "/clube", texto: "Clube E-MOTION", curto: "Clube", acao: "clube.ver", icone: "estrela" },
      // Entradas no Clube para conferir (decisão 0072, H44): a entrada que bateu com outra conta do Clube; liberar ou recusar.
      { caminho: "/clube/entradas", texto: "Clube: para conferir", curto: "Conferir", acao: "clube.conferir_entradas", icone: "escudo" },
      // A aba dos sócios (decisão 0072, parte 7): os membros do Clube e a ficha de cada um; só consulta (sócios e programador).
      { caminho: "/clube/membros", texto: "Clube: membros", curto: "Membros", acao: "clube.ver_membros", icone: "pessoas" },
      // Painel do site (E25.4, decisão 0052): textos, fotos e páginas do site, com rascunho, prévia e publicar.
      { caminho: "/site", texto: "Conteúdo do site", curto: "Site", acao: "site.editar", icone: "documento" },
      // Almoço da semana (E25.5, S2 e P11, decisão 0054): os pratos do almoço de cada dia, que o site mostra na hora.
      { caminho: "/site/almoco", texto: "Almoço da semana", curto: "Almoço", acao: "almoco.escolher", icone: "calendario" },
      // Equipe no site (E25.6, decisão 0055): a autorização de imagem de cada funcionário; só com ela a pessoa vai ao site.
      { caminho: "/site/equipe", texto: "Equipe no site", curto: "Equipe", acao: "equipe.site", icone: "pessoas" },
      // Visitas do site (E25.7, decisão 0056): medição própria, sem cookies e sem dado pessoal (só contagens).
      { caminho: "/site/visitas", texto: "Visitas do site", curto: "Visitas", acao: "site.editar", icone: "grafico" },
    ],
  },
  {
    codigo: "pessoas",
    nome: "Pessoas",
    icone: "pessoas",
    itens: [
      { caminho: "/funcionarios", texto: "Funcionários", acao: "usuarios.ver", icone: "pessoas" },
      { caminho: "/comunicados", texto: "Comunicados", acao: "comunicados.enviar", icone: "megafone" },
    ],
  },
  {
    codigo: "relatorios",
    nome: "Relatórios",
    icone: "grafico",
    itens: [
      // Relatório de vendas (parte 10): a mesma ação das vendas da tela Hoje; Mês, Personalizado e o lucro a página confere.
      { caminho: "/relatorios/vendas", texto: "Relatório de vendas", curto: "Vendas", acao: "caixa.fechamentos_ver", icone: "grafico" },
      // Painéis (E33, decisão 0081): os indicadores do RC-16; cada número abre a lista que o forma. O que cada cargo vê dentro
      // (R$, pedidos, só o salão, Mês e Personalizado) a página e a rota da origem conferem.
      { caminho: "/relatorios/paineis", texto: "Painéis", acao: "paineis.ver", icone: "painel" },
      { caminho: "/estoque/custos", texto: "Custos do estoque", curto: "Custos", acao: "custos.ver", icone: "moeda" },
      { caminho: "/consumo-funcionarios", texto: "Consumo dos funcionários", curto: "Consumo", acao: "funcionarios.consumo", icone: "recibo" },
      { caminho: "/alteracoes", texto: "Alterações de pedidos", curto: "Alterações", acao: "auditoria.ver", icone: "recibo" },
      { caminho: "/auditoria", texto: "Auditoria", acao: "auditoria.ver", icone: "escudo" },
      { caminho: "/financeiro/contabil", texto: "Pacote contábil", curto: "Contábil", acao: "contabil.ver", icone: "documento" },
    ],
  },
  {
    codigo: "configuracoes",
    nome: "Configurações",
    icone: "engrenagem",
    itens: [
      // Configurações num lugar só (parte 8): Ajustes do caixa, Horários de venda, Turnos, Tipos de produção,
      // Estações e Preços no site viraram seções desta tela; os endereços antigos levam à seção certa.
      { caminho: "/configuracoes", texto: "Configurações", curto: "Ajustes", acao: ACOES_DAS_CONFIGURACOES, icone: "engrenagem" },
    ],
  },
];

/** Todos os itens do menu agrupado, na ordem (é o catálogo que as preferências aceitam). */
export const ITENS_DO_MENU_AGRUPADO: readonly ItemDoMenuAgrupado[] = GRUPOS_DO_MENU.flatMap((g) => g.itens);

const CAMINHOS = new Set(ITENS_DO_MENU_AGRUPADO.map((i) => i.caminho));

/** Verdadeiro se o caminho é um item do catálogo do menu agrupado. */
export function ehItemDoMenu(caminho: string): boolean {
  return CAMINHOS.has(caminho);
}

/** O cargo tem a ação do item (lista: basta uma; null: todos). */
export function temAcaoDoItem(cargoAtivo: string | null | undefined, acao: ItemDoMenuAgrupado["acao"]): boolean {
  if (acao === null) return true;
  return typeof acao === "string" ? pode(cargoAtivo, acao) : acao.some((a) => pode(cargoAtivo, a));
}

/** O item só aparece se o cargo usa o menu agrupado e tem a ação da matriz. */
export function podeVerItemDoMenu(cargoAtivo: string | null | undefined, item: ItemDoMenuAgrupado): boolean {
  return usaMenuAgrupado(cargoAtivo) && temAcaoDoItem(cargoAtivo, item.acao);
}

/** Grupos com só os itens que o cargo pode ver (grupo vazio some). */
export function menuAgrupadoDoCargo(cargoAtivo: string | null | undefined): GrupoDoMenu[] {
  if (!usaMenuAgrupado(cargoAtivo)) return [];
  return GRUPOS_DO_MENU.map((g) => ({ ...g, itens: g.itens.filter((i) => podeVerItemDoMenu(cargoAtivo, i)) })).filter((g) => g.itens.length > 0);
}

/** ★ sem favorito, por cargo: o supervisor lança pedido pelo celular e não perde o "Novo pedido" (revisão da parte 1). */
const ESTRELA_DO_CARGO: Partial<Record<Cargo, string>> = { supervisor: "/atendimento/novo-pedido" };

/**
 * Atalho ★ da barra de baixo do celular: o primeiro favorito que a pessoa pode ver; sem favorito, o do
 * cargo (supervisor: Novo pedido) ou o Estoque (o da cozinha; se o cargo não cuida dela, o do salão).
 */
export function atalhoDaEstrela(cargoAtivo: string | null | undefined, favoritos: readonly string[]): ItemDoMenuAgrupado | undefined {
  const visivel = (c: string) => ITENS_DO_MENU_AGRUPADO.find((i) => i.caminho === c && podeVerItemDoMenu(cargoAtivo, i));
  for (const f of favoritos) {
    const item = visivel(f);
    if (item) return item;
  }
  const doCargo = cargoAtivo ? ESTRELA_DO_CARGO[cargoAtivo as Cargo] : undefined;
  return (doCargo ? visivel(doCargo) : undefined) ?? visivel("/estoque") ?? visivel("/estoque/salao");
}
