/**
 * Dados FICTÍCIOS dos testes de tela da Conciliação do extrato (E30 PR 15, decisão 0079), pelo caminho de verdade (o domínio):
 * quatro contas de banco inventadas (o administrador cadastra), extratos OFX inventados (o financeiro importa; nenhum extrato
 * real), contas a pagar (o financeiro lança, o sócio gerente aprova, o financeiro paga), um aporte do sócio investidor (lançado e
 * conciliado pelo sócio gerente: para o financeiro ele aparece "restrito"). Escreve o resultado em JSON na última linha.
 *
 * Conta A ("o extrato do mês"), a partir de uma segunda-feira d0 de umas 3 semanas atrás:
 * - L1 d0 -123,45 e o pagamento p1 de 123,45 no mesmo dia: exata, entra no "confirmar os exatos";
 * - L2 d0+1 -200,00 e o pagamento p2 de 198,00: sem sugestão (o valor é outro); conciliar à mão, com observação;
 * - L3 d0+3 -50,00 e os pagamentos p4a (20,00) e p4b (30,00) de d0+2: a sugestão N para 1, não exata;
 * - L4 d0+4 +300,00: o depósito do cofre (à mão, com observação);
 * - L5 d0 -9,90: sem par no sistema (a tarifa);
 * - L6 d0+4 +500,00 e o aporte do sócio, já conciliado pelo sócio: restrita para o financeiro;
 * - L7 d0+7 +1.000,00 e, na conta B, -1.000,00 no mesmo dia: a transferência exata;
 * - L8 d0+10 -10,00: o último dia do extrato (o extrato cobre de d0 a d0+10);
 * - L9 d0+8 -61,00 e o pagamento p8 de 61,00 de d0+9: a sugestão de um dia útil (a resposta perdida);
 * - o pagamento p3 (87,65) de d0, sem linha: sem par no extrato; o p5 (45,00) de ontem, depois do extrato: sem extrato para
 *   conferir (importe).
 * Conta C: um extrato de anteontem até hoje e o pagamento p7 (30,00) de ontem sem linha: sem extrato para conferir, aguardando o
 * próximo extrato (a janela começa amanhã).
 * Conta D: vazia (a tela importa o OFX nela).
 * O valor da transferência leva centavos sorteados a cada rodada: outra rodada no mesmo banco (o teste dos campos com ajuda)
 * não vira outra ponta possível dela.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/conciliacao-dados.ts
 *      ... conciliacao-dados.ts ambiguo <contaId> <dia> <centavos>: mais um pagamento igual (o par exato fica ambíguo; D146)
 *      ... conciliacao-dados.ts limpar <contaId> [<contaId>...]: desfaz (pelo sócio, com motivo) toda conciliação em vigor que
 *      tem linha destas contas. Os outros testes de tela que estornam os pagamentos em aberto (a limpeza das contas a pagar) não
 *      podem achar um pagamento conciliado: o estorno dele é recusado (D136).
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  aprovarContaAPagar,
  conciliarExtrato,
  desfazerConciliacaoDoExtrato,
  entrar,
  importarExtrato,
  lancarContaAPagar,
  lancarMovimentoDoSocio,
  pagarContaAPagar,
  salvarContaFinanceira,
  SENHA_DE_TESTE,
  verPlanoDeContas,
  type Ator,
} from "@erp/dominio";
import { ofxSgml } from "../../../packages/dominio/testes/extrato-ficticio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-conc-${s}-${++n}-${randomUUID().slice(0, 8)}`;
const b64 = (t: string) => Buffer.from(t).toString("base64");
const maisDias = (dia: string, k: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
// Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
const ator = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });
/** Uma conta no banco inventada e única (D93: a mesma conta no banco não entra em duas contas do financeiro). */
const contaNoBanco = () => `${Date.now() % 1_000_000}${Math.floor(Math.random() * 1_000_000)}`;

try {
  if (process.argv[2] === "ambiguo") {
    const [contaId, d, centavos] = [Number(process.argv[3]), process.argv[4]!, Number(process.argv[5])];
    const financeiro = await ator("financeiro");
    const socio = await ator("gerente.geral");
    const energia = (await verPlanoDeContas(db, financeiro)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
    const c = await lancarContaAPagar(db, financeiro, { chave: ch(), categoriaId: energia, descricao: `Outra igual ${s}`, competencia: d.slice(0, 7), parcelas: [{ vencimento: d, valorCentavos: centavos }] });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    await pagarContaAPagar(db, financeiro, { chave: ch(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: contaId, dia: d, valorCentavos: centavos });
    console.log(JSON.stringify({ ok: true }));
    process.exit(0);
  }
  if (process.argv[2] === "limpar") {
    const socio = await ator("gerente.geral");
    const contas = process.argv.slice(3).map(Number);
    const ids = (
      await sql<{ id: number }>`
        SELECT DISTINCT v.id::int AS id FROM fin_conciliacao_vigente v JOIN fin_conciliacao_linha cl ON cl.conciliacao_id = v.id
        JOIN fin_extrato_linha l ON l.id = cl.linha_id WHERE l.conta_id = ANY(${contas}::int[]) ORDER BY 1`.execute(db)
    ).rows.map((x) => x.id);
    for (const id of ids) await desfazerConciliacaoDoExtrato(db, socio, { conciliacaoId: id, motivo: "Limpeza do teste de tela" });
    console.log(JSON.stringify({ desfeitas: ids.length }));
    process.exit(0);
  }
  const financeiro = await ator("financeiro");
  const socio = await ator("gerente.geral");
  const dono = await ator("dono");
  const adm = await ator("administrador");
  const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${financeiro.unidadeId}`.execute(db)).rows[0]!.d;
  let d0 = maisDias(hoje, -18);
  while (new Date(`${d0}T12:00:00Z`).getUTCDay() !== 1) d0 = maisDias(d0, -1);
  const dia = (k: number) => maisDias(d0, k);
  const energia = (await verPlanoDeContas(db, financeiro)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;

  const conta = async (nome: string) => {
    const nomeDaConta = `${nome} ${s}`;
    return { id: (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: nomeDaConta, instituicao: "Banco fictício" })).contas.find((c) => c.nome === nomeDaConta)!.id, nome: nomeDaConta };
  };
  const A = await conta("Banco da conciliação");
  const B = await conta("Carteira fictícia");
  const C = await conta("Banco recente");
  const D = await conta("Banco para importar");

  /** Importa um OFX inventado e devolve o id de cada linha, na ordem. */
  const extrato = async (contaId: number, lancamentos: { dia: string; centavos: number; memo: string }[]) => {
    const ofx = ofxSgml(
      lancamentos.map((l) => ({ dia: l.dia, valor: (l.centavos / 100).toFixed(2), fitid: `T${s}${++n}`, memo: l.memo })),
      { conta: contaNoBanco() },
    );
    const r = await importarExtrato(db, financeiro, { contaId, arquivo: b64(ofx), nome: `extrato-ficticio-${contaId}.ofx` });
    // O id de cada lançamento, na ordem em que foi escrito (pela descrição, que é única aqui).
    const gravadas = (await sql<{ id: number; descricao: string }>`SELECT id::int AS id, descricao FROM fin_extrato_linha WHERE importacao_id = ${r.importacao.id}`.execute(db)).rows;
    return { importacaoId: r.importacao.id, linhas: lancamentos.map((l) => gravadas.find((g) => g.descricao === l.memo)!.id) };
  };
  /** Uma conta a pagar lançada (o financeiro), aprovada (o sócio) e paga desta conta, num dia; devolve o id do pagamento. */
  const pagamento = async (contaId: number, d: string, centavos: number, descricao: string) => {
    const c = await lancarContaAPagar(db, financeiro, { chave: ch(), categoriaId: energia, descricao: `${descricao} ${s}`, competencia: d.slice(0, 7), parcelas: [{ vencimento: d, valorCentavos: centavos }] });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    await pagarContaAPagar(db, financeiro, { chave: ch(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: contaId, dia: d, valorCentavos: centavos });
    return { id: (await sql<{ id: number }>`SELECT max(id)::int AS id FROM fin_conta_pagar_baixa WHERE conta_id = ${c.id}`.execute(db)).rows[0]!.id, descricao: `${descricao} ${s}` };
  };

  const transferencia = 100_000 + 1 + Math.floor(Math.random() * 9_000);
  const a = await extrato(A.id, [
    { dia: dia(0), centavos: -12_345, memo: "PAGAMENTO ENERGIA FICTICIO" },
    { dia: dia(1), centavos: -20_000, memo: "BOLETO FORNECEDOR FICTICIO" },
    { dia: dia(3), centavos: -5_000, memo: "DEBITO JUNTO FICTICIO" },
    { dia: dia(4), centavos: 30_000, memo: "DEPOSITO EM DINHEIRO FICTICIO" },
    { dia: dia(0), centavos: -990, memo: "TARIFA FICTICIA" },
    { dia: dia(4), centavos: 50_000, memo: "TED DO SOCIO FICTICIO" },
    { dia: dia(7), centavos: transferencia, memo: "TRANSFERENCIA RECEBIDA FICTICIA" },
    { dia: dia(10), centavos: -1_000, memo: "ULTIMO DIA FICTICIO" },
    { dia: dia(8), centavos: -6_100, memo: "DEBITO DO DIA ANTERIOR FICTICIO" },
  ]);
  const b = await extrato(B.id, [{ dia: dia(7), centavos: -transferencia, memo: "TRANSFERENCIA ENVIADA FICTICIA" }]);
  const c = await extrato(C.id, [
    { dia: maisDias(hoje, -2), centavos: 1_000, memo: "CREDITO RECENTE FICTICIO" },
    { dia: hoje, centavos: 500, memo: "CREDITO DE HOJE FICTICIO" },
  ]);
  const p1 = await pagamento(A.id, dia(0), 12_345, "Energia fictícia");
  const p2 = await pagamento(A.id, dia(1), 19_800, "Fornecedor fictício");
  const p3 = await pagamento(A.id, dia(0), 8_765, "Internet fictícia");
  const p4a = await pagamento(A.id, dia(2), 2_000, "Gás fictício");
  const p4b = await pagamento(A.id, dia(2), 3_000, "Água fictícia");
  const p5 = await pagamento(A.id, maisDias(hoje, -1), 4_500, "Limpeza fictícia");
  const p7 = await pagamento(C.id, maisDias(hoje, -1), 3_000, "Manutenção fictícia");
  const p8 = await pagamento(A.id, dia(9), 6_100, "Telefone fictício");
  const aporte = await lancarMovimentoDoSocio(db, socio, { chave: ch(), socioId: dono.usuarioId, tipo: "aporte", valorCentavos: 50_000, dia: dia(4), contaFinanceiraId: A.id, descricao: `Aporte fictício para o caixa ${s}` });
  const restrita = await conciliarExtrato(db, socio, { linhaId: a.linhas[5]!, tipo: "aporte_socio", aporteIds: [aporte.id] });
  const [L1, L2, L3, L4, L5, L6, L7, L8, L9] = a.linhas as [number, number, number, number, number, number, number, number, number];
  console.log(
    JSON.stringify({
      sufixo: s,
      hoje,
      d0,
      contas: { A, B, C, D },
      importacoes: { A: a.importacaoId, B: b.importacaoId, C: c.importacaoId },
      linhas: { L1, L2, L3, L4, L5, L6, L7, L8, L9, B7: b.linhas[0], C0: c.linhas[0] },
      transferencia,
      pagamentos: { p1, p2, p3, p4a, p4b, p5, p7, p8 },
      aporte: aporte.id,
      restrita: restrita.conciliacao.id,
    }),
  );
} finally {
  await db.destroy();
}
