/**
 * Ambiente de treino (E24, decisão 0050), contra PostgreSQL real: a trava (nunca na produção, nunca no banco real), o
 * banco separado (o treino não toca no banco da operação), Pix e nota só no simulador, o registro de quem fez o roteiro
 * (com autor e hora, nada se apaga) e quem já fez sobrevivendo ao "zerar". Só dados fictícios.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { bancoDeTreinoExiste, criarBanco, recriarBancoDeTreino, sql, type Banco } from "@erp/banco";
import {
  acompanhamentoDoTreino,
  ambientePermiteEmissorSimulado,
  ambientePermiteSimulador,
  conferirTreinoAoLigar,
  devolverProgressoDoTreino,
  emissorFiscalDoAmbiente,
  entrar,
  ErroDeRegra,
  exigirBancoDoTreino,
  guardarProgressoDoTreino,
  marcarBancoDeTreino,
  marcarTarefaDoTreino,
  meuTreino,
  motivoParaRecusarTreino,
  provedorPixDoAmbiente,
  ROTEIROS,
  SENHA_DO_TREINO,
  TERMINAL_DO_FECHAMENTO_DO_TREINO,
  abrirCaixa,
  conferirFechamento,
  fecharCaixa,
  recontarEnvelope,
  relatorioDoFechamento,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { semearTreino } from "../src/semente-treino";
import { LOGINS_TECNICOS } from "../src/usuarios-tecnicos";
import { bancoDeTeste, prepararDados } from "./apoio";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
/** Banco de treino só deste arquivo, ao lado do banco de teste (ex.: erp_teste -> erp_vitest_treino_teste). */
const URL_TREINO = (() => {
  const u = new URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_vitest_treino_teste";
  return u.href;
})();

const TREINO = { ERP_AMBIENTE: "treino" } as const;
let real: Banco;
let treino: Banco;
const ambienteAntes = process.env.ERP_AMBIENTE;
const comTreino = () => {
  process.env.ERP_AMBIENTE = "treino";
};
afterEach(() => {
  if (ambienteAntes === undefined) delete process.env.ERP_AMBIENTE;
  else process.env.ERP_AMBIENTE = ambienteAntes;
});

async function erroDe(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
const contar = async (db: Banco, tabela: "estoque_movimento" | "pedido" | "producao_ticket" | "usuario") =>
  Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM ${sql.table(tabela)}`.execute(db)).rows[0]!.n);
const atorDoTreino = async (login: string): Promise<Ator> => (await entrar(treino, { login, senha: SENHA_DO_TREINO }, { ip: null, agente: "teste" })).ator;

beforeAll(async () => {
  real = bancoDeTeste();
  await prepararDados(real);
  await recriarBancoDeTreino(URL_TREINO);
  treino = criarBanco(URL_TREINO, 3);
}, 120_000);
afterAll(async () => {
  await treino?.destroy();
  await real?.destroy();
  // Não deixa o banco do teste para trás (disco).
  const admin = new URL(URL_TREINO);
  const nome = admin.pathname.slice(1);
  admin.pathname = "/postgres";
  const db = criarBanco(admin.href, 1);
  // Onde o usuário dos testes não é superusuário (sessão na nuvem), o FORCE não derruba o autovacuum que às vezes acabou
  // de começar no banco novo ("permission denied to terminate process"): espera ele terminar e tenta de novo.
  for (let tentativa = 1; ; tentativa++) {
    try {
      await sql.raw(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`).execute(db);
      break;
    } catch (e) {
      if (tentativa >= 10 || !/permission denied to terminate process/.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await db.destroy();
});

describe("a trava do treino (igual à dos simuladores)", () => {
  const banco = (nome: string, marcado = true, usuarios = 0) => ({ nome, marcado, usuarios });

  it("nunca com ERP_AMBIENTE=producao, nem sem declarar treino", () => {
    expect(motivoParaRecusarTreino({ ERP_AMBIENTE: "producao" }, banco("erp_treino"), "ligar")).toMatch(/nunca liga na produção/);
    expect(motivoParaRecusarTreino({ ERP_AMBIENTE: "producao" }, banco("erp_treino"), "zerar")).toMatch(/nunca liga na produção/);
    expect(motivoParaRecusarTreino({}, banco("erp_treino"), "ligar")).toMatch(/ERP_AMBIENTE=treino/);
    expect(motivoParaRecusarTreino({ ERP_AMBIENTE: "homologacao" }, banco("erp_treino"), "ligar")).toMatch(/ERP_AMBIENTE=treino/);
    expect(motivoParaRecusarTreino(TREINO, banco("erp_treino"), "ligar")).toBeNull();
  });

  it("nunca o banco real: o nome precisa ser de treino e, para ligar, o banco precisa da marca", () => {
    for (const nome of ["erp", "erp_teste", "erp_dev", "producao", "treino_erp", "erp_treinos"]) expect(motivoParaRecusarTreino(TREINO, banco(nome), "ligar"), nome).toMatch(/não é de treino/);
    expect(motivoParaRecusarTreino(TREINO, banco("erp_treino", false), "ligar")).toMatch(/não tem a marca/);
    // Zerar um banco sem a marca: só se ele estiver vazio (com gente e sem marca pode ser o real).
    expect(motivoParaRecusarTreino(TREINO, banco("erp_treino", false, 0), "zerar")).toBeNull();
    expect(motivoParaRecusarTreino(TREINO, banco("erp_treino", false, 3), "zerar")).toMatch(/3 usuário\(s\) e não tem a marca/);
  });

  it("no banco da operação: recusa ligar e zerar; a marca de treino nem entra nele (gatilho da migração 0067)", async () => {
    expect((await erroDe(exigirBancoDoTreino(real, "ligar", TREINO))).message).toMatch(/não é de treino/);
    expect((await erroDe(exigirBancoDoTreino(real, "zerar", TREINO))).message).toMatch(/não é de treino/);
    expect((await erroDe(sql`INSERT INTO treino_ambiente (banco) VALUES ('erp_treino')`.execute(real))).message).toMatch(/não é de treino/);
    const u = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login <> 'sistema.loja_online' ORDER BY id LIMIT 1`.execute(real)).rows[0]!.id;
    expect((await erroDe(sql`INSERT INTO treino_registro (usuario_id, cargo, tarefa, feita) VALUES (${u}, 'caixa', 'caixa-abrir', true)`.execute(real))).message).toMatch(/não é de treino/);
    // Com ERP_AMBIENTE=producao nem consulta o banco.
    expect((await erroDe(exigirBancoDoTreino(treino, "zerar", { ERP_AMBIENTE: "producao" }))).message).toMatch(/nunca liga na produção/);
  });

  it("a gestão, a loja e o worker param ao ligar no banco errado (e seguem no de treino)", async () => {
    comTreino();
    const saidas: number[] = [];
    await conferirTreinoAoLigar("teste", () => criarBanco(URL_TESTE, 1), (c) => void saidas.push(c));
    expect(saidas).toEqual([1]);
    // Fora do treino não confere nada.
    delete process.env.ERP_AMBIENTE;
    await conferirTreinoAoLigar("teste", () => criarBanco(URL_TESTE, 1), (c) => void saidas.push(c));
    expect(saidas).toEqual([1]);
  });

  it("recriar o banco de treino só aceita nome de treino", async () => {
    await expect(recriarBancoDeTreino(URL_TESTE)).rejects.toThrow(/precisa terminar em "treino"/);
    await expect(bancoDeTreinoExiste(URL_TESTE)).rejects.toThrow(/precisa terminar em "treino"/);
    expect(await bancoDeTreinoExiste(URL_TREINO)).toBe(true);
  });
});

describe("Pix e nota fiscal no treino: só o simulador", () => {
  it("o simulador liga com ERP_AMBIENTE=treino sem declarar nada; outro provedor é recusado", () => {
    expect(ambientePermiteSimulador(TREINO)).toBe(true);
    expect(ambientePermiteEmissorSimulado(TREINO)).toBe(true);
    const pix = provedorPixDoAmbiente(treino, { ...TREINO, ERP_CHAVE_SEGREDOS: Buffer.alloc(32, 4).toString("base64") });
    expect([pix.motivo, pix.provedor?.nome, pix.provedor?.simulacao]).toEqual(["ok", "simulador", true]);
    const fiscal = emissorFiscalDoAmbiente(treino, TREINO);
    expect([fiscal.motivo, fiscal.emissor?.simulacao]).toEqual(["ok", true]);
    // Um banco ou emissor de verdade pedido por engano na configuração do treino: recusado.
    expect(provedorPixDoAmbiente(treino, { ...TREINO, ERP_PIX_PROVEDOR: "itau" })).toEqual({ provedor: null, motivo: "treino_so_simulador" });
    expect(emissorFiscalDoAmbiente(treino, { ...TREINO, ERP_FISCAL_PROVEDOR: "um_provedor" })).toEqual({ emissor: null, motivo: "treino_so_simulador" });
    // E a produção continua recusando o simulador.
    expect(ambientePermiteSimulador({ ERP_AMBIENTE: "producao" })).toBe(false);
    expect(ambientePermiteEmissorSimulado({ ERP_AMBIENTE: "producao" })).toBe(false);
  });
});

describe("o treino num banco separado", () => {
  it("nasce com dados fictícios e pedidos de verdade (baixa e cozinha) só no banco de treino; o banco da operação não muda", async () => {
    const antes = { mov: await contar(real, "estoque_movimento"), ped: await contar(real, "pedido"), tic: await contar(real, "producao_ticket"), usu: await contar(real, "usuario") };
    const r = await semearTreino(treino, TREINO);
    // E29 parte 4: mais os dois pedidos de entrega da loja online (Pix de simulação), já Para sair.
    expect(r).toMatchObject({ produtosComFicha: 9, pedidos: 10, entregas: 2 });
    expect(Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM entrega_pedido_aberto`.execute(treino)).rows[0]!.n)).toBe(2);
    // O banco da operação ficou igual: nenhum pedido, ticket de cozinha, baixa de estoque ou pessoa a mais.
    expect({ mov: await contar(real, "estoque_movimento"), ped: await contar(real, "pedido"), tic: await contar(real, "producao_ticket"), usu: await contar(real, "usuario") }).toEqual(antes);
    // No treino: a marca, as baixas pela ficha (uma por envio) e os tickets da cozinha.
    expect((await exigirBancoDoTreino(treino, "ligar", TREINO)).marcado).toBe(true);
    const baixas = Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido'`.execute(treino)).rows[0]!.n);
    expect(baixas).toBe(12);
    expect(await contar(treino, "producao_ticket")).toBeGreaterThanOrEqual(10);
    // Nomes fictícios (o cargo e "Treino"); nenhum caixa aberto (cada pessoa abre o seu no roteiro).
    // As pessoas (o usuário técnico da loja online, desligado e sem senha, não é pessoa).
    const nomes = (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE login <> ALL(${[...LOGINS_TECNICOS]}::text[]) ORDER BY id`.execute(treino)).rows.map((x) => x.nome);
    expect(nomes.every((n) => / Treino( \d)?$/.test(n))).toBe(true);
    expect((await sql`SELECT 1 FROM caixa_sessao WHERE fechada_em IS NULL`.execute(treino)).rows).toHaveLength(0);
  }, 120_000);

  it("treino em grupo (decisão 0069): dois alunos abrem e fecham o Caixa 1 e o Caixa 2 com envelope; o gerente ainda reconta e confere o fechamento semeado", async () => {
    const entrarComo = async (login: string) => (await entrar(treino, { login, senha: SENHA_DO_TREINO }, { ip: null, agente: "teste do treino" })).ator;
    const terminais = async (a: Ator) => (await situacaoDoCaixa(treino, a)).terminais;
    const [aluno1, aluno2] = [await entrarComo("caixa"), await entrarComo("caixa2")];
    // O terminal do fechamento semeado não aparece para os alunos (desativado).
    expect((await terminais(aluno1)).map((t) => t.nome)).not.toContain(TERMINAL_DO_FECHAMENTO_DO_TREINO);
    for (const [aluno, nome] of [[aluno1, "Caixa 1"], [aluno2, "Caixa 2"]] as const) {
      const t = (await terminais(aluno)).find((x) => x.nome === nome)!;
      await abrirCaixa(treino, aluno, { terminalId: t.id, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(treino, aluno)).checklist, justificativa: "Treino em grupo", chave: `grupo-${nome}-${Date.now()}` });
      await fecharCaixa(treino, aluno, { contado: { "5000": 2 }, deixado: {}, envelope: `G${nome.slice(-1)}${Date.now().toString(36)}`.slice(-20), chave: `grupo-f-${nome}-${Date.now()}` });
    }
    const gerente = await entrarComo("gerente");
    const semeado = (
      await sql<{ sessao_id: number; envelope_id: number }>`SELECT en.sessao_id, en.id AS envelope_id FROM caixa_envelope en JOIN caixa_sessao s ON s.id = en.sessao_id
        JOIN caixa_terminal t ON t.id = s.terminal_id WHERE t.nome = ${TERMINAL_DO_FECHAMENTO_DO_TREINO}`.execute(treino)
    ).rows[0]!;
    await recontarEnvelope(treino, gerente, { envelopeId: semeado.envelope_id, encontrado: true, contado: { "5000": 1, "2000": 1, "1000": 1 } });
    const r = await relatorioDoFechamento(treino, gerente, { sessaoId: semeado.sessao_id });
    expect(r).toMatchObject({ situacao: "para_conferir", podeConferir: true, diferencaCentavos: -2000, numerosEscondidos: false });
    expect((await conferirFechamento(treino, gerente, { sessaoId: semeado.sessao_id, justificativa: "Troco dado a mais (treino)" })).situacao).toBe("conferido_pelo_gerente");
  }, 120_000);

  it("a loja (papel erp_loja, sem ler o login da equipe) liga no banco de treino marcado", async () => {
    // CI do a5dd658: a conferência de partida contava as pessoas pelo login, que a loja não lê mais; a loja não subia.
    await marcarBancoDeTreino(treino);
    const { permissoesDaLoja } = await import("../../banco/src/papeis-regras");
    await sql`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
      END $$`.execute(treino);
    await sql`GRANT erp_loja TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(treino);
    await sql.raw(permissoesDaLoja()).execute(treino);
    const u = new URL(URL_TREINO);
    u.searchParams.set("options", "-c role=erp_loja");
    comTreino();
    const saidas: number[] = [];
    await conferirTreinoAoLigar("loja", () => criarBanco(u.href, 1), (c) => void saidas.push(c));
    expect(saidas).toEqual([]);
    // E a loja de fato não lê o login (a conferência não dependia de um acesso que ela não tem).
    const loja = criarBanco(u.href, 1);
    try {
      expect((await erroDe(sql`SELECT login FROM usuario LIMIT 1`.execute(loja))).message).toMatch(/permission denied/);
    } finally {
      await loja.destroy();
    }
  }, 120_000);
});

describe("o roteiro de cada cargo: marcar, acompanhar e não perder no zerar", () => {
  it("fora do servidor de treino a rota não existe", async () => {
    delete process.env.ERP_AMBIENTE;
    const caixa = await atorDoTreino("caixa");
    expect(((await erroDe(meuTreino(treino, caixa))) as ErroDeRegra).codigo).toBe("nao_encontrado");
    expect(((await erroDe(marcarTarefaDoTreino(treino, caixa, { tarefa: "caixa-abrir", feita: true }))) as ErroDeRegra).codigo).toBe("nao_encontrado");
  });

  it("marca e desmarca (uma linha nova a cada mudança, com quem, o cargo e a hora); tocar igual não grava", async () => {
    comTreino();
    const caixa = await atorDoTreino("caixa");
    const total = ROTEIROS.find((r) => r.cargo === "caixa")!.tarefas.length;
    expect((await meuTreino(treino, caixa)).roteiro).toMatchObject({ feitas: 0, total, completoEm: null });
    await marcarTarefaDoTreino(treino, caixa, { tarefa: "caixa-abrir", feita: true });
    await marcarTarefaDoTreino(treino, caixa, { tarefa: "caixa-abrir", feita: true });
    await marcarTarefaDoTreino(treino, caixa, { tarefa: "caixa-abrir", feita: false });
    const linhas = (await sql<{ cargo: string; feita: boolean }>`SELECT cargo, feita FROM treino_registro WHERE usuario_id = ${caixa.usuarioId} ORDER BY id`.execute(treino)).rows;
    expect(linhas).toEqual([
      { cargo: "caixa", feita: true },
      { cargo: "caixa", feita: false },
    ]);
    // Nada se apaga nem muda.
    await expect(sql`DELETE FROM treino_registro`.execute(treino)).rejects.toThrow();
    await expect(sql`UPDATE treino_registro SET feita = true`.execute(treino)).rejects.toThrow();
    // Tarefa de outro cargo ou inventada: recusada.
    for (const tarefa of ["atendente-lancar", "nao-existe"])
      expect(((await erroDe(marcarTarefaDoTreino(treino, caixa, { tarefa, feita: true }))) as ErroDeRegra).codigo).toBe("dados_invalidos");
    expect(((await erroDe(marcarTarefaDoTreino(treino, caixa, { tarefa: "caixa-abrir", feita: true, extra: 1 }))) as ErroDeRegra).codigo).toBe("dados_invalidos");
    // Completo: todas marcadas.
    for (const t of ROTEIROS.find((r) => r.cargo === "caixa")!.tarefas) await marcarTarefaDoTreino(treino, caixa, { tarefa: t.codigo, feita: true });
    const meu = await meuTreino(treino, caixa);
    expect(meu.roteiro!.feitas).toBe(total);
    expect(meu.roteiro!.completoEm).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  });

  it("quem cuida dos funcionários vê cada cargo; o atendente não (403 e registrado)", async () => {
    comTreino();
    const gerente = await atorDoTreino("gerente");
    const cargos = await acompanhamentoDoTreino(treino, gerente);
    expect(cargos.map((c) => c.cargo).sort()).toEqual(ROTEIROS.map((r) => r.cargo).sort());
    expect(cargos.find((c) => c.cargo === "caixa")).toMatchObject({ completo: true, pessoas: [{ login: "caixa", feitas: ROTEIROS.find((r) => r.cargo === "caixa")!.tarefas.length }] });
    expect(cargos.find((c) => c.cargo === "atendente")).toMatchObject({ completo: false, pessoas: [] });
    const atendente = await atorDoTreino("atendente");
    expect(((await erroDe(acompanhamentoDoTreino(treino, atendente))) as ErroDeRegra).codigo).toBe("sem_permissao");
    const rec = await sql<{ resultado: string }>`SELECT resultado FROM auditoria WHERE usuario_id = ${atendente.usuarioId} AND acao = 'usuarios.ver' ORDER BY id DESC LIMIT 1`.execute(treino);
    expect(rec.rows[0]?.resultado).toBe("recusado");
  });

  it("zerar o treino recria tudo e devolve quem já fez o quê (pelo login, com a hora de antes)", async () => {
    comTreino();
    const guardado = await guardarProgressoDoTreino(treino);
    expect(guardado.length).toBeGreaterThan(0);
    await treino.destroy();
    await recriarBancoDeTreino(URL_TREINO);
    treino = criarBanco(URL_TREINO, 3);
    await semearTreino(treino, TREINO);
    expect(await devolverProgressoDoTreino(treino, guardado)).toBe(guardado.length);
    // Um login que não é do treino não volta (nada de gente de fora).
    expect(await devolverProgressoDoTreino(treino, [{ login: "alguem.de.fora", cargo: "caixa", tarefa: "caixa-abrir", feita: true, em: new Date().toISOString() }])).toBe(0);
    const caixa = await atorDoTreino("caixa");
    expect((await meuTreino(treino, caixa)).roteiro!.completoEm).not.toBeNull();
  }, 120_000);
});
