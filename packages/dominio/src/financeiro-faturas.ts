/**
 * A fatura do cartão de crédito da empresa (E30 PR 6b; D25 "Paga no dia" e R9; decisão 0079, adendo do PR 6b; migração 0243).
 *
 * - Todo pagamento registrado num cartão de crédito da empresa (a conta fica paga no dia, D25) e toda retirada ou pró-labore de
 *   sócio no cartão entram na fatura daquele cartão, pelo dia de fechamento e o de vencimento cadastrados no cartão (cadastro
 *   manual, P3; sem os dois dias, o cartão não é usado). As compras até a véspera do fechamento entram nela; as do dia do
 *   fechamento em diante, na seguinte. O estorno entra como crédito (na mesma fatura, se ela ainda não fechou; senão, na
 *   seguinte). Quem põe na fatura é o banco (os gatilhos da 0243), com a trava do cartão.
 * - Quando a fatura fecha (no dia do fechamento, no dia da loja), o worker cria UMA conta a pagar de origem "fatura" com o total
 *   (`fecharFaturasDoCartao`, de hora em hora e ao subir): segue a aprovação e o pagamento de sempre (pelo banco ou pelo cofre,
 *   nunca com um cartão). Pagar a fatura não paga de novo as compras dela (elas já estão pagas no cartão) e o resultado do mês
 *   não soma a fatura (só os juros, a multa e o desconto do pagamento dela). Total zero ou crédito: fecha sem conta (o crédito
 *   avisa o financeiro).
 * - Quem vê: `financeiro.ver` (os sócios, o administrador, o financeiro e o programador). A retirada e o pró-labore de sócio que
 *   estão na fatura aparecem só como "Movimento de sócio" para quem não tem `financeiro.socios` (R6): o valor entra no total, o
 *   nome e a descrição não.
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { falhaPassageira, CARGOS_DO_AVISO_DA_COMPRA, textoDaConta } from "./financeiro-compras";
import { ItensComErro } from "./itens-com-erro";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import type { FaturaDoCartao, ItemDaFatura } from "./financeiro-faturas-comum";

export * from "./financeiro-faturas-comum";

/** Quantas faturas por volta (o resto fica para a volta seguinte). */
export const FATURAS_POR_VOLTA = 200;
export const TIPO_DO_AVISO_DA_FATURA = {
  fechou: "fin.cartao.fatura_fechou",
  credito: "fin.cartao.fatura_credito",
} as const;
const dma = (dia: string) => dia.split("-").reverse().join("/");

/**
 * O texto do aviso da fatura que fechou: a conta nova e o vencimento; as compras dela já estão pagas no cartão (pague só esta
 * conta, depois de conferir com a fatura do banco). Nunca leva a pagar uma compra de novo.
 */
export const textoDaFaturaQueFechou = (cartao: string, fechamento: string, contaId: number, totalCentavos: number, vencimento: string) =>
  `A fatura do cartão ${textoDaConta(cartao, 60)} fechou em ${dma(fechamento)}: ${reais(totalCentavos)}, conta a pagar nº ${contaId}, vence em ${dma(vencimento)}. As compras dela já estão pagas no cartão: confira com a fatura do banco e pague só esta conta.`;
export const textoDaFaturaComCredito = (cartao: string, fechamento: string, totalCentavos: number, proxima: string) =>
  `A fatura do cartão ${textoDaConta(cartao, 60)} fechou em ${dma(fechamento)} com crédito de ${reais(-totalCentavos)} (os estornos passaram das compras): nenhuma conta foi criada, e o crédito passa para a fatura que fecha em ${dma(proxima)} (a conta dela já sai com o desconto). Confira com a fatura do banco.`;
/** O item do movimento de sócio para quem não tem `financeiro.socios` (revisão do PR 813, L2; R6): sem autor e sem descrição. */
export const ITEM_RESTRITO_AOS_SOCIOS = "Item restrito aos sócios";

/**
 * Uma volta do worker: fecha as faturas cujo dia de fechamento já chegou (no dia da loja), uma transação por fatura (uma falha
 * não segura as outras; o erro passageiro fica para a volta seguinte). O aviso sai só de quem fechou agora (outro worker ao mesmo
 * tempo devolve a conta que já existe, sem aviso).
 */
export async function fecharFaturasDoCartao(db: Banco): Promise<{ fechadas: number; contas: number; creditos: number; falhas: number; passageiras: number }> {
  const feitos = { fechadas: 0, contas: 0, creditos: 0, falhas: 0, passageiras: 0 };
  const erros = new ItensComErro();
  const prontas = (
    await sql<{ id: string }>`
      SELECT f.id::text AS id FROM fin_cartao_fatura f JOIN fin_conta c ON c.id = f.cartao_id JOIN unidade u ON u.id = c.unidade_id
      WHERE f.fechamento <= (clock_timestamp() AT TIME ZONE u.fuso_horario)::date
        AND NOT EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento x WHERE x.fatura_id = f.id)
      ORDER BY f.fechamento, f.id LIMIT ${FATURAS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const p of prontas)
    try {
      await db.transaction().execute(async (trx) => {
        const r = (
          await sql<{ conta_id: number | null; total_centavos: string; fechou_agora: boolean; fatura_seguinte: string | null; fechamento_seguinte: string | null }>`
            SELECT conta_id, total_centavos::text, fechou_agora, fatura_seguinte::text, to_char(fechamento_seguinte, 'YYYY-MM-DD') AS fechamento_seguinte
            FROM fin_cartao_fatura_fechar(${p.id}::bigint)`.execute(trx)
        ).rows[0]!;
        if (!r.fechou_agora) return;
        feitos.fechadas++;
        const f = (
          await sql<{ cartao: string; unidade_id: number; fechamento: string; vencimento: string; autor: number | null }>`
            SELECT c.nome AS cartao, c.unidade_id, to_char(f.fechamento, 'YYYY-MM-DD') AS fechamento, to_char(f.vencimento, 'YYYY-MM-DD') AS vencimento,
              (SELECT k.criado_por FROM fin_conta_pagar k WHERE k.id = ${r.conta_id}) AS autor
            FROM fin_cartao_fatura f JOIN fin_conta c ON c.id = f.cartao_id WHERE f.id = ${p.id}::bigint`.execute(trx)
        ).rows[0]!;
        const total = Number(r.total_centavos);
        if (r.conta_id !== null) {
          feitos.contas++;
          // A auditoria da conta lançada à mão (alvo `fin_conta_pagar`): "quem lançou" é quem registrou o primeiro valor da fatura.
          await auditar(trx, {
            usuarioId: f.autor!,
            acao: "financeiro.gerenciar",
            resultado: "permitido",
            alvoTipo: "fin_conta_pagar",
            alvoId: r.conta_id,
            detalhes: { operacao: "lancar_conta_a_pagar", origem: "fatura", faturaId: Number(p.id), versao: 1, valorCentavos: total, parcelas: [{ vencimento: f.vencimento, valorCentavos: total, boleto: false }] },
          });
          await criarAlerta(trx, {
            unidadeId: f.unidade_id,
            paraCargos: CARGOS_DO_AVISO_DA_COMPRA,
            tipo: TIPO_DO_AVISO_DA_FATURA.fechou,
            prioridade: "normal",
            texto: textoDaFaturaQueFechou(f.cartao, f.fechamento, r.conta_id, total, f.vencimento),
            dados: { contaId: r.conta_id, faturaId: Number(p.id) },
          });
        } else if (total < 0) {
          feitos.creditos++;
          // O crédito passou para a fatura seguinte (a 0243 pôs o item nela; revisão do PR 813, L1). A função devolve qual: o worker
          // não lê os itens da fatura (2ª rodada, B3).
          const proxima = { id: r.fatura_seguinte!, fechamento: r.fechamento_seguinte! };
          await criarAlerta(trx, {
            unidadeId: f.unidade_id,
            paraCargos: CARGOS_DO_AVISO_DA_COMPRA,
            tipo: TIPO_DO_AVISO_DA_FATURA.credito,
            prioridade: "normal",
            texto: textoDaFaturaComCredito(f.cartao, f.fechamento, total, proxima.fechamento),
            dados: { faturaId: Number(p.id), faturaSeguinteId: Number(proxima.id) },
          });
        }
      });
    } catch (erro) {
      if (falhaPassageira(erro)) feitos.passageiras++;
      else {
        feitos.falhas++;
        await erros.tentar(`fatura ${p.id}`, async () => {
          throw erro;
        });
      }
    }
  erros.conferir();
  return feitos;
}

type ItemSql = {
  id: string;
  fatura_id: string;
  tipo: ItemDaFatura["tipo"];
  conta_id: number | null;
  descricao: string | null;
  socio: string | null;
  valor: string;
  dia: string;
  por: string | null;
  credito_de: string | null;
};

/** Os itens das faturas (a descrição e o sócio do movimento de sócio só para quem tem `financeiro.socios`). */
async function itensDasFaturas(db: Banco, faturas: string[], veSocios: boolean): Promise<Map<string, ItemDaFatura[]>> {
  const m = new Map<string, ItemDaFatura[]>();
  if (faturas.length === 0) return m;
  const r = (
    await sql<ItemSql>`
      SELECT i.id::text, i.fatura_id::text, i.tipo, b.conta_id, coalesce(v.descricao, sm.descricao) AS descricao, s.nome AS socio,
        i.valor_centavos::text AS valor, to_char(i.dia, 'YYYY-MM-DD') AS dia, u.nome AS por,
        (SELECT to_char(a.fechamento, 'DD/MM/YYYY') FROM fin_cartao_fatura a WHERE a.id = i.credito_de) AS credito_de
      FROM fin_cartao_fatura_item i LEFT JOIN usuario u ON u.id = i.por
      LEFT JOIN fin_conta_pagar_baixa b ON b.id = i.baixa_id
      LEFT JOIN fin_conta_pagar_versao v ON v.conta_id = b.conta_id AND v.versao = b.versao
      LEFT JOIN fin_socio_movimento sm ON sm.id = i.movimento_id LEFT JOIN usuario s ON s.id = sm.socio_id
      WHERE i.fatura_id = ANY(${faturas}::bigint[]) ORDER BY i.dia, i.id`.execute(db)
  ).rows;
  for (const x of r) {
    const doSocio = x.tipo === "socio" || x.tipo === "socio_estorno";
    const item: ItemDaFatura = {
      id: Number(x.id),
      tipo: x.tipo,
      contaPagarId: x.conta_id,
      // R6 (revisão do PR 813, L2): o movimento do sócio sem o nome, sem a descrição e sem o autor para quem não vê o movimento
      // dos sócios; o valor fica (o total da fatura já o revela, e o financeiro precisa pagar a fatura).
      descricao:
        x.tipo === "credito"
          ? `Crédito da fatura que fechou em ${x.credito_de}`
          : doSocio && !veSocios
            ? ITEM_RESTRITO_AOS_SOCIOS
            : `${x.descricao ?? ""}${doSocio && x.socio ? ` (sócio ${x.socio})` : ""}`,
      valorCentavos: Number(x.valor),
      dia: x.dia,
      por: doSocio && !veSocios ? null : x.por,
    };
    m.set(x.fatura_id, [...(m.get(x.fatura_id) ?? []), item]);
  }
  return m;
}

type FaturaSql = { id: string; cartao_id: number; cartao: string; fechamento: string; vencimento: string; fechada: boolean; conta_id: number | null; total: string; total_fechado: string | null };

async function faturas(db: Banco, unidadeId: number, filtro: { contaPagarId?: number; limite: number }): Promise<FaturaSql[]> {
  return (
    await sql<FaturaSql>`
      SELECT f.id::text, f.cartao_id, c.nome AS cartao, to_char(f.fechamento, 'YYYY-MM-DD') AS fechamento, to_char(f.vencimento, 'YYYY-MM-DD') AS vencimento,
        x.fatura_id IS NOT NULL AS fechada, x.conta_pagar_id AS conta_id, x.total_centavos::text AS total_fechado,
        (SELECT coalesce(sum(i.valor_centavos), 0) FROM fin_cartao_fatura_item i WHERE i.fatura_id = f.id)::text AS total
      FROM fin_cartao_fatura f JOIN fin_conta c ON c.id = f.cartao_id LEFT JOIN fin_cartao_fatura_fechamento x ON x.fatura_id = f.id
      WHERE c.unidade_id = ${unidadeId} ${filtro.contaPagarId !== undefined ? sql`AND x.conta_pagar_id = ${filtro.contaPagarId}` : sql``}
      ORDER BY f.fechamento DESC, f.id DESC LIMIT ${filtro.limite}`.execute(db)
  ).rows;
}

const montar = (f: FaturaSql, itens: Map<string, ItemDaFatura[]>): FaturaDoCartao => ({
  id: Number(f.id),
  cartaoId: f.cartao_id,
  cartao: f.cartao,
  fechamento: f.fechamento,
  vencimento: f.vencimento,
  fechada: f.fechada,
  contaPagarId: f.conta_id,
  // Fechada: o total gravado no fechamento (o que virou conta); aberta: a soma de agora.
  totalCentavos: Number(f.total_fechado ?? f.total),
  itens: itens.get(f.id) ?? [],
});

/** As faturas dos cartões da loja (abertas e fechadas, as mais novas primeiro), com os itens. `financeiro.ver`. */
export async function listarFaturasDoCartao(db: Banco, ator: Ator | null): Promise<{ faturas: FaturaDoCartao[] }> {
  const quem = await exigir(db, ator, "financeiro.ver", { tipo: "fin_cartao_fatura" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const lista = await faturas(db, quem.unidadeId, { limite: 60 });
  const itens = await itensDasFaturas(
    db,
    lista.map((f) => f.id),
    pode(quem.cargoAtivo, "financeiro.socios"),
  );
  return { faturas: lista.map((f) => montar(f, itens)) };
}

/** A fatura que virou a conta a pagar `contaId` (para a gaveta da conta), já com a permissão conferida por quem chama. */
export async function faturaDaConta(db: Banco, unidadeId: number, contaId: number, veSocios: boolean): Promise<FaturaDoCartao | null> {
  const [f] = await faturas(db, unidadeId, { contaPagarId: contaId, limite: 1 });
  if (!f) return null;
  return montar(f, await itensDasFaturas(db, [f.id], veSocios));
}
