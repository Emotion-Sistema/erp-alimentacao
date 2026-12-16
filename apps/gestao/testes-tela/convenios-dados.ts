/**
 * Dados fictícios dos testes de tela do convênio de almoço (E21 parte 4, decisão 0047), feitos pelo caminho de verdade (o
 * domínio, como o sócio e o caixa fariam): um convênio pago pela empresa (CPF, 10%), com uma pessoa; um caixa aberto com
 * um pedido de almoço esperando o convênio; e uma fatura do mês passado para fechar (o consumo do mês passado entra com a
 * data mudada só aqui: o teste não espera o mês virar). Escreve o resultado em JSON na saída.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/convenios-dados.ts
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  agoraNaLoja,
  aplicarConvenio,
  criarTerminal,
  cpfFicticio, criarUsuario,
  entrar,
  enviarRodada,
  lancarItem,
  receberPagamento,
  salvarCategoria,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  SENHA_DE_TESTE,
  type Ator,
} from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-conv-${s}-${++n}`;
const ator = async (login: string) => (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
// CPF fictício válido (não é de ninguém).
const CPF = "529.982.247-25";

try {
  // Quem chama abre a loja antes (abrirLojaParaOTeste) e devolve o horário depois (voltarHorarioDaLoja).
  const gerente = await ator("gerente");
  const atendente = await ator("atendente");
  // O dono cadastra o convênio. Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
  const dono: Ator = { ...(await ator("dono")), segundoFator: "ok" };
  const cat = (await salvarCategoria(db, gerente, { nome: `Almoço conv ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa conv ${s}`, area: "cozinha" })).id;
  const pedido = async (preco: number) => {
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const p = await salvarProduto(db, gerente, { nome: `Prato do dia ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    return pedidoId;
  };
  const empresa = `Construtora Tela ${s}`;
  const regras = {
    empresa,
    cnpj: null,
    contato: null,
    ativo: true,
    vigenciaInicio: "2026-01-01",
    vigenciaFim: null,
    desconto: { tipo: "porcento", porcento: 10 },
    categorias: null,
    dias: [0, 1, 2, 3, 4, 5, 6],
    horario: null,
    identificacao: "cpf",
    quemPaga: "empresa",
    limite: { periodo: "dia", tipo: "valor", valor: 10000 },
    canais: ["salao", "balcao", "retirada"],
  };
  const convenio = await salvarConvenio(db, dono, { regras });
  await salvarPessoaDoConvenio(db, dono, { convenioId: convenio.id, nome: `Maria Tela ${s}`, cpf: CPF });

  const login = `conv.tela.cx.${s}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa convênio ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const caixa = await ator(login);
  const t = (await criarTerminal(db, gerente, { nome: `Caixa conv ${s}` })).id;
  const sessaoId = (await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 1 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() })).sessao!.id;

  // O pedido que a tela do caixa vai usar (R$ 32,00: com 10%, R$ 28,80 na fatura).
  const pedidoDoCaixa = await pedido(3200);

  // A fatura do mês passado: um almoço pelo caminho do caixa, com o pagamento na fatura no mês anterior.
  const passado = await pedido(5000);
  const c = await aplicarConvenio(db, caixa, { pedidoId: passado, convenioId: convenio.id, identificacao: { cpf: CPF }, chave: ch() });
  const pessoaId = c.desconto?.tipo === "convenio" ? c.desconto.convenio.pessoaId : 0;
  const mes = (await agoraNaLoja(db, caixa.unidadeId!)).mes;
  const mesPassado = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 2, 15)).toISOString().slice(0, 7);
  await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, convenio_id, convenio_pessoa_id, em)
    VALUES (${passado}, ${sessaoId}, 'fatura_empresa', ${c.totalCentavos}, ${ch()}, ${caixa.usuarioId}, ${convenio.id}, ${pessoaId}, ${`${mesPassado}-15T15:00:00Z`}::timestamptz)`.execute(db);
  // E um almoço deste mês, pago na fatura pelo caixa.
  const desteMes = await pedido(2000);
  const d = await aplicarConvenio(db, caixa, { pedidoId: desteMes, convenioId: convenio.id, identificacao: { cpf: CPF }, chave: ch() });
  await receberPagamento(db, caixa, { pedidoId: desteMes, forma: "fatura_empresa", valorCentavos: d.totalCentavos, chave: ch() });

  console.log(
    JSON.stringify({
      convenioId: convenio.id,
      empresa,
      pessoa: `Maria Tela ${s}`,
      cpf: CPF,
      caixa: login,
      sessaoId,
      pedidoDoCaixa,
      pedidos: [passado, desteMes],
      mesPassado,
      faturaPassadaCentavos: c.totalCentavos,
      faturaDesteMesCentavos: d.totalCentavos,
    }),
  );
} finally {
  await db.destroy();
}
