/**
 * Dados do teste de tela dos totens (decisão 0066, PR T1a): o lado do aparelho, pelo caminho de verdade (o domínio, como o
 * app do totem fará; a tela do totem ainda usa a fonte fictícia), no papel do totem (`erp_totem`, com login). Modo:
 *   parear <codigo>          o totem digita o código e recebe o token (a saída é só o totem pareado, nunca o token).
 *   parear-e-bater <codigo>  o mesmo e, em seguida, a primeira batida do aparelho (PR T1b, registrarBatimentoDoTotem).
 *   parear-e-pix <codigo>    o mesmo e, em seguida, um pedido com o Pix de SIMULAÇÃO esperando o pagamento, como o totem faz no
 *                            "Pagar" (decisão 0066, H310): um prato novo, com ficha e estoque, cadastrado pelo dono do banco
 *                            (DATABASE_URL_DONO, como a gestão faria). A saída leva o número da cobrança.
 * Uso: DATABASE_URL=<banco de teste, usuário erp_totem> pnpm exec tsx apps/gestao/testes-tela/totens-dados.ts parear ABCDE-FGHJK
 */
import { criarBanco } from "@erp/banco";
import {
  entrar,
  hashToken,
  pagarNoTotem,
  parearTotem,
  ProvedorPixSimulado,
  registrarBatimentoDoTotem,
  registrarEntrada,
  revisarNoTotem,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
} from "@erp/dominio";
import { randomUUID } from "node:crypto";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
const [modo, codigo] = process.argv.slice(2);
if ((modo !== "parear" && modo !== "parear-e-bater" && modo !== "parear-e-pix") || !codigo) throw new Error("Uso: parear <codigo> | parear-e-bater <codigo> | parear-e-pix <codigo>");
const db = criarBanco(url, 2);
try {
  // IP fictício (documentação, RFC 5737): sem IP o pareamento é recusado (H37).
  const r = await parearTotem(db, { codigo }, { ip: "198.51.100.77" });
  if (modo === "parear-e-bater") await registrarBatimentoDoTotem(db, r.token, { unidadeId: r.totem.unidadeId });
  if (modo === "parear-e-pix") {
    const totem = { ...r.totem, tokenResumo: hashToken(r.token) };
    const pix = new ProvedorPixSimulado(db);
    const urlDono = process.env.DATABASE_URL_DONO ?? "";
    if (!/_teste(\?|$)/.test(urlDono)) throw new Error("DATABASE_URL_DONO precisa apontar para o banco de teste (o dono, para cadastrar o prato).");
    const dono = criarBanco(urlDono, 2);
    let produtoId: number;
    try {
      const gerente = { ...(await entrar(dono, { login: "gerente.geral", senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" as const };
      const s = randomUUID().slice(0, 6);
      const cat = (await salvarCategoria(dono, gerente, { nome: `Pix do totem tela ${s}` })).id;
      const tipo = (await salvarTipoDeProducao(dono, gerente, { nome: `Chapa Pix do totem ${s}`, area: "cozinha" })).id;
      const carne = (await salvarIngrediente(dono, gerente, { nome: `Carne Pix do totem ${s}`, unidadeBase: "g", area: "cozinha" })).id;
      await registrarEntrada(dono, gerente, { itens: [{ ingredienteId: carne, quantidade: "500", local: "em_uso", valorCentavos: 1000 }] });
      produtoId = (await salvarProduto(dono, gerente, { nome: `Prato Pix do totem ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
      await salvarFicha(dono, gerente, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
    } finally {
      await dono.destroy();
    }
    const pedido = { modo: "levar" as const, itens: [{ produtoId, quantidade: 1 }] };
    // O que a tela mostraria antes do "Pagar"; com algum impedimento (a loja fechada, por exemplo), o motivo, para o teste dizer.
    const revisao = await revisarNoTotem(db, totem, pedido, { pix });
    if (!revisao.podePagar) throw new Error(`O totem não deixa pagar: ${JSON.stringify(revisao.impedimentos)}`);
    const c = await pagarNoTotem(db, totem, { ...pedido, chave: `totem-${randomUUID()}`, totalVistoCentavos: revisao.totalCentavos }, pix);
    console.log(JSON.stringify({ ...r.totem, cobrancaId: c.cobrancaId, valorCentavos: c.valorCentavos }));
  } else console.log(JSON.stringify(r.totem));
} finally {
  await db.destroy();
}
