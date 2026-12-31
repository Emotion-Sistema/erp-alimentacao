/**
 * Dados fictícios dos testes de tela do movimento dos sócios (E30 PR 9b, decisão 0079), pelo caminho de verdade (o domínio): uma
 * conta de banco, um cofre e um cartão de crédito fictícios (o administrador cadastra) e duas contas a pagar aprovadas, sem pagamento, para o sócio pagar com
 * um aporte (o financeiro lança; o sócio gerente aprova). Escreve o resultado em JSON.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/socios-dados.ts
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import { aprovarContaAPagar, entrar, lancarContaAPagar, salvarContaFinanceira, SENHA_DE_TESTE, verPlanoDeContas, type Ator } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-socios-${s}-${++n}-${randomUUID().slice(0, 8)}`;
// Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
const ator = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });

try {
  const financeiro = await ator("financeiro");
  const socio = await ator("gerente.geral");
  const adm = await ator("administrador");
  const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${financeiro.unidadeId}`.execute(db)).rows[0]!.d;
  const energia = (await verPlanoDeContas(db, financeiro)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const banco = `Banco dos sócios ${s}`;
  const bancoId = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: banco, instituicao: "Banco fictício" })).contas.find((c) => c.nome === banco)!.id;
  // O aporte entra só no banco ou no cofre (coordenador, 31/12/2026): o cartão de crédito da empresa fica de fora do aporte.
  // A loja tem um cofre só: usa o que já existe (de outra rodada ou de outro arquivo) ou cadastra.
  const cofreAntes = (await sql<{ nome: string }>`SELECT nome FROM fin_conta WHERE unidade_id = ${adm.unidadeId} AND tipo = 'cofre' AND ativa ORDER BY id LIMIT 1`.execute(db)).rows[0]?.nome;
  const cofre = cofreAntes ?? `Cofre dos sócios ${s}`;
  if (!cofreAntes) await salvarContaFinanceira(db, adm, { tipo: "cofre", nome: cofre });
  const cartao = `Cartão dos sócios ${s}`;
  await salvarContaFinanceira(db, adm, { tipo: "cartao_credito", nome: cartao, instituicao: "Banco fictício", diaFechamento: 5, diaVencimento: 12 });
  const conta = async (descricao: string, valorCentavos: number) => {
    const c = await lancarContaAPagar(db, financeiro, { chave: ch(), categoriaId: energia, descricao: `${descricao} ${s}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos }] });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    return { id: c.id, descricao: c.atual.descricao, valorCentavos };
  };
  const nome = async (login: string) => (await sql<{ nome: string; id: number }>`SELECT nome, id FROM usuario WHERE login = ${login}`.execute(db)).rows[0]!;
  console.log(
    JSON.stringify({
      sufixo: s,
      hoje,
      banco,
      bancoId,
      cofre,
      cartao,
      paraPagar: await conta("Compra paga pelo sócio", 18_750),
      paraOFinanceiro: await conta("Outra paga pelo sócio", 4_210),
      dono: await nome("dono"),
      gerenteGeral: await nome("gerente.geral"),
    }),
  );
} finally {
  await db.destroy();
}
