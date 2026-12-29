/**
 * Convênio de almoço para empresas (E21 parte 4; S9; decisão 0047; migração 0064), contra PostgreSQL real: desconto
 * percentual e fixo em centavos; fora do dia, do horário, da categoria e do canal = sem desconto; limite por dia e por mês
 * (também com duas compras ao mesmo tempo, em conexões separadas); "vale o maior" com o desconto de funcionário e a
 * promoção; mudar o convênio não muda pedido antigo; identificação errada recusada e registrada (sem o documento);
 * fatura da empresa no caixa (só o caixa marca Pago) e a fatura mensal: soma = consumo, fechamento idempotente, quitação,
 * estorno de um pedido na fatura; permissões no servidor (quem cadastra, quem vê a fatura; gerente não sócio recusado).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  acrescentarPessoasEmLote,
  agoraNaLoja,
  aplicarConvenio,
  aplicarDesconto,
  aplicarDescontoFuncionario,
  calcularConta,
  cancelarItemEnviado,
  consultarAuditoria,
  conveniosNoCaixa,
  criarTerminal,
  cpfFicticio, criarUsuario,
  dividirConta,
  foraDaRegra,
  enviarRodada,
  estornarPagamento,
  estornarQuitacaoDaFatura,
  extratoDaFatura,
  faturasDoMes,
  fecharCaixa,
  fecharFatura,
  lancarItem,
  linhasDoFechamento,
  listarConvenios,
  quitarFatura,
  relatorioDoFechamento,
  reais,
  receberPagamento,
  resumoDasRegras,
  salvarCategoria,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  totaisDasLinhas,
  verConvenio,
  LIMITES_DO_CONVENIO,
  type Ator,
  type RegrasDoConvenio,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let outro: Banco;
let gerente: Ator;
let dono: Ator;
let admin: Ator;
let financeiro: Ator;
let contador: Ator;
let supervisorAtor: Ator;
let atendente: Ator;
let caixa: Ator;
let caixa2: Ator;
/** Só para o teste das tentativas erradas (fica bloqueado 10 minutos). */
let caixa3: Ator;
let sessaoId: number;
let almoco: number;
let bebidas: number;
let tipo: number;
let hoje: { data: string; diaDaSemana: number; hora: string; mes: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-conv-${s}-${++n}`;
const sup = { login: `conv.sup.${s}`, senha: SENHA_DE_TESTE };
const ana = { login: `conv.ana.${s}`, senha: SENHA_DE_TESTE };
const criados: number[] = [];
// CPFs fictícios válidos (gerados para teste; não são de ninguém).
const CPF_MARIA = "529.982.247-25";
const CPF_JOAO = "111.444.777-35";
const CPF_LIA = "390.533.447-05";

async function produto(preco: number, categoriaId: number) {
  return (await salvarProduto(db, gerente, { nome: `Conv ${s} ${++n}`, categoriaId, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
}

/** Pedido enviado à cozinha com os itens (preço, categoria). */
async function pedido(itens: [number, number][], comoMesa: "balcao" | "retirada" = "balcao") {
  const { pedidoId } = await abrirPedido(db, atendente, comoMesa === "retirada" ? { tipo: "retirada", nome: "Cliente conv" } : { tipo: "balcao" });
  criados.push(pedidoId);
  let rodadaId = 0;
  for (const [preco, cat] of itens) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId: await produto(preco, cat), quantidade: 1 })).rodadaId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

/** Pedido com um item de várias unidades (para a alteração de quantidade) e uma bebida de R$ 10, de outra pessoa. */
async function pedidoComQuantidade(preco: number, quantidade: number) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  criados.push(pedidoId);
  await lancarItem(db, atendente, { pedidoId, produtoId: await produto(preco, almoco), quantidade });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: await produto(1000, bebidas), quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

const base = (mudar: Partial<RegrasDoConvenio> = {}): RegrasDoConvenio => ({
  empresa: `Empresa ${s} ${++n}`,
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
  quemPaga: "pessoa",
  limite: null,
  canais: ["salao", "balcao", "retirada"],
  unidadesOnline: 1,
  ...mudar,
});

async function convenioCom(regras: RegrasDoConvenio, pessoas: { nome: string; cpf?: string; codigo?: string }[] = [{ nome: "Maria Souza", cpf: CPF_MARIA }]) {
  const c = await salvarConvenio(db, dono, { regras });
  for (const p of pessoas) await salvarPessoaDoConvenio(db, dono, { convenioId: c.id, ...p });
  return c.id;
}

beforeAll(async () => {
  db = bancoDeTeste();
  outro = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  dono = await atorDoCargo(db, "dono");
  admin = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  contador = await atorDoCargo(db, "contador");
  supervisorAtor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup conv ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Ana conv ${s}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" });
  almoco = (await salvarCategoria(db, gerente, { nome: `Almoço ${s}` })).id;
  bebidas = (await salvarCategoria(db, gerente, { nome: `Bebidas ${s}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa conv ${s}`, area: "cozinha" })).id;
  for (const [i, login] of [`conv.cx.${s}.1`, `conv.cx.${s}.2`].entries()) {
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa conv ${s} ${i}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const a = await atorDoCargo(db, "caixa", login);
    const t = (await criarTerminal(db, gerente, { nome: `Conv ${s} ${i}` })).id;
    const sessao = (await abrirCaixa(db, a, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() })).sessao!.id;
    if (i === 0) {
      caixa = a;
      sessaoId = sessao;
    } else caixa2 = a;
  }
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa conv ${s} 3`, login: `conv.cx.${s}.3`, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa3 = await atorDoCargo(db, "caixa", `conv.cx.${s}.3`);
  hoje = await agoraNaLoja(db, caixa.unidadeId!);
});

afterAll(async () => {
  // Não polui os outros arquivos (o banco de teste é o mesmo): os pedidos daqui são encerrados e os caixas, fechados.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT x.id, 0, '{}', 0, '{}', 'fim-conv-' || x.id, x.operador_id FROM caixa_sessao x JOIN usuario u ON u.id = x.operador_id
    WHERE x.fechada_em IS NULL AND u.login LIKE ${`conv.cx.${s}.%`}`.execute(db);
  await sql`UPDATE caixa_sessao x SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = x.operador_id AND x.fechada_em IS NULL AND u.login LIKE ${`conv.cx.${s}.%`}`.execute(db);
  await outro.destroy();
  await db.destroy();
});

describe("cadastro do convênio", () => {
  it("o resumo das regras (histórico e auditoria) escreve o limite com 'R$' maiúsculo", async () => {
    const limites: [RegrasDoConvenio["limite"], string][] = [
      [null, "sem limite"],
      [{ tipo: "valor", valor: 100000, periodo: "mes" }, `até ${reais(100000)} por mês, por pessoa`],
      [{ tipo: "valor", valor: 5000, periodo: "dia" }, `até ${reais(5000)} por dia, por pessoa`],
      [{ tipo: "quantidade", valor: 1, periodo: "dia" }, "até 1 compra por dia, por pessoa"],
      [{ tipo: "quantidade", valor: 20, periodo: "mes" }, "até 20 compras por mês, por pessoa"],
    ];
    for (const [limite, texto] of limites) {
      expect(resumoDasRegras(base({ limite }))).toBe(
        `10% de desconto; todos os produtos, todos os dias; identificação: cpf; a pessoa paga na hora; ${texto}; salão (mesa), balcão, retirada`,
      );
    }
    const c = await salvarConvenio(db, dono, { regras: base({ limite: { tipo: "valor", valor: 100000, periodo: "mes" } }) });
    expect(c.historico[0]!.resumo).toContain("até R$ 1.000,00 por mês");
    const auditado = await sql<{ regras: string }>`SELECT detalhes ->> 'regras' AS regras FROM auditoria WHERE acao = 'convenios.gerenciar' AND alvo_tipo = 'convenio' AND alvo_id = ${String(c.id)}`.execute(db);
    expect(auditado.rows.map((x) => x.regras)).toEqual([c.historico[0]!.resumo]);
  });

  it("sócios e administrador cadastram; gerente (não sócio), financeiro, caixa e supervisor são recusados e ficam na auditoria", async () => {
    const c = await salvarConvenio(db, admin, { regras: base({ cnpj: "11.222.333/0001-81" }) });
    expect(c).toMatchObject({ versao: 1, situacao: "vigente", cnpj: "11222333000181" });
    for (const quem of [gerente, financeiro, caixa, supervisorAtor, contador]) {
      expect((await erroDe(salvarConvenio(db, quem, { regras: base() }))).codigo).toBe("sem_permissao");
      expect((await erroDe(listarConvenios(db, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(salvarPessoaDoConvenio(db, quem, { convenioId: c.id, nome: "Pessoa X" }))).codigo).toBe("sem_permissao");
    }
    const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND acao = 'convenios.gerenciar' AND resultado = 'recusado'`.execute(db);
    expect(recusa.rows[0]!.n).toBeGreaterThanOrEqual(3);
    expect((await erroDe(salvarConvenio(db, dono, { regras: base({ cnpj: "11.222.333/0001-00" }) }))).message).toMatch(/CNPJ inválido/);
    expect((await erroDe(salvarConvenio(db, dono, { regras: base({ dias: [] }) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(salvarConvenio(db, dono, { regras: base({ horario: { inicio: "14:00", fim: "11:00" } }) }))).codigo).toBe("dados_invalidos");
  });

  it("cada mudança é uma versão com motivo; sem mudança, nada é gravado; o histórico guarda tudo", async () => {
    const regras = base();
    const c = await salvarConvenio(db, dono, { regras });
    expect((await salvarConvenio(db, dono, { id: c.id, regras })).versao).toBe(1);
    expect((await erroDe(salvarConvenio(db, dono, { id: c.id, regras: { ...regras, desconto: { tipo: "porcento", porcento: 20 } } }))).message).toMatch(/motivo/);
    const v2 = await salvarConvenio(db, dono, { id: c.id, regras: { ...regras, desconto: { tipo: "porcento", porcento: 20 } }, motivo: "Renegociado em dezembro" });
    expect(v2.versao).toBe(2);
    expect(v2.historico.map((h) => h.versao)).toEqual([2, 1]);
    expect(v2.historico[0]).toMatchObject({ motivo: "Renegociado em dezembro" });
    expect(v2.historico[0]!.resumo).toMatch(/20% de desconto/);
    // Nada se apaga nem se altera no banco.
    await expect(sql`UPDATE convenio_versao SET empresa = 'x' WHERE convenio_id = ${c.id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM convenio_versao WHERE convenio_id = ${c.id}`.execute(db)).rejects.toThrow();
  });

  it("lista de pessoas: CPF guardado só como resumo e o final; repetido recusado; ver a lista fica na auditoria", async () => {
    const id = await convenioCom(base(), []);
    const lista = await salvarPessoaDoConvenio(db, dono, { convenioId: id, nome: "Maria Souza", cpf: CPF_MARIA });
    expect(lista).toEqual([expect.objectContaining({ nome: "Maria Souza", cpfFinal: "25", ativa: true })]);
    expect((await erroDe(salvarPessoaDoConvenio(db, dono, { convenioId: id, nome: "Outra Maria", cpf: CPF_MARIA }))).message).toMatch(/CPF já está na lista/);
    expect((await erroDe(salvarPessoaDoConvenio(db, dono, { convenioId: id, nome: "maria  SOUZA", cpf: CPF_JOAO }))).message).toMatch(/Já há Maria Souza/);
    expect((await erroDe(salvarPessoaDoConvenio(db, dono, { convenioId: id, nome: "João", cpf: "123.456.789-00" }))).message).toMatch(/CPF inválido/);
    // Lote: tudo ou nada, com a linha do erro.
    expect((await erroDe(acrescentarPessoasEmLote(db, dono, { convenioId: id, pessoas: [{ nome: "João Lima", cpf: CPF_JOAO }, { nome: "Lia Reis", cpf: "000" }] }))).message).toMatch(/Linha 2/);
    const depois = await acrescentarPessoasEmLote(db, dono, { convenioId: id, pessoas: [{ nome: "João Lima", cpf: CPF_JOAO }, { nome: "Lia Reis", cpf: CPF_LIA }] });
    expect(depois.filter((p) => p.ativa)).toHaveLength(3);
    // Nenhum CPF em texto no banco (nem nas versões, nem na auditoria).
    const texto = await sql<{ t: string }>`SELECT string_agg(v::text, ' ') AS t FROM convenio_pessoa_versao v JOIN convenio_pessoa p ON p.id = v.pessoa_id WHERE p.convenio_id = ${id}`.execute(db);
    for (const cpf of [CPF_MARIA, CPF_JOAO, CPF_LIA]) expect(texto.rows[0]!.t).not.toContain(cpf.replace(/\D/g, ""));
    const aud = await sql<{ t: string }>`SELECT coalesce(string_agg(detalhes::text, ' '), '') AS t FROM auditoria WHERE alvo_tipo = 'convenio' AND alvo_id = ${String(id)}`.execute(db);
    for (const cpf of [CPF_MARIA, CPF_JOAO, CPF_LIA]) expect(aud.rows[0]!.t).not.toContain(cpf.replace(/\D/g, ""));
    // Saiu da lista: fica registrado (nada se apaga) e o nome volta a poder ser usado.
    const maria = depois.find((p) => p.nome === "Maria Souza")!;
    const semMaria = await salvarPessoaDoConvenio(db, dono, { convenioId: id, pessoaId: maria.id, nome: "Maria Souza", ativa: false });
    expect(semMaria.find((p) => p.id === maria.id)).toMatchObject({ ativa: false, cpfFinal: "25" });
    const d = await verConvenio(db, admin, { id });
    expect(d.pessoasAtivas).toBe(2);
    const leitura = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${admin.usuarioId} AND alvo_tipo = 'convenio' AND alvo_id = ${String(id)} AND detalhes ->> 'operacao' = 'ver_pessoas_convenio'`.execute(db);
    expect(leitura.rows[0]!.n).toBe(1);
  });
});

describe("no caixa", () => {
  it("desconto percentual em centavos (meio centavo arredonda para cima) e o pedido guarda a versão, a pessoa e o motivo", async () => {
    const id = await convenioCom(base());
    const p = await pedido([[3335, almoco]]);
    const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    // 10% de 33,35 = 3,335 -> 3,34.
    expect(c.desconto).toMatchObject({ tipo: "convenio", porcento: 10, centavos: 334, convenio: { id, versao: 1, pessoa: "Maria Souza", quemPaga: "pessoa" } });
    expect(c.totalCentavos).toBe(3001);
    // O motivo gravado é neutro (aparece para o gerente no fechamento); a empresa e a pessoa ficam no convênio da conta.
    expect(c.desconto!.motivo).toBe("Convênio de empresa");
    expect(c.limiteTexto).toBeNull();
    const d = (await sql<{ convenio_valor_centavos: number; convenio_dia: string; por: number }>`SELECT convenio_valor_centavos, to_char(convenio_dia, 'YYYY-MM-DD') AS convenio_dia, por FROM pedido_desconto WHERE pedido_id = ${p}`.execute(db)).rows[0]!;
    expect(d).toEqual({ convenio_valor_centavos: 3001, convenio_dia: hoje.data, por: caixa.usuarioId });
    // A pessoa paga na hora, com o desconto (só o caixa marca Pago).
    expect((await receberPagamento(db, caixa, { pedidoId: p, forma: "pix", valorCentavos: 3001, chave: ch() })).quitada).toBe(true);
  });

  it("desconto de valor fixo só sobre os itens das categorias do acordo (nunca mais do que eles)", async () => {
    const id = await convenioCom(base({ desconto: { tipo: "valor", valorCentavos: 500 }, categorias: [almoco], identificacao: "codigo" }), [{ nome: "Maria Souza", codigo: "crach-0042" }]);
    const p = await pedido([[2000, almoco], [1000, bebidas]]);
    const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { codigo: "CRACH 0042" }, chave: ch() });
    expect(c).toMatchObject({ itensCentavos: 3000, desconto: { tipo: "convenio", valorFixoCentavos: 500, centavos: 500, convenio: { elegivelCentavos: 2000 } }, totalCentavos: 2500 });
    const pequeno = await pedido([[300, almoco], [1000, bebidas]]);
    expect((await aplicarConvenio(db, caixa, { pedidoId: pequeno, convenioId: id, identificacao: { codigo: "crach0042" }, chave: ch() })).desconto!.centavos).toBe(300);
  });

  it("fora do dia, do horário, da categoria ou do canal: sem desconto", async () => {
    const outros = [0, 1, 2, 3, 4, 5, 6].filter((x) => x !== hoje.diaDaSemana);
    const semHoje = await convenioCom(base({ dias: outros }));
    const p = await pedido([[2000, almoco]]);
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: semHoje, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/não vale/);
    // Um horário de uma hora que não é o de agora.
    const h = Number(hoje.hora.slice(0, 2));
    const ini = (h + 2) % 22;
    const horario = { inicio: `${String(ini).padStart(2, "0")}:00`, fim: `${String(ini + 1).padStart(2, "0")}:00` };
    const foraDaHora = await convenioCom(base({ horario }));
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: foraDaHora, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/Fora do horário/);
    const soAlmoco = await convenioCom(base({ categorias: [almoco] }));
    const soBebida = await pedido([[800, bebidas]]);
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: soBebida, convenioId: soAlmoco, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/Nenhum item/);
    const soSalao = await convenioCom(base({ canais: ["salao"] }));
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: soSalao, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/não vale em balcão/);
    const suspenso = await convenioCom(base({ ativo: false }));
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: suspenso, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/suspenso/);
    expect((await calcularConta(db, p)).desconto).toBeNull();
    // O caixa vê o convênio fora do dia com o motivo; o suspenso nem aparece. Nenhum traz a lista de pessoas.
    const lista = await conveniosNoCaixa(db, caixa);
    expect(lista.find((c) => c.id === semHoje)!.foraAgora).toMatch(/não vale/);
    expect(lista.find((c) => c.id === suspenso)).toBeUndefined();
    expect(JSON.stringify(lista)).not.toContain("Maria");
  });

  it("identificação errada é recusada e registrada sem o documento; modo errado e pessoa fora da lista também; depois de 5 erros, bloqueia", async () => {
    const id = await convenioCom(base());
    const p = await pedido([[2000, almoco]]);
    const e = await erroDe(aplicarConvenio(db, caixa3, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_JOAO }, chave: ch() }));
    expect(e).toMatchObject({ codigo: "sem_permissao" });
    expect(e.message).toMatch(/Não encontrado na lista/);
    const r = (await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria WHERE usuario_id = ${caixa3.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'convenio' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(r.detalhes).toMatchObject({ operacao: "identificar_convenio", modo: "cpf", pedidoId: p });
    expect(JSON.stringify(r.detalhes)).not.toContain("11144477735");
    expect((await erroDe(aplicarConvenio(db, caixa3, { pedidoId: p, convenioId: id, identificacao: { nome: "Maria Souza" }, chave: ch() }))).codigo).toBe("dados_invalidos");
    for (let i = 0; i < 4; i++) await erroDe(aplicarConvenio(db, caixa3, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_LIA }, chave: ch() }));
    expect((await erroDe(aplicarConvenio(db, caixa3, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).codigo).toBe("bloqueado");
    expect((await calcularConta(db, p)).desconto).toBeNull();
  });

  it("nome na lista: busca exata sem acento e sem diferença de maiúsculas; quem saiu da lista não tem desconto", async () => {
    const id = await convenioCom(base({ identificacao: "lista" }), [{ nome: "José Antônio Silva" }, { nome: "Rita Gomes" }]);
    const p = await pedido([[1000, almoco]]);
    expect((await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { nome: "jose antonio  SILVA" }, chave: ch() })).desconto!.centavos).toBe(100);
    const rita = (await verConvenio(db, dono, { id })).pessoas.find((x) => x.nome === "Rita Gomes")!;
    await salvarPessoaDoConvenio(db, dono, { convenioId: id, pessoaId: rita.id, nome: "Rita Gomes", ativa: false });
    const q = await pedido([[1000, almoco]]);
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: q, convenioId: id, identificacao: { nome: "Rita Gomes" }, chave: ch() }))).message).toMatch(/Não encontrado/);
  });

  it("vale o maior: não acumula com o desconto de funcionário nem com a promoção; o pedido guarda qual venceu e por quê", async () => {
    const dez = await convenioCom(base());
    const vinte = await convenioCom(base({ desconto: { tipo: "porcento", porcento: 20 } }));
    // Funcionário (15%) primeiro: o convênio de 10% perde.
    const a = await pedido([[4000, almoco]]);
    await aplicarDescontoFuncionario(db, caixa, { pedidoId: a, identificacao: ana, chave: ch() });
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: a, convenioId: dez, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/vale o maior/);
    expect((await calcularConta(db, a)).totalCentavos).toBe(3400);
    // Convênio de 20% vence o funcionário (15%); o de funcionário depois perde.
    const c = await aplicarConvenio(db, caixa, { pedidoId: a, convenioId: vinte, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    expect(c.totalCentavos).toBe(3200);
    expect(c.desconto!.motivo).toMatch(/maior que o desconto anterior de R\$ 6,00/);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId: a, identificacao: ana, chave: ch() }))).message).toMatch(/vale o maior/);
    // Promoção de 5% não substitui o convênio maior; uma de 25% substitui.
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId: a, tipo: "porcento", porcento: 5, motivo: "Promoção", autorizacao: sup, chave: ch() }))).message).toMatch(/convênio .* é maior/);
    expect((await aplicarDesconto(db, caixa, { pedidoId: a, tipo: "porcento", porcento: 25, motivo: "Promoção", autorizacao: sup, chave: ch() })).totalCentavos).toBe(3000);
    // Promoção de 10% antes: o convênio de 20% vence e o motivo diz por quê.
    const b = await pedido([[4000, almoco]]);
    await aplicarDesconto(db, caixa, { pedidoId: b, tipo: "porcento", porcento: 10, motivo: "Promoção", autorizacao: sup, chave: ch() });
    const cb = await aplicarConvenio(db, caixa, { pedidoId: b, convenioId: vinte, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    expect(cb).toMatchObject({ totalCentavos: 3200, desconto: { tipo: "convenio" } });
    expect(cb.desconto!.motivo).toMatch(/maior que o desconto anterior de R\$ 4,00/);
  });

  it("mudar o convênio depois não muda o pedido antigo (ele guarda a versão que valeu)", async () => {
    const regras = base();
    const id = await convenioCom(regras);
    const antigo = await pedido([[1000, almoco]]);
    await aplicarConvenio(db, caixa, { pedidoId: antigo, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    await salvarConvenio(db, dono, { id, regras: { ...regras, desconto: { tipo: "valor", valorCentavos: 400 } }, motivo: "Mudou para valor fixo" });
    const novo = await pedido([[1000, almoco]]);
    expect((await aplicarConvenio(db, caixa, { pedidoId: novo, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() })).desconto).toMatchObject({ centavos: 400, convenio: { versao: 2 } });
    expect((await calcularConta(db, antigo)).desconto).toMatchObject({ porcento: 10, centavos: 100, convenio: { versao: 1 } });
  });

  it("limite por dia em valor e por mês em quantidade, por pessoa", async () => {
    const porDia = await convenioCom(base({ limite: { periodo: "dia", tipo: "valor", valor: 3000 } }));
    const a = await pedido([[2000, almoco]]);
    expect((await aplicarConvenio(db, caixa, { pedidoId: a, convenioId: porDia, identificacao: { cpf: CPF_MARIA }, chave: ch() })).limiteTexto).toBe("Limite do dia: R$ 18,00 de R$ 30,00.");
    const c = await pedido([[1000, almoco]]);
    expect((await aplicarConvenio(db, caixa, { pedidoId: c, convenioId: porDia, identificacao: { cpf: CPF_MARIA }, chave: ch() })).limiteTexto).toMatch(/R\$ 27,00 de R\$ 30,00/);
    const b = await pedido([[500, almoco]]);
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: b, convenioId: porDia, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/Passa do limite do dia .*já usou R\$ 27,00 de R\$ 30,00/);
    expect((await calcularConta(db, b)).desconto).toBeNull();
    // Tirar o convênio de um pedido devolve o limite.
    await aplicarDesconto(db, caixa, { pedidoId: c, tipo: "nenhum", motivo: "Errado", autorizacao: sup, chave: ch() });
    expect((await aplicarConvenio(db, caixa, { pedidoId: b, convenioId: porDia, identificacao: { cpf: CPF_MARIA }, chave: ch() })).desconto!.centavos).toBe(50);

    const porMes = await convenioCom(base({ limite: { periodo: "mes", tipo: "quantidade", valor: 2 } }));
    for (let i = 0; i < 2; i++) await aplicarConvenio(db, caixa, { pedidoId: await pedido([[1000, almoco]]), convenioId: porMes, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: await pedido([[1000, almoco]]), convenioId: porMes, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(
      /já usou 2 de 2 compras do limite do mês/,
    );
  });

  it("duas compras ao mesmo tempo da mesma pessoa, em conexões separadas, não passam do limite", async () => {
    for (const limite of [
      { periodo: "dia" as const, tipo: "quantidade" as const, valor: 1 },
      { periodo: "mes" as const, tipo: "valor" as const, valor: 1000 },
    ]) {
      const id = await convenioCom(base({ limite }));
      const [a, b] = [await pedido([[1000, almoco]]), await pedido([[1000, almoco]])];
      const r = await Promise.allSettled([
        aplicarConvenio(db, caixa, { pedidoId: a, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() }),
        aplicarConvenio(outro, caixa2, { pedidoId: b, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect(recusa.reason).toBeInstanceOf(ErroDeRegra);
      expect(String(recusa.reason.message)).toMatch(/limite/);
      const usados = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto d JOIN convenio_versao v ON v.id = d.convenio_versao_id WHERE v.convenio_id = ${id}`.execute(db);
      expect(usados.rows[0]!.n).toBe(1);
    }
  });

  it("conta dividida não usa o convênio; o delivery fica gravado e a regra já responde por ele (ponto de encaixe da E26)", async () => {
    const regras = base({ canais: ["salao", "balcao", "retirada", "delivery"] });
    const id = await convenioCom(regras);
    const p = await pedido([[1000, almoco]]);
    await dividirConta(db, caixa, { pedidoId: p, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/conta está dividida/);
    expect((await verConvenio(db, dono, { id })).canais).toContain("delivery");
    expect(foraDaRegra(regras, hoje, "delivery")).toBeNull();
    expect(foraDaRegra(base(), hoje, "delivery")).toMatch(/não vale em delivery/);
  });
});

describe("revisão: só a compra da pessoa, o que o gerente vê, tentativas em paralelo e o tamanho da lista", () => {
  it("comanda com 3 almoços: o caixa marca os itens da pessoa; desconto, limite e fatura só sobre eles; dividir é recusado", async () => {
    const id = await convenioCom(base({ quemPaga: "empresa", limite: { periodo: "dia", tipo: "quantidade", valor: 1 }, categorias: [almoco] }));
    const p = await pedido([[3000, almoco], [3000, almoco], [3000, almoco], [800, bebidas]]);
    const linhas = (await calcularConta(db, p)).linhas;
    // Sem marcar, com mais de um item que vale: recusado (não cai na comanda inteira).
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/Marque os itens de Maria Souza/);
    const bebida = linhas.find((l) => l.unitarioCentavos === 800)!;
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, itens: [{ itemId: bebida.itemId, quantidade: 1 }], chave: ch() }))).message).toMatch(/não está no convênio/);
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, itens: [{ itemId: linhas[0]!.itemId, quantidade: 2 }], chave: ch() }))).message).toMatch(/Quantidade maior/);
    const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, itens: [{ itemId: linhas[0]!.itemId, quantidade: 1 }], chave: ch() });
    expect(c.desconto).toMatchObject({ tipo: "convenio", centavos: 300, convenio: { elegivelCentavos: 3000, faturaDisponivelCentavos: 2700 } });
    expect(c.totalCentavos).toBe(9800 - 300);
    expect(c.limiteTexto).toBe("Limite do dia: 1 de 1 compra.");
    // Dividir a conta com convênio: recusado (tire o convênio antes).
    expect((await erroDe(dividirConta(db, caixa, { pedidoId: p, regras: [{ itemId: null, modo: "iguais", pagadores: ["Maria", "Bia", "Caio"], pesos: null }], chave: ch() }))).message).toMatch(
      /tire o convênio antes de dividir/,
    );
    // A fatura paga só a compra da Maria; o resto, na hora.
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 2701, chave: ch() }))).message).toMatch(/cabem só R\$ 27,00/);
    await receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 2700, chave: ch() });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 100, chave: ch() }))).message).toMatch(/Nada mais desta conta vai para a fatura/);
    // O limite de 1 compra por dia foi usado por esta compra.
    expect((await erroDe(aplicarConvenio(db, caixa, { pedidoId: await pedido([[3000, almoco]]), convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() }))).message).toMatch(/já usou 1 de 1 compra/);
  });

  it("depois de alguém ter pago: o convênio que deixaria a parte dele menor do que pagou é recusado e nada fica gravado; sem isso, entra", async () => {
    const conv = await convenioCom(base({ desconto: { tipo: "porcento", porcento: 20 }, identificacao: "lista" }), [{ nome: "Beto Souza" }]);
    const daMesa = async () => {
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
      criados.push(pedidoId);
      const doCliente = async (cliente: string) => lancarItem(db, atendente, { pedidoId, produtoId: await produto(5000, almoco), quantidade: 1, cliente });
      await doCliente("Ana");
      const { itemId, rodadaId } = await doCliente("Beto");
      await enviarRodada(db, atendente, { pedidoId, rodadaId });
      return { pedidoId, doBeto: itemId };
    };
    const pagar = (pedidoId: number, pagador: string, valorCentavos: number) =>
      receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos, recebidoCentavos: valorCentavos, pagador, chave: ch() });
    const convenio = (p: { pedidoId: number; doBeto: number }) =>
      aplicarConvenio(db, caixa, { pedidoId: p.pedidoId, convenioId: conv, identificacao: { nome: "Beto Souza" }, itens: [{ itemId: p.doBeto, quantidade: 1 }], chave: ch() });
    const gravado = async (pedidoId: number) =>
      (await sql<{ descontos: number; auditoria: number }>`SELECT (SELECT count(*)::int FROM pedido_desconto WHERE pedido_id = ${pedidoId}) AS descontos,
        (SELECT count(*)::int FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(pedidoId)} AND detalhes ->> 'operacao' = 'desconto_convenio') AS auditoria`.execute(db)).rows[0]!;

    // A Ana pagou a parte dela inteira (R$ 50,00): com R$ 10,00 de convênio repartidos na conta, a parte dela cairia para R$ 45,00.
    const paga = await daMesa();
    await pagar(paga.pedidoId, "Ana", 5000);
    const e = await erroDe(convenio(paga));
    expect([e.codigo, e.message]).toEqual(["conflito", `Ana já pagou ${reais(5000)}: com este desconto a parte dele ficaria menor. Estorne antes.`]);
    expect(await gravado(paga.pedidoId)).toEqual({ descontos: 0, auditoria: 0 });
    expect(await calcularConta(db, paga.pedidoId)).toMatchObject({ desconto: null, totalCentavos: 10000, pagoCentavos: 5000 });
    // A mesma conta do desconto comum, a mesma recusa, com a mesma mensagem.
    const comum = await erroDe(aplicarDesconto(db, caixa, { pedidoId: paga.pedidoId, tipo: "valor", valorCentavos: 1000, motivo: "Mesma conta", autorizacao: sup, chave: ch() }));
    expect(comum.message).toBe(e.message);

    // Quem pagou menos do que a parte que sobra não impede; sem ninguém pago, também não.
    const emParte = await daMesa();
    await pagar(emParte.pedidoId, "Ana", 4500);
    expect(await convenio(emParte)).toMatchObject({ totalCentavos: 9000, saldoCentavos: 4500 });
    expect(await convenio(await daMesa())).toMatchObject({ totalCentavos: 9000, saldoCentavos: 9000 });
  });

  it("o total com o convênio e a taxa de serviço (metade do centavo para cima) não fica abaixo do já pago, no centavo", async () => {
    const conv = await convenioCom(base({ desconto: { tipo: "valor", valorCentavos: 500 } }));
    // Itens de R$ 50,05 menos R$ 5,00 = R$ 45,05; 10% de serviço = 450,5 centavos, que viram R$ 4,51: total de R$ 49,56.
    for (const [pago, aceito] of [[4956, true], [4957, false]] as const) {
      const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por, servico_porcento) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}, 10) RETURNING id`.execute(db)).rows[0]!.id;
      criados.push(pedidoId);
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: await produto(5005, almoco), quantidade: 1 });
      await enviarRodada(db, atendente, { pedidoId, rodadaId });
      await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: pago, recebidoCentavos: pago, chave: ch() });
      const aplicar = aplicarConvenio(db, caixa, { pedidoId, convenioId: conv, identificacao: { cpf: CPF_MARIA }, chave: ch() });
      if (aceito) expect(await aplicar).toMatchObject({ servicoCentavos: 451, totalCentavos: 4956, saldoCentavos: 0 });
      else expect((await erroDe(aplicar)).message).toBe("Já foram pagos R$ 49,57: o total não pode ficar abaixo disso. Estorne um pagamento antes.");
    }
  });

  it("cancelar item marcado (inteiro ou parte) depois de pagar na fatura é recusado; item de outra pessoa, não", async () => {
    const id = await convenioCom(base({ quemPaga: "empresa" }));
    // Comanda com 3 almoços de R$ 30: a Maria marca 2; a fatura recebe R$ 54 (o terceiro ainda não foi pago).
    const p = await pedido([[3000, almoco], [3000, almoco], [3000, almoco]]);
    const [um, dois, tres] = (await calcularConta(db, p)).linhas;
    const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, itens: [{ itemId: um!.itemId, quantidade: 1 }, { itemId: dois!.itemId, quantidade: 1 }], chave: ch() });
    expect(c.desconto).toMatchObject({ centavos: 600, convenio: { faturaDisponivelCentavos: 5400 } });
    await receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 5400, chave: ch() });
    const cancelar = (itemId: number, quantidade?: number) =>
      cancelarItemEnviado(db, supervisorAtor, { pedidoId: p, pedidoItemId: itemId, ...(quantidade ? { quantidade } : {}), materialServe: false, motivoTipo: "cliente_trocou", motivo: "Desistiu", chave: ch() });
    expect((await erroDe(cancelar(dois!.itemId))).message).toMatch(/estorne o pagamento na fatura da empresa antes de cancelar este item/);
    expect((await calcularConta(db, p)).linhas).toHaveLength(3);
    // O item que não é da Maria sai (a fatura continua cabendo na compra dela).
    await cancelar(tres!.itemId);
    expect((await calcularConta(db, p)).desconto).toMatchObject({ centavos: 600, convenio: { elegivelCentavos: 6000 } });
    // Alteração de quantidade: item marcado com 2 unidades, a fatura paga as 2; tirar 1 é recusado.
    const comDuas = await pedidoComQuantidade(2000, 2);
    const l2 = (await calcularConta(db, comDuas)).linhas.find((l) => l.quantidade === 2)!;
    await aplicarConvenio(db, caixa, { pedidoId: comDuas, convenioId: id, identificacao: { cpf: CPF_MARIA }, itens: [{ itemId: l2.itemId, quantidade: 2 }], chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: comDuas, forma: "fatura_empresa", valorCentavos: 3600, chave: ch() });
    expect((await erroDe(cancelarItemEnviado(db, supervisorAtor, { pedidoId: comDuas, pedidoItemId: l2.itemId, quantidade: 1, materialServe: false, motivoTipo: "cliente_trocou", motivo: "Só um", chave: ch() }))).message).toMatch(
      /estorne o pagamento na fatura da empresa antes de cancelar este item/,
    );
    // Depois de estornar o pagamento na fatura, cancela.
    const pg = (await calcularConta(db, comDuas)).pagamentos.find((x) => x.forma === "fatura_empresa")!;
    await estornarPagamento(db, caixa, { pagamentoId: pg.id, motivo: "Mudou a quantidade", autorizacao: sup });
    await cancelarItemEnviado(db, supervisorAtor, { pedidoId: comDuas, pedidoItemId: l2.itemId, quantidade: 1, materialServe: false, motivoTipo: "cliente_trocou", motivo: "Só um", chave: ch() });
    expect((await calcularConta(db, comDuas)).desconto).toMatchObject({ centavos: 200, convenio: { faturaDisponivelCentavos: 1800 } });
  });

  it("o gerente (não sócio) lê o fechamento e a auditoria sem a empresa, a pessoa e o limite", async () => {
    const login = `conv.cx.${s}.4`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa conv ${s} 4`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const cx = await atorDoCargo(db, "caixa", login);
    const t = (await criarTerminal(db, gerente, { nome: `Conv ${s} 4` })).id;
    const sessao = (await abrirCaixa(db, cx, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, cx)).checklist, chave: ch() })).sessao!.id;
    const regras = base({ quemPaga: "empresa", limite: { periodo: "dia", tipo: "valor", valor: 5000 } });
    const id = await convenioCom(regras, [{ nome: "Pessoa Sigilosa", cpf: CPF_LIA }]);
    const p = await pedido([[2000, almoco]]);
    const c = await aplicarConvenio(db, cx, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_LIA }, chave: ch() });
    await receberPagamento(db, cx, { pedidoId: p, forma: "fatura_empresa", valorCentavos: c.totalCentavos, chave: ch() });
    await fecharCaixa(db, cx, { contado: {}, deixado: {}, chave: ch() });
    const rel = await relatorioDoFechamento(db, gerente, { sessaoId: sessao });
    expect(rel.descontos).toEqual([expect.objectContaining({ pedidoId: p, tipo: "convenio", motivo: "Convênio de empresa" })]);
    for (const segredo of [regras.empresa, "Pessoa Sigilosa", "Limite", "limite"]) expect(JSON.stringify(rel)).not.toContain(segredo);
    const aud = JSON.stringify(await consultarAuditoria(db, gerente, { limite: 200 }));
    for (const segredo of [regras.empresa, "Pessoa Sigilosa"]) expect(aud).not.toContain(segredo);
    expect(aud).toContain("desconto_convenio");
  });

  it("tentativas erradas em paralelo (24, conexões separadas) não passam das 5 conferidas", async () => {
    const id = await convenioCom(base());
    const login = `conv.cx.${s}.5`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa conv ${s} 5`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const cx = await atorDoCargo(db, "caixa", login);
    const q = await pedido([[1000, almoco]]);
    const bancos = Array.from({ length: 6 }, () => bancoDeTeste());
    try {
      const r = await Promise.allSettled(
        Array.from({ length: 24 }, (_, i) => aplicarConvenio(bancos[i % bancos.length]!, cx, { pedidoId: q, convenioId: id, identificacao: { cpf: i === 23 ? CPF_MARIA : CPF_JOAO }, chave: ch() })),
      );
      const conferidas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${cx.usuarioId} AND resultado = 'recusado' AND detalhes ->> 'operacao' = 'identificar_convenio'`.execute(db);
      expect(conferidas.rows[0]!.n).toBe(5);
      const codigos = r.filter((x) => x.status === "rejected").map((x) => (x as PromiseRejectedResult).reason.codigo);
      expect(codigos.filter((c) => c === "bloqueado").length).toBeGreaterThanOrEqual(18);
      expect(codigos.filter((c) => c === "sem_permissao").length).toBe(5);
    } finally {
      for (const b of bancos) await b.destroy();
    }
  });

  it("a lista do convênio tem no máximo 2000 pessoas ativas", async () => {
    const id = await convenioCom(base({ identificacao: "lista" }), []);
    for (let lote = 0; lote < LIMITES_DO_CONVENIO.pessoas / 500; lote++)
      await acrescentarPessoasEmLote(db, dono, { convenioId: id, pessoas: Array.from({ length: 500 }, (_, i) => ({ nome: `Pessoa ${lote} ${i} ${s}` })) });
    expect((await erroDe(salvarPessoaDoConvenio(db, dono, { convenioId: id, nome: "Uma a mais" }))).message).toMatch(/2000 pessoas/);
    expect((await erroDe(acrescentarPessoasEmLote(db, dono, { convenioId: id, pessoas: [{ nome: "Outra a mais" }] }))).message).toMatch(/2000 pessoas/);
  }, 60_000);
});

describe("fatura da empresa", () => {
  it("no caixa: o pedido fica pago para a loja e o valor vai para a fatura; só os itens do convênio com o desconto", async () => {
    const id = await convenioCom(base({ quemPaga: "empresa", categorias: [almoco] }));
    const p = await pedido([[2000, almoco], [500, bebidas]]);
    // Sem o convênio na conta, não há fatura.
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 100, chave: ch() }))).message).toMatch(/só com o convênio/);
    const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    expect(c.desconto).toMatchObject({ centavos: 200, convenio: { quemPaga: "empresa", faturaDisponivelCentavos: 1800 } });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 2300, chave: ch() }))).message).toMatch(/cabem só R\$ 18,00/);
    // Só o caixa marca Pago (nem o dono).
    expect((await erroDe(receberPagamento(db, dono, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 1800, chave: ch() }))).codigo).toBe("sem_permissao");
    const pago = await receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: 1800, chave: ch() });
    expect(pago).toMatchObject({ quitada: false, saldoCentavos: 500 });
    expect(pago.desconto).toMatchObject({ convenio: { faturaDisponivelCentavos: 0 } });
    // Com pagamento na fatura, o desconto não muda (nem por uma promoção maior).
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId: p, tipo: "porcento", porcento: 50, motivo: "Promoção", autorizacao: sup, chave: ch() }))).message).toMatch(/fatura da empresa/);
    const fim = await receberPagamento(db, caixa, { pedidoId: p, forma: "dinheiro", valorCentavos: 500, recebidoCentavos: 500, chave: ch() });
    expect(fim.quitada).toBe(true);
    const pg = (await sql<{ convenio_id: number; convenio_pessoa_id: number }>`SELECT convenio_id, convenio_pessoa_id FROM pedido_pagamento WHERE pedido_id = ${p} AND forma = 'fatura_empresa'`.execute(db)).rows[0]!;
    expect(pg.convenio_id).toBe(id);
    // No convênio em que a pessoa paga, a fatura é recusada.
    const pessoaPaga = await convenioCom(base());
    const q = await pedido([[1000, almoco]]);
    await aplicarConvenio(db, caixa, { pedidoId: q, convenioId: pessoaPaga, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId: q, forma: "fatura_empresa", valorCentavos: 900, chave: ch() }))).message).toMatch(/a pessoa paga na hora/);
  });

  it("a fatura do mês soma o consumo; estorno de um pedido sai da fatura; com pagamento na fatura o desconto não muda", async () => {
    const id = await convenioCom(base({ quemPaga: "empresa" }), [{ nome: "Maria Souza", cpf: CPF_MARIA }, { nome: "João Lima", cpf: CPF_JOAO }]);
    const valores: number[] = [];
    for (const [preco, cpf] of [[2000, CPF_MARIA], [3000, CPF_JOAO], [1500, CPF_MARIA]] as const) {
      const p = await pedido([[preco, almoco]]);
      const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf }, chave: ch() });
      await receberPagamento(db, caixa, { pedidoId: p, forma: "fatura_empresa", valorCentavos: c.totalCentavos, chave: ch() });
      valores.push(c.totalCentavos);
    }
    const lista = await faturasDoMes(db, financeiro, {});
    const f = lista.faturas.find((x) => x.convenioId === id)!;
    expect(f).toMatchObject({ mes: hoje.mes, situacao: "aberta", consumoCentavos: 1800 + 2700 + 1350, pedidos: 3, pessoas: 2, faturaId: null });
    // O mês em andamento não fecha.
    expect((await erroDe(fecharFatura(db, financeiro, { convenioId: id, mes: hoje.mes }))).message).toMatch(/ainda não terminou/);
    // Estorno de um pedido na fatura (supervisor autoriza): sai da fatura e a conta volta a ficar em aberto.
    const ultimo = criados.at(-1)!;
    const pg = (await calcularConta(db, ultimo)).pagamentos.find((x) => x.forma === "fatura_empresa")!;
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId: ultimo, tipo: "nenhum", motivo: "Tirar", autorizacao: sup, chave: ch() }))).message).toMatch(/A conta deste pedido já foi paga/);
    await estornarPagamento(db, caixa, { pagamentoId: pg.id, motivo: "Pessoa errada", autorizacao: sup });
    const e = await extratoDaFatura(db, financeiro, { convenioId: id, mes: hoje.mes });
    expect(e.consumoCentavos).toBe(1800 + 2700);
    expect(e.linhas.map((l) => l.valorCentavos).reduce((a, b) => a + b, 0)).toBe(e.consumoCentavos);
    expect(e.linhas.filter((l) => l.tipo === "estorno")).toEqual([expect.objectContaining({ pedidoId: ultimo, valorCentavos: -1350, pessoa: "Maria Souza" })]);
    expect(e.porPessoa).toEqual([
      expect.objectContaining({ nome: "João Lima", pedidos: 1, totalCentavos: 2700 }),
      expect.objectContaining({ nome: "Maria Souza", pedidos: 2, totalCentavos: 1800 }),
    ]);
    expect(e.linhas.find((l) => l.tipo === "compra" && l.pessoa === "João Lima")).toMatchObject({ descontoCentavos: 300, valorCentavos: 2700 });
    // Com o pagamento na fatura estornado, o desconto pode mudar de novo.
    expect((await aplicarDesconto(db, caixa, { pedidoId: ultimo, tipo: "nenhum", motivo: "Tirar o convênio", autorizacao: sup, chave: ch() })).desconto).toBeNull();
    // O financeiro do fechamento do caixa traz a forma nova; o "recebido" não conta a fatura.
    const linhas = await linhasDoFechamento(db, sessaoId);
    expect(linhas.some((l) => l.forma === "fatura_empresa" && l.tipo === "venda")).toBe(true);
    const t = totaisDasLinhas(linhas);
    expect(t.recebidoCentavos).toBe(t.faturamentoCentavos - t.naContaCentavos - t.naFaturaCentavos + t.quitacoesCentavos + t.diferencaCentavos);
    expect(t.naFaturaCentavos).toBeGreaterThanOrEqual(1800 + 2700);
  });

  it("fechar o mês: idempotente (também ao mesmo tempo), quitação em partes nunca passa, estorno da quitação; mês fechado não recebe mais nada", async () => {
    const id = await convenioCom(base({ quemPaga: "empresa" }));
    // Um consumo do mês passado, feito pelo caminho do caixa e com a data mudada só aqui (o teste não espera o mês virar).
    const p = await pedido([[5000, almoco]]);
    const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId: id, identificacao: { cpf: CPF_MARIA }, chave: ch() });
    const pessoaId = c.desconto!.tipo === "convenio" ? c.desconto!.convenio.pessoaId : 0;
    const mesPassado = new Date(Date.UTC(Number(hoje.mes.slice(0, 4)), Number(hoje.mes.slice(5, 7)) - 2, 15)).toISOString().slice(0, 7);
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, convenio_id, convenio_pessoa_id, em)
      VALUES (${p}, ${sessaoId}, 'fatura_empresa', 4500, ${ch()}, ${caixa.usuarioId}, ${id}, ${pessoaId}, ${`${mesPassado}-15T15:00:00Z`}::timestamptz)`.execute(db);
    const [x, y] = await Promise.all([fecharFatura(db, financeiro, { convenioId: id, mes: mesPassado }), fecharFatura(outro, dono, { convenioId: id, mes: mesPassado })]);
    expect(x.faturaId).toBe(y.faturaId);
    expect(x).toMatchObject({ situacao: "a_receber", totalCentavos: 4500, consumoCentavos: 4500, emAbertoCentavos: 4500 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM convenio_fatura WHERE convenio_id = ${id}`.execute(db)).rows[0]!.n).toBe(1);
    // Mês fechado: o banco recusa pagamento novo nele.
    await expect(
      sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, convenio_id, convenio_pessoa_id, em)
        VALUES (${p}, ${sessaoId}, 'fatura_empresa', 100, ${ch()}, ${caixa.usuarioId}, ${id}, ${pessoaId}, ${`${mesPassado}-20T15:00:00Z`}::timestamptz)`.execute(db),
    ).rejects.toThrow(/já foi fechada/);
    // Quitação: em partes, nunca mais do que falta (o domínio e o banco conferem); chave repetida não duplica.
    const faturaId = x.faturaId!;
    const k = ch();
    await quitarFatura(db, financeiro, { faturaId, forma: "pix", valorCentavos: 2000, recebidoEm: hoje.data, chave: k });
    const parte = await quitarFatura(db, financeiro, { faturaId, forma: "pix", valorCentavos: 2000, recebidoEm: hoje.data, chave: k });
    // A mesma chave, de outra pessoa: recusada (não responde como se fosse o toque duplo dela).
    expect(await erroDe(quitarFatura(db, dono, { faturaId, forma: "pix", valorCentavos: 2000, recebidoEm: hoje.data, chave: k }))).toMatchObject({ codigo: "conflito", message: "Chave já usada." });
    expect(parte).toMatchObject({ situacao: "paga_em_parte", quitadoCentavos: 2000, emAbertoCentavos: 2500 });
    expect((await erroDe(quitarFatura(db, financeiro, { faturaId, forma: "boleto", valorCentavos: 2600, recebidoEm: hoje.data, chave: ch() }))).message).toMatch(/maior do que falta receber \(R\$ 25,00\)/);
    await expect(sql`INSERT INTO convenio_fatura_quitacao (fatura_id, forma, valor_centavos, recebido_em, chave, por) VALUES (${faturaId}, 'pix', 2600, ${hoje.data}::date, ${ch()}, ${financeiro.usuarioId})`.execute(db)).rejects.toThrow(
      /passa do valor da fatura/,
    );
    expect((await erroDe(quitarFatura(db, financeiro, { faturaId, forma: "pix", valorCentavos: 100, recebidoEm: "2099-01-01", chave: ch() }))).message).toMatch(/depois de hoje/);
    const paga = await quitarFatura(db, financeiro, { faturaId, forma: "transferencia", valorCentavos: 2500, recebidoEm: hoje.data, observacao: "TED do dia", chave: ch() });
    expect(paga).toMatchObject({ situacao: "paga", emAbertoCentavos: 0 });
    // Estorno da quitação lançada errada: o valor volta a faltar; uma vez só.
    const errada = paga.quitacoes.find((q) => q.forma === "transferencia")!;
    const volta = await estornarQuitacaoDaFatura(db, financeiro, { quitacaoId: errada.id, motivo: "Lançada em dobro" });
    expect(volta).toMatchObject({ situacao: "paga_em_parte", emAbertoCentavos: 2500 });
    expect(volta.quitacoes.find((q) => q.id === errada.id)!.estorno).toMatchObject({ motivo: "Lançada em dobro" });
    expect((await erroDe(estornarQuitacaoDaFatura(db, financeiro, { quitacaoId: errada.id, motivo: "De novo" }))).message).toMatch(/já foi estornada/);
    // A lista do mês passado mostra a mesma fatura.
    const doMes = await faturasDoMes(db, financeiro, { mes: mesPassado });
    expect(doMes.faturas.find((f) => f.convenioId === id)).toMatchObject({ faturaId, totalCentavos: 4500, quitadoCentavos: 2000 });
    // Estorno, pelo caixa, do pagamento na fatura do mês fechado: entra como crédito no mês de agora; o fechado não muda.
    const pg = (await calcularConta(db, p)).pagamentos.find((x) => x.forma === "fatura_empresa" && x.valorCentavos === 4500)!;
    await estornarPagamento(db, caixa, { pagamentoId: pg.id, motivo: "Empresa contestou", autorizacao: sup });
    expect((await extratoDaFatura(db, financeiro, { convenioId: id, mes: mesPassado })).totalCentavos).toBe(4500);
    const agora = await extratoDaFatura(db, financeiro, { convenioId: id, mes: hoje.mes });
    expect(agora.consumoCentavos).toBe(-4500);
    expect(agora.linhas).toEqual([expect.objectContaining({ tipo: "estorno", pedidoId: p, valorCentavos: -4500 })]);
  });

  it("quitação com a mesma chave ao mesmo tempo: a 2ª leitura (depois da trava) confere de quem é e de qual fatura; nunca paga duas vezes", async () => {
    /** Uma fatura fechada de R$ 45,00 no mês de `mesesAtras` (consumo plantado com a data mudada, como no teste acima). */
    const faturaFechadaCom = async (convenioId: number, mesesAtras: number) => {
      const p = await pedido([[5000, almoco]]);
      const c = await aplicarConvenio(db, caixa, { pedidoId: p, convenioId, identificacao: { cpf: CPF_MARIA }, chave: ch() });
      const pessoaId = c.desconto!.tipo === "convenio" ? c.desconto!.convenio.pessoaId : 0;
      const mes = new Date(Date.UTC(Number(hoje.mes.slice(0, 4)), Number(hoje.mes.slice(5, 7)) - 1 - mesesAtras, 15)).toISOString().slice(0, 7);
      await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, convenio_id, convenio_pessoa_id, em)
        VALUES (${p}, ${sessaoId}, 'fatura_empresa', 4500, ${ch()}, ${caixa.usuarioId}, ${convenioId}, ${pessoaId}, ${`${mes}-15T15:00:00Z`}::timestamptz)`.execute(db);
      return (await fecharFatura(db, financeiro, { convenioId, mes })).faturaId!;
    };
    const id = await convenioCom(base({ quemPaga: "empresa" }));
    const outroConvenio = await convenioCom(base({ quemPaga: "empresa" }));
    const [antiga, recente, deOutroConvenio] = [await faturaFechadaCom(id, 2), await faturaFechadaCom(id, 1), await faturaFechadaCom(outroConvenio, 1)];
    const trava = bancoDeTeste();
    const terceiro = bancoDeTeste();
    // Quantas conexões deste banco esperam uma trava agora (a da fatura ou a da chave única).
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(trava)).rows[0]!.n;
    const ate = async (cond: () => Promise<boolean>) => {
      for (let i = 0; i < 150 && !(await cond()); i++) await new Promise((ok) => setTimeout(ok, 20));
    };
    const quitar = (banco: Banco, quem: Ator, faturaId: number, chave: string) => quitarFatura(banco, quem, { faturaId, forma: "pix", valorCentavos: 1000, recebidoEm: hoje.data, chave });
    const comChave = async (chave: string) =>
      (await sql<{ fatura_id: number; por: number }>`SELECT fatura_id, por FROM convenio_fatura_quitacao WHERE chave = ${chave}`.execute(db)).rows;
    /** Segura a trava do convênio numa 3ª conexão até as duas quitações terem passado pela 1ª leitura e esperarem por ela. */
    const juntas = async <A, B>(convenioId: number, a: () => Promise<A>, b: () => Promise<B>) => {
      const antes = await esperando();
      let soltar!: () => void;
      let segurando!: () => void;
      const segura = new Promise<void>((ok) => (segurando = ok));
      const solta = new Promise<void>((ok) => (soltar = ok));
      const t = trava.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_fatura:${convenioId}`}))`.execute(trx);
        segurando();
        await solta;
      });
      await segura;
      const r = Promise.allSettled([a(), b()]);
      await ate(async () => (await esperando()) >= antes + 2);
      expect(await esperando()).toBeGreaterThanOrEqual(antes + 2);
      soltar();
      await t;
      return r;
    };
    try {
      // Outra pessoa, a mesma fatura: uma grava; a outra é recusada (antes, a 2ª leitura respondia como se fosse o toque duplo dela).
      const k1 = ch();
      const r1 = await juntas(id, () => quitar(db, financeiro, recente, k1), () => quitar(outro, dono, recente, k1));
      expect(r1.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const recusa1 = r1.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(recusa1.reason).toBeInstanceOf(ErroDeRegra);
      expect(recusa1.reason).toMatchObject({ codigo: "conflito", message: "Chave já usada." });
      expect(await comChave(k1)).toHaveLength(1);
      // A mesma pessoa, outra fatura do mesmo convênio: recusada; a fatura antiga continua sem nada pago.
      const k2 = ch();
      const r2 = await juntas(id, () => quitar(db, financeiro, recente, k2), () => quitar(outro, financeiro, antiga, k2));
      expect(r2.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((r2.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ codigo: "conflito", message: "Chave já usada." });
      const gravada2 = await comChave(k2);
      expect(gravada2).toHaveLength(1);
      const naoPaga = gravada2[0]!.fatura_id === recente ? antiga : recente;
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM convenio_fatura_quitacao WHERE fatura_id = ${naoPaga}`.execute(db)).rows[0]!.n).toBe(naoPaga === antiga ? 0 : 1);
      // O toque duplo de verdade (mesma pessoa, mesma fatura, ao mesmo tempo): as duas respondem, mas paga UMA vez.
      const k3 = ch();
      const antesDoDuplo = (await extratoDaFatura(db, financeiro, { convenioId: id, mes: (await sql<{ mes: string }>`SELECT mes FROM convenio_fatura WHERE id = ${antiga}`.execute(db)).rows[0]!.mes })).quitadoCentavos;
      const r3 = await juntas(id, () => quitar(db, financeiro, antiga, k3), () => quitar(outro, financeiro, antiga, k3));
      expect(r3.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await comChave(k3)).toHaveLength(1);
      for (const r of r3) expect((r as PromiseFulfilledResult<{ quitadoCentavos: number }>).value.quitadoCentavos).toBe(antesDoDuplo + 1000);
      // A mesma chave, ao mesmo tempo, na fatura de OUTRO convênio (outra trava, nenhuma leitura a vê ainda): a chave única do
      // banco recusa, e a recusa chega como "Chave já usada." (não como erro do banco).
      const k4 = ch();
      const solta = await terceiro.transaction().execute(async (trx) => {
        await sql`INSERT INTO convenio_fatura_quitacao (fatura_id, forma, valor_centavos, recebido_em, chave, por) VALUES (${deOutroConvenio}, 'pix', 1000, ${hoje.data}::date, ${k4}, ${financeiro.usuarioId})`.execute(trx);
        const antes = await esperando();
        const tentativa = quitar(db, financeiro, recente, k4).then(
          () => null,
          (e: unknown) => e,
        );
        await ate(async () => (await esperando()) >= antes + 1);
        // A quitação está mesmo presa na chave única (esperando a 3ª conexão): sem isso, o teste passaria mesmo que ela
        // nunca chegasse a disputar a chave (revisão do PR 692).
        expect(await esperando()).toBeGreaterThanOrEqual(antes + 1);
        // Num objeto: devolver a promessa sozinha faria a transação esperar por ela (e ela espera a transação terminar).
        return { tentativa };
      });
      expect(await solta.tentativa).toMatchObject({ codigo: "conflito", message: "Chave já usada." });
      expect(await comChave(k4)).toEqual([{ fatura_id: deOutroConvenio, por: financeiro.usuarioId }]);
    } finally {
      await trava.destroy();
      await terceiro.destroy();
    }
  });

  it("permissões: ver a fatura é do financeiro e dos sócios; fechar e quitar, de quem gerencia o financeiro; gerente, caixa, supervisor e contador recusados", async () => {
    for (const quem of [dono, admin, financeiro]) expect((await faturasDoMes(db, quem, {})).mes).toBe(hoje.mes);
    for (const quem of [gerente, caixa, supervisorAtor, contador, atendente]) {
      expect((await erroDe(faturasDoMes(db, quem, {}))).codigo).toBe("sem_permissao");
      expect((await erroDe(extratoDaFatura(db, quem, { convenioId: 1, mes: hoje.mes }))).codigo).toBe("sem_permissao");
      expect((await erroDe(fecharFatura(db, quem, { convenioId: 1, mes: "2026-01" }))).codigo).toBe("sem_permissao");
      expect((await erroDe(quitarFatura(db, quem, { faturaId: 1, forma: "pix", valorCentavos: 1, recebidoEm: hoje.data, chave: ch() }))).codigo).toBe("sem_permissao");
    }
    const recusas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND alvo_tipo = 'convenio_fatura' AND resultado = 'recusado'`.execute(db);
    expect(recusas.rows[0]!.n).toBeGreaterThanOrEqual(4);
    // O caixa só escolhe o convênio; não lê o cadastro nem a lista.
    expect((await erroDe(verConvenio(db, caixa, { id: 1 }))).codigo).toBe("sem_permissao");
    // Na auditoria, o gerente vê que houve, mas sem os valores e as pessoas do convênio.
    const aud = (await consultarAuditoria(db, gerente, { limite: 200 })) as { detalhes: unknown; alvoTipo: string | null }[];
    const doConvenio = aud.filter((l) => l.alvoTipo === "convenio" || l.alvoTipo === "convenio_fatura");
    expect(doConvenio.length).toBeGreaterThan(0);
    for (const l of doConvenio) expect(l.detalhes).toMatchObject({ oculto: expect.stringMatching(/Convênio de empresa/) });
    const paraODono = (await consultarAuditoria(db, dono, { limite: 200 })) as { detalhes: Record<string, unknown>; alvoTipo: string | null }[];
    expect(paraODono.some((l) => (l.alvoTipo === "convenio" || l.alvoTipo === "convenio_fatura") && !("oculto" in l.detalhes))).toBe(true);
  });
});
