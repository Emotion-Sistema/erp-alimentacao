/**
 * Calculadoras da cozinha (E32, PR 2, decisão 0083): escala de receita e rendimento (fator de correção e de cocção).
 *
 * - Escala de receita: a versão ATUAL da ficha técnica multiplicada para X porções (ou X g, ml ou un do preparo), item por
 *   item, e os ingredientes crus com os preparos abertos. Sem custo (é de quem tem `cadastros.ver`).
 * - Rendimento: peso bruto ÷ peso limpo (fator de correção) e peso cru ÷ peso pronto (fator de cocção), pesados pela
 *   pessoa, e quanto o custo real do ingrediente sobe. Os valores em R$ só com `custos.ver` (para os outros o servidor nem
 *   lê o custo). H4 da 0083: SÓ CALCULA E MOSTRA. Nada é gravado: o cadastro do ingrediente e as fichas não mudam.
 *
 * As contas são puras (`escalarReceita`, `calcularRendimento`, testadas com exemplos feitos à mão); as funções com banco só
 * conferem a permissão, carregam os números e chamam as contas. Conta exata com frações (H11), arredondamento só no texto.
 */
import { z } from "zod";
import type { Banco } from "@erp/banco";
import {
  baseDoCustoDoRendimento,
  lerQuantidade,
  montarResultado,
  NOME_DA_BASE,
  SIGLA_DA_BASE,
  textoDaFracao,
  textoDaQuantidade,
  UNIDADES_PADRAO_DO_CONVERSOR,
  type BaseDaUnidade,
  type FonteDoNumero,
  type GrupoDoResultado,
  type LinhaDoResultado,
  type PassoDaConta,
  type ResultadoDaCalculadora,
} from "./calculadoras-comum";
import { exigirCalculadora } from "./calculadoras";
import { reais } from "./dinheiro-comum";
import { ErroDeRegra } from "./erros";
import { Fracao, type ItemDaFicha, type TipoDeFicha, type UnidadeDaFicha } from "./fichas-comum";
import { fichasParaCalculadora, verFicha, type FichaParaCalculadora } from "./fichas";
import { centavosDoTexto } from "./produtos-comum";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
const CEM = new Fracao(100n);
const MIL = new Fracao(1000n);

/** "2,5 kg" para 2.500 g; "750 ml"; "12 un". Mil gramas ou mais viram kg; mil ml ou mais, L. */
export function quantidadeLegivel(f: Fracao, base: BaseDaUnidade): string {
  if (base !== "un" && f.n >= 1000n * f.d) return textoDaQuantidade(f.dividido(MIL), base === "g" ? "kg" : "L");
  return textoDaQuantidade(f, SIGLA_DA_BASE[base]);
}

/** "31,25%" (2 casas); "cerca de 33,33%"; "menos de 0,01%" quando é maior que zero e menor que a última casa (PR 718, L4). */
export function porcento(f: Fracao): string {
  const p = f.vezes(CEM);
  const { texto, exato } = textoDaFracao(p, 2);
  if (texto === "0" && !p.ehZero()) return "menos de 0,01%";
  return `${exato ? "" : "cerca de "}${texto}%`;
}
/** O fator com até 4 casas: "2,5", "cerca de 1,3333". */
const fator = (f: Fracao) => textoDaQuantidade(f, "").trim();

// ---------------------------------------------------------------- escala de receita (pura)

export type FichaParaEscala = {
  nome: string;
  tipo: TipoDeFicha;
  unidadeRendimento: UnidadeDaFicha | null;
  versao: { numero: number; rende: string | null; criadaEm: string; itens: ItemDaFicha[] };
  /** A ficha não tem pendência (os preparos abrem até os ingredientes crus). */
  completa: boolean;
  /** As pendências da ficha, em palavras (para o aviso dizer qual falta). */
  pendencias?: string[];
  /** Ingredientes crus por UMA unidade do rendimento, frações exatas ("n/d"), com a unidade de cada um. */
  consumo: { nome: string; exata: string; unidade: BaseDaUnidade }[];
};

/** "porções" (produto, tamanho, adicional) ou a unidade do preparo ("g", "ml", "un"). */
export function unidadeDoRendimento(f: Pick<FichaParaEscala, "tipo" | "unidadeRendimento">): string {
  return f.tipo === "preparo" && f.unidadeRendimento ? SIGLA_DA_BASE[f.unidadeRendimento] : "porções";
}

/**
 * A escala: fator = quanto se quer ÷ quanto a ficha rende; cada item da receita × fator; os crus (preparos abertos) =
 * consumo por unidade × quanto se quer. `rendeSimulado`: a pessoa troca o rendimento da ficha (SIMULAÇÃO).
 */
export function escalarReceita(ficha: FichaParaEscala, desejado: Fracao, rendeSimulado: Fracao | null, calculadoEm?: Date): ResultadoDaCalculadora {
  const rendeDaFicha = ficha.versao.rende === null ? null : Fracao.decimal(ficha.versao.rende);
  const rende = rendeSimulado ?? rendeDaFicha;
  if (!rende) throw new ErroDeRegra("dados_invalidos", "A ficha não diz quanto rende. Informe o rendimento para simular.");
  const un = unidadeDoRendimento(ficha);
  const vezes = desejado.dividido(rende);
  const qtd = (f: Fracao) => `${textoDaFracao(f).exato ? "" : "cerca de "}${textoDaFracao(f).texto} ${un}`;

  const conta: PassoDaConta[] = [
    { texto: rendeSimulado ? "A receita rende (simulação)" : "A ficha rende", valor: qtd(rende), simulado: !!rendeSimulado },
    { texto: "Você quer fazer", valor: qtd(desejado) },
    { texto: `Fator: ${textoDaFracao(desejado).texto} ÷ ${textoDaFracao(rende).texto}`, valor: `× ${fator(vezes)}` },
  ];

  const itens: LinhaDoResultado[] = [];
  let semQuantidade = 0;
  let comMedidaCaseira = false;
  for (const i of [...ficha.versao.itens].sort((a, b) => a.ordem - b.ordem)) {
    const nome = `${i.nome}${i.opcional ? " (opcional)" : ""}`;
    if (i.quantidade === null) {
      semQuantidade++;
      itens.push({ nome, valor: "sem quantidade na ficha" });
      continue;
    }
    const q = Fracao.decimal(i.quantidade);
    const linha: LinhaDoResultado = { nome, valor: quantidadeLegivel(q.vezes(vezes), i.unidade), detalhe: `na ficha: ${quantidadeLegivel(q, i.unidade)}` };
    if (i.medidaCaseira) {
      comMedidaCaseira = true;
      linha.detalhe += `; medida caseira da receita de 1x: ${i.medidaCaseira}`;
    }
    itens.push(linha);
  }
  const grupos: GrupoDoResultado[] = [{ titulo: "Itens da receita", linhas: itens }];

  const avisos: string[] = [];
  if (ficha.completa && rendeDaFicha && ficha.consumo.length > 0) {
    // Os crus por unidade vêm da ficha com o rendimento DELA; com o rendimento simulado, a mesma receita é dividida por outro.
    const porReceita = rendeDaFicha.dividido(rende);
    grupos.push({
      titulo: "Ingredientes crus (com os preparos abertos)",
      linhas: ficha.consumo.map((c) => ({ nome: c.nome, valor: quantidadeLegivel(Fracao.deTexto(c.exata).vezes(desejado).vezes(porReceita), c.unidade) })),
    });
  } else if (!ficha.completa) {
    // Diz QUAL pendência (PR 718, L6): as 3 primeiras, e quantas faltam.
    const p = ficha.pendencias ?? [];
    const quais = p.length ? ` (${p.slice(0, 3).join("; ")}${p.length > 3 ? `; e mais ${p.length - 3}` : ""})` : "";
    avisos.push(`A ficha tem pendências${quais}: os ingredientes dos preparos não foram abertos. Complete a ficha para ver os crus.`);
  }
  if (semQuantidade > 0) avisos.push(`${semQuantidade === 1 ? "1 item está" : `${semQuantidade} itens estão`} sem quantidade na ficha e ficaram fora da conta.`);
  if (comMedidaCaseira) avisos.push("A medida caseira é a da receita de 1x: ela não é multiplicada.");

  const fontes: FonteDoNumero[] = [{ nome: `Ficha técnica "${ficha.nome}", versão ${ficha.versao.numero}`, origem: "Fichas técnicas", quando: ficha.versao.criadaEm }];
  if (rendeSimulado) fontes.push({ nome: "Rendimento da receita", origem: "Digitado por você (simulação)", quando: null });
  return montarResultado({
    calculadora: "escala_de_receita",
    valor: `× ${fator(vezes)}`,
    frase: `Para ${qtd(desejado)} de ${ficha.nome}: a receita × ${fator(vezes)}.`,
    conta,
    fontes,
    periodo: null,
    numerosTrocados: rendeSimulado ? [`Rendimento: ${qtd(rendeSimulado)}${rendeDaFicha ? ` (na ficha: ${qtd(rendeDaFicha)})` : ""}`] : [],
    avisos,
    grupos,
    calculadoEm,
  });
}

// ---------------------------------------------------------------- rendimento (pura)

/** Um peso medido: a quantidade e a unidade padrão (kg, g, L, ml, un, dz). */
export type PesoMedido = { quantidade: Fracao; unidade: string };

export type EntradaDoRendimento = {
  ingrediente: { nome: string; base: BaseDaUnidade } | null;
  bruto: PesoMedido | null;
  limpo: PesoMedido | null;
  cru: PesoMedido | null;
  pronto: PesoMedido | null;
  /** Mostra os R$ (só com `custos.ver`). Sem isso, o custo nem chega aqui. */
  comValores: boolean;
  /** Custo do ingrediente COMPRADO (bruto), em centavos por 1 g, 1 ml ou 1 un (a base). Nulo: sem custo. */
  custo: { porBase: Fracao; origem: "cadastro" | "simulacao"; quando: string | null } | null;
};

function naBase(p: PesoMedido, rotulo: string): { valor: Fracao; base: BaseDaUnidade } {
  const u = UNIDADES_PADRAO_DO_CONVERSOR.find((x) => x.codigo === p.unidade);
  if (!u) throw new ErroDeRegra("dados_invalidos", `Escolha a unidade do ${rotulo}: kg, g, L, ml, un ou dz.`);
  return { valor: p.quantidade.vezes(Fracao.decimal(u.quantidadeBase)), base: u.base };
}

/**
 * Fator de correção = bruto ÷ limpo (quanto comprar para ter 1 de limpo); aproveitamento = limpo ÷ bruto. Fator de cocção =
 * cru ÷ pronto; rende pronto = pronto ÷ cru. O custo real do limpo = custo comprado × fator de correção; o do pronto, × o
 * fator de cocção também. Cada par (bruto e limpo; cru e pronto) entra inteiro ou não entra; todos na mesma medida.
 */
export function calcularRendimento(e: EntradaDoRendimento, calculadoEm?: Date): ResultadoDaCalculadora {
  const temCorrecao = !!(e.bruto || e.limpo);
  const temCoccao = !!(e.cru || e.pronto);
  if (!temCorrecao && !temCoccao) throw new ErroDeRegra("dados_invalidos", "Informe o peso bruto e o limpo, ou o cru e o pronto (ou os quatro).");
  if (temCorrecao && !(e.bruto && e.limpo)) throw new ErroDeRegra("dados_invalidos", "Para o fator de correção, informe o peso bruto e o peso limpo.");
  if (temCoccao && !(e.cru && e.pronto)) throw new ErroDeRegra("dados_invalidos", "Para o fator de cocção, informe o peso cru e o peso pronto.");
  const pesos = { bruto: e.bruto, limpo: e.limpo, cru: e.cru, pronto: e.pronto };
  const b: Partial<Record<keyof typeof pesos, { valor: Fracao; base: BaseDaUnidade }>> = {};
  for (const [k, p] of Object.entries(pesos) as [keyof typeof pesos, PesoMedido | null][]) if (p) b[k] = naBase(p, `peso ${k}`);
  const bases = new Set(Object.values(b).map((x) => x!.base));
  if (bases.size > 1) throw new ErroDeRegra("dados_invalidos", "Use a mesma medida em todos os pesos (todos em peso, ou todos em volume, ou todos em unidades).");
  const base = [...bases][0]!;
  if (e.ingrediente && e.ingrediente.base !== base)
    throw new ErroDeRegra("dados_invalidos", `${e.ingrediente.nome} conta em ${NOME_DA_BASE[e.ingrediente.base]} (${SIGLA_DA_BASE[e.ingrediente.base]}): use essa medida nos pesos.`);
  if (temCorrecao && b.limpo!.valor.n * b.bruto!.valor.d > b.bruto!.valor.n * b.limpo!.valor.d)
    throw new ErroDeRegra("dados_invalidos", "O peso limpo não pode ser maior que o bruto: confira os números.");

  const conta: PassoDaConta[] = [];
  const grupos: GrupoDoResultado[] = [];
  const valores: string[] = [];
  let fc: Fracao | null = null;
  let fcoc: Fracao | null = null;
  if (temCorrecao) {
    fc = b.bruto!.valor.dividido(b.limpo!.valor);
    const aproveitamento = b.limpo!.valor.dividido(b.bruto!.valor);
    conta.push({ texto: `Fator de correção: ${quantidadeLegivel(b.bruto!.valor, base)} ÷ ${quantidadeLegivel(b.limpo!.valor, base)}`, valor: fator(fc) });
    grupos.push({
      titulo: "Limpeza (fator de correção)",
      linhas: [
        { nome: "Peso bruto (como chega)", valor: quantidadeLegivel(b.bruto!.valor, base) },
        { nome: "Peso limpo (pronto para usar)", valor: quantidadeLegivel(b.limpo!.valor, base) },
        { nome: "Fator de correção", valor: fator(fc), detalhe: `para ter 1 de limpo, compre ${fator(fc)}` },
        { nome: "Aproveitamento", valor: porcento(aproveitamento) },
        { nome: "Perda na limpeza", valor: porcento(Fracao.UM.mais(new Fracao(-aproveitamento.n, aproveitamento.d))), detalhe: quantidadeLegivel(b.bruto!.valor.mais(new Fracao(-b.limpo!.valor.n, b.limpo!.valor.d)), base) },
      ],
    });
    valores.push(`fator de correção ${fator(fc)}`);
  }
  if (temCoccao) {
    fcoc = b.cru!.valor.dividido(b.pronto!.valor);
    conta.push({ texto: `Fator de cocção: ${quantidadeLegivel(b.cru!.valor, base)} ÷ ${quantidadeLegivel(b.pronto!.valor, base)}`, valor: fator(fcoc) });
    grupos.push({
      titulo: "Cozimento (fator de cocção)",
      linhas: [
        { nome: "Peso cru", valor: quantidadeLegivel(b.cru!.valor, base) },
        { nome: "Peso pronto", valor: quantidadeLegivel(b.pronto!.valor, base) },
        { nome: "Fator de cocção", valor: fator(fcoc), detalhe: `para ter 1 de pronto, cozinhe ${fator(fcoc)} de cru` },
        { nome: "Rende pronto", valor: porcento(b.pronto!.valor.dividido(b.cru!.valor)), detalhe: "do peso cru" },
      ],
    });
    valores.push(`fator de cocção ${fator(fcoc)}`);
  }

  const avisos: string[] = [];
  const fontes: FonteDoNumero[] = [{ nome: "Pesos medidos", origem: "Digitados por você (o que a cozinha pesou)", quando: null }];
  const numerosTrocados: string[] = [];
  if (e.comValores && e.custo) {
    // Custo por 1 kg, 1 L ou 1 un (a base vezes mil para g e ml), arredondado só no fim, meio para cima.
    const ref = base === "un" ? { nome: "un", vezes: Fracao.UM } : { nome: base === "g" ? "kg" : "L", vezes: MIL };
    const comprado = e.custo.porBase.vezes(ref.vezes);
    // O mesmo teto do custo da ficha (`centavosSeguros`): acima do maior número exato, a conta não é de verdade (PR 718, L3).
    const r = (f: Fracao) => {
      const c = f.arredondado();
      if (c > BigInt(Number.MAX_SAFE_INTEGER)) throw new ErroDeRegra("dados_invalidos", "Os números ficaram grandes demais para uma conta de verdade: confira os pesos e o custo.");
      return reais(Number(c));
    };
    const linhas: LinhaDoResultado[] = [{ nome: `Comprado (bruto), por ${ref.nome}`, valor: r(comprado) }];
    if (fc) linhas.push({ nome: `Limpo, por ${ref.nome}`, valor: r(comprado.vezes(fc)), detalhe: `${r(comprado)} × ${fator(fc)}` });
    if (fcoc) linhas.push({ nome: `Pronto, por ${ref.nome}`, valor: r(comprado.vezes(fc ?? Fracao.UM).vezes(fcoc)), detalhe: `${fc ? `${r(comprado)} × ${fator(fc)} × ` : `${r(comprado)} × `}${fator(fcoc)}` });
    grupos.push({ titulo: "Custo real do ingrediente", linhas });
    if (e.custo.origem === "cadastro") fontes.push({ nome: `Custo de referência de ${e.ingrediente!.nome}`, origem: "Cadastro de ingredientes", quando: e.custo.quando });
    else {
      fontes.push({ nome: "Custo do ingrediente", origem: "Digitado por você (simulação)", quando: null });
      numerosTrocados.push(`Custo: ${r(comprado)} por ${ref.nome}`);
    }
  } else if (e.comValores && e.ingrediente) avisos.push(`${e.ingrediente.nome} não tem custo de referência no cadastro: informe um custo para simular o custo real.`);
  avisos.push("Só calcula: o cadastro do ingrediente e as fichas técnicas não mudam.");

  return montarResultado({
    calculadora: "rendimento",
    valor: valores.map((v) => v[0]!.toUpperCase() + v.slice(1)).join(" · "),
    frase: `${e.ingrediente ? `${e.ingrediente.nome}: ` : ""}${valores.join(" e ")}.`,
    conta,
    fontes,
    periodo: null,
    numerosTrocados,
    avisos,
    grupos,
    entradaDigitada: "Pesos que você digitou",
    calculadoEm,
  });
}

// ---------------------------------------------------------------- com banco

/** As fichas ativas com receita, para a escala (sem custo). */
export async function opcoesDaEscala(db: Banco, ator: Ator | null): Promise<{ fichas: FichaParaCalculadora[] }> {
  await exigirCalculadora(db, ator, "escala_de_receita");
  return { fichas: await fichasParaCalculadora(db) };
}

const dadosDaEscala = z.object({
  fichaId: z.number({ error: "Escolha a ficha técnica da lista." }).int().positive().max(MAIOR_ID),
  quantidade: z.string({ error: "Quanto você quer fazer? (ex.: 25)" }).max(20, "Quantidade longa demais."),
  /** Simulação: outro rendimento para a mesma receita (ex.: "e se rendesse 12?"). */
  rendeSimulado: z.string().max(20, "Rendimento longo demais.").nullish().transform((v) => (v && v.trim() ? v : null)),
});

/** Escala de receita (RC-16): a versão atual da ficha × fator. Lê a ficha pelo mesmo caminho da tela da ficha, sem custo. */
export async function escalarReceitaNaCalculadora(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaCalculadora> {
  const { ator: quem } = await exigirCalculadora(db, ator, "escala_de_receita");
  const d = validar(dadosDaEscala, dados);
  const desejado = lerQuantidade(d.quantidade);
  const rendeSimulado = d.rendeSimulado === null ? null : lerQuantidade(d.rendeSimulado, "o rendimento simulado");
  const f = await verFicha(db, quem, d.fichaId);
  if (!f.resumo.ativo) throw new ErroDeRegra("nao_encontrado", "Ficha não encontrada (ou desativada).");
  if (!f.versao) throw new ErroDeRegra("dados_invalidos", "A ficha ainda não tem receita.");
  const ids = f.consumo.map((c) => c.ingredienteId);
  const bases = ids.length ? await db.selectFrom("ingrediente").select(["id", "unidade_base"]).where("id", "in", ids).execute() : [];
  const baseDe = new Map(bases.map((x) => [x.id, x.unidade_base]));
  return escalarReceita(
    {
      nome: f.resumo.nome,
      tipo: f.resumo.tipo,
      unidadeRendimento: f.resumo.unidadeRendimento,
      versao: { numero: f.versao.numero, rende: f.versao.rende, criadaEm: f.versao.criadaEm, itens: f.versao.itens },
      completa: f.resumo.completa,
      pendencias: f.pendencias.map((x) => x.texto),
      consumo: f.consumo.map((c) => ({ nome: c.nome, exata: c.exata, unidade: baseDe.get(c.ingredienteId) ?? "un" })),
    },
    desejado,
    rendeSimulado,
  );
}

const peso = (rotulo: string) =>
  z
    .object(
      {
        quantidade: z.string({ error: `Escreva o ${rotulo} (ex.: 1,2).` }).max(20, "Quantidade longa demais."),
        unidade: z.enum(["kg", "g", "l", "ml", "un", "dz"], { error: `Escolha a unidade do ${rotulo}: kg, g, L, ml, un ou dz.` }),
      },
      { error: `O ${rotulo} está em formato inválido.` },
    )
    .nullish()
    .transform((v) => (v && v.quantidade.trim() ? v : null));

const dadosDoRendimento = z.object({
  ingredienteId: z.number({ error: "Escolha o ingrediente da lista." }).int().positive().max(MAIOR_ID).nullish().transform((v) => v ?? null),
  bruto: peso("peso bruto"),
  limpo: peso("peso limpo"),
  cru: peso("peso cru"),
  pronto: peso("peso pronto"),
  /** Simulação: o custo do ingrediente comprado, em R$ por kg, L ou un (só para quem vê custos). */
  custoSimulado: z.string().max(20, "Custo longo demais.").nullish().transform((v) => (v && v.trim() ? v : null)),
});

/**
 * Rendimento (RC-16, H4 da 0083): só calcula e mostra. O custo de referência do ingrediente só é LIDO para quem tem
 * `custos.ver`; o custo digitado (simulação) também só é aceito de quem tem (a recusa vai para a auditoria).
 */
export async function calcularRendimentoNaCalculadora(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaCalculadora> {
  const { ator: quem, comValores } = await exigirCalculadora(db, ator, "rendimento");
  const d = validar(dadosDoRendimento, dados);
  if (d.custoSimulado !== null && !comValores) await exigir(db, quem, "custos.ver", { tipo: "calculadora", id: "rendimento" });
  const medido = (p: { quantidade: string; unidade: string } | null, rotulo: string): PesoMedido | null =>
    p ? { quantidade: lerQuantidade(p.quantidade, rotulo), unidade: p.unidade } : null;

  let ingrediente: EntradaDoRendimento["ingrediente"] = null;
  let custo: EntradaDoRendimento["custo"] = null;
  if (d.ingredienteId !== null) {
    const ing = await db.selectFrom("ingrediente").select(["id", "nome", "unidade_base", "ativo"]).where("id", "=", d.ingredienteId).executeTakeFirst();
    if (!ing || !ing.ativo) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado (ou desativado).");
    ingrediente = { nome: ing.nome, base: ing.unidade_base };
    if (comValores && d.custoSimulado === null) {
      const c = await db
        .selectFrom("ingrediente")
        .select(["custo_ref_centavos", "custo_ref_quantidade", "custo_ref_em"])
        .where("id", "=", ing.id)
        .executeTakeFirstOrThrow();
      if (c.custo_ref_centavos !== null && c.custo_ref_quantidade !== null)
        custo = {
          porBase: Fracao.inteiro(c.custo_ref_centavos).dividido(Fracao.decimal(c.custo_ref_quantidade)),
          origem: "cadastro",
          quando: c.custo_ref_em ? new Date(c.custo_ref_em).toISOString() : null,
        };
    }
  }
  if (d.custoSimulado !== null) {
    const centavos = centavosDoTexto(d.custoSimulado);
    if (centavos === null || centavos <= 0) throw new ErroDeRegra("dados_invalidos", "Escreva o custo em reais, com vírgula nos centavos (ex.: 12,50).");
    const base = baseDoCustoDoRendimento(ingrediente?.base ?? null, [d.bruto, d.limpo, d.cru, d.pronto]);
    custo = { porBase: Fracao.inteiro(centavos).dividido(base === "un" ? Fracao.UM : MIL), origem: "simulacao", quando: null };
  }
  return calcularRendimento({
    ingrediente,
    bruto: medido(d.bruto, "o peso bruto"),
    limpo: medido(d.limpo, "o peso limpo"),
    cru: medido(d.cru, "o peso cru"),
    pronto: medido(d.pronto, "o peso pronto"),
    comValores,
    custo,
  });
}
