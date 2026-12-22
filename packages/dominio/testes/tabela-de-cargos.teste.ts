import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ACOES,
  ACOES_EXCLUSIVAS,
  cadastrarEstacao,
  pode,
  CARGOS,
  CARGOS_COM_SEGUNDO_FATOR,
  cpfFicticio, criarUsuario,
  entrar,
  FRASE_DA_ACAO,
  GRUPO_DAR_CARGOS,
  listarUsuarios,
  NOME_DO_CARGO,
  PERMISSOES,
  QUEM_ATRIBUI,
  tabelaDeCargos,
  type Cargo,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, passarSegundoFator, prepararDados } from "./apoio";

// Decisão 0042, parte 9: a aba Cargos de Funcionários mostra a matriz REAL (permissoes.ts), só para leitura.
// As expectativas aqui saem de PERMISSOES e QUEM_ATRIBUI direto (outro caminho que o `pode()` da tabela), nunca
// de uma lista escrita à mão.

const tabela = tabelaDeCargos();
const linhasDasAcoes = tabela.grupos.filter((g) => g.nome !== GRUPO_DAR_CARGOS).flatMap((g) => g.linhas);
const coluna = (c: Cargo) => tabela.cargos.findIndex((x) => x.codigo === c);
const linha = (id: string) => tabela.grupos.flatMap((g) => g.linhas).find((l) => l.id === id)!;

describe("tabela de cargos: frases das ações", () => {
  it("toda ação da matriz tem frase e aparece uma vez só (falha se nascer ação sem frase)", () => {
    for (const a of ACOES) {
      const f = (FRASE_DA_ACAO as Record<string, { frase: string } | undefined>)[a];
      expect(f?.frase?.trim(), `a ação ${a} precisa de frase em tabela-de-cargos.ts`).toBeTruthy();
    }
    expect(linhasDasAcoes.map((l) => l.id).sort()).toEqual([...ACOES].sort());
    // O catálogo não tem frase de ação que não existe mais.
    expect(Object.keys(FRASE_DA_ACAO).sort()).toEqual([...ACOES].sort());
  });

  it("as frases são simples: sem código interno, sem repetir, começam com maiúscula e sem ponto no fim", () => {
    const frases = linhasDasAcoes.map((l) => l.frase);
    expect(new Set(frases).size).toBe(frases.length);
    for (const f of frases) {
      expect(f, f).not.toMatch(/[a-z]+[._][a-z]+/); // nada de "pagamento.marcar_pago"
      expect(f, f).not.toContain("·");
      expect(f, f).toMatch(/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/);
      expect(f, f).not.toMatch(/\.$/);
    }
  });

  it("os cargos aparecem todos, na ordem da matriz, com o nome de exibição e o segundo fator", () => {
    expect(tabela.cargos.map((c) => c.codigo)).toEqual([...CARGOS]);
    expect(tabela.cargos.map((c) => c.nome)).toEqual(CARGOS.map((c) => NOME_DO_CARGO[c]));
    expect(tabela.cargos.find((c) => c.codigo === "dono")?.nome).toBe("Sócio investidor");
    expect(tabela.cargos.find((c) => c.codigo === "gerente_geral")?.nome).toBe("Sócio gerente");
    expect(tabela.cargos.filter((c) => c.comSegundoFator).map((c) => c.codigo)).toEqual(CARGOS.filter((c) => CARGOS_COM_SEGUNDO_FATOR.includes(c)));
  });
});

describe("tabela de cargos: bate com a matriz", () => {
  it("cada Pode e cada Não pode é o que PERMISSOES diz", () => {
    for (const l of linhasDasAcoes) {
      CARGOS.forEach((c, i) => {
        expect(l.pode[i], `${NOME_DO_CARGO[c]} / ${l.id}`).toBe((PERMISSOES[c] as readonly string[]).includes(l.id));
      });
      expect(l.soQuemFaz).toBe(l.id in ACOES_EXCLUSIVAS);
    }
  });

  it("a parte Dar cargos é o QUEM_ATRIBUI", () => {
    const dar = tabela.grupos.find((g) => g.nome === GRUPO_DAR_CARGOS)!;
    expect(dar.linhas.map((l) => l.id)).toEqual(CARGOS.map((c) => `dar:${c}`));
    for (const alvo of CARGOS) {
      CARGOS.forEach((c, i) => expect(linha(`dar:${alvo}`).pode[i], `${c} dá ${alvo}`).toBe(QUEM_ATRIBUI[c].includes(alvo)));
    }
  });

  it("as regras que a imagem tinha erradas saem certas da matriz", () => {
    // Só o caixa marca Pago (nem os sócios); o programador também (responsável, 19/12/2026: "Programador pode fazer tudo!!!").
    const pago = linha("pagamento.marcar_pago");
    expect(CARGOS.filter((c) => pago.pode[coluna(c)])).toEqual(["caixa", "programador"]);
    expect(pago.soQuemFaz).toBe(true);
    expect(pago.nota).toEqual({ curta: "Só quem faz o trabalho", longa: "Só quem faz o trabalho e o programador (nem os sócios)" });
    // Definir nova senha de outra pessoa (decisão 0011, 19/12/2026): só o sócio investidor e o programador.
    const senha = linha("usuarios.nova_senha");
    expect(CARGOS.filter((c) => senha.pode[coluna(c)])).toEqual(["dono", "programador"]);
    expect(senha.nota).toEqual({ curta: "Só o sócio investidor e o programador", longa: "Só o sócio investidor e o programador (nem o sócio gerente nem o administrador)" });
    // O valor do aviso da conta do funcionário: só os sócios (decisão 0044) e o programador (18/12/2026), não "quem faz o trabalho".
    const aviso = linha("funcionarios.aviso_conta");
    expect(aviso.nota).toEqual({ curta: "Só os sócios e o programador", longa: "Só os sócios e o programador (nem o administrador)" });
    expect(CARGOS.filter((c) => aviso.pode[coluna(c)])).toEqual(["dono", "gerente_geral", "programador"]);
    // O gerente (não sócio) não vê o faturamento do mês; os sócios veem (decisão 0041).
    const fat = linha("faturamento.ver");
    expect(fat.pode[coluna("gerente")]).toBe(false);
    expect(fat.pode[coluna("dono")]).toBe(true);
    expect(fat.pode[coluna("gerente_geral")]).toBe(true);
    // Só a cozinha marca pronto.
    expect(CARGOS.filter((c) => linha("producao.operar").pode[coluna(c)])).toEqual(["cozinheira", "auxiliar_cozinha", "programador"]);
    // O sócio gerente dá todos os cargos menos o de sócio investidor.
    expect(linha("dar:dono").pode[coluna("gerente_geral")]).toBe(false);
    expect(linha("dar:gerente").pode[coluna("gerente_geral")]).toBe(true);
  });
});

describe("último acesso na lista de funcionários", () => {
  let db: Banco;
  let unidadeId: number;
  beforeAll(async () => {
    db = bancoDeTeste();
    ({ unidadeId } = await prepararDados(db));
  });
  afterAll(() => db.destroy());

  it("nunca entrou: vazio; depois vale a entrada mais recente, pela senha ou pelo tablet da cozinha; nada de IP", async () => {
    const gerente = await atorDoCargo(db, "gerente");
    const nova = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: "Pessoa do acesso", login: "acesso.p9", senha: "uma-senha-longa-123", cargo: "cozinheira", unidadeId });
    expect(nova.ultimoAcesso).toBeNull();
    const daLista = async () => (await listarUsuarios(db, gerente)).find((u) => u.id === nova.id)!;
    expect((await daLista()).ultimoAcesso).toBeNull();

    // Entrou com usuário e senha: a hora da sessão.
    await entrar(db, { login: "acesso.p9", senha: "uma-senha-longa-123" }, { ip: "10.0.0.9", agente: "teste" });
    const sessao = await db.selectFrom("sessao").select(sql<Date>`max(criada_em)`.as("q")).where("usuario_id", "=", nova.id).executeTakeFirstOrThrow();
    const u = await daLista();
    expect(u.ultimoAcesso).toBe(new Date(sessao.q).toISOString());

    // Depois entrou pelo tablet da cozinha (mais tarde): vale essa.
    const e = await cadastrarEstacao(db, await atorDoCargo(db, "gerente_geral"), { nome: "Acesso parte 9" });
    const depois = new Date(new Date(sessao.q).getTime() + 60 * 60 * 1000);
    await db
      .insertInto("estacao_presenca")
      .values({ estacao_id: e.id, usuario_id: nova.id, cargo: "cozinheira", entrou_em: depois, expira_em: new Date(depois.getTime() + 60_000), saiu_em: new Date(depois.getTime() + 30_000), motivo_saida: "saiu" })
      .execute();
    expect((await daLista()).ultimoAcesso).toBe(depois.toISOString());

    // O que sai para a tela: só o resumo, sem hash, segredo, IP ou aparelho.
    // Decisão 0063: a matrícula e, para o gerente (que dá o cargo de cozinheira), o CPF só mascarado. Decisão 0062: a chave do desconto.
    expect(Object.keys(await daLista()).sort()).toEqual(["ativo", "cargos", "codigoBloqueado", "codigoDefinido", "cpf", "desconto", "id", "login", "matricula", "nome", "segundoFatorConfigurado", "ultimoAcesso"]);
    expect(Object.keys((await daLista()).cpf!).sort()).toEqual(["mascarado", "situacao"]);
    expect(JSON.stringify(await listarUsuarios(db, gerente))).not.toContain("10.0.0.9");
  });

  it("só quem tem auditoria.ver recebe o último acesso: o supervisor recebe null de todos, inclusive dos sócios", async () => {
    const supervisor = await atorDoCargo(db, "supervisor");
    const gerente = await atorDoCargo(db, "gerente");
    expect(pode("supervisor", "auditoria.ver")).toBe(false);
    expect(pode("gerente", "auditoria.ver")).toBe(true);
    // O gerente acabou de entrar: quem tem auditoria.ver vê a data dele.
    const doGerente = (await listarUsuarios(db, gerente)).find((u) => u.id === gerente.usuarioId)!;
    expect(doGerente.ultimoAcesso).not.toBeNull();
    // O supervisor também entrou, mas nada vem para ele: nem o dele, nem o dos outros.
    const vistos = await listarUsuarios(db, supervisor);
    expect(vistos.length).toBeGreaterThan(1);
    expect(vistos.every((u) => u.ultimoAcesso === null)).toBe(true);
    expect(vistos.find((u) => u.id === gerente.usuarioId)!.ultimoAcesso).toBeNull();
  });

  it("de quem exige segundo fator, a senha certa sem o código não vira último acesso", async () => {
    const dono = await atorDoCargo(db, "dono");
    const adm = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: "Administração p9", login: "adm.acesso.p9", senha: "uma-senha-longa-123", cargo: "administrador", unidadeId });
    const daLista = async () => (await listarUsuarios(db, dono)).find((u) => u.id === adm.id)!.ultimoAcesso;
    // Entrou com a senha, mas parou no segundo fator: não conta.
    const metade = await entrar(db, { login: "adm.acesso.p9", senha: "uma-senha-longa-123" }, { ip: "10.0.0.8", agente: "teste" });
    expect(metade.ator.segundoFator).toBe("pendente");
    expect(await daLista()).toBeNull();
    // Passou do segundo fator: agora conta, com a hora da entrada dessa sessão.
    await passarSegundoFator(db, metade.ator);
    const s = await db.selectFrom("sessao").select(["criada_em", "segundo_fator_ok"]).where("usuario_id", "=", adm.id).executeTakeFirstOrThrow();
    expect(s.segundo_fator_ok).toBe(true);
    expect(await daLista()).toBe(new Date(s.criada_em).toISOString());
    // Outra entrada só com a senha, depois: o último acesso continua o da sessão completa.
    await entrar(db, { login: "adm.acesso.p9", senha: "uma-senha-longa-123" }, { ip: "10.0.0.8", agente: "teste" });
    expect(await daLista()).toBe(new Date(s.criada_em).toISOString());
  });
});
