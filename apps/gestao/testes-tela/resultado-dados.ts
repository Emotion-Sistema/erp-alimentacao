/**
 * Dados fictícios dos testes de tela do Resultado do mês (E30 PR 18, decisão 0079), pelo caminho de verdade (o domínio): uma
 * categoria nova no plano de contas (só desta rodada, para a linha ser só dela), uma despesa fixa com rateio (cozinha 50%,
 * cafeteria 30%, delivery 20%) e a conta do mês de R$ 1.000,00 nessa categoria, uma conta avulsa de R$ 123,45 (comum) e o
 * pró-labore de R$ 2.000,00 do sócio gerente no mês de hoje. Escreve o resultado em JSON.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/resultado-dados.ts
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  aprovarDespesaFixa,
  entrar,
  lancarContaAPagar,
  lancarContaDoMesDaDespesaFixa,
  lancarDespesaFixa,
  lancarMovimentoDoSocio,
  salvarCategoriaDoPlano,
  salvarContaFinanceira,
  SENHA_DE_TESTE,
  verPlanoDeContas,
  type Ator,
} from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-resultado-${s}-${++n}-${randomUUID().slice(0, 8)}`;
// Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
const ator = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });

try {
  const financeiro = await ator("financeiro");
  const socio = await ator("gerente.geral");
  const adm = await ator("administrador");
  const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${financeiro.unidadeId}`.execute(db)).rows[0]!.d;
  const mes = hoje.slice(0, 7);
  const plano = await verPlanoDeContas(db, financeiro);
  const ocupacao = plano.grupos.find((g) => g.chave === "ocupacao")!;
  const nomeDaCategoria = `Aluguel da tela ${s}`;
  const categoria = (await salvarCategoriaDoPlano(db, financeiro, { grupoId: ocupacao.id, nome: nomeDaCategoria })).grupos.flatMap((g) => g.categorias).find((c) => c.nome === nomeDaCategoria)!.id;
  const energia = plano.grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const banco = `Banco do resultado ${s}`;
  const bancoId = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: banco, instituicao: "Banco fictício" })).contas.find((c) => c.nome === banco)!.id;
  const descricao = `Aluguel rateado ${s}`;
  const d = await lancarDespesaFixa(db, adm, {
    chave: ch(),
    categoriaId: categoria,
    fornecedorId: null,
    descricao,
    valorCentavos: 100_000,
    diaVencimento: 10,
    repetir: false,
    rateio: [
      { frente: "cozinha", centesimos: 5000 },
      { frente: "cafeteria", centesimos: 3000 },
      { frente: "delivery", centesimos: 2000 },
    ],
  });
  await aprovarDespesaFixa(db, socio, { id: d.id, versao: 1 });
  const conta = await lancarContaDoMesDaDespesaFixa(db, adm, { chave: ch(), id: d.id, versao: 1, mes });
  const avulsa = await lancarContaAPagar(db, financeiro, { chave: ch(), categoriaId: energia, descricao: `Energia avulsa ${s}`, competencia: mes, parcelas: [{ vencimento: hoje, valorCentavos: 12_345 }] });
  const gerenteGeral = (await sql<{ nome: string; id: number }>`SELECT nome, id FROM usuario WHERE login = 'gerente.geral'`.execute(db)).rows[0]!;
  await lancarMovimentoDoSocio(db, socio, { chave: ch(), socioId: gerenteGeral.id, tipo: "pro_labore", valorCentavos: 200_000, dia: hoje, contaFinanceiraId: bancoId, descricao: `Pró-labore da tela ${s}` });
  console.log(JSON.stringify({ sufixo: s, mes, hoje, categoria, nomeDaCategoria, descricao, contaId: conta.id, avulsaId: avulsa.id, gerenteGeral }));
} finally {
  await db.destroy();
}
