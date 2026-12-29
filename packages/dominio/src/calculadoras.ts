/**
 * Calculadoras (E32, RC-16, decisão 0083): a parte com banco. A regra de quem vê está em `calculadoras-comum.ts`; aqui o
 * servidor a confere de novo, em cada chamada (`exigirCalculadora`), e monta os resultados no formato comum.
 *
 * Nada aqui grava: as calculadoras só leem e calculam. A recusa de permissão vai para a auditoria (pelo `exigir`).
 */
import { z } from "zod";
import type { Banco } from "@erp/banco";
import {
  CALCULADORAS,
  calculadoraPorId,
  calculadorasParaATela,
  converterQuantidade,
  equivalencia,
  lerQuantidade,
  montarResultado,
  SIGLA_DA_BASE,
  textoDaFracao,
  textoDaQuantidade,
  UNIDADES_PADRAO_DO_CONVERSOR,
  type BaseDaUnidade,
  type Calculadora,
  type CalculadoraNaTela,
  type FonteDoNumero,
  type IdDaCalculadora,
  type PassoDaConta,
  type ResultadoDaCalculadora,
  type UnidadeDoConversor,
} from "./calculadoras-comum";
import { AREAS_ESTOQUE, decimalLimpo, type AreaEstoque } from "./cadastros";
import { ErroDeRegra } from "./erros";
import { areasDoAtor } from "./estoque";
import { Fracao } from "./fichas-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

/**
 * Confere, no servidor, que o cargo ativo abre a calculadora: basta UMA das ações de `quemVe.umaDe`. Sem nenhuma, a
 * recusa (e a linha da auditoria) sai pela primeira ação da lista. Devolve quem pede, se ele vê os valores em R$ e, nas
 * calculadoras com `porArea`, as áreas do estoque cujos números ela pode usar (`areas`; nas outras, null): todas com
 * `custos.ver_estoque`, senão as áreas de que a pessoa cuida; sem nenhuma, recusa (auditado). A conta de cada calculadora
 * com `porArea` usa SÓ estas áreas (decisão 0083, item 2); o teste `calculadoras.teste.ts` confere cargo por cargo.
 */
export async function exigirCalculadora(
  db: Banco,
  ator: Ator | null,
  id: IdDaCalculadora,
): Promise<{ ator: Ator; comValores: boolean; areas: AreaEstoque[] | null }> {
  const c = calculadoraPorId(id);
  if (!c) throw new ErroDeRegra("nao_encontrado", "Calculadora não encontrada.");
  return exigirCalculadoraDoCatalogo(db, ator, c);
}

/**
 * A conferência de `exigirCalculadora`, para uma calculadora do catálogo. Exportada só para o teste poder conferir um caso que
 * nenhum cargo de hoje alcança (abrir uma calculadora por área sem cuidar de nenhuma área). A recusa por falta de área grava
 * a CALCULADORA como alvo na auditoria (revisão do PR 702, N3), como a recusa por cargo.
 */
export async function exigirCalculadoraDoCatalogo(
  db: Banco,
  ator: Ator | null,
  c: Pick<Calculadora, "id" | "quemVe">,
): Promise<{ ator: Ator; comValores: boolean; areas: AreaEstoque[] | null }> {
  const alvo = { tipo: "calculadora", id: c.id };
  const acao = (ator && c.quemVe.umaDe.find((a) => pode(ator.cargoAtivo, a))) || c.quemVe.umaDe[0]!;
  const quem = await exigir(db, ator, acao, alvo);
  let areas: AreaEstoque[] | null = null;
  if (c.quemVe.porArea) {
    // Todas com custos.ver_estoque (só leitura, decisão 0064); senão as áreas de que a pessoa cuida (as mesmas de
    // `exigirAreasDosCustos`). Sem nenhuma: a recusa sai pela ação da cozinha, com a calculadora como alvo.
    areas = pode(quem.cargoAtivo, "custos.ver_estoque") ? [...AREAS_ESTOQUE] : areasDoAtor(quem);
    if (areas.length === 0) await exigir(db, quem, "estoque.cozinha", alvo);
  }
  const comValores = c.quemVe.valoresCom ? pode(quem.cargoAtivo, c.quemVe.valoresCom) : true;
  return { ator: quem, comValores, areas };
}

/**
 * A lista das calculadoras que o cargo ativo vê (a tela Calculadoras), sem a regra interna de quem vê. A tela pede
 * `cadastros.ver`; quem não a tem é recusado como a tela.
 */
export async function verCalculadorasDoCargo(db: Banco, ator: Ator | null): Promise<{ calculadoras: CalculadoraNaTela[]; total: number }> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "calculadora" });
  return { calculadoras: calculadorasParaATela(quem.cargoAtivo), total: CALCULADORAS.length };
}

// ---------------------------------------------------------------- conversor

export type IngredienteDoConversor = {
  id: number;
  nome: string;
  base: BaseDaUnidade;
  /** As embalagens (conversões de compra) ATIVAS do cadastro do ingrediente. */
  embalagens: { codigo: string; nome: string; quantidadeBase: string; atualizadoEm: string }[];
};

export type OpcoesDoConversor = { unidades: readonly UnidadeDoConversor[]; ingredientes: IngredienteDoConversor[] };

/** As unidades padrão e os ingredientes ATIVOS com as embalagens ativas (sem custo nem fornecedor: só o que converte). */
export async function opcoesDoConversor(db: Banco, ator: Ator | null): Promise<OpcoesDoConversor> {
  await exigirCalculadora(db, ator, "conversor");
  const ingredientes = await db
    .selectFrom("ingrediente")
    .select(["id", "nome", "unidade_base"])
    .where("ativo", "=", true)
    .orderBy((eb) => eb.fn("lower", ["nome"]))
    .orderBy("id")
    .execute();
  const conversoes = await db
    .selectFrom("ingrediente_conversao as c")
    .innerJoin("ingrediente as i", "i.id", "c.ingrediente_id")
    .select(["c.id", "c.ingrediente_id", "c.nome", "c.quantidade_base", "c.atualizado_em"])
    .where("c.ativo", "=", true)
    .where("i.ativo", "=", true)
    .orderBy((eb) => eb.fn("lower", ["c.nome"]))
    .orderBy("c.id")
    .execute();
  const porIngrediente = new Map<number, IngredienteDoConversor["embalagens"]>();
  for (const c of conversoes)
    porIngrediente.set(c.ingrediente_id, [
      ...(porIngrediente.get(c.ingrediente_id) ?? []),
      { codigo: `emb:${c.id}`, nome: c.nome, quantidadeBase: decimalLimpo(c.quantidade_base), atualizadoEm: new Date(c.atualizado_em).toISOString() },
    ]);
  return {
    unidades: UNIDADES_PADRAO_DO_CONVERSOR,
    ingredientes: ingredientes.map((i) => ({ id: i.id, nome: i.nome, base: i.unidade_base, embalagens: porIngrediente.get(i.id) ?? [] })),
  };
}

const MAIOR_ID = 2_147_483_647;
const codigoDeUnidade = z
  .string({ error: "Escolha a unidade." })
  .trim()
  .regex(/^(kg|g|l|ml|un|dz|simulada|emb:[1-9][0-9]{0,9})$/, "Escolha a unidade da lista.");

const dadosDaConversao = z
  .object({
    ingredienteId: z.number({ error: "Escolha o ingrediente da lista." }).int().positive().max(MAIOR_ID).nullish().transform((v) => v ?? null),
    quantidade: z.string({ error: "Escreva a quantidade (ex.: 2,5)." }).max(20, "Quantidade longa demais."),
    de: codigoDeUnidade,
    para: codigoDeUnidade,
    /**
     * Simulação (RC-16): uma embalagem digitada à mão ("1 caixa = 10 un"), para conferir uma conta sem mudar o cadastro.
     * `unidade` é uma das padrão (a família da embalagem). Ela entra no lugar de "simulada" em `de` ou `para`.
     */
    simulada: z
      .object({
        nome: z
          .string({ error: "Dê um nome à embalagem simulada (ex.: caixa)." })
          .trim()
          .min(1, "Dê um nome à embalagem simulada (ex.: caixa).")
          .max(40, "Nome da embalagem simulada com no máximo 40 letras.")
          .refine((v) => /[\p{L}\p{N}]/u.test(v) && !/\p{Cc}/u.test(v), "O nome da embalagem simulada precisa ter letras ou números."),
        quantidade: z.string({ error: "Quanto vem na embalagem simulada?" }).max(20, "Quantidade longa demais."),
        unidade: z.enum(["kg", "g", "l", "ml", "un", "dz"], { error: "Escolha a unidade da embalagem simulada: kg, g, L, ml, un ou dz." }),
      })
      .nullish()
      .transform((v) => v ?? null),
  });

/**
 * O conversor (RC-16: "Caixa, quilo, litro, unidade, porção"; conversões do cadastro). Sem ingrediente, só as unidades
 * padrão (kg e g, L e ml, un e dz). Com ingrediente, também as embalagens ativas dele (as conversões de compra do
 * cadastro). Uma embalagem digitada à mão faz o resultado ser SIMULAÇÃO. A conta é exata (frações); o texto mostra até 4
 * casas e diz "cerca de" quando arredonda. Não grava nada.
 */
export async function converterNaCalculadora(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaCalculadora> {
  await exigirCalculadora(db, ator, "conversor");
  const d = validar(dadosDaConversao, dados);
  const quantidade = lerQuantidade(d.quantidade);
  if ((d.de === "simulada" || d.para === "simulada") && !d.simulada) throw new ErroDeRegra("dados_invalidos", "Escreva quanto vem na embalagem simulada.");

  let ingrediente: { id: number; nome: string; base: BaseDaUnidade } | null = null;
  const embalagens = new Map<string, UnidadeDoConversor & { atualizadoEm: string }>();
  if (d.ingredienteId !== null) {
    const ing = await db.selectFrom("ingrediente").select(["id", "nome", "unidade_base", "ativo"]).where("id", "=", d.ingredienteId).executeTakeFirst();
    if (!ing || !ing.ativo) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado (ou desativado).");
    ingrediente = { id: ing.id, nome: ing.nome, base: ing.unidade_base };
    const convs = await db
      .selectFrom("ingrediente_conversao")
      .select(["id", "nome", "quantidade_base", "atualizado_em"])
      .where("ingrediente_id", "=", ing.id)
      .where("ativo", "=", true)
      .execute();
    for (const c of convs)
      embalagens.set(`emb:${c.id}`, {
        codigo: `emb:${c.id}`,
        nome: c.nome,
        base: ing.unidade_base,
        quantidadeBase: decimalLimpo(c.quantidade_base),
        origem: "cadastro",
        atualizadoEm: new Date(c.atualizado_em).toISOString(),
      });
  }

  let simulada: UnidadeDoConversor | null = null;
  if (d.simulada && (d.de === "simulada" || d.para === "simulada")) {
    const padrao = UNIDADES_PADRAO_DO_CONVERSOR.find((u) => u.codigo === d.simulada!.unidade)!;
    const q = lerQuantidade(d.simulada.quantidade, "a quantidade da embalagem simulada");
    // Na base (g, ml ou un), como as embalagens do cadastro: 0,5 kg = 500 g. O cadastro guarda até 4 casas; aqui também.
    const naBase = q.vezes(Fracao.decimal(padrao.quantidadeBase));
    if (!textoDaFracao(naBase).exato) throw new ErroDeRegra("dados_invalidos", "A embalagem simulada é pequena demais para a precisão do estoque (até 4 casas).");
    simulada = { codigo: "simulada", nome: d.simulada.nome, base: padrao.base, quantidadeBase: naBase.texto(4), origem: "simulacao" };
    if (ingrediente && simulada.base !== ingrediente.base)
      throw new ErroDeRegra("dados_invalidos", `${ingrediente.nome} conta em ${SIGLA_DA_BASE[ingrediente.base]}: a embalagem simulada precisa ser da mesma medida.`);
  }

  const unidade = (codigo: string): UnidadeDoConversor => {
    if (codigo === "simulada") return simulada!;
    if (codigo.startsWith("emb:")) {
      const e = embalagens.get(codigo);
      if (!e) throw new ErroDeRegra("dados_invalidos", ingrediente ? `Essa embalagem não é de ${ingrediente.nome} (ou foi desativada).` : "Escolha o ingrediente para usar as embalagens dele.");
      return e;
    }
    const p = UNIDADES_PADRAO_DO_CONVERSOR.find((u) => u.codigo === codigo)!;
    if (ingrediente && p.base !== ingrediente.base)
      throw new ErroDeRegra("dados_invalidos", `${ingrediente.nome} conta em ${SIGLA_DA_BASE[ingrediente.base]}: escolha uma unidade dessa medida ou uma embalagem dele.`);
    return p;
  };
  const de = unidade(d.de);
  const para = unidade(d.para);
  const r = converterQuantidade(quantidade, de, para);

  const qtdTexto = textoDaFracao(quantidade).texto;
  // Resultado e passos menores que a última casa mostrada: "menos de 0,0001 kg", nunca "cerca de 0 kg" (revisão do PR 702, N4).
  const quaseZero = r.texto === "0" && !r.exato.ehZero();
  const resultado = textoDaQuantidade(r.exato, para.nome);
  const naBaseTexto = textoDaQuantidade(r.naBase, SIGLA_DA_BASE[de.base]);
  const conta: PassoDaConta[] = [];
  for (const u of de.codigo === para.codigo ? [de] : [de, para])
    if (u.quantidadeBase !== "1") conta.push({ texto: `Quanto vale ${u.origem === "simulacao" ? "a embalagem simulada" : "cada unidade"}`, valor: equivalencia(u), simulado: u.origem === "simulacao" });
  if (de.quantidadeBase !== "1") conta.push({ texto: `${qtdTexto} ${de.nome} em ${SIGLA_DA_BASE[de.base]}`, valor: naBaseTexto });
  if (para.quantidadeBase !== "1") conta.push({ texto: `${naBaseTexto} ÷ ${textoDaFracao(Fracao.decimal(para.quantidadeBase)).texto} ${SIGLA_DA_BASE[para.base]}`, valor: resultado });

  const fontes: FonteDoNumero[] = [];
  for (const u of de.codigo === para.codigo ? [de] : [de, para]) {
    if (u.origem === "cadastro")
      fontes.push({ nome: `Embalagem "${u.nome}" de ${ingrediente!.nome}`, origem: "Cadastro de ingredientes", quando: embalagens.get(u.codigo)!.atualizadoEm });
    else if (u.origem === "simulacao") fontes.push({ nome: `Embalagem simulada "${u.nome}"`, origem: "Digitada por você (simulação)", quando: null });
  }
  if ([de, para].some((u) => u.origem === "padrao")) fontes.push({ nome: "Unidades padrão (1 kg = 1.000 g; 1 L = 1.000 ml; 1 dz = 12 un)", origem: "Lista pronta do estoque", quando: null });

  const avisos: string[] = [];
  if (quaseZero) avisos.push("O resultado é menor que 0,0001: escolha uma unidade menor para ver o número.");
  else if (r.aproximado) avisos.push("A conta não fecha em 4 casas: o resultado mostrado foi arredondado.");
  return montarResultado({
    calculadora: "conversor",
    valor: resultado,
    frase: `${qtdTexto} ${de.nome}${ingrediente ? ` de ${ingrediente.nome}` : ""} = ${resultado}`,
    conta,
    fontes,
    periodo: null,
    numerosTrocados: simulada && (de === simulada || para === simulada) ? [`Embalagem "${simulada.nome}": ${equivalencia(simulada)}`] : [],
    avisos,
  });
}
