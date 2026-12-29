/**
 * Calculadoras (E32, RC-16, decisão 0083). Parte comum, sem banco: a tela, o servidor e os testes usam.
 *
 * 1. O CATÁLOGO das 16 calculadoras do RC-16, cada uma com o grupo, a pergunta que responde, a conta e QUEM VÊ (H1 da
 *    decisão 0083). Quem vê é escrito com as ações da matriz (`permissoes.ts`), nunca por cargo: a tela e o servidor leem a
 *    mesma regra (`podeVerCalculadora`), e o servidor confere de novo em cada rota (`exigirCalculadora`).
 * 2. O FORMATO COMUM do resultado: o valor, a conta feita passo a passo, de onde vieram os números (fonte, período e
 *    data) e a marca "Simulação" quando algum número foi trocado à mão (RC-16, "Regras").
 * 3. O CONVERSOR de unidades e embalagens (a primeira calculadora pronta): conta exata com frações (H11), sem banco.
 *
 * Nenhuma calculadora muda cadastro, preço, ficha ou estoque: elas só calculam e mostram (decisão 0083).
 */
import { ErroDeRegra } from "./erros";
import { Fracao } from "./fichas-comum";
import { pode, type Acao } from "./permissoes";
import { OPCOES_DE_UNIDADE } from "./unidades-do-estoque";

// ---------------------------------------------------------------- catálogo e quem vê

export const IDS_DAS_CALCULADORAS = [
  "conversor",
  "escala_de_receita",
  "rendimento",
  "custo_do_prato",
  "desperdicio",
  "cmv_real",
  "cmv_teorico_x_real",
  "cmv_percentual",
  "preco_de_venda",
  "preco_por_canal",
  "margem_de_contribuicao",
  "promocao_e_combo",
  "ponto_de_equilibrio",
  "mao_de_obra",
  "mercadoria",
  "custo_da_entrega",
] as const;
export type IdDaCalculadora = (typeof IDS_DAS_CALCULADORAS)[number];

export const GRUPOS_DAS_CALCULADORAS = ["Cozinha", "Desperdício", "CMV", "Preço", "Negócio", "Compras e entrega"] as const;
export type GrupoDaCalculadora = (typeof GRUPOS_DAS_CALCULADORAS)[number];

/**
 * Quem vê uma calculadora (H1 da decisão 0083):
 * - `umaDe`: basta ter UMA destas ações para abrir a calculadora;
 * - `valoresCom`: sem esta ação, a calculadora abre sem nenhum valor em R$ (só quantidades);
 * - `porArea`: os números são só das áreas do estoque da pessoa (as ações `estoque.*`), ou de todas com `custos.ver_estoque`.
 */
export type QuemVeACalculadora = { umaDe: readonly Acao[]; valoresCom?: Acao; porArea?: boolean };

export type Calculadora = {
  id: IdDaCalculadora;
  nome: string;
  grupo: GrupoDaCalculadora;
  /** O que ela responde, em uma frase. */
  pergunta: string;
  /** A conta, em palavras (a do RC-16, com as respostas de 29/12/2026). */
  conta: string;
  quemVe: QuemVeACalculadora;
  /** Já funciona na tela. As outras aparecem como "Em construção", com o que falta. */
  pronta: boolean;
  /** Para as que ainda não estão prontas: de onde vêm os números que faltam (outra etapa, contagem...). */
  depende?: string;
};

/** As ações que já existiam e decidem quem vê (decisão 0083, H1). */
const COZINHA: QuemVeACalculadora = { umaDe: ["cadastros.ver"] };
const NEGOCIO: QuemVeACalculadora = { umaDe: ["calculadoras.negocio"] };
const CUSTO_DA_AREA: QuemVeACalculadora = { umaDe: ["custos.ver"], porArea: true };

export const CALCULADORAS: readonly Calculadora[] = [
  {
    id: "conversor",
    nome: "Conversor de unidades e embalagens",
    grupo: "Cozinha",
    pergunta: "Quanto dá em outra unidade: caixa, quilo, litro, unidade, dúzia?",
    conta: "Pelas conversões do cadastro: as unidades padrão (1 kg = 1.000 g) e as embalagens de cada ingrediente (1 caixa = 12 un).",
    quemVe: COZINHA,
    pronta: true,
  },
  {
    id: "escala_de_receita",
    nome: "Escala de receita",
    grupo: "Cozinha",
    pergunta: "Quanto de cada ingrediente para fazer X porções?",
    conta: "A ficha técnica multiplicada pelas porções, com a conversão de unidades.",
    quemVe: COZINHA,
    pronta: true,
  },
  {
    id: "rendimento",
    nome: "Rendimento (fator de correção e de cocção)",
    grupo: "Cozinha",
    pergunta: "Quanto sobra depois de limpar e de cozinhar?",
    conta: "Peso bruto ÷ peso limpo; peso cru ÷ peso pronto; e quanto o custo real do ingrediente sobe. Só calcula: não muda o cadastro.",
    quemVe: { umaDe: ["cadastros.ver"], valoresCom: "custos.ver" },
    pronta: true,
  },
  {
    id: "custo_do_prato",
    nome: "Custo do prato",
    grupo: "Cozinha",
    pergunta: "Quanto custa fazer uma porção?",
    conta: "A soma dos ingredientes da ficha técnica, com rendimento e embalagem.",
    // Só as fichas e os custos das áreas do estoque da pessoa (decisão 0083, item 2).
    quemVe: { umaDe: ["custos.ver"], porArea: true },
    pronta: false,
  },
  {
    id: "desperdicio",
    nome: "Desperdício",
    grupo: "Desperdício",
    pergunta: "Quanto se perde e em quê?",
    conta: "As perdas registradas, em quantidade e valor, por motivo, área e fornecedor; a tendência mês a mês e os maiores desperdícios (sem meta fixa).",
    quemVe: { umaDe: ["estoque.cozinha", "estoque.salao", "custos.ver_estoque"], valoresCom: "custos.ver", porArea: true },
    pronta: false,
  },
  {
    id: "cmv_real",
    nome: "CMV real",
    grupo: "CMV",
    pergunta: "Quanto custou de fato a mercadoria vendida no período?",
    conta: "Estoque inicial + compras − estoque final. Só aparece quando há contagem do estoque no começo e no fim do período.",
    quemVe: CUSTO_DA_AREA,
    pronta: false,
    depende: "Contagem do estoque no começo e no fim do período (a casa não conta todo mês).",
  },
  {
    id: "cmv_teorico_x_real",
    nome: "CMV teórico x real",
    grupo: "CMV",
    pergunta: "Quanto deveria ter saído pelas fichas, e quanto se perdeu entre a receita e a prática?",
    conta: "O CMV teórico (pela ficha técnica gravada em cada venda e pelas baixas) aparece sempre; a diferença para o real, só nos períodos com contagem.",
    quemVe: CUSTO_DA_AREA,
    pronta: false,
  },
  {
    id: "cmv_percentual",
    nome: "CMV %",
    grupo: "CMV",
    pergunta: "Quanto do faturamento vira custo de mercadoria?",
    conta: "CMV ÷ faturamento do período (o teórico sempre; o real só com contagem).",
    quemVe: NEGOCIO,
    pronta: false,
  },
  {
    id: "preco_de_venda",
    nome: "Preço de venda",
    grupo: "Preço",
    pergunta: "Por quanto vender?",
    conta: "Custo do prato, margem desejada, taxas do canal e impostos informados pelo contador. É só sugestão: nunca muda o preço sozinha.",
    quemVe: NEGOCIO,
    pronta: false,
    depende: "As taxas de cada canal vêm do Financeiro (E30); o imposto, do que o contador informar.",
  },
  {
    id: "preco_por_canal",
    nome: "Preço por canal",
    grupo: "Preço",
    pergunta: "Quanto cobrar no salão, no delivery próprio e no iFood para ter a mesma margem?",
    conta: "O preço de venda com as taxas de cada canal. É só sugestão.",
    quemVe: NEGOCIO,
    pronta: false,
    depende: "As taxas de cada canal vêm do Financeiro (E30).",
  },
  {
    id: "margem_de_contribuicao",
    nome: "Margem de contribuição",
    grupo: "Preço",
    pergunta: "Quanto cada venda sobra para pagar as contas fixas?",
    conta: "Preço − custos variáveis (mercadoria, taxas, embalagem).",
    quemVe: NEGOCIO,
    pronta: false,
    depende: "As taxas de cada forma de pagamento vêm do Financeiro (E30).",
  },
  {
    id: "promocao_e_combo",
    nome: "Simulador de promoção e combo",
    grupo: "Preço",
    pergunta: "O desconto compensa?",
    conta: "A margem antes e depois e quantas vendas a mais para empatar. Só simula: não cria promoção.",
    quemVe: NEGOCIO,
    pronta: false,
  },
  {
    id: "ponto_de_equilibrio",
    nome: "Ponto de equilíbrio",
    grupo: "Negócio",
    pergunta: "Quanto precisa vender para não ter prejuízo?",
    conta: "Custos fixos ÷ margem de contribuição média.",
    quemVe: NEGOCIO,
    pronta: false,
    depende: "Os custos fixos do mês vêm do Financeiro (E30).",
  },
  {
    id: "mao_de_obra",
    nome: "Custo de mão de obra",
    grupo: "Negócio",
    pergunta: "Quanto da venda paga a equipe?",
    conta: "Folha informada ÷ faturamento; somado ao CMV dá o custo principal do negócio.",
    quemVe: NEGOCIO,
    pronta: false,
    depende: "A folha do mês vem do Financeiro (E30) ou é informada à mão.",
  },
  {
    id: "mercadoria",
    nome: "Mercadoria (quanto comprar)",
    grupo: "Compras e entrega",
    pergunta: "Quanto pedir de cada item?",
    conta: "Consumo previsto × dias até a próxima compra + segurança − estoque atual, arredondado pela embalagem do fornecedor. Não cria a lista de compras.",
    quemVe: { umaDe: ["compras.gerenciar", "custos.ver_estoque"], valoresCom: "custos.ver", porArea: true },
    pronta: false,
  },
  {
    id: "custo_da_entrega",
    nome: "Custo da entrega",
    grupo: "Compras e entrega",
    pergunta: "Quanto custa cada entrega e qual taxa cobrar?",
    conta: "O que a casa paga aos motoboys no período ÷ entregas, por região.",
    quemVe: NEGOCIO,
    pronta: false,
  },
];

export function calculadoraPorId(id: string): Calculadora | undefined {
  return CALCULADORAS.find((c) => c.id === id);
}

/** O cargo ativo abre a calculadora (tem uma das ações de `umaDe`). */
export function podeVerCalculadora(cargoAtivo: string | null | undefined, id: IdDaCalculadora): boolean {
  const c = calculadoraPorId(id);
  return !!c && c.quemVe.umaDe.some((a) => pode(cargoAtivo, a));
}

/** O cargo ativo vê os valores em R$ da calculadora (sem `valoresCom`, quem abre vê tudo o que ela mostra). */
export function veValoresDaCalculadora(cargoAtivo: string | null | undefined, id: IdDaCalculadora): boolean {
  const c = calculadoraPorId(id);
  if (!c || !podeVerCalculadora(cargoAtivo, id)) return false;
  return c.quemVe.valoresCom ? pode(cargoAtivo, c.quemVe.valoresCom) : true;
}

/** A calculadora como o cargo a vê: o catálogo e, para quem não pode ver os valores, a marca "sem valores". */
export type CalculadoraDoCargo = Calculadora & { comValores: boolean };

/** As calculadoras que o cargo ativo vê, na ordem do catálogo. Quem não vê nenhuma recebe a lista vazia. */
export function calculadorasDoCargo(cargoAtivo: string | null | undefined): CalculadoraDoCargo[] {
  return CALCULADORAS.filter((c) => podeVerCalculadora(cargoAtivo, c.id)).map((c) => ({ ...c, comValores: veValoresDaCalculadora(cargoAtivo, c.id) }));
}

/** A calculadora como vai para a tela: sem a regra interna de quem vê (os nomes das ações não saem do servidor). */
export type CalculadoraNaTela = Omit<CalculadoraDoCargo, "quemVe">;

/** As calculadoras do cargo, prontas para a tela e para a API (sem `quemVe`). */
export function calculadorasParaATela(cargoAtivo: string | null | undefined): CalculadoraNaTela[] {
  return calculadorasDoCargo(cargoAtivo).map(({ quemVe: _regra, ...c }) => c);
}

/**
 * A ação da tela Calculadoras (o item do menu): `cadastros.ver`. Todo cargo que vê alguma calculadora tem esta ação (o teste
 * `calculadoras-comum.teste.ts` confere), e quem a tem vê pelo menos o conversor.
 */
export const ACAO_DA_TELA_DE_CALCULADORAS: Acao = "cadastros.ver";

// ---------------------------------------------------------------- formato comum do resultado

/** Um passo da conta: o que se fez e o número que deu. `simulado`: o número foi trocado à mão. */
export type PassoDaConta = { texto: string; valor: string; simulado?: boolean };

/** De onde veio um número: o nome, a fonte (cadastro, ficha, estoque...) e quando foi gravado, se houver. */
export type FonteDoNumero = { nome: string; origem: string; quando: string | null };

export type ResultadoDaCalculadora = {
  calculadora: IdDaCalculadora;
  /** O resultado pronto para ler ("24 un"). */
  valor: string;
  /** Uma frase com o resultado inteiro ("2 caixas de leite são 24 un"). */
  frase: string;
  conta: PassoDaConta[];
  fontes: FonteDoNumero[];
  /** O período dos números, quando a calculadora usa um (CMV, desperdício...). O conversor não usa. */
  periodo: { desde: string; ate: string } | null;
  /** Quando a conta foi feita (ISO). */
  calculadoEm: string;
  /** Algum número foi trocado à mão: o resultado é uma SIMULAÇÃO, não o número do sistema. */
  simulacao: boolean;
  /** Os números trocados à mão, em palavras (vazio quando não é simulação). */
  numerosTrocados: string[];
  avisos: string[];
  /** Tabelas do resultado, quando ele tem várias linhas (os ingredientes da escala, as partes do rendimento). */
  grupos?: GrupoDoResultado[];
  /**
   * Quando a conta parte de números que a pessoa digitou (os pesos do rendimento), e não dos números do sistema: o selo diz
   * isso (ex.: "Pesos que você digitou") no lugar de "Números do sistema". A "Simulação" continua valendo por cima.
   */
  entradaDigitada?: string;
};

/** Uma linha de tabela do resultado: o nome, o valor e, se houver, uma observação curta. */
export type LinhaDoResultado = { nome: string; valor: string; detalhe?: string };
export type GrupoDoResultado = { titulo: string; linhas: LinhaDoResultado[] };

/**
 * Monta o resultado no formato comum. `simulacao` sai SEMPRE dos números trocados (nunca é informada à parte): se um número
 * foi trocado à mão, o resultado é simulação, e nenhum passo simulado passa sem a marca.
 */
export function montarResultado(r: Omit<ResultadoDaCalculadora, "simulacao" | "calculadoEm"> & { calculadoEm?: Date }): ResultadoDaCalculadora {
  const trocados = [...r.numerosTrocados];
  if (r.conta.some((p) => p.simulado) && trocados.length === 0) throw new Error("Passo simulado sem dizer qual número foi trocado.");
  const { calculadoEm, ...resto } = r;
  return { ...resto, numerosTrocados: trocados, simulacao: trocados.length > 0, calculadoEm: (calculadoEm ?? new Date()).toISOString() };
}

// ---------------------------------------------------------------- conversor de unidades e embalagens

export type BaseDaUnidade = "g" | "ml" | "un";

/** Uma unidade do conversor: quanto da base (g, ml ou un) vale 1 dela, e de onde veio. */
export type UnidadeDoConversor = {
  /** "kg", "g", "l", "ml", "un", "dz", "emb:<id>" (embalagem do ingrediente) ou "simulada". */
  codigo: string;
  nome: string;
  base: BaseDaUnidade;
  /** Decimal exato em texto (ponto): quanto da base vale 1 desta unidade. */
  quantidadeBase: string;
  origem: "padrao" | "cadastro" | "simulacao";
};

/** As unidades padrão (kg, g, L, ml, un, dz), da lista pronta do estoque (decisão 0015). */
export const UNIDADES_PADRAO_DO_CONVERSOR: readonly UnidadeDoConversor[] = OPCOES_DE_UNIDADE.map((o) => ({
  codigo: o.codigo,
  nome: o.sigla,
  base: o.base,
  quantidadeBase: o.fator.toString(),
  origem: "padrao" as const,
}));

export const NOME_DA_BASE: Readonly<Record<BaseDaUnidade, string>> = { g: "peso", ml: "volume", un: "unidades" };
export const SIGLA_DA_BASE: Readonly<Record<BaseDaUnidade, string>> = { g: "g", ml: "ml", un: "un" };

/** Casas decimais mostradas no conversor (as mesmas 4 casas do estoque). */
export const CASAS_DO_CONVERSOR = 4;
/** Maior quantidade aceita (o estoque guarda até 10 dígitos inteiros). */
const QUANTIDADE_MAXIMA = new Fracao(10_000_000n);

/** A mesma orientação das importações (estoque e fichas): ponto de milhar é ambíguo, a vírgula é que separa os decimais. */
export const MENSAGEM_DO_PONTO_DE_MILHAR = "Use vírgula para os decimais (ex.: 1,5) e escreva sem ponto de milhar (ex.: 1500).";

/**
 * "2,5", "0,500", "1500" → fração exata. O ponto com zero à esquerda é decimal ("0.5", "0.250" = 0,25; "00.500" = 0,5). Recusa
 * o que pode ser milhar ("1.500", "12.250", "1.000.000": ponto seguido de grupos de 3 dígitos, sem zero à esquerda) e o ponto
 * de milhar com vírgula ("1.500,5"), com a mensagem das importações; e vazio, zero, negativo, mais de 4 casas e o que não é
 * número. Nunca adivinha: "1.500" não vira 1500 nem 1,5 sem a pessoa dizer.
 */
export function lerQuantidade(texto: string, rotulo = "a quantidade"): Fracao {
  const t = String(texto ?? "").trim();
  if ((t.includes(".") && t.includes(",")) || /^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) throw new ErroDeRegra("dados_invalidos", MENSAGEM_DO_PONTO_DE_MILHAR);
  const limpo = t.replace(",", ".");
  if (!/^\d{1,10}(\.\d{1,4})?$/.test(limpo)) throw new ErroDeRegra("dados_invalidos", `Escreva ${rotulo} com números, até 4 casas depois da vírgula (ex.: 2,5).`);
  const f = Fracao.decimal(limpo);
  if (f.ehZero()) throw new ErroDeRegra("dados_invalidos", `${rotulo[0]!.toUpperCase()}${rotulo.slice(1)} precisa ser maior que zero.`);
  if (f.n * QUANTIDADE_MAXIMA.d > QUANTIDADE_MAXIMA.n * f.d) throw new ErroDeRegra("dados_invalidos", `${rotulo[0]!.toUpperCase()}${rotulo.slice(1)} é grande demais.`);
  return f;
}

/** Fração em texto brasileiro, com até `casas` casas: "2.500", "0,75", "0,0833". `exato`: não houve arredondamento. */
export function textoDaFracao(f: Fracao, casas = CASAS_DO_CONVERSOR): { texto: string; exato: boolean } {
  const t = f.texto(casas);
  const exato = Fracao.decimal(t).n === f.n && Fracao.decimal(t).d === f.d;
  const [inteiro, resto] = t.split(".");
  const neg = inteiro!.startsWith("-");
  const digitos = (neg ? inteiro!.slice(1) : inteiro!).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return { texto: `${neg ? "-" : ""}${digitos}${resto ? `,${resto}` : ""}`, exato };
}

export type ConversaoDaCalculadora = {
  /** O resultado exato (fração): nada se perde até mostrar. */
  exato: Fracao;
  /** O resultado escrito, com até 4 casas ("24", "0,0833"). */
  texto: string;
  /** Verdadeiro quando o texto foi arredondado (a conta não fecha em 4 casas): a tela mostra "cerca de". */
  aproximado: boolean;
  /** A mesma quantidade na base (g, ml ou un), exata. */
  naBase: Fracao;
};

/**
 * Converte `quantidade` de uma unidade para outra, pela base comum (g, ml ou un). Conta exata: quantidade × (base da
 * origem) ÷ (base do destino). Unidades de famílias diferentes (quilo para litro) são recusadas: o conversor nunca chuta
 * densidade.
 */
export function converterQuantidade(quantidade: Fracao, de: UnidadeDoConversor, para: UnidadeDoConversor): ConversaoDaCalculadora {
  if (de.base !== para.base)
    throw new ErroDeRegra(
      "dados_invalidos",
      `Não dá para converter ${NOME_DA_BASE[de.base]} (${de.nome}) em ${NOME_DA_BASE[para.base]} (${para.nome}): são medidas diferentes.`,
    );
  const fatorDe = Fracao.decimal(de.quantidadeBase);
  const fatorPara = Fracao.decimal(para.quantidadeBase);
  if (fatorDe.ehZero() || fatorPara.ehZero() || fatorDe.n < 0n || fatorPara.n < 0n) throw new ErroDeRegra("dados_invalidos", "Unidade sem quantidade.");
  const naBase = quantidade.vezes(fatorDe);
  const exato = naBase.dividido(fatorPara);
  const { texto, exato: fecha } = textoDaFracao(exato);
  return { exato, texto, aproximado: !fecha, naBase };
}

/**
 * Uma quantidade pronta para ler, com a unidade: "2.500 g"; "cerca de 0,0833 dz" quando arredonda; "menos de 0,0001 g" quando
 * é maior que zero mas menor que a última casa mostrada (nunca "cerca de 0"). Vale para o resultado e para cada passo da conta.
 */
export function textoDaQuantidade(f: Fracao, unidade: string, casas = CASAS_DO_CONVERSOR): string {
  const { texto, exato } = textoDaFracao(f, casas);
  if (/^-?0$/.test(texto) && !f.ehZero()) return `menos de ${textoDaFracao(new Fracao(1n, 10n ** BigInt(casas)), casas).texto} ${unidade}`;
  return `${exato ? "" : "cerca de "}${texto} ${unidade}`;
}

/**
 * A medida do custo no rendimento ("R$ por kg", "por L" ou "por un"), a MESMA na tela e no servidor (revisão do PR 718, L2): a
 * do ingrediente escolhido; sem ingrediente, a do primeiro peso PREENCHIDO, na ordem bruto, limpo, cru e pronto; sem nenhum, g.
 */
export function baseDoCustoDoRendimento(baseDoIngrediente: BaseDaUnidade | null, pesos: readonly ({ quantidade: string; unidade: string } | null)[]): BaseDaUnidade {
  if (baseDoIngrediente) return baseDoIngrediente;
  const primeiro = pesos.find((p) => p && p.quantidade.trim());
  return UNIDADES_PADRAO_DO_CONVERSOR.find((u) => u.codigo === primeiro?.unidade)?.base ?? "g";
}

/** "1 caixa = 12 un" (a linha da conta que diz quanto vale cada unidade). */
export function equivalencia(u: UnidadeDoConversor): string {
  return `1 ${u.nome} = ${textoDaFracao(Fracao.decimal(u.quantidadeBase)).texto} ${SIGLA_DA_BASE[u.base]}`;
}
