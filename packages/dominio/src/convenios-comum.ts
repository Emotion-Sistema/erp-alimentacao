/**
 * Convênio de almoço para empresas (E21 parte 4; sugestão S9; decisão 0047): o que a tela e o servidor dividem. Sem banco.
 *
 * Todas as regras são escolhidas em cada acordo com cada empresa (responsável, 09/12/2026): desconto (percentual ou valor
 * fixo), o que vale (produtos ou categorias, dias e horário), como a pessoa se identifica no caixa (CPF, código/crachá ou
 * nome na lista), quem paga (a pessoa na hora ou a empresa na fatura do mês), o limite (por dia ou mês, em valor ou
 * quantidade, ou sem limite) e os canais. Cada mudança é uma versão nova; o pedido guarda a versão que valeu.
 */
import { cnpjValido } from "./empresas-comum";

export const IDENTIFICACOES = ["cpf", "codigo", "lista"] as const;
export type IdentificacaoDoConvenio = (typeof IDENTIFICACOES)[number];
export const NOME_DA_IDENTIFICACAO: Readonly<Record<IdentificacaoDoConvenio, string>> = {
  cpf: "CPF",
  codigo: "Código ou crachá",
  lista: "Nome na lista da empresa",
};

export const CANAIS_DO_CONVENIO = ["salao", "balcao", "retirada", "delivery"] as const;
export type CanalDoConvenio = (typeof CANAIS_DO_CONVENIO)[number];
export const NOME_DO_CANAL_DO_CONVENIO: Readonly<Record<CanalDoConvenio, string>> = {
  salao: "Salão (mesa)",
  balcao: "Balcão",
  retirada: "Retirada",
  delivery: "Delivery",
};

export const QUEM_PAGA = ["pessoa", "empresa"] as const;
export type QuemPaga = (typeof QUEM_PAGA)[number];
export const NOME_DE_QUEM_PAGA: Readonly<Record<QuemPaga, string>> = {
  pessoa: "A pessoa, na hora (com o desconto)",
  empresa: "A empresa, na fatura do mês",
};

export const DIAS_DA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;
export const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

export const FORMAS_DA_QUITACAO_DA_FATURA = ["pix", "transferencia", "boleto", "dinheiro", "cartao", "outro"] as const;
export type FormaDaQuitacaoDaFatura = (typeof FORMAS_DA_QUITACAO_DA_FATURA)[number];
export const NOME_DA_FORMA_DA_QUITACAO: Readonly<Record<FormaDaQuitacaoDaFatura, string>> = {
  pix: "Pix",
  transferencia: "Transferência",
  boleto: "Boleto",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
  outro: "Outro",
};

export type DescontoDoConvenio = { tipo: "porcento"; porcento: number } | { tipo: "valor"; valorCentavos: number };
export type LimiteDoConvenio = { periodo: "dia" | "mes"; tipo: "valor" | "quantidade"; valor: number };

/** As 6 escolhas do acordo (mais a empresa e a vigência). É o que cada versão grava. */
export type RegrasDoConvenio = {
  empresa: string;
  cnpj: string | null;
  contato: string | null;
  ativo: boolean;
  vigenciaInicio: string;
  vigenciaFim: string | null;
  desconto: DescontoDoConvenio;
  /** Null = todos os produtos. */
  categorias: number[] | null;
  /** 0 = domingo ... 6 = sábado. */
  dias: number[];
  /** Null = o dia todo. "HH:MM"; o fim não entra. */
  horario: { inicio: string; fim: string } | null;
  identificacao: IdentificacaoDoConvenio;
  quemPaga: QuemPaga;
  /** Null = sem limite. Valor em centavos ou quantidade de compras, por pessoa. */
  limite: LimiteDoConvenio | null;
  canais: CanalDoConvenio[];
  /**
   * Pedido pela loja online (E27 parte 3, H13 da decisão 0059): quantas unidades dos itens que valem entram no convênio
   * ("a compra da própria pessoa"; as de maior preço primeiro). O resto do carrinho vai com o preço normal. Padrão: 1.
   */
  unidadesOnline: number;
};

/** Até quantas unidades o acordo pode cobrir num pedido online. */
export const UNIDADES_ONLINE_MAXIMO = 20;

/**
 * Por que o convênio não vale na loja online, ou nulo (H14 da decisão 0059): quando a empresa paga, o acordo precisa de um
 * limite (compras ou valor por dia ou mês); sem limite, o pedido online não usa o convênio (no caixa continua valendo).
 */
export function convenioForaDaLojaOnline(r: Pick<RegrasDoConvenio, "quemPaga" | "limite" | "canais">): string | null {
  if (!r.canais.includes("delivery")) return null;
  if (r.quemPaga === "empresa" && r.limite === null)
    return "Na loja online, o convênio pago pela empresa só vale com limite (compras ou valor por dia ou por mês). Sem limite, o pedido online sai sem o convênio.";
  return null;
}

export type SituacaoDoConvenio = "vigente" | "suspenso" | "futuro" | "encerrado";
export const NOME_DA_SITUACAO_DO_CONVENIO: Readonly<Record<SituacaoDoConvenio, string>> = {
  vigente: "Vigente",
  suspenso: "Suspenso",
  futuro: "Começa depois",
  encerrado: "Encerrado",
};

export type ConvenioNaLista = RegrasDoConvenio & {
  id: number;
  versao: number;
  situacao: SituacaoDoConvenio;
  pessoasAtivas: number;
  atualizadoEm: string;
  atualizadoPor: string;
  /** Nomes das categorias escolhidas (para mostrar), na ordem das categorias. */
  nomesDasCategorias: string[];
};

export type PessoaDoConvenio = {
  id: number;
  nome: string;
  /** Os 2 últimos dígitos do CPF (o resto não fica guardado em texto). */
  cpfFinal: string | null;
  codigoFinal: string | null;
  ativa: boolean;
  desde: string;
};

export type VersaoDoConvenio = { versao: number; em: string; por: string; motivo: string | null; resumo: string };

export type DetalheDoConvenio = ConvenioNaLista & { pessoas: PessoaDoConvenio[]; historico: VersaoDoConvenio[] };

/** O que o caixa vê para escolher o convênio: nada da lista de pessoas. */
export type ConvenioNoCaixa = {
  id: number;
  empresa: string;
  identificacao: IdentificacaoDoConvenio;
  quemPaga: QuemPaga;
  descontoTexto: string;
  limiteTexto: string;
  /** Categorias que valem (null = todos os produtos): a tela já marca o item da pessoa quando só um vale. */
  categorias: number[] | null;
  /** Vale agora (dia, horário e vigência). Senão, por quê (o caixa vê antes de pedir a identificação). */
  foraAgora: string | null;
};

// ---------------------------------------------------------------- contas puras

export const LIMITES_DO_CONVENIO = { empresa: 80, contato: 120, motivo: 200, nome: 80, codigo: 30, pessoas: 2000 } as const;

/** Só os números. */
export const somenteDigitos = (v: string) => v.replace(/\D/g, "");

/** CPF com dígito verificador (11 números; todos iguais não vale). */
export function cpfValido(digitos: string): boolean {
  if (!/^\d{11}$/.test(digitos) || /^(\d)\1+$/.test(digitos)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(digitos[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return (r === 10 ? 0 : r) === Number(digitos[n]);
  };
  return dv(9) && dv(10);
}

export { cnpjValido };

/** Código ou crachá: só letras e números, em maiúsculas (traço e espaço saem). */
export const normalizarCodigo = (v: string) => v.replace(/[^0-9A-Za-z]/g, "").toUpperCase();

/** Nome para a busca exata no caixa: minúsculas, sem acento, só letras e números, um espaço entre as palavras. */
export function normalizarNome(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Percentual com arredondamento de meio centavo para cima (a mesma conta do desconto do caixa). */
const parte = (centavos: number, porcento: number) => Math.floor((centavos * porcento + 50) / 100);

/** O desconto do convênio sobre o valor dos itens que valem (nunca mais do que eles). */
export function descontoDoConvenio(elegivelCentavos: number, d: DescontoDoConvenio): number {
  if (elegivelCentavos <= 0) return 0;
  return Math.min(elegivelCentavos, d.tipo === "porcento" ? parte(elegivelCentavos, d.porcento) : d.valorCentavos);
}

/** O canal do convênio a partir do pedido (mesa vira salão; pedido de delivery vira delivery). */
export function canalDoPedido(p: { canal: string; tipo: string }): CanalDoConvenio {
  if (p.canal === "delivery") return "delivery";
  return p.tipo === "mesa" ? "salao" : p.tipo === "retirada" ? "retirada" : "balcao";
}

/** Situação do convênio num dia da loja ("AAAA-MM-DD"). */
export function situacaoDoConvenio(r: Pick<RegrasDoConvenio, "ativo" | "vigenciaInicio" | "vigenciaFim">, hoje: string): SituacaoDoConvenio {
  if (!r.ativo) return "suspenso";
  if (hoje < r.vigenciaInicio) return "futuro";
  if (r.vigenciaFim !== null && hoje > r.vigenciaFim) return "encerrado";
  return "vigente";
}

/**
 * Ponto único das regras de "quando vale" (o caixa usa hoje; o delivery da loja online usa na E26): vigência, dia,
 * horário e canal. Devolve o motivo em português quando NÃO vale, ou null quando vale.
 */
export function foraDaRegra(r: RegrasDoConvenio, agora: { data: string; diaDaSemana: number; hora: string }, canal: CanalDoConvenio | null): string | null {
  const s = situacaoDoConvenio(r, agora.data);
  if (s === "suspenso") return "O convênio está suspenso.";
  if (s === "futuro") return `O convênio começa em ${dataCurta(r.vigenciaInicio)}.`;
  if (s === "encerrado") return `O convênio terminou em ${dataCurta(r.vigenciaFim!)}.`;
  if (!r.dias.includes(agora.diaDaSemana)) return `Hoje (${DIAS_DA_SEMANA[agora.diaDaSemana]!.toLowerCase()}) o convênio não vale. Vale: ${textoDosDias(r.dias)}.`;
  if (r.horario && !(agora.hora >= r.horario.inicio && agora.hora < r.horario.fim)) return `Fora do horário do convênio (${r.horario.inicio} às ${r.horario.fim}).`;
  if (canal && !r.canais.includes(canal)) return `O convênio não vale em ${NOME_DO_CANAL_DO_CONVENIO[canal].toLowerCase()}.`;
  return null;
}

const dataCurta = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export function textoDosDias(dias: readonly number[]): string {
  const ord = [...dias].sort((a, b) => a - b);
  if (ord.length === 7) return "todos os dias";
  if (ord.join() === "1,2,3,4,5") return "de segunda a sexta";
  if (ord.join() === "1,2,3,4,5,6") return "de segunda a sábado";
  return ord.map((d) => DIAS_CURTOS[d]).join(", ");
}

const reaisSimples = (c: number) => `R$ ${Math.floor(c / 100).toLocaleString("pt-BR")},${String(c % 100).padStart(2, "0")}`;

export const textoDoDesconto = (d: DescontoDoConvenio) => (d.tipo === "porcento" ? `${d.porcento}% de desconto` : `${reaisSimples(d.valorCentavos)} de desconto por compra`);

export function textoDoLimite(l: LimiteDoConvenio | null): string {
  if (!l) return "Sem limite";
  const quando = l.periodo === "dia" ? "por dia" : "por mês";
  return l.tipo === "valor" ? `Até ${reaisSimples(l.valor)} ${quando}, por pessoa` : `Até ${l.valor} ${l.valor === 1 ? "compra" : "compras"} ${quando}, por pessoa`;
}

/** Só a primeira letra: no texto inteiro, o "R$" do valor virava "r$". */
const comMinuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** Resumo de uma versão em uma linha (histórico). */
export function resumoDasRegras(r: RegrasDoConvenio, nomesDasCategorias: string[] = []): string {
  const oque = r.categorias === null ? "todos os produtos" : `categorias: ${nomesDasCategorias.join(", ") || r.categorias.length}`;
  const hora = r.horario ? `, ${r.horario.inicio} às ${r.horario.fim}` : "";
  return [
    textoDoDesconto(r.desconto),
    `${oque}, ${textoDosDias(r.dias)}${hora}`,
    `identificação: ${NOME_DA_IDENTIFICACAO[r.identificacao].toLowerCase()}`,
    r.quemPaga === "empresa" ? "a empresa paga na fatura" : "a pessoa paga na hora",
    comMinuscula(textoDoLimite(r.limite)),
    r.canais.map((c) => NOME_DO_CANAL_DO_CONVENIO[c].toLowerCase()).join(", "),
    r.canais.includes("delivery") ? `loja online: ${r.unidadesOnline} ${r.unidadesOnline === 1 ? "unidade" : "unidades"} por pedido` : "",
    r.ativo ? "" : "suspenso",
  ]
    .filter(Boolean)
    .join("; ");
}

// ---------------------------------------------------------------- fatura

export type SituacaoDaFatura = "aberta" | "para_fechar" | "a_receber" | "paga_em_parte" | "paga" | "sem_valor";
export const NOME_DA_SITUACAO_DA_FATURA: Readonly<Record<SituacaoDaFatura, string>> = {
  aberta: "Mês em andamento",
  para_fechar: "Para fechar",
  a_receber: "A receber",
  paga_em_parte: "Paga em parte",
  paga: "Paga",
  sem_valor: "Sem valor a receber",
};

export type FaturaNaLista = {
  convenioId: number;
  empresa: string;
  mes: string;
  situacao: SituacaoDaFatura;
  /** Consumo do mês na fatura (pagamentos na fatura menos os estornos feitos no mês). */
  consumoCentavos: number;
  pedidos: number;
  pessoas: number;
  faturaId: number | null;
  /** Valor fechado (igual ao consumo do mês quando fechada). */
  totalCentavos: number | null;
  quitadoCentavos: number;
  emAbertoCentavos: number;
  fechadaEm: string | null;
};

export type FaturasDoMes = { mes: string; mesAberto: boolean; faturas: FaturaNaLista[]; podeGerenciar: boolean };

export type LinhaDaFatura = {
  tipo: "compra" | "estorno";
  em: string;
  pedidoId: number;
  pessoa: string;
  itens: string[];
  descontoCentavos: number;
  /** Compra: positivo; estorno: negativo. */
  valorCentavos: number;
};

export type QuitacaoDaFatura = {
  id: number;
  forma: FormaDaQuitacaoDaFatura;
  valorCentavos: number;
  recebidoEm: string;
  observacao: string | null;
  por: string;
  em: string;
  estorno: { motivo: string; por: string; em: string } | null;
};

/** Movimentos da fatura por página na tela (os totais vêm sempre inteiros, somados no banco). */
export const LINHAS_POR_PAGINA_DA_FATURA = 500;

export type ExtratoDaFatura = FaturaNaLista & {
  porPessoa: { pessoaId: number; nome: string; pedidos: number; totalCentavos: number }[];
  /** Os movimentos desta página (pagamentos na fatura e estornos). */
  linhas: LinhaDaFatura[];
  pagina: number;
  paginas: number;
  totalDeLinhas: number;
  quitacoes: QuitacaoDaFatura[];
  fechadaPor: string | null;
  podeGerenciar: boolean;
};

/** Situação da fatura a partir dos números (mesma regra na lista e no extrato). */
export function situacaoDaFatura(x: { mesAberto: boolean; fechada: boolean; totalCentavos: number; quitadoCentavos: number }): SituacaoDaFatura {
  if (x.mesAberto) return "aberta";
  if (!x.fechada) return "para_fechar";
  if (x.totalCentavos <= 0) return "sem_valor";
  if (x.quitadoCentavos >= x.totalCentavos) return "paga";
  return x.quitadoCentavos > 0 ? "paga_em_parte" : "a_receber";
}
