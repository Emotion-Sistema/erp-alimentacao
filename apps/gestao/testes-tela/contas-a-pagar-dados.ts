/**
 * Dados fictícios dos testes de tela das contas a pagar (E30 PR 5, decisão 0079), pelo caminho de verdade (o domínio): uma
 * conta de banco e um cofre fictícios; uma conta atrasada já aprovada (vence ontem), uma a aprovar que vence hoje, uma que
 * vence daqui a 3 dias (aprovada), uma paga e uma de três parcelas (ontem, hoje e daqui a 20 dias; revisão do PR 748, B2). O financeiro lança; o sócio gerente aprova. Escreve o resultado em JSON.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/contas-a-pagar-dados.ts
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  aprovarContaAPagar,
  entrar,
  lancarComprasRecebidas,
  lancarContaAPagar,
  registrarEntrada,
  salvarFornecedor,
  salvarIngrediente,
  pagarContaAPagar,
  salvarContaFinanceira,
  SENHA_DE_TESTE,
  verPlanoDeContas,
  type Ator,
} from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url))
  throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-cp-${s}-${++n}-${randomUUID().slice(0, 8)}`;
// Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
const ator = async (login: string): Promise<Ator> => ({
  ...(
    await entrar(
      db,
      { login, senha: SENHA_DE_TESTE },
      { ip: "127.0.0.1", agente: "teste" },
    )
  ).ator,
  segundoFator: "ok",
});
const somar = (dia: string, dias: number) =>
  new Date(Date.parse(`${dia}T00:00:00Z`) + dias * 86_400_000)
    .toISOString()
    .slice(0, 10);

try {
  const financeiro = await ator("financeiro");
  const socio = await ator("gerente.geral");
  const adm = await ator("administrador");
  const hoje = (
    await sql<{
      d: string;
    }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${financeiro.unidadeId}`.execute(
      db,
    )
  ).rows[0]!.d;
  const categorias = (await verPlanoDeContas(db, financeiro)).grupos.flatMap(
    (g) => g.categorias,
  );
  const energia = categorias.find((c) => c.chave === "ocupacao.energia")!.id;
  const banco = `Banco fictício ${s}`;
  const contas = (
    await salvarContaFinanceira(db, adm, {
      tipo: "banco",
      nome: banco,
      instituicao: "Banco fictício",
    })
  ).contas;
  const bancoId = contas.find((c) => c.nome === banco)!.id;
  const lancar = (
    descricao: string,
    vencimento: string,
    valorCentavos: number,
  ) =>
    lancarContaAPagar(db, financeiro, {
      chave: ch(),
      categoriaId: energia,
      descricao,
      competencia: hoje.slice(0, 7),
      parcelas: [{ vencimento, valorCentavos }],
    });
  const tres = await lancarContaAPagar(db, financeiro, {
    chave: ch(),
    categoriaId: energia,
    descricao: `Três parcelas ${s}`,
    competencia: hoje.slice(0, 7),
    parcelas: [
      { vencimento: somar(hoje, -1), valorCentavos: 1_000 },
      { vencimento: hoje, valorCentavos: 2_000 },
      { vencimento: somar(hoje, 20), valorCentavos: 4_000 },
    ],
  });
  await aprovarContaAPagar(db, socio, { id: tres.id, versao: 1 });
  // As da segunda rodada da revisão do PR 748 (L1 a L4): aprovadas, sem pagamento, daqui a 10 dias.
  const aprovada = async (descricao: string, valorCentavos: number) => {
    const c = await lancar(`${descricao} ${s}`, somar(hoje, 10), valorCentavos);
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    return { id: c.id, descricao: c.atual.descricao };
  };
  const revisao = {
    paraMudar: await aprovada("Para mudar", 10_000),
    pagaPorOutro: await aprovada("Paga por outro", 5_000),
    paraDescartar: await aprovada("Para descartar", 3_000),
    direto: await aprovada("Direto", 8_000),
  };
  // A compra recebida que vira conta (E30 PR 6): o gerente dá a entrada com o vencimento; o worker lança a conta.
  const gerente = await ator("gerente");
  const fornecedorDaCompra = (await salvarFornecedor(db, socio, { nome: `Hortifruti fictício ${s}` })).id;
  const tomate = (await salvarIngrediente(db, socio, { nome: `Tomate da compra ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  const entrada = await registrarEntrada(db, gerente, {
    fornecedorId: fornecedorDaCompra,
    notaNumero: `CP-${s}`,
    venceEm: somar(hoje, 14),
    itens: [{ ingredienteId: tomate, quantidade: "1000", local: "guardado", valorCentavos: 7_700 }],
  });
  await lancarComprasRecebidas(db);
  const compraId = (await sql<{ id: number }>`SELECT conta_id AS id FROM fin_conta_pagar_compra WHERE movimento_id = ${entrada.movimentoId}::bigint`.execute(db)).rows[0]!.id;
  const compra = { id: compraId, descricao: `Compra de Hortifruti fictício ${s}, nota CP-${s}`, entradaId: Number(entrada.movimentoId) };
  const atrasada = await lancar(
    `Energia atrasada ${s}`,
    somar(hoje, -1),
    12_345,
  );
  await aprovarContaAPagar(db, socio, { id: atrasada.id, versao: 1 });
  const aAprovar = await lancar(`Internet a aprovar ${s}`, hoje, 9_990);
  const semana = await lancar(
    `Aluguel da semana ${s}`,
    somar(hoje, 3),
    250_000,
  );
  await aprovarContaAPagar(db, socio, { id: semana.id, versao: 1 });
  const paga = await lancar(`Água paga ${s}`, somar(hoje, -5), 4_000);
  await aprovarContaAPagar(db, socio, { id: paga.id, versao: 1 });
  await pagarContaAPagar(db, financeiro, {
    chave: ch(),
    id: paga.id,
    versao: 1,
    parcela: 1,
    contaFinanceiraId: bancoId,
    dia: hoje,
    valorCentavos: 4_000,
  });
  console.log(
    JSON.stringify({
      sufixo: s,
      banco,
      atrasada: { id: atrasada.id, descricao: atrasada.atual.descricao },
      aAprovar: { id: aAprovar.id, descricao: aAprovar.atual.descricao },
      semana: { id: semana.id, descricao: semana.atual.descricao },
      paga: { id: paga.id, descricao: paga.atual.descricao },
      tres: { id: tres.id, descricao: tres.atual.descricao },
      ...revisao,
      compra,
      energia,
      bancoId,
    }),
  );
} finally {
  await db.destroy();
}
