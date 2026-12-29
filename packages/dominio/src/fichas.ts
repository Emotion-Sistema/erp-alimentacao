/**
 * Fichas técnicas (E08; migração 0019; decisão 0025).
 * Quem vê a receita: `cadastros.ver` (a cozinha também). Custo e margem só aparecem para quem
 * tem `custos.ver` (o servidor tira o resto). Quem grava: `cadastros.gerenciar`.
 * Gravar a receita sempre cria uma versão nova (as antigas ficam); só o "ativo" muda sem versão.
 * Toda gravação de ficha pega a trava das fichas: assim dois preparos não passam a usar um ao
 * outro ao mesmo tempo, e a conferência de "receita circular" vale.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { alergenicosDosIngredientes, alergenicosSemFicha, catalogoDeAlergenicos, comNomes, type Alergenico, type AlergenicosDaFicha } from "./alergenicos";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import {
  alergenicosDasFichas,
  analisarFichas,
  Fracao,
  custoSobrePreco,
  diferencaDaFicha,
  EQUIPAMENTOS_POR_FICHA,
  ETAPAS_POR_FICHA,
  ITENS_POR_FICHA,
  PENDENCIAS_POR_FICHA,
  TIPOS_DE_FICHA,
  UNIDADES_DA_FICHA,
  type AnaliseDaFicha,
  type DiferencaDaFicha,
  type FichaParaConta,
  type IngredienteParaConta,
  type ItemDaFicha,
  type Pendencia,
  type TipoDeFicha,
  type UnidadeDaFicha,
  type VersaoDaFicha,
} from "./fichas-comum";
import { pode } from "./permissoes";
import { nomeComparavel } from "./produtos-comum";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
const id = (msg: string) => z.number({ error: msg }).int(msg).positive(msg).max(MAIOR_ID, msg);
const decimal = (rotulo: string) =>
  z
    .union([z.string(), z.number()], { error: `${rotulo}: um número.` })
    .transform((v) => String(v).trim().replace(",", "."))
    .refine((v) => /^\d{1,10}(\.\d{1,4})?$/.test(v) && /[1-9]/.test(v), `${rotulo}: use um número maior que zero, com até 4 casas depois da vírgula.`);
const texto = (rotulo: string, min: number, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(min, `${rotulo} com pelo menos ${min} letra${min > 1 ? "s" : ""}.`)
        .max(max, `${rotulo} com no máximo ${max} letras.`)
        .refine((v) => !/\p{Cc}/u.test(v), `${rotulo} com caractere inválido.`),
    );
/** Texto opcional: vazio vira nulo. Quebra de linha só onde `variasLinhas` (observações). */
const opcional = (rotulo: string, max: number, variasLinhas = false) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .transform((v) => v.replace(/[ \t]+/g, " "))
    .pipe(
      z
        .string()
        .max(max, `${rotulo} com no máximo ${max} letras.`)
        .refine((v) => !/\p{Cc}/u.test(variasLinhas ? v.replace(/\r?\n/g, "") : v), `${rotulo} com caractere inválido.`),
    )
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();
const inteiro = (rotulo: string, min: number, max: number) =>
  z
    .number({ error: `${rotulo}: um número inteiro.` })
    .int(`${rotulo}: um número inteiro.`)
    .min(min, `${rotulo} de pelo menos ${min}.`)
    .max(max, `${rotulo} de no máximo ${max}.`);

const esquemaItem = z.object(
  {
    ingredienteId: id("Ingrediente não encontrado.").optional(),
    preparoId: id("Preparo não encontrado.").optional(),
    /** Nulo = pendência (a gosto, medida caseira sem peso). */
    quantidade: decimal("Quantidade").nullable(),
    opcional: z.boolean({ error: "Opcional: sim ou não." }).optional(),
    medidaCaseira: opcional("Medida caseira", 60),
    observacao: opcional("Observação do item", 120),
  },
  { error: "Item da ficha em formato inválido." },
);

const esquemaEtapa = z.object(
  { texto: texto("Etapa do preparo", 1, 500), minutos: inteiro("Minutos da etapa", 0, 1440).nullable().optional() },
  { error: "Etapa em formato inválido." },
);

const esquemaFicha = z.object(
  {
    id: id("Ficha não encontrada.").optional(),
    tipo: z.enum(TIPOS_DE_FICHA, { error: "Tipo de ficha desconhecido." }).optional(),
    produtoId: id("Produto não encontrado.").optional(),
    tamanhoId: id("Tamanho não encontrado.").optional(),
    adicionalId: id("Adicional não encontrado.").optional(),
    nome: texto("Nome do preparo", 2, 80).optional(),
    unidadeRendimento: z.enum(UNIDADES_DA_FICHA, { error: "Unidade do rendimento: g, ml ou un." }).optional(),
    /** Número da versão que a pessoa abriu para editar (protege contra gravar por cima de outra). */
    versaoBase: inteiro("Versão base", 1, 1_000_000).optional(),
    receita: z
      .object(
        {
          rende: decimal("Rende").nullable(),
          porcaoQuantidade: decimal("Porção").nullable().optional(),
          porcaoUnidade: z.enum(UNIDADES_DA_FICHA, { error: "Unidade da porção: g, ml ou un." }).nullable().optional(),
          tempoMin: inteiro("Tempo total (min)", 0, 1440).nullable().optional(),
          validadeDias: inteiro("Validade (dias)", 0, 365).nullable().optional(),
          etapas: z.array(esquemaEtapa).max(ETAPAS_POR_FICHA, `No máximo ${ETAPAS_POR_FICHA} etapas.`).optional(),
          equipamentos: z
            .array(texto("Equipamento", 2, 60))
            .max(EQUIPAMENTOS_POR_FICHA, `No máximo ${EQUIPAMENTOS_POR_FICHA} equipamentos.`)
            .optional(),
          observacoes: opcional("Observações", 2000, true),
          motivo: opcional("O que mudou", 200),
          itens: z.array(esquemaItem).max(ITENS_POR_FICHA, `No máximo ${ITENS_POR_FICHA} itens.`),
          pendencias: z
            .array(texto("Pendência", 2, 200))
            .max(PENDENCIAS_POR_FICHA, `No máximo ${PENDENCIAS_POR_FICHA} pendências.`)
            .optional(),
        },
        { error: "Receita em formato inválido." },
      )
      .optional(),
    ativo: z.boolean({ error: "Ativo: sim ou não." }).optional(),
  },
  { error: "Ficha em formato inválido." },
);

const esquemaCusto = z.object(
  {
    ingredienteId: id("Ingrediente não encontrado."),
    /** Nulo apaga a referência. */
    custoCentavos: inteiro("Custo (em centavos)", 0, 99_999_999).nullable(),
    quantidade: decimal("Quantidade do custo").optional(),
  },
  { error: "Custo em formato inválido." },
);

/** Id que vem do endereço (texto só com dígitos) vira número; o resto segue para a validação. */
const idDaRota = (v: unknown) => (typeof v === "string" && /^[1-9][0-9]{0,9}$/.test(v) ? Number(v) : v);

// ---------------------------------------------------------------- leitura

type LinhaDaFicha = {
  id: number;
  tipo: TipoDeFicha;
  produtoId: number | null;
  tamanhoId: number | null;
  adicionalId: number | null;
  nomePreparo: string | null;
  unidadeRendimento: UnidadeDaFicha | null;
  versaoAtualId: number | null;
  ativo: boolean;
};

async function linhasDasFichas(db: Banco, ids?: number[]): Promise<LinhaDaFicha[]> {
  let q = db
    .selectFrom("ficha")
    .select([
      "id",
      "tipo",
      "produto_id as produtoId",
      "tamanho_id as tamanhoId",
      "adicional_id as adicionalId",
      "nome as nomePreparo",
      "unidade_rendimento as unidadeRendimento",
      "versao_atual_id as versaoAtualId",
      "ativo",
    ]);
  if (ids) {
    if (!ids.length) return [];
    q = q.where("id", "in", ids);
  }
  return q.orderBy("id").execute();
}

/** Nome do que a ficha descreve: "X-Bacon", "Batata frita · Inteira", "Bacon extra", "Tempero". */
async function nomesDosAlvos(db: Banco, linhas: LinhaDaFicha[]): Promise<Map<number, string>> {
  const nomes = new Map<number, string>();
  const prod = linhas.flatMap((l) => (l.produtoId ? [l.produtoId] : []));
  const tam = linhas.flatMap((l) => (l.tamanhoId ? [l.tamanhoId] : []));
  const adi = linhas.flatMap((l) => (l.adicionalId ? [l.adicionalId] : []));
  const p = prod.length ? await db.selectFrom("produto").select(["id", "nome"]).where("id", "in", prod).execute() : [];
  const t = tam.length
    ? await db
        .selectFrom("produto_tamanho as t")
        .innerJoin("produto as p", "p.id", "t.produto_id")
        .select(["t.id", "t.nome", "p.nome as produto"])
        .where("t.id", "in", tam)
        .execute()
    : [];
  const a = adi.length
    ? await db
        .selectFrom("adicional as a")
        .innerJoin("grupo_adicional as g", "g.id", "a.grupo_id")
        .select(["a.id", "a.nome", "g.nome as grupo"])
        .where("a.id", "in", adi)
        .execute()
    : [];
  const pm = new Map(p.map((x) => [x.id, x.nome]));
  const tm = new Map(t.map((x) => [x.id, `${x.produto} · ${x.nome}`]));
  const am = new Map(a.map((x) => [x.id, `${x.nome} (${x.grupo})`]));
  for (const l of linhas)
    nomes.set(
      l.id,
      l.tipo === "produto"
        ? (pm.get(l.produtoId!) ?? "?")
        : l.tipo === "tamanho"
          ? (tm.get(l.tamanhoId!) ?? "?")
          : l.tipo === "adicional"
            ? (am.get(l.adicionalId!) ?? "?")
            : l.nomePreparo!,
    );
  return nomes;
}

async function versoesCompletas(db: Banco, versaoIds: number[]): Promise<Map<number, VersaoDaFicha>> {
  const saida = new Map<number, VersaoDaFicha>();
  if (!versaoIds.length) return saida;
  const vs = await db
    .selectFrom("ficha_versao as v")
    .innerJoin("usuario as u", "u.id", "v.criada_por")
    .select([
      "v.id",
      "v.numero",
      "v.rende",
      "v.porcao_quantidade as porcaoQuantidade",
      "v.porcao_unidade as porcaoUnidade",
      "v.tempo_min as tempoMin",
      "v.validade_dias as validadeDias",
      "v.etapas",
      "v.equipamentos",
      "v.observacoes",
      "v.motivo",
      "u.nome as criadaPor",
      "v.criada_em as criadaEm",
    ])
    .where("v.id", "in", versaoIds)
    .execute();
  const itens = await db
    .selectFrom("ficha_item as i")
    .leftJoin("ingrediente as g", "g.id", "i.ingrediente_id")
    .leftJoin("ficha as p", "p.id", "i.preparo_id")
    .select([
      "i.versao_id as versaoId",
      "i.ordem",
      "i.ingrediente_id as ingredienteId",
      "i.preparo_id as preparoId",
      "i.quantidade",
      "i.opcional",
      "i.medida_caseira as medidaCaseira",
      "i.observacao",
      "g.nome as nomeIngrediente",
      "g.unidade_base as unidadeIngrediente",
      "p.nome as nomePreparo",
      "p.unidade_rendimento as unidadePreparo",
    ])
    .where("i.versao_id", "in", versaoIds)
    .orderBy("i.versao_id")
    .orderBy("i.ordem")
    .execute();
  const pend = await db.selectFrom("ficha_pendencia").select(["versao_id as versaoId", "texto"]).where("versao_id", "in", versaoIds).orderBy("id").execute();
  for (const v of vs)
    saida.set(v.id, {
      ...v,
      rende: v.rende === null ? null : limpo(v.rende),
      porcaoQuantidade: v.porcaoQuantidade === null ? null : limpo(v.porcaoQuantidade),
      criadaEm: new Date(v.criadaEm).toISOString(),
      etapas: v.etapas.map((e) => ({ texto: e.texto, minutos: e.minutos ?? null })),
      itens: [],
      pendencias: [],
    });
  for (const i of itens)
    saida.get(i.versaoId)!.itens.push({
      ordem: i.ordem,
      ingredienteId: i.ingredienteId,
      preparoId: i.preparoId,
      nome: (i.ingredienteId ? i.nomeIngrediente : i.nomePreparo) ?? "?",
      unidade: ((i.ingredienteId ? i.unidadeIngrediente : i.unidadePreparo) ?? "un") as UnidadeDaFicha,
      quantidade: i.quantidade === null ? null : limpo(i.quantidade),
      opcional: i.opcional,
      medidaCaseira: i.medidaCaseira,
      observacao: i.observacao,
    });
  for (const p of pend) saida.get(p.versaoId)!.pendencias.push(p.texto);
  return saida;
}

const limpo = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

/**
 * Carrega tudo o que a conta precisa a partir das fichas pedidas: as fichas, os preparos que
 * elas usam (de qualquer profundidade, pela versão atual) e os ingredientes.
 */
async function carregarParaConta(
  db: Banco,
  ids: number[],
): Promise<{
  fichas: Map<number, FichaParaConta>;
  ingredientes: Map<number, IngredienteParaConta>;
  linhas: Map<number, LinhaDaFicha>;
  versoes: Map<number, VersaoDaFicha>;
}> {
  const fichas = new Map<number, FichaParaConta>();
  const linhasMap = new Map<number, LinhaDaFicha>();
  const versoes = new Map<number, VersaoDaFicha>();
  const ingIds = new Set<number>();
  let fila = [...new Set(ids)];
  for (let nivel = 0; fila.length && nivel < 50; nivel++) {
    const linhas = await linhasDasFichas(
      db,
      fila.filter((f) => !linhasMap.has(f)),
    );
    const nomes = await nomesDosAlvos(db, linhas);
    const vs = await versoesCompletas(
      db,
      linhas.flatMap((l) => (l.versaoAtualId ? [l.versaoAtualId] : [])),
    );
    const proxima = new Set<number>();
    for (const l of linhas) {
      linhasMap.set(l.id, l);
      const v = l.versaoAtualId ? vs.get(l.versaoAtualId)! : null;
      if (v) versoes.set(v.id, v);
      fichas.set(l.id, { id: l.id, tipo: l.tipo, nome: nomes.get(l.id)!, ativo: l.ativo, unidadeRendimento: l.unidadeRendimento, versao: v });
      for (const i of v?.itens ?? []) {
        if (i.ingredienteId) ingIds.add(i.ingredienteId);
        if (i.preparoId && !linhasMap.has(i.preparoId)) proxima.add(i.preparoId);
      }
    }
    fila = [...proxima];
  }
  const ings = ingIds.size
    ? await db
        .selectFrom("ingrediente")
        .select(["id", "nome", "ativo", "custo_ref_centavos as custoCentavos", "custo_ref_quantidade as custoQuantidade"])
        .where("id", "in", [...ingIds])
        .execute()
    : [];
  return { fichas, ingredientes: new Map(ings.map((g) => [g.id, g])), linhas: linhasMap, versoes };
}

// ---------------------------------------------------------------- painel

export type ResumoDaFicha = {
  id: number;
  tipo: TipoDeFicha;
  nome: string;
  produtoId: number | null;
  tamanhoId: number | null;
  adicionalId: number | null;
  unidadeRendimento: UnidadeDaFicha | null;
  ativo: boolean;
  versao: number | null;
  atualizadaEm: string | null;
  completa: boolean;
  pendencias: number;
  /** Só para quem tem `custos.ver` (senão nulo e falso). */
  custoCentavos: number | null;
  custoParcial: boolean;
  /** Custo sobre o preço, em pontos-base, na loja e no delivery (produto, tamanho, adicional). */
  custoPbLoja: number | null;
  custoPbDelivery: number | null;
  /** O que a ficha descreve saiu do cardápio (produto, tamanho ou adicional desativado). */
  foraDoCardapio: boolean;
  /** Alergênicos herdados dos ingredientes (S1, decisão 0026). Na dúvida: em conferência. */
  alergenicos: AlergenicosDaFicha;
};

export type PainelDeFichas = {
  podeVerCusto: boolean;
  podeGerenciar: boolean;
  /**
   * Limite do alerta de custo (em centésimos de %). Só para quem tem `custos.ver`; para os outros, nulo (o limite diz
   * quanto do preço o custo pode ser: é dado de custo, como na lista de Produtos e na prévia; conferência final da 0042).
   */
  limiteCustoPb: number | null;
  fichas: ResumoDaFicha[];
  /** Produtos ativos (que não são combo) sem ficha. */
  semFicha: { id: number; nome: string; categoria: string }[];
  /** Para o editor: ingredientes (com custo só para quem pode ver), preparos e alvos. */
  ingredientes: { id: number; nome: string; unidade: UnidadeDaFicha; ativo: boolean; custoCentavos: number | null; custoQuantidade: string | null }[];
  produtos: { id: number; nome: string; ativo: boolean; combo: boolean }[];
  tamanhos: { id: number; produtoId: number; nome: string; ativo: boolean }[];
  adicionais: { id: number; nome: string; grupo: string; ativo: boolean }[];
  /** Ingredientes ativos com nomes que parecem o mesmo item ("Frango" e "Peito de frango"). */
  nomesParecidos: { a: { id: number; nome: string }; b: { id: number; nome: string } }[];
  /** Catálogo de alergênicos (ativos e desativados), para a aba "Alergênicos". */
  alergenicos: Alergenico[];
  /** Código da etiqueta de cada preparo da casa (ideia nº 16). */
  etiquetasDosPreparos: { preparoId: number; codigo: string; usaEtiqueta: boolean }[];
};

type Precos = { loja: number | null; delivery: number | null };

async function precosDosAlvos(db: Banco, linhas: LinhaDaFicha[]): Promise<{ precos: Map<number, Precos>; fora: Set<number> }> {
  const precos = new Map<number, Precos>();
  const fora = new Set<number>();
  const prod = linhas.flatMap((l) => (l.produtoId ? [l.produtoId] : []));
  const tam = linhas.flatMap((l) => (l.tamanhoId ? [l.tamanhoId] : []));
  const adi = linhas.flatMap((l) => (l.adicionalId ? [l.adicionalId] : []));
  const p = prod.length
    ? await db.selectFrom("produto").select(["id", "ativo", "preco_centavos", "preco_delivery_centavos"]).where("id", "in", prod).execute()
    : [];
  const t = tam.length
    ? await db
        .selectFrom("produto_tamanho as t")
        .innerJoin("produto as p", "p.id", "t.produto_id")
        .select([
          "t.id",
          "t.ativo",
          "p.ativo as produtoAtivo",
          "p.preco_centavos",
          "p.preco_delivery_centavos",
          "t.acrescimo_centavos",
          "t.acrescimo_delivery_centavos",
        ])
        .where("t.id", "in", tam)
        .execute()
    : [];
  const a = adi.length
    ? await db
        .selectFrom("adicional as a")
        .innerJoin("grupo_adicional as g", "g.id", "a.grupo_id")
        .select(["a.id", "a.ativo", "g.ativo as grupoAtivo", "a.preco_centavos", "a.preco_delivery_centavos"])
        .where("a.id", "in", adi)
        .execute()
    : [];
  const pm = new Map(p.map((x) => [x.id, x]));
  const tm = new Map(t.map((x) => [x.id, x]));
  const am = new Map(a.map((x) => [x.id, x]));
  for (const l of linhas) {
    if (l.tipo === "produto") {
      const x = pm.get(l.produtoId!)!;
      precos.set(l.id, { loja: x.preco_centavos, delivery: x.preco_delivery_centavos ?? x.preco_centavos });
      if (!x.ativo) fora.add(l.id);
    } else if (l.tipo === "tamanho") {
      const x = tm.get(l.tamanhoId!)!;
      const base = x.preco_delivery_centavos ?? x.preco_centavos;
      precos.set(l.id, {
        loja: x.preco_centavos + x.acrescimo_centavos,
        delivery: base + (x.acrescimo_delivery_centavos ?? x.acrescimo_centavos),
      });
      if (!x.ativo || !x.produtoAtivo) fora.add(l.id);
    } else if (l.tipo === "adicional") {
      const x = am.get(l.adicionalId!)!;
      precos.set(l.id, { loja: x.preco_centavos, delivery: x.preco_delivery_centavos ?? x.preco_centavos });
      if (!x.ativo || !x.grupoAtivo) fora.add(l.id);
    }
  }
  return { precos, fora };
}

function resumir(
  l: LinhaDaFicha,
  nome: string,
  v: VersaoDaFicha | null,
  a: AnaliseDaFicha,
  verCusto: boolean,
  preco: Precos | undefined,
  fora: boolean,
  alergenicos: AlergenicosDaFicha,
): ResumoDaFicha {
  return {
    id: l.id,
    tipo: l.tipo,
    nome,
    produtoId: l.produtoId,
    tamanhoId: l.tamanhoId,
    adicionalId: l.adicionalId,
    unidadeRendimento: l.unidadeRendimento,
    ativo: l.ativo,
    versao: v?.numero ?? null,
    atualizadaEm: v?.criadaEm ?? null,
    completa: a.completa,
    pendencias: a.pendencias.length,
    custoCentavos: verCusto ? a.custoCentavos : null,
    custoParcial: verCusto ? a.custoParcial : false,
    custoPbLoja: verCusto && preco ? custoSobrePreco(a.custoCentavos, preco.loja) : null,
    custoPbDelivery: verCusto && preco ? custoSobrePreco(a.custoCentavos, preco.delivery) : null,
    foraDoCardapio: fora,
    alergenicos,
  };
}

/** Alergênicos das fichas pedidas, com os nomes do catálogo (regra única: `alergenicosDasFichas`). */
async function alergenicosDe(
  db: Banco,
  fichas: Map<number, FichaParaConta>,
  ingredientes: Map<number, IngredienteParaConta>,
  ids: number[],
  catalogo?: Alergenico[],
): Promise<Map<number, AlergenicosDaFicha>> {
  const [ings, cat] = await Promise.all([alergenicosDosIngredientes(db, [...ingredientes.keys()]), catalogo ?? catalogoDeAlergenicos(db)]);
  const calc = alergenicosDasFichas(fichas, ings, ids);
  return new Map([...calc].map(([k, a]) => [k, comNomes(a, cat)]));
}

/** Tudo o que a tela de fichas mostra. */
export async function painelDeFichas(db: Banco, ator: Ator | null): Promise<PainelDeFichas> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "ficha" });
  const verCusto = pode(quem.cargoAtivo, "custos.ver");
  const todas = await linhasDasFichas(db);
  const { fichas, ingredientes, versoes } = await carregarParaConta(
    db,
    todas.map((l) => l.id),
  );
  const analise = analisarFichas(
    fichas,
    ingredientes,
    todas.map((l) => l.id),
  );
  const { precos, fora } = await precosDosAlvos(db, todas);
  const catalogo = await catalogoDeAlergenicos(db);
  const alergenicos = await alergenicosDe(
    db,
    fichas,
    ingredientes,
    todas.map((l) => l.id),
    catalogo,
  );
  const resumo = todas
    .map((l) => {
      const f = fichas.get(l.id)!;
      return resumir(l, f.nome, l.versaoAtualId ? versoes.get(l.versaoAtualId)! : null, analise.get(l.id)!, verCusto, precos.get(l.id), fora.has(l.id), alergenicos.get(l.id)!);
    })
    .sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.nome.localeCompare(b.nome, "pt-BR"));

  const [config, semFicha, ings, produtos, tamanhos, adicionais, etiquetas] = await Promise.all([
    db.selectFrom("ficha_config").select("limite_custo_pb").where("id", "=", 1).executeTakeFirstOrThrow(),
    db
      .selectFrom("produto as p")
      .innerJoin("categoria as c", "c.id", "p.categoria_id")
      .select(["p.id", "p.nome", "c.nome as categoria"])
      .where("p.ativo", "=", true)
      .where("p.combo", "=", false)
      .where((w) => w.not(w.exists(w.selectFrom("ficha as f").select("f.id").whereRef("f.produto_id", "=", "p.id").where("f.ativo", "=", true))))
      // Produto com tamanhos: ter ficha em TODOS os tamanhos ativos também vale (decisão 0025).
      .where((w) =>
        w.not(
          w.and([
            w.exists(w.selectFrom("produto_tamanho as t").select("t.id").whereRef("t.produto_id", "=", "p.id").where("t.ativo", "=", true)),
            w.not(
              w.exists(
                w
                  .selectFrom("produto_tamanho as t")
                  .select("t.id")
                  .whereRef("t.produto_id", "=", "p.id")
                  .where("t.ativo", "=", true)
                  .where((x) => x.not(x.exists(x.selectFrom("ficha as f").select("f.id").whereRef("f.tamanho_id", "=", "t.id").where("f.ativo", "=", true)))),
              ),
            ),
          ]),
        ),
      )
      .orderBy("c.nome")
      .orderBy("p.nome")
      .execute(),
    db
      .selectFrom("ingrediente")
      .select(["id", "nome", "unidade_base as unidade", "ativo", "custo_ref_centavos as custoCentavos", "custo_ref_quantidade as custoQuantidade"])
      .orderBy("ativo", "desc")
      .orderBy("nome")
      .execute(),
    db.selectFrom("produto").select(["id", "nome", "ativo", "combo"]).orderBy("ativo", "desc").orderBy("nome").execute(),
    db.selectFrom("produto_tamanho").select(["id", "produto_id as produtoId", "nome", "ativo"]).orderBy("produto_id").orderBy("ordem").execute(),
    db
      .selectFrom("adicional as a")
      .innerJoin("grupo_adicional as g", "g.id", "a.grupo_id")
      .select(["a.id", "a.nome", "g.nome as grupo", sql<boolean>`a.ativo AND g.ativo`.as("ativo")])
      .orderBy("g.nome")
      .orderBy("a.ordem")
      .execute(),
    db
      .selectFrom("etiqueta_produto")
      .select(["preparo_id", "codigo", "usa_etiqueta"])
      .where("preparo_id", "is not", null)
      .orderBy("preparo_id")
      .execute(),
  ]);
  return {
    podeVerCusto: verCusto,
    podeGerenciar: pode(quem.cargoAtivo, "cadastros.gerenciar"),
    limiteCustoPb: verCusto ? config.limite_custo_pb : null,
    fichas: resumo,
    semFicha,
    ingredientes: ings.map((g) => ({
      ...g,
      custoCentavos: verCusto ? g.custoCentavos : null,
      custoQuantidade: verCusto && g.custoQuantidade !== null ? limpo(g.custoQuantidade) : null,
    })),
    produtos,
    tamanhos,
    adicionais,
    nomesParecidos: nomesParecidos(ings.filter((g) => g.ativo)),
    alergenicos: catalogo,
    etiquetasDosPreparos: etiquetas.map((e) => ({ preparoId: e.preparo_id!, codigo: e.codigo, usaEtiqueta: e.usa_etiqueta })),
  };
}

/** Pares de ingredientes ativos em que um nome contém o outro, palavra por palavra. */
export function nomesParecidos(ings: { id: number; nome: string }[]): PainelDeFichas["nomesParecidos"] {
  const pares: PainelDeFichas["nomesParecidos"] = [];
  const palavras = ings.map((g) => ({ g, p: ` ${nomeComparavel(g.nome)} ` }));
  for (let i = 0; i < palavras.length; i++)
    for (let j = i + 1; j < palavras.length; j++) {
      const a = palavras[i]!;
      const b = palavras[j]!;
      if (a.p.trim().length < 3 || b.p.trim().length < 3) continue;
      if (a.p.includes(b.p) || b.p.includes(a.p)) pares.push({ a: { id: a.g.id, nome: a.g.nome }, b: { id: b.g.id, nome: b.g.nome } });
    }
  return pares.slice(0, 200);
}

// ---------------------------------------------------------------- uma ficha

export type FichaCompleta = {
  resumo: ResumoDaFicha;
  versao: VersaoDaFicha | null;
  pendencias: Pendencia[];
  /** Consumo por porção (ou por unidade do preparo) por ingrediente; vazio se incompleta. */
  consumo: AnaliseDaFicha["consumo"];
  /** Ingredientes sem custo de referência (só para quem vê custo). */
  semCusto: AnaliseDaFicha["semCusto"];
  /** Custo de cada item (só para quem vê custo): centavos por receita inteira; nulo se não deu. */
  custoDosItens: (number | null)[];
  historico: { id: number; numero: number; criadaPor: string; criadaEm: string; motivo: string | null }[];
  /** Fichas cuja versão atual usa este preparo. */
  usadoEm: { id: number; nome: string }[];
};

export async function verFicha(db: Banco, ator: Ator | null, idDaFicha: unknown): Promise<FichaCompleta> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "ficha" });
  const fichaId = validar(id("Ficha não encontrada."), idDaRota(idDaFicha));
  const verCusto = pode(quem.cargoAtivo, "custos.ver");
  const { fichas, ingredientes, linhas, versoes } = await carregarParaConta(db, [fichaId]);
  const l = linhas.get(fichaId);
  if (!l) throw new ErroDeRegra("nao_encontrado", "Ficha não encontrada.");
  const f = fichas.get(fichaId)!;
  const v = l.versaoAtualId ? versoes.get(l.versaoAtualId)! : null;
  // Analisa a ficha e os preparos dela (para o custo de cada item).
  const preparosDosItens = (v?.itens ?? []).flatMap((i) => (i.preparoId ? [i.preparoId] : []));
  const analise = analisarFichas(fichas, ingredientes, [fichaId, ...preparosDosItens]);
  const a = analise.get(fichaId)!;
  const { precos, fora } = await precosDosAlvos(db, [l]);
  const alergenicos = await alergenicosDe(db, fichas, ingredientes, [fichaId]);
  const historico = await db
    .selectFrom("ficha_versao as v")
    .innerJoin("usuario as u", "u.id", "v.criada_por")
    .select(["v.id", "v.numero", "u.nome as criadaPor", "v.criada_em as criadaEm", "v.motivo"])
    .where("v.ficha_id", "=", fichaId)
    .orderBy("v.numero", "desc")
    .execute();
  const usadoEm = await db
    .selectFrom("ficha_item as i")
    .innerJoin("ficha as f", "f.versao_atual_id", "i.versao_id")
    .select("f.id")
    .where("i.preparo_id", "=", fichaId)
    .where("f.ativo", "=", true)
    .distinct()
    .execute();
  const nomesUsado = await nomesDosAlvos(
    db,
    await linhasDasFichas(
      db,
      usadoEm.map((u) => u.id),
    ),
  );
  const custoDosItens = (v?.itens ?? []).map((i) => custoDoItem(i, ingredientes, analise));
  return {
    resumo: resumir(l, f.nome, v, a, verCusto, precos.get(l.id), fora.has(l.id), alergenicos.get(fichaId)!),
    versao: v,
    pendencias: a.pendencias,
    consumo: a.consumo,
    semCusto: verCusto ? a.semCusto : [],
    custoDosItens: verCusto ? custoDosItens : custoDosItens.map(() => null),
    historico: historico.map((h) => ({ ...h, criadaEm: new Date(h.criadaEm).toISOString() })),
    usadoEm: usadoEm.map((u) => ({ id: u.id, nome: nomesUsado.get(u.id) ?? "?" })).sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR")),
  };
}

function custoDoItem(i: ItemDaFicha, ingredientes: Map<number, IngredienteParaConta>, analise: Map<number, AnaliseDaFicha>): number | null {
  if (i.quantidade === null) return null;
  // Conta exata com as mesmas frações da regra; arredonda só no fim.
  const q = Fracao.decimal(i.quantidade);
  if (i.ingredienteId) {
    const g = ingredientes.get(i.ingredienteId);
    if (!g || g.custoCentavos === null || g.custoQuantidade === null) return null;
    return Number(q.vezes(Fracao.inteiro(g.custoCentavos)).dividido(Fracao.decimal(g.custoQuantidade)).arredondado());
  }
  const sub = i.preparoId ? analise.get(i.preparoId) : undefined;
  if (!sub?.custoExato) return null;
  return Number(q.vezes(sub.custoExato).arredondado());
}

/** Uma versão antiga inteira (para o histórico e para comparar). */
export async function verVersaoDaFicha(db: Banco, ator: Ator | null, idDaVersao: unknown): Promise<VersaoDaFicha & { fichaId: number }> {
  await exigir(db, ator, "cadastros.ver", { tipo: "ficha_versao" });
  const versaoId = validar(id("Versão não encontrada."), idDaRota(idDaVersao));
  const linha = await db.selectFrom("ficha_versao").select("ficha_id").where("id", "=", versaoId).executeTakeFirst();
  if (!linha) throw new ErroDeRegra("nao_encontrado", "Versão não encontrada.");
  const v = (await versoesCompletas(db, [versaoId])).get(versaoId)!;
  return { ...v, fichaId: linha.ficha_id };
}

// ---------------------------------------------------------------- prévia (revisar antes de salvar)

/** Custo de uma receita na prévia, em centavos (arredondados só no fim). */
export type CustoDaPrevia = {
  /** Uma porção (ou 1 unidade do rendimento do preparo). */
  custoCentavos: number | null;
  custoParcial: boolean;
  /** Custo sobre o preço, em pontos-base (produto, tamanho, adicional). */
  custoPbLoja: number | null;
  custoPbDelivery: number | null;
  /** A receita inteira (o que ela rende). */
  receitaCentavos: number | null;
  /** Preparo em g ou ml: o custo de 1 kg ou 1 L (o centavo por grama não diz nada). */
  porMilCentavos: number | null;
};

export type PreviaDaFicha = {
  fichaId: number;
  /** Versão que a pessoa abriu (a gravação confere de novo pela `versaoBase`). */
  versaoAtual: number | null;
  diferenca: DiferencaDaFicha;
  /** Como a ficha fica com a receita editada. */
  completa: boolean;
  pendencias: Pendencia[];
  /** Preço do que a ficha descreve (nulo no preparo). Não muda aqui: muda em Produtos. */
  precoLojaCentavos: number | null;
  precoDeliveryCentavos: number | null;
  /** O "Limite do alerta" (Fichas › Custos). Como na lista de Produtos: só para quem tem `custos.ver`; senão nulo. */
  limiteCustoPb: number | null;
  /** Só para quem tem `custos.ver`; para os outros, nulo (o servidor nem calcula o que mandaria). */
  custo: {
    antes: CustoDaPrevia | null;
    depois: CustoDaPrevia;
    /** Custo de cada item da receita editada (receita inteira), na ordem dos itens. */
    custoDosItens: (number | null)[];
    semCusto: AnaliseDaFicha["semCusto"];
  } | null;
};

/**
 * Monta a resposta da prévia. Custo e limite do alerta só com `custos.ver` (o mesmo padrão da lista de Produtos):
 * sem a permissão, os dois vêm nulos e nem são calculados (`calcularCusto` e `lerLimite` não são chamados).
 */
export async function respostaDaPrevia(
  base: Omit<PreviaDaFicha, "limiteCustoPb" | "custo">,
  verCusto: boolean,
  calcularCusto: () => NonNullable<PreviaDaFicha["custo"]>,
  lerLimite: () => Promise<number>,
): Promise<PreviaDaFicha> {
  if (!verCusto) return { ...base, limiteCustoPb: null, custo: null };
  return { ...base, limiteCustoPb: await lerLimite(), custo: calcularCusto() };
}

/** Centavos de uma fração, ou nulo se não cabe num número exato. */
function centavosDe(f: Fracao): number | null {
  const c = f.arredondado();
  return c > BigInt(Number.MAX_SAFE_INTEGER) || c < -BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(c);
}

function custoDaPrevia(a: AnaliseDaFicha, v: VersaoDaFicha | null, linha: LinhaDaFicha, preco: Precos | undefined): CustoDaPrevia {
  const porMil = linha.tipo === "preparo" && linha.unidadeRendimento !== "un" && a.custoExato ? centavosDe(a.custoExato.vezes(new Fracao(1000n))) : null;
  return {
    custoCentavos: a.custoCentavos,
    custoParcial: a.custoParcial,
    custoPbLoja: preco ? custoSobrePreco(a.custoCentavos, preco.loja) : null,
    custoPbDelivery: preco ? custoSobrePreco(a.custoCentavos, preco.delivery) : null,
    receitaCentavos: a.custoExato && v?.rende ? centavosDe(a.custoExato.vezes(Fracao.decimal(v.rende))) : null,
    porMilCentavos: porMil,
  };
}

/**
 * Prévia da receita editada, SEM gravar nada (decisão 0042, parte 5): o custo ao vivo da tela de edição e a
 * revisão antes de salvar. Mesma validação e mesma conta da gravação (`analisarFichas`): o que a tela mostra é
 * o que a ficha vai ter. Pede `cadastros.gerenciar` (só quem edita vê a prévia); custo só com `custos.ver`.
 * A gravação continua sendo `salvarFicha` (versão nova, com a `versaoBase`), que confere tudo de novo.
 */
export async function previaDaFicha(db: Banco, ator: Ator | null, dados: unknown): Promise<PreviaDaFicha> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "ficha" });
  const verCusto = pode(quem.cargoAtivo, "custos.ver");
  const d = validar(esquemaFicha, dados);
  if (!d.id || !d.receita) throw new ErroDeRegra("dados_invalidos", "Mande a ficha e a receita editada.");
  if (d.tipo !== undefined || d.produtoId !== undefined || d.tamanhoId !== undefined || d.adicionalId !== undefined || d.unidadeRendimento !== undefined || d.ativo !== undefined)
    throw new ErroDeRegra("dados_invalidos", "A prévia só olha a receita de uma ficha que já existe.");
  conferirReceita(d.receita);
  const r = d.receita;
  const fichaId = d.id;
  const [linha] = await linhasDasFichas(db, [fichaId]);
  if (!linha) throw new ErroDeRegra("nao_encontrado", "Ficha não encontrada.");
  if (d.nome !== undefined && linha.tipo !== "preparo") throw new ErroDeRegra("dados_invalidos", "Só o preparo tem nome próprio.");

  const preparosDoRascunho = r.itens.flatMap((i) => (i.preparoId ? [i.preparoId] : []));
  if (preparosDoRascunho.includes(fichaId)) throw new ErroDeRegra("dados_invalidos", "O preparo não pode usar a si mesmo.");
  const { fichas, ingredientes, versoes } = await carregarParaConta(db, [fichaId, ...preparosDoRascunho]);
  for (const p of preparosDoRascunho) if (fichas.get(p)?.tipo !== "preparo") throw new ErroDeRegra("nao_encontrado", "Preparo não encontrado.");
  // Ingredientes que só a receita editada usa (os da gravada já vieram).
  const novos = r.itens.flatMap((i) => (i.ingredienteId && !ingredientes.has(i.ingredienteId) ? [i.ingredienteId] : []));
  const unidades = new Map<number, UnidadeDaFicha>();
  const todosOsIngredientes = r.itens.flatMap((i) => (i.ingredienteId ? [i.ingredienteId] : []));
  if (todosOsIngredientes.length) {
    const achados = await db
      .selectFrom("ingrediente")
      .select(["id", "nome", "ativo", "unidade_base", "custo_ref_centavos as custoCentavos", "custo_ref_quantidade as custoQuantidade"])
      .where("id", "in", todosOsIngredientes)
      .execute();
    if (achados.length !== new Set(todosOsIngredientes).size) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado.");
    for (const g of achados) {
      unidades.set(g.id, g.unidade_base);
      if (novos.includes(g.id)) ingredientes.set(g.id, { id: g.id, nome: g.nome, ativo: g.ativo, custoCentavos: g.custoCentavos, custoQuantidade: g.custoQuantidade });
    }
  }

  const atual = fichas.get(fichaId)!;
  const gravada = linha.versaoAtualId ? (versoes.get(linha.versaoAtualId) ?? null) : null;
  const decimalLimpo = (v: string | null | undefined) => (v === null || v === undefined ? null : limpo(v));
  const editada: VersaoDaFicha = {
    id: 0,
    numero: (gravada?.numero ?? 0) + 1,
    rende: decimalLimpo(r.rende),
    porcaoQuantidade: decimalLimpo(r.porcaoQuantidade),
    porcaoUnidade: r.porcaoUnidade ?? null,
    tempoMin: r.tempoMin ?? null,
    validadeDias: r.validadeDias ?? null,
    etapas: (r.etapas ?? []).map((e) => ({ texto: e.texto, minutos: e.minutos ?? null })),
    equipamentos: r.equipamentos ?? [],
    observacoes: r.observacoes ?? null,
    motivo: r.motivo ?? null,
    criadaPor: quem.nome,
    criadaEm: new Date().toISOString(),
    itens: r.itens.map((i, k) => ({
      ordem: k + 1,
      ingredienteId: i.ingredienteId ?? null,
      preparoId: i.preparoId ?? null,
      nome: i.ingredienteId ? ingredientes.get(i.ingredienteId)!.nome : fichas.get(i.preparoId!)!.nome,
      unidade: i.ingredienteId ? unidades.get(i.ingredienteId)! : (fichas.get(i.preparoId!)!.unidadeRendimento ?? "un"),
      quantidade: decimalLimpo(i.quantidade),
      opcional: i.opcional ?? false,
      medidaCaseira: i.medidaCaseira ?? null,
      observacao: i.observacao ?? null,
    })),
    pendencias: r.pendencias ?? [],
  };
  const nomeEditado = linha.tipo === "preparo" && d.nome !== undefined ? d.nome : atual.nome;
  const comRascunho = new Map(fichas);
  comRascunho.set(fichaId, { ...atual, nome: nomeEditado, versao: editada });
  const depois = analisarFichas(comRascunho, ingredientes, [fichaId, ...preparosDoRascunho]);
  const antes = analisarFichas(fichas, ingredientes, [fichaId]).get(fichaId)!;
  const a = depois.get(fichaId)!;
  const { precos } = await precosDosAlvos(db, [linha]);
  const preco = precos.get(fichaId);
  const base: Omit<PreviaDaFicha, "limiteCustoPb" | "custo"> = {
    fichaId,
    versaoAtual: gravada?.numero ?? null,
    diferenca: diferencaDaFicha(gravada, editada, {
      rendeEm: linha.tipo === "preparo" ? linha.unidadeRendimento : null,
      ...(linha.tipo === "preparo" ? { nome: { antes: atual.nome, depois: nomeEditado } } : {}),
    }),
    completa: a.completa,
    pendencias: a.pendencias,
    precoLojaCentavos: preco?.loja ?? null,
    precoDeliveryCentavos: preco?.delivery ?? null,
  };
  return respostaDaPrevia(
    base,
    verCusto,
    () => ({
      antes: gravada ? custoDaPrevia(antes, gravada, linha, preco) : null,
      depois: custoDaPrevia(a, editada, linha, preco),
      custoDosItens: editada.itens.map((i) => custoDoItem(i, ingredientes, depois)),
      semCusto: a.semCusto,
    }),
    async () => (await db.selectFrom("ficha_config").select("limite_custo_pb").where("id", "=", 1).executeTakeFirstOrThrow()).limite_custo_pb,
  );
}

// ---------------------------------------------------------------- gravar

export async function travarFichas(trx: Banco): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('fichas:gravar'))`.execute(trx);
}

/**
 * Cria uma ficha (sem id; `tipo` e o alvo) ou grava uma versão nova (com id e `receita`).
 * `{ id, ativo }` sem receita só liga ou desliga a ficha. A receita vem inteira: itens na ordem,
 * pendências anotadas, etapas. Regras: um item é ingrediente OU preparo, sem repetir; preparo de
 * outra ficha ativa e do tipo preparo; nenhum preparo pode acabar usando a si mesmo; produto
 * ativo e que não seja combo; uma ficha ativa por produto, tamanho ou adicional.
 */
export async function salvarFicha(db: Banco, ator: Ator | null, dados: unknown): Promise<FichaCompleta> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "ficha" });
  const d = validar(esquemaFicha, dados);
  try {
    const fichaId = await db.transaction().execute(async (trx) => {
      await travarFichas(trx);
      return gravarFichaNaTransacao(trx, quem, d);
    });
    return await verFicha(db, quem, fichaId);
  } catch (e) {
    traduzirErroDaFicha(e);
  }
}

export type DadosDaFicha = z.output<typeof esquemaFicha>;
/** Valida os dados de uma ficha (para a importação montar e conferir antes de gravar). */
export const validarDadosDaFicha = (dados: unknown): DadosDaFicha => validar(esquemaFicha, dados);

/**
 * O miolo da gravação, dentro de uma transação que JÁ pegou `travarFichas` (a importação grava
 * várias fichas numa transação só). Devolve o id da ficha.
 */
export async function gravarFichaNaTransacao(trx: Banco, quem: Ator, d: DadosDaFicha): Promise<number> {
  if (!d.id && !d.tipo) throw new ErroDeRegra("dados_invalidos", "Escolha o tipo da ficha.");
  if (!d.id && !d.receita) throw new ErroDeRegra("dados_invalidos", "Mande a receita da ficha.");
  if (d.receita) conferirReceita(d.receita);
  {
    {
      let atual: LinhaDaFicha | undefined;
      if (d.id) {
        [atual] = await linhasDasFichas(trx, [d.id]);
        if (!atual) throw new ErroDeRegra("nao_encontrado", "Ficha não encontrada.");
        if (d.tipo && d.tipo !== atual.tipo) throw new ErroDeRegra("dados_invalidos", "O tipo da ficha não muda.");
        if (d.produtoId !== undefined || d.tamanhoId !== undefined || d.adicionalId !== undefined)
          throw new ErroDeRegra("dados_invalidos", "A ficha não troca de produto; desative e crie outra.");
        if (d.unidadeRendimento !== undefined && d.unidadeRendimento !== atual.unidadeRendimento)
          throw new ErroDeRegra("dados_invalidos", "A unidade do rendimento do preparo não muda; desative e crie outro.");
        if (d.nome !== undefined && atual.tipo !== "preparo") throw new ErroDeRegra("dados_invalidos", "Só o preparo tem nome próprio.");
      }
      const tipo = atual?.tipo ?? d.tipo!;

      // Alvo de uma ficha nova.
      if (!atual) await conferirAlvo(trx, tipo, d);

      let id: number;
      if (atual) {
        id = atual.id;
        const mudancas = {
          ...(d.nome === undefined ? {} : { nome: d.nome }),
          ...(d.ativo === undefined ? {} : { ativo: d.ativo }),
        };
        if (d.ativo === false && atual.ativo) await conferirDesativar(trx, atual);
        // Religar confere o alvo de novo (pode ter virado combo ou saído do cardápio).
        if (d.ativo === true && !atual.ativo) await conferirAlvoAtivo(trx, atual);
        if (Object.keys(mudancas).length)
          await trx
            .updateTable("ficha")
            .set({ ...mudancas, atualizado_em: sql`now()` })
            .where("id", "=", id)
            .execute();
      } else {
        id = (
          await trx
            .insertInto("ficha")
            .values({
              tipo,
              produto_id: tipo === "produto" ? d.produtoId! : null,
              tamanho_id: tipo === "tamanho" ? d.tamanhoId! : null,
              adicional_id: tipo === "adicional" ? d.adicionalId! : null,
              nome: tipo === "preparo" ? d.nome! : null,
              unidade_rendimento: tipo === "preparo" ? d.unidadeRendimento! : null,
            })
            .returning("id")
            .executeTakeFirstOrThrow()
        ).id;
      }

      let numero: number | null = null;
      if (d.receita) {
        const ultima = await trx
          .selectFrom("ficha_versao")
          .select((e) => e.fn.max("numero").as("n"))
          .where("ficha_id", "=", id)
          .executeTakeFirst();
        const ultimoNumero = ultima?.n ?? 0;
        if (ultimoNumero > 0 && d.versaoBase !== ultimoNumero)
          throw new ErroDeRegra("conflito", `Esta ficha mudou enquanto você editava (agora está na versão ${ultimoNumero}). Abra de novo e refaça a mudança.`);
        await conferirItens(trx, id, d.receita.itens);
        numero = ultimoNumero + 1;
        const r = d.receita;
        const versaoId = (
          await trx
            .insertInto("ficha_versao")
            .values({
              ficha_id: id,
              numero,
              rende: r.rende,
              porcao_quantidade: r.porcaoQuantidade ?? null,
              porcao_unidade: r.porcaoUnidade ?? null,
              tempo_min: r.tempoMin ?? null,
              validade_dias: r.validadeDias ?? null,
              etapas: JSON.stringify((r.etapas ?? []).map((e) => ({ texto: e.texto, minutos: e.minutos ?? null }))),
              equipamentos: r.equipamentos ?? [],
              observacoes: r.observacoes ?? null,
              motivo: r.motivo ?? null,
              criada_por: quem.usuarioId,
            })
            .returning("id")
            .executeTakeFirstOrThrow()
        ).id;
        if (r.itens.length)
          await trx
            .insertInto("ficha_item")
            .values(
              r.itens.map((i, k) => ({
                versao_id: versaoId,
                ordem: k + 1,
                ingrediente_id: i.ingredienteId ?? null,
                preparo_id: i.preparoId ?? null,
                quantidade: i.quantidade,
                opcional: i.opcional ?? false,
                medida_caseira: i.medidaCaseira ?? null,
                observacao: i.observacao ?? null,
              })),
            )
            .execute();
        if (r.pendencias?.length)
          await trx
            .insertInto("ficha_pendencia")
            .values(r.pendencias.map((texto) => ({ versao_id: versaoId, texto })))
            .execute();
        await trx
          .updateTable("ficha")
          .set({ versao_atual_id: versaoId, atualizado_em: sql`now()` })
          .where("id", "=", id)
          .execute();

        // Receita circular e profundidade: confere esta ficha e TODAS as que a usam (de qualquer
        // altura), com tudo já gravado, dentro da trava.
        const acima = await sql<{ id: number }>`
          WITH RECURSIVE sobe(id) AS (
            SELECT ${id}::int
            UNION
            SELECT f.id FROM sobe s
              JOIN ficha_item i ON i.preparo_id = s.id
              JOIN ficha f ON f.versao_atual_id = i.versao_id AND f.ativo
          ) SELECT id FROM sobe LIMIT 500`.execute(trx);
        const ids = acima.rows.map((r) => r.id);
        const { fichas, ingredientes } = await carregarParaConta(trx, ids);
        const analise = analisarFichas(fichas, ingredientes, ids);
        for (const fid of ids) {
          const ruim = analise.get(fid)!.pendencias.find((p) => p.tipo === "receita_circular" || p.tipo === "profunda_demais");
          if (ruim)
            throw new ErroDeRegra(
              "dados_invalidos",
              fid === id ? ruim.texto : `Assim a ficha "${fichas.get(fid)?.nome ?? "?"}" fica com problema: ${ruim.texto}`,
            );
        }
      }

      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "cadastros.gerenciar",
        resultado: "permitido",
        alvoTipo: "ficha",
        alvoId: id,
        detalhes: {
          operacao: !atual ? "criar" : d.receita ? "nova_versao" : "alterar",
          tipo,
          versao: numero,
          motivo: d.receita?.motivo ?? null,
          ...(d.ativo === undefined ? {} : { ativo: d.ativo }),
          ...(d.nome === undefined ? {} : { nome: d.nome }),
        },
        ip: quem.ip,
      });
      return id;
    }
  }
}

/** O que a receita precisa ter antes de qualquer conta (a gravação e a prévia conferem igual). */
function conferirReceita(r: NonNullable<DadosDaFicha["receita"]>): void {
  if ((r.porcaoQuantidade == null) !== (r.porcaoUnidade == null)) throw new ErroDeRegra("dados_invalidos", "A porção precisa da quantidade e da unidade.");
  const chaves = new Set<string>();
  for (const i of r.itens) {
    if ((i.ingredienteId === undefined) === (i.preparoId === undefined)) throw new ErroDeRegra("dados_invalidos", "Cada item é um ingrediente ou um preparo.");
    const k = i.ingredienteId ? `i${i.ingredienteId}` : `p${i.preparoId}`;
    if (chaves.has(k)) throw new ErroDeRegra("dados_invalidos", "O mesmo ingrediente ou preparo veio duas vezes. Some as quantidades numa linha.");
    chaves.add(k);
  }
  if (new Set(r.pendencias ?? []).size !== (r.pendencias ?? []).length) throw new ErroDeRegra("dados_invalidos", "Pendência repetida.");
}

export function traduzirErroDaFicha(e: unknown): never {
  {
    if (e instanceof ErroDeRegra) throw e;
    const { code, constraint } = e as { code?: string; constraint?: string };
    if (code === "23505")
      throw new ErroDeRegra(
        "conflito",
        constraint === "ficha_preparo_nome"
          ? "Já existe um preparo ativo com esse nome."
          : constraint === "ficha_versao_numero"
            ? "Esta ficha mudou enquanto você editava. Abra de novo e refaça a mudança."
            : "Este item já tem uma ficha ativa.",
      );
    if (code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum campo está fora do permitido. Confira os campos.");
    if (code === "23503") throw new ErroDeRegra("nao_encontrado", "Algum item escolhido não existe mais.");
    throw e;
  }
}

async function conferirAlvo(trx: Banco, tipo: TipoDeFicha, d: z.output<typeof esquemaFicha>): Promise<void> {
  const so = (campo: "produtoId" | "tamanhoId" | "adicionalId" | "preparo") => {
    const presentes = {
      produtoId: d.produtoId !== undefined,
      tamanhoId: d.tamanhoId !== undefined,
      adicionalId: d.adicionalId !== undefined,
      preparo: d.nome !== undefined || d.unidadeRendimento !== undefined,
    };
    for (const [k, v] of Object.entries(presentes))
      if (k !== campo && v) throw new ErroDeRegra("dados_invalidos", "Mande só o que a ficha descreve (produto, tamanho, adicional ou preparo).");
  };
  if (tipo === "produto") {
    so("produtoId");
    if (!d.produtoId) throw new ErroDeRegra("dados_invalidos", "Escolha o produto.");
    const p = await trx.selectFrom("produto").select(["id", "combo"]).where("id", "=", d.produtoId).where("ativo", "=", true).forShare().executeTakeFirst();
    if (!p) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado ou desativado.");
    if (p.combo) throw new ErroDeRegra("dados_invalidos", "Combo não tem ficha própria: cada opção usa a ficha do seu produto.");
  } else if (tipo === "tamanho") {
    so("tamanhoId");
    if (!d.tamanhoId) throw new ErroDeRegra("dados_invalidos", "Escolha o tamanho.");
    const t = await trx
      .selectFrom("produto_tamanho as t")
      .innerJoin("produto as p", "p.id", "t.produto_id")
      .select("t.id")
      .where("t.id", "=", d.tamanhoId)
      .where("t.ativo", "=", true)
      .where("p.ativo", "=", true)
      .forShare()
      .executeTakeFirst();
    if (!t) throw new ErroDeRegra("nao_encontrado", "Tamanho não encontrado ou desativado.");
  } else if (tipo === "adicional") {
    so("adicionalId");
    if (!d.adicionalId) throw new ErroDeRegra("dados_invalidos", "Escolha o adicional.");
    const a = await trx.selectFrom("adicional").select("id").where("id", "=", d.adicionalId).where("ativo", "=", true).forShare().executeTakeFirst();
    if (!a) throw new ErroDeRegra("nao_encontrado", "Adicional não encontrado ou desativado.");
  } else {
    so("preparo");
    if (!d.nome || !d.unidadeRendimento) throw new ErroDeRegra("dados_invalidos", "O preparo precisa de nome e da unidade em que rende (g, ml ou un).");
  }
}

/** Ao religar: o alvo ainda existe, está no cardápio e (produto) não virou combo. */
async function conferirAlvoAtivo(trx: Banco, f: LinhaDaFicha): Promise<void> {
  if (f.tipo === "preparo") return;
  const { fora } = await precosDosAlvos(trx, [f]);
  if (fora.has(f.id)) throw new ErroDeRegra("conflito", "O item desta ficha saiu do cardápio; reative-o antes.");
  if (f.tipo === "produto") {
    const p = await trx.selectFrom("produto").select("combo").where("id", "=", f.produtoId!).forShare().executeTakeFirstOrThrow();
    if (p.combo) throw new ErroDeRegra("dados_invalidos", "Este produto virou combo: combo não tem ficha própria.");
  }
}

async function conferirItens(trx: Banco, fichaId: number, itens: z.output<typeof esquemaItem>[]): Promise<void> {
  const ings = itens.flatMap((i) => (i.ingredienteId ? [i.ingredienteId] : []));
  const preps = itens.flatMap((i) => (i.preparoId ? [i.preparoId] : []));
  if (preps.includes(fichaId)) throw new ErroDeRegra("dados_invalidos", "O preparo não pode usar a si mesmo.");
  if (ings.length) {
    const ok = await trx.selectFrom("ingrediente").select("id").where("id", "in", ings).where("ativo", "=", true).forShare().execute();
    if (ok.length !== ings.length) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado ou desativado.");
  }
  if (preps.length) {
    const ok = await trx.selectFrom("ficha").select("id").where("id", "in", preps).where("ativo", "=", true).where("tipo", "=", "preparo").execute();
    if (ok.length !== preps.length) throw new ErroDeRegra("nao_encontrado", "Preparo não encontrado ou desativado.");
  }
}

/** Preparo em uso na versão atual de uma ficha ativa não pode ser desativado. */
async function conferirDesativar(trx: Banco, f: LinhaDaFicha): Promise<void> {
  if (f.tipo !== "preparo") return;
  const uso = await trx
    .selectFrom("ficha_item as i")
    .innerJoin("ficha as x", "x.versao_atual_id", "i.versao_id")
    .select("x.id")
    .where("i.preparo_id", "=", f.id)
    .where("x.ativo", "=", true)
    .execute();
  if (uso.length) {
    const nomes = await nomesDosAlvos(trx, await linhasDasFichas(trx, [...new Set(uso.map((u) => u.id))]));
    throw new ErroDeRegra("conflito", `Este preparo está em uso: ${[...nomes.values()].slice(0, 5).join(", ")}. Tire-o dessas fichas antes.`);
  }
}

// ---------------------------------------------------------------- custo de referência e limite

/** Grava (ou apaga, com custo nulo) o custo de referência de um ingrediente. Pede `custos.ver` também. */
export async function salvarCustoDeReferencia(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
): Promise<{ ingredienteId: number; custoCentavos: number | null; custoQuantidade: string | null }> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "ingrediente_custo" });
  await exigir(db, quem, "custos.ver", { tipo: "ingrediente_custo" });
  const d = validar(esquemaCusto, dados);
  if (d.custoCentavos !== null && d.quantidade === undefined)
    throw new ErroDeRegra("dados_invalidos", "Informe a quantidade a que o custo se refere (ex.: 1000 g).");
  return db.transaction().execute(async (trx) => {
    const antes = await trx
      .selectFrom("ingrediente")
      .select(["id", "ativo", "custo_ref_centavos", "custo_ref_quantidade"])
      .where("id", "=", d.ingredienteId)
      .forUpdate()
      .executeTakeFirst();
    if (!antes) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado.");
    const valores =
      d.custoCentavos === null
        ? { custo_ref_centavos: null, custo_ref_quantidade: null, custo_ref_em: null }
        : { custo_ref_centavos: d.custoCentavos, custo_ref_quantidade: d.quantidade!, custo_ref_em: sql<Date>`now()` };
    await trx.updateTable("ingrediente").set(valores).where("id", "=", d.ingredienteId).execute();
    const depois = {
      ingredienteId: d.ingredienteId,
      custoCentavos: d.custoCentavos,
      custoQuantidade: d.custoCentavos === null ? null : limpo(d.quantidade!),
    };
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "cadastros.gerenciar",
      resultado: "permitido",
      alvoTipo: "ingrediente_custo",
      alvoId: d.ingredienteId,
      detalhes: {
        antes: { custoCentavos: antes.custo_ref_centavos, custoQuantidade: antes.custo_ref_quantidade === null ? null : limpo(antes.custo_ref_quantidade) },
        depois,
      },
      ip: quem.ip,
    });
    return depois;
  });
}

/** Limite de alerta do custo sobre o preço (pontos-base, 100 a 10000). */
export async function salvarLimiteDeCusto(db: Banco, ator: Ator | null, dados: unknown): Promise<{ limiteCustoPb: number }> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "ficha_config" });
  const d = validar(z.object({ limiteCustoPb: inteiro("Limite do custo (em centésimos de %)", 100, 10_000) }, { error: "Limite em formato inválido." }), dados);
  return db.transaction().execute(async (trx) => {
    const antes = await trx.selectFrom("ficha_config").select("limite_custo_pb").where("id", "=", 1).forUpdate().executeTakeFirstOrThrow();
    await trx
      .updateTable("ficha_config")
      .set({ limite_custo_pb: d.limiteCustoPb, atualizado_em: sql`now()`, atualizado_por: quem.usuarioId })
      .where("id", "=", 1)
      .execute();
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "cadastros.gerenciar",
      resultado: "permitido",
      alvoTipo: "ficha_config",
      alvoId: 1,
      detalhes: { antes: antes.limite_custo_pb, depois: d.limiteCustoPb },
      ip: quem.ip,
    });
    return { limiteCustoPb: d.limiteCustoPb };
  });
}

/**
 * O que UMA unidade do rendimento tira do estoque (ingredientes e preparos, sem abrir os
 * preparos: RC-01), em fração exata, com a versão usada (para a E11 gravar no pedido e só
 * arredondar depois de multiplicar pela quantidade vendida). Recusa ficha desligada, alvo fora do
 * cardápio e ficha com pendência. Quem chama já conferiu a permissão.
 */
export async function consumoDaFicha(db: Banco, fichaId: number): Promise<ConsumoDaFicha> {
  const r = (await consumosDasFichas(db, [fichaId])).get(fichaId)!;
  if (r instanceof ErroDeRegra) throw r;
  return r;
}

export type ConsumoDaFicha = { fichaId: number; versaoId: number; consumo: AnaliseDaFicha["consumoDireto"] };

/**
 * `consumoDaFicha` de várias fichas, lendo o banco uma vez só (o envio à cozinha). A ficha recusada vem com o erro dela (o mesmo
 * de `consumoDaFicha`) e não derruba as outras: quem chama decide.
 */
export async function consumosDasFichas(db: Banco, ids: readonly number[]): Promise<Map<number, ConsumoDaFicha | ErroDeRegra>> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return new Map();
  const { fichas, ingredientes, linhas } = await carregarParaConta(db, unicos);
  const doCardapio = unicos.flatMap((id) => linhas.get(id) ?? []).filter((l) => l.ativo && l.tipo !== "preparo");
  const { fora } = await precosDosAlvos(db, doCardapio);
  const analises = analisarFichas(fichas, ingredientes, unicos);
  const conferir = (fichaId: number): ConsumoDaFicha | ErroDeRegra => {
    const l = linhas.get(fichaId);
    if (!l) return new ErroDeRegra("nao_encontrado", "Ficha não encontrada.");
    if (!l.ativo) return new ErroDeRegra("conflito", "A ficha está desligada.");
    if (fora.has(l.id)) return new ErroDeRegra("conflito", "O item desta ficha saiu do cardápio.");
    const a = analises.get(fichaId)!;
    if (!a.completa || !l.versaoAtualId) return new ErroDeRegra("conflito", `A ficha tem pendências: ${a.pendencias.map((p) => p.texto).join(" ")}`);
    return { fichaId, versaoId: l.versaoAtualId, consumo: a.consumoDireto };
  };
  return new Map(unicos.map((id) => [id, conferir(id)]));
}

/**
 * Consumo direto de várias fichas de uma vez (disponibilidade, E12): o mesmo de `consumoDaFicha`,
 * sem as recusas. Nulo: ficha desligada, sem versão ou com pendência (não limita a venda, como não
 * baixa: decisão 0031 item 6). Quem chama já conferiu a permissão.
 */
export async function consumosDiretosDasFichas(db: Banco, ids: number[]): Promise<Map<number, AnaliseDaFicha["consumoDireto"] | null>> {
  const saida = new Map<number, AnaliseDaFicha["consumoDireto"] | null>();
  const unicos = [...new Set(ids)];
  if (!unicos.length) return saida;
  const { fichas, ingredientes, linhas } = await carregarParaConta(db, unicos);
  const analises = analisarFichas(fichas, ingredientes, unicos);
  for (const id of unicos) {
    const l = linhas.get(id);
    const a = analises.get(id);
    saida.set(id, l && l.ativo && l.versaoAtualId && a?.completa ? a.consumoDireto : null);
  }
  return saida;
}

/** Uma ficha ativa (de produto ou de tamanho) com o custo de uma porção, como a tela de fichas calcula. */
export type CustoDaFichaAtiva = {
  fichaId: number;
  tipo: "produto" | "tamanho";
  /** O produto da ficha (no tamanho, o produto do tamanho). */
  produtoId: number;
  tamanhoId: number | null;
  completa: boolean;
  custoCentavos: number | null;
  custoParcial: boolean;
};

/**
 * As fichas ATIVAS dos produtos pedidos e dos tamanhos deles, com o custo de uma porção (a mesma conta de
 * `painelDeFichas`: `analisarFichas`). Para a lista de Produtos (decisão 0042, parte 4). Uso interno: quem
 * chama já conferiu a permissão e só repassa o custo a quem tem `custos.ver`.
 */
export async function fichasAtivasDosProdutos(db: Banco, produtoIds: number[]): Promise<CustoDaFichaAtiva[]> {
  const ids = [...new Set(produtoIds.filter((i) => Number.isSafeInteger(i) && i > 0 && i <= MAIOR_ID))];
  if (!ids.length) return [];
  const linhas = await sql<{ id: number; tipo: "produto" | "tamanho"; produto_id: number; tamanho_id: number | null }>`
    SELECT f.id, f.tipo, coalesce(f.produto_id, t.produto_id) AS produto_id, f.tamanho_id
    FROM ficha f LEFT JOIN produto_tamanho t ON t.id = f.tamanho_id
    WHERE f.ativo AND ((f.tipo = 'produto' AND f.produto_id = ANY(${ids}::int[]))
      OR (f.tipo = 'tamanho' AND t.ativo AND t.produto_id = ANY(${ids}::int[])))
    ORDER BY f.id`.execute(db);
  if (!linhas.rows.length) return [];
  const fichaIds = linhas.rows.map((l) => l.id);
  const { fichas, ingredientes } = await carregarParaConta(db, fichaIds);
  const analise = analisarFichas(fichas, ingredientes, fichaIds);
  return linhas.rows.map((l) => {
    const a = analise.get(l.id);
    return {
      fichaId: l.id,
      tipo: l.tipo,
      produtoId: l.produto_id,
      tamanhoId: l.tamanho_id,
      completa: a?.completa ?? false,
      custoCentavos: a?.custoCentavos ?? null,
      custoParcial: a?.custoParcial ?? false,
    };
  });
}

/**
 * Alergênicos de um item do cardápio (para o cardápio, o site e o delivery). Com tamanho: a ficha
 * ativa do tamanho, se houver; senão, a do produto (decisão 0025). Sem ficha ativa: em conferência
 * (nunca "não contém"). Quem chama já conferiu a permissão.
 * ATENÇÃO: a resposta tem ids e nomes internos (ingredientes a conferir, pendências). Rota pública
 * (site, delivery, QR da mesa) precisa de uma versão filtrada: só a situação e os nomes dos
 * alergênicos, sem ids, sem nomes de ingredientes e sem pendências (skill pagina-publica).
 */
export async function alergenicosDoProduto(db: Banco, produtoId: number, tamanhoId?: number | null): Promise<AlergenicosDaFicha> {
  const produto = await db.selectFrom("produto").select("id").where("id", "=", produtoId).executeTakeFirst();
  if (!produto) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado.");
  let fichaId: number | undefined;
  if (tamanhoId != null) {
    const t = await db.selectFrom("produto_tamanho").select("id").where("id", "=", tamanhoId).where("produto_id", "=", produtoId).executeTakeFirst();
    if (!t) throw new ErroDeRegra("nao_encontrado", "Tamanho não encontrado neste produto.");
    fichaId = (
      await db.selectFrom("ficha").select("id").where("tipo", "=", "tamanho").where("tamanho_id", "=", tamanhoId).where("ativo", "=", true).executeTakeFirst()
    )?.id;
  }
  fichaId ??= (await db.selectFrom("ficha").select("id").where("tipo", "=", "produto").where("produto_id", "=", produtoId).where("ativo", "=", true).executeTakeFirst())?.id;
  if (fichaId === undefined) return alergenicosSemFicha("Este item ainda não tem ficha técnica.");
  const { fichas, ingredientes } = await carregarParaConta(db, [fichaId]);
  return (await alergenicosDe(db, fichas, ingredientes, [fichaId])).get(fichaId)!;
}

/** O que o site pode mostrar de um produto, tirado da ficha (E25.2): sem id, sem quantidade, sem pendência. */
export type PublicoDaFicha = {
  /** "conferido" só quando todos os ingredientes foram conferidos; senão "em_conferencia". */
  situacao: AlergenicosDaFicha["situacao"];
  contem: string[];
  tracos: string[];
  /** "Contém se pedir X": nome do alergênico e o que é preciso pedir. */
  opcionais: { nome: string; itens: string[] }[];
  /** Códigos (para regras como "sem glúten"); não vão para o site. */
  codigos: { contem: string[]; tracos: string[]; opcionais: string[] };
  /** Só os nomes dos itens da ficha que não são opcionais, na ordem da ficha. Nunca a quantidade. */
  ingredientes: string[];
};

/**
 * Alergênicos e nomes dos ingredientes de vários produtos de uma vez, pela ficha ativa do produto
 * (a do tamanho fica de fora: o site mostra o produto). Produto sem ficha ativa: em conferência e
 * sem ingredientes. Quem chama já conferiu a permissão (o worker, que não tem ator).
 */
export async function publicoDasFichasDosProdutos(db: Banco, produtoIds: number[]): Promise<Map<number, PublicoDaFicha>> {
  const saida = new Map<number, PublicoDaFicha>();
  if (!produtoIds.length) return saida;
  const linhas = await db
    .selectFrom("ficha")
    .select(["id", "produto_id as produtoId"])
    .where("tipo", "=", "produto")
    .where("ativo", "=", true)
    .where("produto_id", "in", produtoIds)
    .execute();
  const porFicha = new Map(linhas.map((l) => [l.id, l.produtoId!]));
  const { fichas, ingredientes } = await carregarParaConta(db, [...porFicha.keys()]);
  const alerg = await alergenicosDe(db, fichas, ingredientes, [...porFicha.keys()]);
  for (const [fichaId, produtoId] of porFicha) {
    const a = alerg.get(fichaId)!;
    const itens = fichas.get(fichaId)?.versao?.itens ?? [];
    saida.set(produtoId, {
      situacao: a.situacao,
      contem: a.contem.map((x) => x.nome),
      tracos: a.tracos.map((x) => x.nome),
      opcionais: a.opcionais.map((x) => ({ nome: x.nome, itens: x.itens })),
      codigos: { contem: a.contem.map((x) => x.codigo), tracos: a.tracos.map((x) => x.codigo), opcionais: a.opcionais.map((x) => x.codigo) },
      ingredientes: [...itens].sort((x, y) => x.ordem - y.ordem).filter((i) => !i.opcional).map((i) => i.nome),
    });
  }
  for (const id of produtoIds)
    if (!saida.has(id)) saida.set(id, { situacao: "em_conferencia", contem: [], tracos: [], opcionais: [], codigos: { contem: [], tracos: [], opcionais: [] }, ingredientes: [] });
  return saida;
}

/** Uma ficha ativa com receita, para escolher na calculadora de escala de receita (E32, decisão 0083). Sem custo. */
export type FichaParaCalculadora = { id: number; tipo: TipoDeFicha; nome: string; unidadeRendimento: UnidadeDaFicha | null; rende: string | null };

/**
 * USO INTERNO DO SERVIDOR (não confere permissão; quem chama já conferiu a calculadora): as fichas ATIVAS com versão atual,
 * com o nome do que descrevem e quanto a versão atual rende. Sem custo, sem item.
 */
export async function fichasParaCalculadora(db: Banco): Promise<FichaParaCalculadora[]> {
  const linhas = (await linhasDasFichas(db)).filter((l) => l.ativo && l.versaoAtualId !== null);
  const nomes = await nomesDosAlvos(db, linhas);
  const ids = linhas.map((l) => l.versaoAtualId!);
  const rendes = ids.length ? await db.selectFrom("ficha_versao").select(["id", "rende"]).where("id", "in", ids).execute() : [];
  const rendePorVersao = new Map(rendes.map((r) => [r.id, r.rende === null ? null : Fracao.decimal(r.rende).texto(4)]));
  return linhas
    .map((l) => ({ id: l.id, tipo: l.tipo, nome: nomes.get(l.id) ?? "?", unidadeRendimento: l.unidadeRendimento, rende: rendePorVersao.get(l.versaoAtualId!) ?? null }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.id - b.id);
}
