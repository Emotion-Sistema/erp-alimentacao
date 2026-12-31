/**
 * Dados fictícios do teste da política dos downloads (`downloads-sandbox.spec.ts`), pelo caminho de verdade (o domínio): uma
 * conta a pagar com um anexo em PDF, aprovada e paga com um comprovante em PDF, e uma foto num produto. Escreve os ids em JSON.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/downloads-dados.ts
 */
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { criarBanco, sql } from "@erp/banco";
import {
  anexarNaContaAPagar,
  aprovarContaAPagar,
  entrar,
  lancarContaAPagar,
  pagarContaAPagar,
  salvarContaFinanceira,
  salvarFotoDoProduto,
  SENHA_DE_TESTE,
  verPlanoDeContas,
  type Ator,
} from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(new URL(url).pathname)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 6);
// Só aqui (dados de teste) o segundo fator conta como confirmado.
const ator = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });
/** Um PNG de uma cor só (lado de 240, acima do mínimo da foto), feito aqui: sem biblioteca de imagem no teste. */
function png(lado: number): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.concat([Buffer.from(tipo, "ascii"), dados]);
    const tam = Buffer.alloc(4);
    tam.writeUInt32BE(dados.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(t));
    return Buffer.concat([tam, t, c]);
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(lado, 0);
  cab.writeUInt32BE(lado, 4);
  cab.set([8, 2, 0, 0, 0], 8);
  const linha = Buffer.concat([Buffer.from([0]), Buffer.alloc(lado * 3, 0x80)]);
  const pixels = Buffer.concat(Array.from({ length: lado }, () => linha));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", cab), bloco("IDAT", deflateSync(pixels)), bloco("IEND", Buffer.alloc(0))]);
}
const pdf = (texto: string) => Buffer.from(`%PDF-1.4\n% ${texto}\n%%EOF\n`).toString("base64");

try {
  const financeiro = await ator("financeiro");
  const socio = await ator("gerente.geral");
  const adm = await ator("administrador");
  const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${financeiro.unidadeId}`.execute(db)).rows[0]!.d;
  const energia = (await verPlanoDeContas(db, financeiro)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const banco = `Banco dos downloads ${s}`;
  const bancoId = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: banco, instituicao: "Banco fictício" })).contas.find((c) => c.nome === banco)!.id;
  const conta = await lancarContaAPagar(db, financeiro, {
    chave: `tela-dl-${s}-1`,
    categoriaId: energia,
    descricao: `Conta dos downloads ${s}`,
    competencia: hoje.slice(0, 7),
    parcelas: [{ vencimento: hoje, valorCentavos: 1_234 }],
  });
  const anexo = await anexarNaContaAPagar(db, financeiro, { contaId: conta.id, arquivo: pdf(`anexo ${s}`), nome: `boleto-${s}.pdf` });
  await aprovarContaAPagar(db, socio, { id: conta.id, versao: 1 });
  await pagarContaAPagar(db, financeiro, {
    chave: `tela-dl-${s}-2`,
    id: conta.id,
    versao: 1,
    parcela: 1,
    contaFinanceiraId: bancoId,
    dia: hoje,
    valorCentavos: 1_234,
    comprovante: { arquivo: pdf(`comprovante ${s}`), nome: `comprovante-${s}.pdf` },
  });
  const baixaId = (await sql<{ id: number }>`SELECT id FROM fin_conta_pagar_baixa WHERE conta_id = ${conta.id}`.execute(db)).rows[0]!.id;
  // Uma foto num produto da semente (o mesmo caminho da tela de produto).
  const gerente = await ator("gerente");
  const produtoId = (await sql<{ id: number }>`SELECT id FROM produto ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  await salvarFotoDoProduto(db, gerente, { produtoId, arquivo: png(240).toString("base64") });
  console.log(JSON.stringify({ anexoId: anexo.id, baixaId, produtoId }));
} finally {
  await db.destroy();
}
