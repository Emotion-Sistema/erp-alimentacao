/**
 * Lista de Produtos da gestão e ações em massa (decisão 0042, parte 4: a lista padrão).
 *
 * - `listaDeProdutosDaGestao` (`cadastros.ver`): os produtos com a categoria, o menor preço, a situação de
 *   venda AGORA em cada canal (RC-09: `calcularDisponibilidade`, a mesma conta do cardápio e da produção) e a
 *   ficha técnica. Custo e margem SÓ para quem tem `custos.ver` (para os outros o campo nem vai).
 * - `acaoEmMassaNosProdutos` (`cadastros.gerenciar`): tirar de venda, pôr à venda e mudar de categoria. Usa a
 *   mesma gravação do produto (`gravarProdutoNaTransacao`, com as mesmas conferências), todos numa transação só
 *   (ou vai tudo ou nada), um registro de auditoria por produto com antes e depois e o número do lote.
 * - `desfazerAcaoEmMassa` (`cadastros.gerenciar`): só a ÚLTIMA ação em massa da própria pessoa, por até 10
 *   minutos, uma vez. Volta cada produto ao valor de antes (e ao lugar na categoria) com uma gravação nova,
 *   também auditada. Nada é apagado. Se algum produto mudou depois da ação (valor diferente ou qualquer gravação dele na auditoria depois do lote), nada é desfeito (conflito).
 *
 * "Vende" é o produto ativo (o mesmo "Desativar" de antes): desligar tira do cardápio de todos os canais.
 * Ligar NÃO passa por cima do estoque: a situação continua vindo do estoque, da cozinha e do horário.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { calcularDisponibilidade } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { fichasAtivasDosProdutos } from "./fichas";
import { custoSobrePreco } from "./fichas-comum";
import {
  LIMITE_EM_MASSA,
  menorPreco,
  MINUTOS_PARA_DESFAZER_EM_MASSA,
  tamanhoMaisBarato,
  type AcaoEmMassa,
  type LinhaDaListaDeProdutos,
  type ListaDeProdutosDaGestao,
  type ResultadoDoDesfazer,
  type ResultadoEmMassa,
  type VendaNoCanal,
} from "./lista-de-produtos-comum";
import { pode } from "./permissoes";
import { gravarProdutoNaTransacao, listarProdutos, traduzirErroDoProduto, validarDadosDoProduto, type Produto } from "./produtos";
import { exigir, type Ator } from "./sessao";

export * from "./lista-de-produtos-comum";

const MAIOR_ID = 2_147_483_647;

// ---------------------------------------------------------------- lista

export async function listaDeProdutosDaGestao(db: Banco, ator: Ator | null): Promise<ListaDeProdutosDaGestao> {
  const quem = await exigir(db, ator, "cadastros.ver", { tipo: "produto" });
  const verCusto = pode(quem.cargoAtivo, "custos.ver");
  const produtos = await listarProdutos(db, quem);
  const ids = produtos.map((p) => p.id);
  const [categorias, fichas, config] = await Promise.all([
    db.selectFrom("categoria").select(["id", "nome", "ativo"]).execute(),
    fichasAtivasDosProdutos(db, ids),
    verCusto ? db.selectFrom("ficha_config").select("limite_custo_pb").where("id", "=", 1).executeTakeFirstOrThrow() : null,
  ]);
  const categoria = new Map(categorias.map((c) => [c.id, c]));
  // Situação de venda agora (RC-09), só dos ligados com a categoria ativa; os outros já sabemos por quê.
  const ligados = produtos.filter((p) => p.ativo && categoria.get(p.categoriaId)?.ativo).map((p) => p.id);
  const [loja, delivery] = quem.unidadeId
    ? await Promise.all([
        calcularDisponibilidade(db, { unidadeId: quem.unidadeId, canal: "loja", produtoIds: ligados }),
        calcularDisponibilidade(db, { unidadeId: quem.unidadeId, canal: "delivery", produtoIds: ligados }),
      ])
    : [null, null];
  const fichaDoProduto = new Map(fichas.filter((f) => f.tipo === "produto").map((f) => [f.produtoId, f]));
  const fichaDoTamanho = new Map(fichas.filter((f) => f.tipo === "tamanho").map((f) => [f.tamanhoId!, f]));

  const vendaNo = (p: Produto, mapa: typeof loja): VendaNoCanal => {
    if (!p.ativo) return { situacao: "desligado", voltaEm: null };
    if (!categoria.get(p.categoriaId)?.ativo) return { situacao: "categoria_desligada", voltaEm: null };
    const d = mapa!.get(p.id);
    return { situacao: d?.situacao ?? "disponivel", voltaEm: d?.horario?.abreAs ?? null };
  };

  const linhas: LinhaDaListaDeProdutos[] = produtos.map((p) => {
    const c = categoria.get(p.categoriaId);
    const precoLoja = menorPreco(p, "loja");
    const precoDelivery = menorPreco(p, "delivery");
    const propria = fichaDoProduto.get(p.id);
    const tamanhosComFicha = p.tamanhos.filter((t) => fichaDoTamanho.has(t.id)).length;
    // A mesma regra da tela de fichas ("Sem ficha técnica"): a do produto, ou uma em cada tamanho ativo.
    const tem = p.combo ? null : !!propria || (p.tamanhos.length > 0 && tamanhosComFicha === p.tamanhos.length);
    // A ficha que dá o custo da linha: a do tamanho mais barato (senão a do produto), como a venda baixa.
    const tamanho = tamanhoMaisBarato(p);
    const daConta = (tamanho !== null ? fichaDoTamanho.get(tamanho) : undefined) ?? propria;
    const linha: LinhaDaListaDeProdutos = {
      produto: p,
      categoria: { nome: c?.nome ?? "", ativa: !!c?.ativo },
      preco: { loja: precoLoja.centavos, delivery: precoDelivery.centavos, aPartirNaLoja: precoLoja.aPartir, aPartirNoDelivery: precoDelivery.aPartir },
      venda: loja && delivery ? { loja: vendaNo(p, loja), delivery: vendaNo(p, delivery) } : null,
      ficha: {
        tem,
        fichaId: propria?.fichaId ?? (tamanho !== null ? (fichaDoTamanho.get(tamanho)?.fichaId ?? null) : null),
        completa: daConta?.completa ?? false,
        tamanhosComFicha,
      },
    };
    if (verCusto) {
      const custoCentavos = p.combo ? null : (daConta?.custoCentavos ?? null);
      linha.custo = {
        custoCentavos,
        custoParcial: custoCentavos !== null && !!daConta?.custoParcial,
        custoPb: custoSobrePreco(custoCentavos, precoLoja.centavos),
      };
    }
    return linha;
  });
  return {
    podeGerenciar: pode(quem.cargoAtivo, "cadastros.gerenciar"),
    podeVerCusto: verCusto,
    ...(config ? { limiteCustoPb: config.limite_custo_pb } : {}),
    linhas,
  };
}

// ---------------------------------------------------------------- ação em massa

const idDoProduto = z.number({ error: "Produto não encontrado." }).int("Produto não encontrado.").positive("Produto não encontrado.").max(MAIOR_ID, "Produto não encontrado.");

const esquemaEmMassa = z
  .object(
    {
      acao: z.enum(["tirar_de_venda", "por_a_venda", "mudar_categoria"], { error: "Ação em massa desconhecida." }),
      ids: z
        .array(idDoProduto, { error: "Escolha os produtos." })
        .min(1, "Escolha pelo menos um produto.")
        .max(LIMITE_EM_MASSA, `No máximo ${LIMITE_EM_MASSA} produtos de uma vez.`)
        .refine((l) => new Set(l).size === l.length, "O mesmo produto veio duas vezes."),
      categoriaId: z.number({ error: "Escolha a categoria." }).int("Escolha a categoria.").positive("Escolha a categoria.").max(MAIOR_ID, "Escolha a categoria.").optional(),
    },
    { error: "Dados da ação em massa em formato inválido." },
  )
  .strict()
  .refine((d) => (d.acao === "mudar_categoria") === (d.categoriaId !== undefined), "Escolha a categoria (só para mudar de categoria).");

const esquemaDesfazer = z.object({ lote: z.uuid({ error: "Ação não encontrada." }) }, { error: "Ação não encontrada." }).strict();

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

/** Lugar (1 = primeiro) de cada produto ATIVO na categoria dele, na ordem do cardápio (a de `reposicionar`). */
async function lugaresNaCategoria(trx: Banco, ids: number[]): Promise<Map<number, number>> {
  const r = await sql<{ id: number; lugar: number }>`
    SELECT id, lugar FROM (
      SELECT id, row_number() OVER (PARTITION BY categoria_id ORDER BY ordem, nome, id)::int AS lugar FROM produto WHERE ativo
    ) x WHERE id = ANY(${ids}::int[])`.execute(trx);
  return new Map(r.rows.map((x) => [x.id, x.lugar]));
}

/** O que a ação muda no produto (só o campo da ação; o resto fica como está). */
function mudancaDe(acao: AcaoEmMassa, categoriaId: number | undefined): { ativo: boolean } | { categoriaId: number } {
  if (acao === "tirar_de_venda") return { ativo: false };
  if (acao === "por_a_venda") return { ativo: true };
  return { categoriaId: categoriaId! };
}

/**
 * Tira de venda, põe à venda ou muda a categoria de vários produtos de uma vez. Tudo numa transação: se um
 * produto é recusado (ex.: categoria desativada ao pôr à venda), nada muda e a mensagem diz qual.
 */
export async function acaoEmMassaNosProdutos(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoEmMassa> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "produto" });
  const d = validar(esquemaEmMassa, dados);
  const lote = randomUUID();
  try {
    return await db.transaction().execute(async (trx) => {
      // A gravação de produto pega a trava da lista; pegar antes deixa o lugar de cada um certo até o fim.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${"posicao:produto"}))`.execute(trx);
      const atuais = await trx.selectFrom("produto").select(["id", "nome", "ativo", "categoria_id as categoriaId"]).where("id", "in", d.ids).forNoKeyUpdate().execute();
      if (atuais.length !== d.ids.length) throw new ErroDeRegra("nao_encontrado", "Algum produto não foi encontrado. Atualize a lista e tente de novo.");
      const lugares = await lugaresNaCategoria(trx, d.ids);
      const mudanca = mudancaDe(d.acao, d.categoriaId);
      const porId = new Map(atuais.map((p) => [p.id, p]));
      const alterados: { id: number; nome: string }[] = [];
      let semMudanca = 0;
      for (const id of d.ids) {
        const p = porId.get(id)!;
        const jaEsta = "ativo" in mudanca ? p.ativo === mudanca.ativo : p.categoriaId === mudanca.categoriaId;
        if (jaEsta) {
          semMudanca++;
          continue;
        }
        try {
          const salvo = await gravarProdutoNaTransacao(trx, quem, validarDadosDoProduto({ id, ...mudanca }), {
            operacao: "em_massa",
            detalhes: { lote, acaoEmMassa: d.acao, lugarAntes: lugares.get(id) ?? null },
          });
          alterados.push({ id, nome: salvo.nome });
        } catch (e) {
          // A mensagem diz qual produto travou a ação inteira.
          if (e instanceof ErroDeRegra) throw new ErroDeRegra(e.codigo, `${p.nome}: ${e.message} Nada foi alterado.`);
          throw e;
        }
      }
      return { lote: alterados.length ? lote : null, acao: d.acao, alterados, semMudanca };
    });
  } catch (e) {
    traduzirErroDoProduto(e);
  }
}

type Registro = { id: string; alvo_id: string; detalhes: Record<string, unknown> };

/**
 * Desfaz a última ação em massa da própria pessoa (até 10 minutos depois, uma vez só). Cada produto volta ao
 * valor de antes com uma gravação nova e auditada (operação "em_massa_desfazer", com o lote desfeito). Se
 * algum produto mudou depois da ação (outra pessoa, outra tela), nada é desfeito: conflito, com o nome.
 */
export async function desfazerAcaoEmMassa(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDoDesfazer> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "produto" });
  const { lote } = validar(esquemaDesfazer, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      // A mesma trava de toda gravação de produto: dois "Desfazer" ao mesmo tempo viram um só.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${"posicao:produto"}))`.execute(trx);
      // ORDER BY auditoria.id (o número), não "id": o "id" da lista é texto, e em texto "10000" vem antes de "9999".
      const registros = (
        await sql<Registro>`
          SELECT id::text, alvo_id, detalhes FROM auditoria
          WHERE usuario_id = ${quem.usuarioId} AND ocorrido_em > now() - make_interval(mins => ${MINUTOS_PARA_DESFAZER_EM_MASSA})
            AND acao = 'cadastros.gerenciar' AND resultado = 'permitido' AND alvo_tipo = 'produto'
            AND detalhes->>'operacao' IN ('em_massa', 'em_massa_desfazer')
          ORDER BY auditoria.id`.execute(trx)
      ).rows;
      const doLote = registros.filter((r) => r.detalhes.operacao === "em_massa" && r.detalhes.lote === lote);
      if (!doLote.length) throw new ErroDeRegra("nao_encontrado", `Não há o que desfazer: o "Desfazer" vale por ${MINUTOS_PARA_DESFAZER_EM_MASSA} minutos, só para a sua última ação em massa.`);
      if (registros.some((r) => r.detalhes.desfazLote === lote)) throw new ErroDeRegra("conflito", "Esta ação em massa já foi desfeita.");
      const ultima = registros.filter((r) => r.detalhes.operacao === "em_massa").at(-1)!;
      if (ultima.detalhes.lote !== lote) throw new ErroDeRegra("conflito", "Só dá para desfazer a sua última ação em massa.");

      const acao = doLote[0]!.detalhes.acaoEmMassa as AcaoEmMassa;
      const itens = doLote.map((r) => {
        const antes = r.detalhes.antes as Produto;
        const depois = r.detalhes.depois as Produto;
        return { id: Number(r.alvo_id), registro: r.id, antes, depois, lugar: (r.detalhes.lugarAntes as number | null) ?? null };
      });
      // Qualquer gravação do produto depois do lote (de qualquer pessoa: desligar e religar, mudar de categoria, preço,
      // foto) também é "mudou depois": o valor pode ter voltado ao mesmo, mas a história não. Nada é desfeito.
      const depoisDoLote = await sql<{ alvo_id: string }>`
        SELECT DISTINCT a.alvo_id FROM auditoria a
        JOIN unnest(${itens.map((i) => String(i.id))}::text[], ${itens.map((i) => i.registro)}::bigint[]) AS x(alvo, registro) ON a.alvo_id = x.alvo
        WHERE a.acao = 'cadastros.gerenciar' AND a.ocorrido_em >= (SELECT ocorrido_em FROM auditoria WHERE id = ${doLote[0]!.id}::bigint)
          AND a.resultado = 'permitido' AND a.alvo_tipo = 'produto' AND a.id > x.registro`.execute(trx);
      if (depoisDoLote.rows.length) {
        const nome = itens.find((i) => String(i.id) === depoisDoLote.rows[0]!.alvo_id)!.antes.nome;
        throw new ErroDeRegra("conflito", `${nome} mudou depois da ação em massa; nada foi desfeito. Ajuste à mão.`);
      }
      // Mudou depois da ação? Então não desfaz nada (o "Desfazer" não passa por cima de outra mudança).
      const agora = new Map(
        (await trx.selectFrom("produto").select(["id", "nome", "ativo", "categoria_id as categoriaId"]).where("id", "in", itens.map((i) => i.id)).forNoKeyUpdate().execute()).map((p) => [p.id, p]),
      );
      for (const i of itens) {
        const p = agora.get(i.id);
        const igual = !!p && (acao === "mudar_categoria" ? p.categoriaId === i.depois.categoriaId : p.ativo === i.depois.ativo);
        if (!igual) throw new ErroDeRegra("conflito", `${p?.nome ?? i.antes.nome} mudou depois da ação em massa; nada foi desfeito. Ajuste à mão.`);
      }
      // Volta na ordem dos lugares de antes: cada um entra no lugar que tinha e a ordem da categoria fica igual.
      itens.sort((a, b) => (a.lugar ?? Number.MAX_SAFE_INTEGER) - (b.lugar ?? Number.MAX_SAFE_INTEGER) || a.id - b.id);
      const desfeitos: { id: number; nome: string }[] = [];
      for (const i of itens) {
        const volta = acao === "mudar_categoria" ? { categoriaId: i.antes.categoriaId } : { ativo: i.antes.ativo };
        // O lugar só vale para quem volta a ficar ativo na categoria em que tinha esse lugar. Se a categoria agora é
        // outra (só possível sem o conflito acima), fica onde está: o lugar antigo seria de outra lista.
        const naCategoriaDoLugar = acao === "mudar_categoria" || agora.get(i.id)!.categoriaId === i.antes.categoriaId;
        const comLugar = i.antes.ativo && i.lugar !== null && naCategoriaDoLugar ? { posicao: i.lugar } : {};
        try {
          const salvo = await gravarProdutoNaTransacao(trx, quem, validarDadosDoProduto({ id: i.id, ...volta, ...comLugar }), {
            operacao: "em_massa_desfazer",
            detalhes: { desfazLote: lote, acaoEmMassa: acao },
          });
          desfeitos.push({ id: i.id, nome: salvo.nome });
        } catch (e) {
          if (e instanceof ErroDeRegra) throw new ErroDeRegra(e.codigo, `${i.antes.nome}: ${e.message} Nada foi desfeito.`);
          throw e;
        }
      }
      return { desfeitos };
    });
  } catch (e) {
    traduzirErroDoProduto(e);
  }
}
