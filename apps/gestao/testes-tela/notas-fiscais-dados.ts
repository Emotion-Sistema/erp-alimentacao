/**
 * Dados fictícios dos testes de tela das notas fiscais (E20 parte 1, decisão 0048), pelo caminho de verdade (o domínio,
 * como o sócio, o caixa e o worker fariam). O "worker" aqui é uma volta de `rodarFiscal` com o emissor de simulação
 * (o servidor de teste roda como a homologação; nenhum worker fica de pé nos testes de tela).
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/notas-fiscais-dados.ts <preparar|rodar|desligar>
 * - preparar: liga a emissão (prazo de 30 min), abre um caixa e paga dois pedidos (um produto sem cadastro fiscal: a nota
 *   é rejeitada no sistema; outro com códigos FICTÍCIOS: autorizada). Escreve o resultado em JSON.
 * - rodar: uma volta do worker (envia, consulta, cancela).
 * - desligar: desliga a emissão e fecha os pedidos e o caixa deste teste.
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  calcularConta,
  criarTerminal,
  cpfFicticio, criarUsuario,
  EmissorFiscalSimulado,
  entrar,
  enviarRodada,
  lancarItem,
  limitePorSinalPermitido,
  receberPagamento,
  rodarFiscal,
  salvarCategoria,
  salvarConfigFiscal,
  salvarFiscalDoProduto,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  SENHA_DE_TESTE,
  type Ator,
} from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const modo = process.argv[2];
const db = criarBanco(url, 2);
// O servidor de teste roda como a homologação: o emissor de simulação é permitido (nunca em produção).
const emissor = new EmissorFiscalSimulado(db, { env: { ERP_AMBIENTE: "homologacao" } });
/**
 * O limite de cada chamada ao emissor nunca estoura pelo relógio (como nos testes do domínio): numa máquina carregada,
 * 2 s de relógio podiam passar antes de o simulador responder e a nota virava "sem resposta" sem o teste pedir.
 * Aqui só o simulador decide. Este script roda com tsx, sem NODE_ENV=production: o limite por sinal vale (conferido aqui;
 * em servidor ele seria ignorado e voltaria o relógio).
 */
if (!limitePorSinalPermitido()) throw new Error("Dados de teste de tela: NODE_ENV=production ou ERP_AMBIENTE=producao aqui não.");
const RAPIDO = { limiteEsgotado: () => new Promise<never>(() => undefined), esperaSegundos: 0, perdidoSegundos: 0 };
const ator = async (login: string) => (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-nf-${s}-${++n}`;

try {
  // O sócio configura. Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
  const socio: Ator = { ...(await ator("gerente.geral")), segundoFator: "ok" };
  const config = { regime: "a_definir", numeracao: "provedor", serie: null, ultimoNumero: null };
  if (modo === "preparar") {
    await salvarConfigFiscal(db, socio, { ...config, emissaoLigada: true, prazoCancelamentoMinutos: 30 }, emissor);
    const atendente = await ator("atendente");
    const cat = (await salvarCategoria(db, socio, { nome: `Notas tela ${s}` })).id;
    const tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa notas ${s}`, area: "cozinha" })).id;
    const login = `nf.tela.cx.${s}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa notas ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const caixa = await ator(login);
    const t = (await criarTerminal(db, socio, { nome: `Caixa notas ${s}` })).id;
    await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 1 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
    const pago = async (nome: string, comFiscal: boolean, funcionario?: { login: string }) => {
      // Na compra do funcionário, o produto tem outro nome (o nome dele só no pedido, como o atendente digitaria).
      const p = await salvarProduto(db, socio, { nome: funcionario ? `Lanche ${s}` : nome, categoriaId: cat, precoCentavos: 2350, tipoProducaoId: tipo, tempoPreparoMin: 5 });
      // Códigos FICTÍCIOS, só no formato (nada de valor fiscal real).
      if (comFiscal) await salvarFiscalDoProduto(db, socio, { produtoId: p.id, ncm: "12345678", cfop: "1234", cst: "12", origem: "9" });
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: `Cliente ${nome}` });
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
      await enviarRodada(db, atendente, { pedidoId, rodadaId });
      const total = (await calcularConta(db, pedidoId)).totalCentavos;
      if (funcionario)
        await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: total, funcionario: { login: funcionario.login, senha: SENHA_DE_TESTE }, chave: ch() });
      else await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: total, recebidoCentavos: total, chave: ch() });
      return { pedidoId, produtoId: p.id, nome };
    };
    const semFiscal = await pago(`Suco sem NCM ${s}`, false);
    const comFiscal = await pago(`Bolo com NCM ${s}`, true);
    const descartavel = await pago(`Torta sem NCM ${s}`, false);
    // Rejeitada (sem NCM) para o caixa reenviar (decisão 0048, H2 de 18/12/2026).
    const doCaixa = await pago(`Pão sem NCM ${s}`, false);
    // Uma compra na conta de um funcionário (fictício): o nome do pedido é o dele.
    const loginFunc = `nf.tela.func.${s}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Func notas ${s}`, login: loginFunc, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const doFuncionario = await pago(`Func notas ${s}`, true, { login: loginFunc });
    await rodarFiscal(db, emissor, RAPIDO);
    const nota = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM fiscal_documento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    console.log(
      JSON.stringify({
        caixa: login,
        rejeitada: { ...semFiscal, notaId: await nota(semFiscal.pedidoId), rotulo: `Balcão: Cliente ${semFiscal.nome}` },
        autorizada: { ...comFiscal, notaId: await nota(comFiscal.pedidoId), rotulo: `Balcão: Cliente ${comFiscal.nome}` },
        descartavel: { ...descartavel, notaId: await nota(descartavel.pedidoId), rotulo: `Balcão: Cliente ${descartavel.nome}` },
        doCaixa: { ...doCaixa, notaId: await nota(doCaixa.pedidoId), rotulo: `Balcão: Cliente ${doCaixa.nome}` },
        doFuncionario: { ...doFuncionario, notaId: await nota(doFuncionario.pedidoId), rotulo: `Pedido ${doFuncionario.pedidoId}` },
      }),
    );
  } else if (modo === "rodar") {
    console.log(JSON.stringify(await rodarFiscal(db, emissor, RAPIDO)));
  } else if (modo === "desligar") {
    await salvarConfigFiscal(db, socio, { ...config, emissaoLigada: false, prazoCancelamentoMinutos: null }, emissor);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT d.pedido_id, 'cancelado', ${socio.usuarioId} FROM fiscal_documento d
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      SELECT x.id, 0, '{}', 0, '{}', 'fim-nf-' || x.id, x.operador_id FROM caixa_sessao x JOIN usuario u ON u.id = x.operador_id
      WHERE x.fechada_em IS NULL AND u.login LIKE 'nf.tela.cx.%'`.execute(db);
    await sql`UPDATE caixa_sessao x SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = x.operador_id AND x.fechada_em IS NULL AND u.login LIKE 'nf.tela.cx.%'`.execute(db);
  } else throw new Error("uso: notas-fiscais-dados.ts preparar|rodar|desligar");
} finally {
  await db.destroy();
}
