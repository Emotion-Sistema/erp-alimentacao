/**
 * Dados da empresa da capa do pacote contábil (E31 PR 2, decisão 0082, H11), contra o PostgreSQL de verdade: quem pode ver
 * e mudar (configuracao.gerenciar: sócios, administrador e programador; a recusa vai para a auditoria), a gravação em
 * linha nova com o histórico, o mesmo de novo não grava, o texto colado com caractere invisível é limpo antes de gravar, o
 * CNPJ com pontos é aceito e o errado volta com frase simples (nunca o erro do banco), e duas gravações ao mesmo tempo dão
 * uma linha só. Só dados fictícios (o CNPJ é inventado, com os dígitos certos).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { conferirDadosDaEmpresa, dadosDaEmpresaDaUnidade, limparTextoDaEmpresa, salvarDadosDaEmpresa, verDadosDaEmpresa, type Ator } from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let db2: Banco;
let socio: Ator;
let investidor: Ator;
let administrador: Ator;
let programador: Ator;
let gerente: Ator;
let financeiro: Ator;
let contador: Ator;
let caixa: Ator;
let unidadeId: number;

/** CNPJ inventado com os dígitos verificadores certos. */
function cnpjFicticio(base12: string): string {
  const dv = (n: string, pesos: number[]) => {
    const r = [...n].reduce((s, d, i) => s + Number(d) * pesos[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base12}${d1}${dv(base12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])}`;
}
const CNPJ = cnpjFicticio("123456780001");
const CNPJ_PONTUADO = CNPJ.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const OUTRO_CNPJ = cnpjFicticio("987654320001");
const linhas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_cadastro WHERE unidade_id = ${unidadeId}`.execute(db)).rows[0]!.n;

beforeAll(async () => {
  db = bancoDeTeste();
  db2 = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  investidor = await atorDoCargo(db, "dono");
  administrador = await atorDoCargo(db, "administrador");
  programador = await atorDoCargo(db, "programador");
  gerente = await atorDoCargo(db, "gerente");
  financeiro = await atorDoCargo(db, "financeiro");
  contador = await atorDoCargo(db, "contador");
  caixa = await atorDoCargo(db, "caixa");
  unidadeId = administrador.unidadeId!;
});
afterAll(async () => {
  await db2.destroy();
  await db.destroy();
});

describe("dados da empresa (capa do pacote contábil)", () => {
  it("sem dados: a tela diz que falta; quem não cuida das configurações é recusado, com a recusa na auditoria", async () => {
    const t = await verDadosDaEmpresa(db, administrador);
    expect(t).toEqual({ atual: null, historico: [], podeMudar: true });
    expect(await dadosDaEmpresaDaUnidade(db, unidadeId)).toBeNull();
    for (const quem of [gerente, financeiro, contador, caixa]) {
      expect((await erroDe(verDadosDaEmpresa(db, quem))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
      expect((await erroDe(salvarDadosDaEmpresa(db, quem, { razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: CNPJ, nomeFantasia: "" }))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
    }
    expect((await erroDe(verDadosDaEmpresa(db, null))).codigo).toBe("nao_autenticado");
    const recusas = (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'configuracao.gerenciar' AND resultado = 'recusado' AND alvo_tipo = 'empresa_cadastro'`.execute(db)
    ).rows[0]!.n;
    expect(recusas).toBeGreaterThanOrEqual(8);
    expect(await linhas()).toBe(0);
  });

  it("o administrador grava (CNPJ com pontos vira só números; nome fantasia vazio vira nulo); o mesmo de novo não grava; mudar grava outra linha e a antiga fica", async () => {
    const t = await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "  EMPRESA   FICTICIA LTDA ", cnpj: CNPJ_PONTUADO, nomeFantasia: "  " });
    expect(t.atual).toMatchObject({ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: CNPJ, nomeFantasia: null, por: "Teste administrador" });
    expect(await linhas()).toBe(1);
    // O mesmo de novo (escrito de outro jeito): nada novo.
    await salvarDadosDaEmpresa(db, socio, { razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: CNPJ, nomeFantasia: null });
    await salvarDadosDaEmpresa(db, investidor, { razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: CNPJ });
    expect(await linhas()).toBe(1);
    // Mudou: linha nova; a antiga fica no histórico.
    const t2 = await salvarDadosDaEmpresa(db, programador, { razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: OUTRO_CNPJ, nomeFantasia: "Casa Fictícia" });
    expect(await linhas()).toBe(2);
    expect(t2.historico.map((h) => [h.cnpj, h.nomeFantasia, h.por])).toEqual([
      [OUTRO_CNPJ, "Casa Fictícia", "Teste programador"],
      [CNPJ, null, "Teste administrador"],
    ]);
    expect(await dadosDaEmpresaDaUnidade(db, unidadeId)).toMatchObject({ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: OUTRO_CNPJ, nomeFantasia: "Casa Fictícia" });
    const aud = (
      await sql<{ detalhes: { antes: { cnpj: string } | null; depois: { cnpj: string } } }>`
        SELECT detalhes FROM auditoria WHERE acao = 'configuracao.gerenciar' AND resultado = 'permitido' AND alvo_tipo = 'empresa_cadastro' ORDER BY id`.execute(db)
    ).rows;
    expect(aud.map((a) => [a.detalhes.antes?.cnpj ?? null, a.detalhes.depois.cnpj])).toEqual([
      [null, CNPJ],
      [CNPJ, OUTRO_CNPJ],
    ]);
  });

  it("texto colado com caractere invisível é limpo antes de gravar (o banco nunca recusa por isso)", async () => {
    const colado = "EMPRESA\u200b FICTICIA\u202e NOVA\tLTDA\u00ad";
    expect(limparTextoDaEmpresa(colado)).toBe("EMPRESA FICTICIA NOVA LTDA");
    const t = await salvarDadosDaEmpresa(db, administrador, { razaoSocial: colado, cnpj: OUTRO_CNPJ, nomeFantasia: "Casa\u2060 Fictícia\ufeff" });
    expect(t.atual).toMatchObject({ razaoSocial: "EMPRESA FICTICIA NOVA LTDA", nomeFantasia: "Casa Fictícia" });
    // Acento e cedilha continuam.
    expect(limparTextoDaEmpresa("Café São João Ltda")).toBe("Café São João Ltda");
  });

  it("metade solta de um par (surrogate) sai; o acento separado vira o junto (NFC); separadores de linha e página viram espaço", async () => {
    // Surrogate solto: antes passava e derrubava a auditoria (o JSON do banco recusa).
    expect(limparTextoDaEmpresa("EMPRESA \ud800 LTDA")).toBe("EMPRESA LTDA");
    expect(limparTextoDaEmpresa("EMPRESA\udfff\ud83d LTDA \u{1F600}")).toBe("EMPRESA LTDA \u{1F600}");
    const t = await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "EMPRESA \ud800 FICTICIA SOLTA LTDA", cnpj: CNPJ, nomeFantasia: "Casa\udc00 Solta" });
    expect(t.atual).toMatchObject({ razaoSocial: "EMPRESA FICTICIA SOLTA LTDA", nomeFantasia: "Casa Solta" });
    // NFC: "é" com o acento separado (e + U+0301) é o mesmo texto que "é" junto: gravar de um jeito e depois do outro não
    // vira duas linhas no histórico.
    const separado = "CAFE\u0301 FICTI\u0301CIO LTDA";
    const junto = "CAFÉ FICTÍCIO LTDA";
    expect(limparTextoDaEmpresa(separado)).toBe(junto);
    await salvarDadosDaEmpresa(db, administrador, { razaoSocial: separado, cnpj: CNPJ, nomeFantasia: "" });
    const depoisDoSeparado = await linhas();
    await salvarDadosDaEmpresa(db, administrador, { razaoSocial: junto, cnpj: CNPJ, nomeFantasia: "" });
    expect(await linhas()).toBe(depoisDoSeparado);
    expect((await dadosDaEmpresaDaUnidade(db, unidadeId))!.razaoSocial).toBe(junto);
    // Separadores viram espaço (não grudam as palavras).
    for (const sep of ["\u2028", "\u2029", "\u0085", "\v", "\f", "\t", "\n", "\r\n"]) expect(limparTextoDaEmpresa(`EMPRESA${sep}FICTICIA`), JSON.stringify(sep)).toBe("EMPRESA FICTICIA");
  });

  it("mudar só o nome fantasia grava uma linha nova; voltar a vazio também", async () => {
    await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "EMPRESA FICTICIA FANTASIA LTDA", cnpj: CNPJ, nomeFantasia: "" });
    const antes = await linhas();
    await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "EMPRESA FICTICIA FANTASIA LTDA", cnpj: CNPJ, nomeFantasia: "Casa Nova" });
    expect(await linhas()).toBe(antes + 1);
    expect((await dadosDaEmpresaDaUnidade(db, unidadeId))!.nomeFantasia).toBe("Casa Nova");
    await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "EMPRESA FICTICIA FANTASIA LTDA", cnpj: CNPJ, nomeFantasia: "" });
    expect(await linhas()).toBe(antes + 2);
    expect((await dadosDaEmpresaDaUnidade(db, unidadeId))!.nomeFantasia).toBeNull();
  });

  it("cada loja tem o seu cadastro: a outra loja não aparece no histórico nem nos dados de agora (o pacote de cada loja)", async () => {
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja 2 Fictícia Empresa' FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO empresa_cadastro (unidade_id, razao_social, cnpj, nome_fantasia, por) VALUES (${outra}, 'OUTRA LOJA FICTICIA LTDA', ${OUTRO_CNPJ}, NULL, ${administrador.usuarioId})`.execute(db);
    const daOutra = await dadosDaEmpresaDaUnidade(db, outra);
    expect(daOutra).toMatchObject({ razaoSocial: "OUTRA LOJA FICTICIA LTDA", cnpj: OUTRO_CNPJ });
    const desta = await dadosDaEmpresaDaUnidade(db, unidadeId);
    expect(desta!.razaoSocial).not.toBe("OUTRA LOJA FICTICIA LTDA");
    const t = await verDadosDaEmpresa(db, administrador);
    expect(t.historico.map((h) => h.razaoSocial)).not.toContain("OUTRA LOJA FICTICIA LTDA");
    expect(t.atual!.razaoSocial).toBe(desta!.razaoSocial);
    // Gravar nesta loja o que a outra tem não é "o mesmo": grava aqui.
    const antes = await linhas();
    await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "OUTRA LOJA FICTICIA LTDA", cnpj: OUTRO_CNPJ, nomeFantasia: "" });
    expect(await linhas()).toBe(antes + 1);
  });

  it("CNPJ colado com espaço ou caractere invisível na frente é aceito (a tela não corta e o servidor limpa)", async () => {
    const t = await salvarDadosDaEmpresa(db, administrador, { razaoSocial: "EMPRESA FICTICIA COLADA LTDA", cnpj: ` \u200b${CNPJ_PONTUADO}\u00a0`, nomeFantasia: "" });
    expect(t.atual!.cnpj).toBe(CNPJ);
  });

  it("dados errados voltam com frase simples, campo por campo, e nada é gravado", async () => {
    const antes = await linhas();
    const casos: [Record<string, unknown>, RegExp][] = [
      [{ razaoSocial: "", cnpj: CNPJ }, /Escreva a razão social/],
      [{ razaoSocial: "\u200b\u200b", cnpj: CNPJ }, /Escreva a razão social/],
      [{ razaoSocial: "AB", cnpj: CNPJ }, /de 3 a 150 letras/],
      [{ razaoSocial: "X".repeat(151), cnpj: CNPJ }, /de 3 a 150 letras/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: "" }, /Escreva o CNPJ/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: "123" }, /14 números; este tem 3/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: `${CNPJ.slice(0, 13)}${(Number(CNPJ[13]) + 1) % 10}` }, /CNPJ inválido/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: "11111111111111" }, /CNPJ inválido/],
      // Letra no CNPJ não some calada (o CNPJ com letras da Receita ainda não é aceito: pendência na decisão 0082).
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: `${CNPJ.slice(0, 2)}A${CNPJ.slice(2)}` }, /O CNPJ tem só números/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: "12.ABC.345/0001-90" }, /O CNPJ tem só números/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: CNPJ, nomeFantasia: "A" }, /nome fantasia vai de 2 a 80/],
      [{ razaoSocial: "EMPRESA FICTICIA LTDA", cnpj: CNPJ, outro: 1 }, /Dados inválidos/],
      [{ razaoSocial: 12, cnpj: CNPJ }, /Escreva a razão social/],
    ];
    for (const [corpo, frase] of casos) {
      const e = await erroDe(salvarDadosDaEmpresa(db, administrador, corpo));
      expect(e.codigo, JSON.stringify(corpo)).toBe("dados_invalidos");
      expect(e.message, JSON.stringify(corpo)).toMatch(frase);
      expect(e.message).not.toMatch(/violates|check constraint|empresa_cadastro_/);
    }
    for (const corpo of [null, [], "texto"]) expect((await erroDe(salvarDadosDaEmpresa(db, administrador, corpo))).codigo).toBe("dados_invalidos");
    expect(await linhas()).toBe(antes);
    // A tela usa a mesma conferência: dois campos errados dão duas mensagens.
    const r = conferirDadosDaEmpresa({ razaoSocial: "", cnpj: "1" });
    expect(r.ok ? null : Object.keys(r.erros).sort()).toEqual(["cnpj", "razaoSocial"]);
  });

  it("duas gravações iguais ao mesmo tempo esperam a vez (a trava da loja) e dão uma linha só", async () => {
    const antes = await linhas();
    const corpo = { razaoSocial: "EMPRESA FICTICIA AO MESMO TEMPO LTDA", cnpj: CNPJ, nomeFantasia: "" };
    // Uma conexão à parte segura a trava da loja: as três gravações ficam esperando, e só seguem quando ela solta.
    await db2.connection().execute(async (c) => {
      await sql`SELECT pg_advisory_lock(hashtext(${`empresa_cadastro:${unidadeId}`}))`.execute(c);
      let terminaram = 0;
      const gravacoes = [salvarDadosDaEmpresa(db, administrador, corpo), salvarDadosDaEmpresa(db, socio, corpo), salvarDadosDaEmpresa(db, programador, corpo)].map((g) =>
        g.finally(() => (terminaram += 1)),
      );
      try {
        await new Promise((r) => setTimeout(r, 500));
        expect(terminaram).toBe(0);
      } finally {
        await sql`SELECT pg_advisory_unlock(hashtext(${`empresa_cadastro:${unidadeId}`}))`.execute(c);
      }
      await Promise.all(gravacoes);
    });
    expect(await linhas()).toBe(antes + 1);
  });
});
