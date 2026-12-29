/**
 * Medida do painel de contas do caixa (G4 do teste de carga de 25/12/2026, docs/portao3/carga-2026-12-25.md): o tempo do
 * `painelDeContas` com 30, 60 e 120 comandas abertas, uma chamada por vez e 5 caixas ao mesmo tempo, e quantas consultas ao
 * banco cada chamada faz. Não é regra (o tempo depende da máquina): fica desligado na suíte e liga com ERP_MEDIR_PAINEL=1.
 *   ERP_MEDIR_PAINEL=1 ERP_MEDIR_PAINEL_ARQUIVO=/tmp/medida.jsonl DATABASE_URL_TESTE=... pnpm teste packages/dominio/testes/caixa-painel-tempo.teste.ts
 * A regra (o painel em lote bate com a conta de cada pedido) e o número de consultas que não cresce com as contas estão em
 * caixa-painel-lote.teste.ts, que roda sempre.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarDesconto,
  cancelarItemEnviado,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  dividirConta,
  enviarRodada,
  lancarItem,
  marcarRodadaEntregue,
  painelDeContas,
  pedirConta,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, contadorDeConsultas, prepararDados } from "./apoio";

const LIGADO = process.env.ERP_MEDIR_PAINEL === "1";

const percentil = (xs: number[], p: number) => {
  const o = [...xs].sort((a, b) => a - b);
  return o[Math.min(o.length - 1, Math.ceil((p / 100) * o.length) - 1)]!;
};
const ms = (x: number) => Math.round(x * 10) / 10;

describe.skipIf(!LIGADO)("medida do painel de contas do caixa (ERP_MEDIR_PAINEL=1)", () => {
  let db: Banco;
  let largo: Banco;
  let gerente: Ator;
  let atendente: Ator;
  let caixa: Ator;
  const caixas: Ator[] = [];
  const s = randomUUID().slice(0, 6);
  let n = 0;
  const ch = () => `tempo-painel-${s}-${++n}`;
  const sup = { login: `tempo.sup.${s}`, senha: SENHA_DE_TESTE };
  const produtos: number[] = [];
  const criados: number[] = [];

  async function caixaAberto(): Promise<Ator> {
    const login = `tempo.cx.${s}.${++n}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa tempo ${s} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const ator = await atorDoCargo(db, "caixa", login);
    const t = (await criarTerminal(db, gerente, { nome: `Tempo ${s} ${n}` })).id;
    await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
    return ator;
  }

  /** Uma comanda como as do almoço: 3 a 5 itens enviados e, conforme o número, desconto, divisão, pago em parte, item tirado. */
  async function comanda(k: number) {
    const { pedidoId } = await abrirPedido(db, atendente, k % 2 ? { tipo: "balcao" } : { tipo: "retirada", nome: `Cliente ${k}` });
    criados.push(pedidoId);
    let rodadaId = 0;
    const itens: number[] = [];
    for (let i = 0; i < 3 + (k % 3); i++) {
      const r = await lancarItem(db, atendente, { pedidoId, produtoId: produtos[(k + i) % produtos.length]!, quantidade: 1 + ((k + i) % 2) });
      rodadaId = r.rodadaId;
      itens.push(r.itemId);
    }
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    switch (k % 6) {
      case 0:
        await aplicarDesconto(db, caixa, { pedidoId, tipo: "porcento", porcento: 10, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
        break;
      case 1:
        await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() });
        break;
      case 2:
        await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
        break;
      case 3:
        await cancelarItemEnviado(db, gerente, { pedidoId, pedidoItemId: itens[0]!, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu", chave: ch() });
        break;
      case 4:
        await pedirConta(db, atendente, { pedidoId });
        break;
      default:
        await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    }
  }

  async function medir(rotulo: string) {
    const c = contadorDeConsultas(largo);
    const contas = (await painelDeContas(c.banco, caixa)).length;
    c.zerar();
    await painelDeContas(c.banco, caixa);
    const consultas = c.total();
    for (let i = 0; i < 5; i++) await painelDeContas(largo, caixa);
    const sozinho: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      await painelDeContas(largo, caixa);
      sozinho.push(performance.now() - t);
    }
    // 5 caixas consultando ao mesmo tempo (o painel de cada um a cada 15 s; no pico, juntos).
    const juntos: number[] = [];
    for (let r = 0; r < 10; r++)
      juntos.push(
        ...(await Promise.all(
          caixas.map(async (x) => {
            const t = performance.now();
            await painelDeContas(largo, x);
            return performance.now() - t;
          }),
        )),
      );
    const m = { rotulo, contas, consultas, sozinho: { p50: ms(percentil(sozinho, 50)), p95: ms(percentil(sozinho, 95)) }, cincoJuntos: { p50: ms(percentil(juntos, 50)), p95: ms(percentil(juntos, 95)) } };
    // O vitest esconde o console: a medida vai para o arquivo pedido (uma linha JSON por medida).
    if (process.env.ERP_MEDIR_PAINEL_ARQUIVO) appendFileSync(process.env.ERP_MEDIR_PAINEL_ARQUIVO, `${JSON.stringify(m)}\n`);
    return m;
  }

  beforeAll(async () => {
    db = bancoDeTeste();
    largo = criarBanco(urlDoBancoDeTeste(), 10);
    await prepararDados(db);
    gerente = await atorDoCargo(db, "gerente_geral");
    atendente = await atorDoCargo(db, "atendente");
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup tempo ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const cat = (await salvarCategoria(db, gerente, { nome: `Tempo ${s}` })).id;
    const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa tempo ${s}`, area: "cozinha" })).id;
    for (const preco of [2990, 1500, 890, 4550, 1200])
      produtos.push((await salvarProduto(db, gerente, { nome: `Prod tempo ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id);
    caixa = await caixaAberto();
    caixas.push(caixa);
    for (let i = 0; i < 4; i++) caixas.push(await caixaAberto());
  });
  afterAll(async () => {
    if (!db) return;
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId} ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      SELECT s.id, 0, '{}', 0, '{}', 'fim-tempo-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
      WHERE s.fechada_em IS NULL AND u.login LIKE ${`tempo.cx.${s}.%`}`.execute(db);
    await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login LIKE ${`tempo.cx.${s}.%`}`.execute(db);
    await largo.destroy();
    await db.destroy();
  });

  it("30, 60 e 120 comandas abertas", { timeout: 900_000 }, async () => {
    const abertas = async () => (await painelDeContas(db, caixa)).length;
    let k = 0;
    while ((await abertas()) < 30) await comanda(k++);
    const trinta = await medir("30 comandas");
    while ((await abertas()) < 60) await comanda(k++);
    const sessenta = await medir("60 comandas");
    // Muitas contas abertas (o almoço cheio, com sobra): 120.
    while ((await abertas()) < 120) await comanda(k++);
    const cento = await medir("120 comandas");
    expect(trinta.contas).toBeGreaterThanOrEqual(30);
    expect(sessenta.contas).toBeGreaterThanOrEqual(60);
    expect(cento.contas).toBeGreaterThanOrEqual(120);
  });
});
