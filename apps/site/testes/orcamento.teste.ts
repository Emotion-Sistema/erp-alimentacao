/**
 * Formulário Para empresas (E25.3), do lado do site, contra PostgreSQL real e com o papel
 * erp_site_orcamento, como em produção: validação, limite por endereço (no minuto, na memória, e por hora, no banco),
 * campo-armadilha, duplo envio (o mesmo pedido = um registro; a chave é feita no banco) e a resposta "Recebemos". Só dados
 * fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ligarPapelDoSite, senhaLocalDoOrcamento, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  SERVICOS_DE_EMPRESA,
  cnpjValido,
  conferirPedidoDeOrcamento,
  diasEntre,
  emailValido,
  hojeNoFuso,
  linkDoEmail,
  linkDoWhatsApp,
  somarDias,
  temCaractereDeControle,
} from "@erp/dominio/empresas";
import { bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";
import { CAMPO_ARMADILHA, FUSO_DA_LOJA, mensagemDeRecebido, receberOrcamento, zerarOrcamentoParaTeste } from "../app/_partes/orcamento";
import { CONSENTIMENTO_DO_ORCAMENTO, PRAZOS_DE_ANTECEDENCIA } from "../app/conteudo";

let db: Banco;
const hoje = () => hojeNoFuso(FUSO_DA_LOJA);

/** Campos como o navegador manda (tudo texto). Empresa e pessoa inventadas; CNPJ de teste com dígito certo. */
const campos = (extra: Record<string, string> = {}): Record<string, string> => ({
  servico: "almoco",
  pacote: "Executivo",
  data: somarDias(hoje(), 15),
  horario: "12:00",
  pessoas: "30",
  onde: "na_empresa",
  detalhes: "",
  empresa: `Empresa Fictícia ${randomUUID().slice(0, 6)}`,
  cnpj: "",
  nome: "Pessoa de Teste",
  email: "",
  whatsapp: "(32) 98888-0000",
  consentimento: "sim",
  [CAMPO_ARMADILHA]: "",
  ...extra,
});

const registrosDaEmpresa = async (empresa: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento WHERE empresa = ${empresa}`.execute(db)).rows[0]!.n;

let ip = 0;
const outroEndereco = () => `10.0.0.${++ip}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  const url = urlDoBancoDeTeste();
  process.env.DATABASE_URL_SITE_ORCAMENTO = await ligarPapelDoSite(url, senhaLocalDoOrcamento(), "erp_site_orcamento");
  process.env.ORCAMENTO_LIMITE_POR_MINUTO = "5";
  // Os outros testes deste arquivo não medem o teto por hora do banco (migração 0132): ele fica alto aqui, e o teste do
  // teto põe e tira o valor baixo. Um aviso por pedido (janela 0), como antes.
  await tetos(100_000, 1_000_000, 0);
});
const tetos = (porOrigem: number, geral: number, janela: number) =>
  sql`UPDATE empresa_orcamento_teto SET por_origem_hora = ${porOrigem}, geral_hora = ${geral}, janela_aviso_min = ${janela}`.execute(db);
beforeEach(async () => {
  await zerarOrcamentoParaTeste();
});
afterAll(async () => {
  await zerarOrcamentoParaTeste();
  await db.destroy();
});

describe("conta pura do pedido", () => {
  it("CNPJ com dígito verificador", () => {
    expect(cnpjValido("11222333000181")).toBe(true);
    expect(cnpjValido("11222333000182")).toBe(false);
    expect(cnpjValido("00000000000000")).toBe(false);
    expect(cnpjValido("1122233300018")).toBe(false);
  });

  it("confere cada campo, em linguagem simples, e devolve o pedido limpo", () => {
    const h = "2026-12-06";
    const ok = conferirPedidoDeOrcamento(campos({ data: "2026-12-20", cnpj: "11.222.333/0001-81", email: " Nome@Empresa.COM.br " }), h);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.pedido.cnpj).toBe("11222333000181");
      expect(ok.pedido.whatsapp).toBe("32988880000");
      expect(ok.pedido.email).toBe("nome@empresa.com.br");
      expect(ok.pedido.pessoas).toBe(30);
      expect(ok.pedido.detalhes).toBeNull();
    }
    const casos: [Record<string, string>, string][] = [
      [{ servico: "churrasco" }, "servico"],
      [{ data: "2026-12-05" }, "data"],
      [{ data: "2028-01-30" }, "data"],
      [{ data: "2026-02-30" }, "data"],
      [{ horario: "25:00" }, "horario"],
      [{ pessoas: "0" }, "pessoas"],
      [{ pessoas: "2,5" }, "pessoas"],
      [{ onde: "na_lua" }, "onde"],
      [{ empresa: " " }, "empresa"],
      [{ cnpj: "11.222.333/0001-82" }, "cnpj"],
      [{ nome: "Nome\u0007" }, "nome"],
      [{ email: "sem-arroba" }, "email"],
      [{ email: "a@b.com?cc=c@d.com" }, "email"],
      [{ email: "a b@x.com" }, "email"],
      [{ email: "a\u200b@x.com" }, "email"],
      [{ nome: "Nome\u202eAo contrário" }, "nome"],
      [{ whatsapp: "123" }, "whatsapp"],
      [{ whatsapp: "", email: "" }, "whatsapp"],
      [{ consentimento: "" }, "consentimento"],
      [{ detalhes: "x".repeat(1001) }, "detalhes"],
    ];
    for (const [extra, campo] of casos) {
      const r = conferirPedidoDeOrcamento(campos({ data: "2026-12-20", ...extra }), h);
      expect(r.ok, JSON.stringify(extra)).toBe(false);
      if (!r.ok) expect(Object.keys(r.erros), JSON.stringify(extra)).toContain(campo);
    }
  });

  it("caractere de controle: detalhes aceitam quebra de linha; campos de uma linha não", () => {
    expect(temCaractereDeControle("linha 1\nlinha 2", true)).toBe(false);
    expect(temCaractereDeControle("linha 1\nlinha 2")).toBe(true);
    expect(temCaractereDeControle("a\u0000b", true)).toBe(true);
    expect(temCaractereDeControle("Café & Cia.")).toBe(false);
    for (const c of ["\u0085", "\u00ad", "\u200b", "\u200e", "\u2028", "\u202e", "\u2066", "\ufeff"]) expect(temCaractereDeControle(`a${c}b`, true), c).toBe(true);
  });

  it("prazos (P10) e link do WhatsApp", () => {
    expect(PRAZOS_DE_ANTECEDENCIA).toMatchObject({ coffee_break: 2, almoco: 2, noite: 7 });
    expect(diasEntre("2026-12-06", "2026-12-08")).toBe(2);
    expect(linkDoWhatsApp("32988880000", "Olá")).toBe("https://wa.me/5532988880000?text=Ol%C3%A1");
    expect(linkDoWhatsApp("5532988880000", "Olá")).toMatch(/^https:\/\/wa\.me\/5532988880000\?/);
  });

  it("resposta: hoje até as 18h no horário de atendimento; fora dele, no próximo dia", () => {
    // 07/12/2026 é segunda: 10h em São Paulo = 13h UTC.
    expect(mensagemDeRecebido(new Date("2026-12-07T13:00:00Z"), false)).toBe("Recebemos. Respondemos hoje até as 18h no contato informado.");
    // Segunda, 19h em São Paulo.
    expect(mensagemDeRecebido(new Date("2026-12-07T22:00:00Z"), false)).toMatch(/próximo dia de atendimento/);
    // Domingo, 10h.
    expect(mensagemDeRecebido(new Date("2026-12-06T13:00:00Z"), false)).toMatch(/próximo dia de atendimento/);
    expect(mensagemDeRecebido(new Date("2026-12-07T13:00:00Z"), true)).toMatch(/A data está perto/);
  });
});

describe("site e banco conferem igual", () => {
  it("caractere invisível: a lista do site é a mesma do banco (empresa_texto_limpo), letra por letra", async () => {
    const pontos: number[] = [];
    for (let c = 1; c <= 0x3000; c++) if (c < 0xd800) pontos.push(c);
    pontos.push(0xfeff, 0xfffd);
    for (const multilinha of [false, true]) {
      const textos = pontos.map((c) => `a${String.fromCharCode(c)}b`);
      const r = await sql<{ limpo: boolean }>`
        SELECT empresa_texto_limpo(t, ${multilinha}) AS limpo FROM unnest(${textos}::text[]) WITH ORDINALITY AS x(t, n) ORDER BY n`.execute(db);
      const diferentes = pontos.filter((c, i) => r.rows[i]!.limpo === temCaractereDeControle(textos[i]!, multilinha)).map((c) => c.toString(16));
      expect(diferentes, `multilinha=${multilinha}`).toEqual([]);
    }
  });

  it("e-mail: a regra do site é a mesma do banco (empresa_email_valido)", async () => {
    const emails = [
      "nome@empresa.com.br",
      "a.b_c+d-e@x-y.com",
      "a@b.c",
      "a@b",
      "a@@b.com",
      "a@b.com?cc=c@d.com",
      "a&b@x.com",
      "a#b@x.com",
      "a%40b@x.com",
      "a b@x.com",
      "ação@x.com",
      "a\u200b@x.com",
      "a@x..com",
      "x".repeat(195) + "@b.com",
    ];
    const r = await sql<{ ok: boolean }>`SELECT empresa_email_valido(e) AS ok FROM unnest(${emails}::text[]) WITH ORDINALITY AS x(e, n) ORDER BY n`.execute(db);
    expect(emails.map((e) => emailValido(e))).toEqual(r.rows.map((x) => x.ok));
    expect(emails.filter((e) => emailValido(e))).toEqual(["nome@empresa.com.br", "a.b_c+d-e@x-y.com"]);
  });

  it("o texto de consentimento do site está na lista do banco e os prazos do site são os que o banco aceita", async () => {
    const textos = (await sql<{ t: string }>`SELECT texto AS t FROM empresa_consentimento`.execute(db)).rows.map((r) => r.t);
    expect(textos).toContain(CONSENTIMENTO_DO_ORCAMENTO);
    for (const servico of SERVICOS_DE_EMPRESA) {
      const c = campos({ servico, data: somarDias(hoje(), 30) });
      expect((await receberOrcamento(c, outroEndereco())).situacao, servico).toBe("recebido");
      expect(await registrosDaEmpresa(c.empresa!), servico).toBe(1);
    }
  });

  it("link de e-mail: o endereço vai codificado (nada de cc, bcc ou corpo enfiado no link)", () => {
    expect(linkDoEmail("nome@empresa.com.br", "Orçamento")).toBe("mailto:nome@empresa.com.br?subject=Or%C3%A7amento");
    const l = linkDoEmail("a@b.com?cc=c@d.com&body=oi#x", "Assunto");
    expect(l.startsWith("mailto:a%40b.com%3Fcc%3Dc@")).toBe(true);
    expect(l.split("?")).toHaveLength(2);
    expect(l).not.toMatch(/[&#]|cc=|body=/);
  });
});

describe("receberOrcamento (como o formulário chama)", () => {
  it("grava pelo papel erp_site_orcamento, com o texto do consentimento aceito", async () => {
    const c = campos();
    const r = await receberOrcamento(c, outroEndereco());
    expect(r.situacao).toBe("recebido");
    expect(await registrosDaEmpresa(c.empresa!)).toBe(1);
    const linha = (await sql<{ texto: string; autor: string }>`SELECT consentimento_texto AS texto, autor FROM empresa_orcamento WHERE empresa = ${c.empresa!}`.execute(db)).rows[0]!;
    expect(linha.texto).toBe(CONSENTIMENTO_DO_ORCAMENTO);
    expect(linha.autor).toBe("site");
  });

  it("duplo envio (o mesmo pedido, ao mesmo tempo e depois, até de outro endereço) cria um registro só e responde igual", async () => {
    const c = campos();
    const end = outroEndereco();
    const [a, b] = await Promise.all([receberOrcamento(c, end), receberOrcamento(c, end)]);
    const d = await receberOrcamento(c, end);
    // A chave é feita no banco: o navegador mandar uma "chave" (como o formulário antigo) não muda nada.
    const e = await receberOrcamento({ ...c, chave: randomUUID() }, outroEndereco());
    for (const r of [a, b, d, e]) expect(r.situacao).toBe("recebido");
    expect(await registrosDaEmpresa(c.empresa!)).toBe(1);
    // Outro pedido da mesma empresa (outra data) é outro registro.
    expect((await receberOrcamento({ ...c, data: somarDias(hoje(), 16) }, end)).situacao).toBe("recebido");
    expect(await registrosDaEmpresa(c.empresa!)).toBe(2);
  });

  it("campo-armadilha preenchido: responde 'Recebemos' e não grava nada", async () => {
    const c = campos({ [CAMPO_ARMADILHA]: "https://robo.exemplo" });
    const r = await receberOrcamento(c, outroEndereco());
    expect(r.situacao).toBe("recebido");
    expect(await registrosDaEmpresa(c.empresa!)).toBe(0);
  });

  it("campo errado volta com a mensagem do campo e o que foi digitado; nada é gravado", async () => {
    const c = campos({ cnpj: "11.222.333/0001-82" });
    const r = await receberOrcamento(c, outroEndereco());
    expect(r.situacao).toBe("erro");
    if (r.situacao === "erro") {
      expect(r.erros.cnpj).toMatch(/CNPJ inválido/);
      expect(r.valores.empresa).toBe(c.empresa);
    }
    expect(await registrosDaEmpresa(c.empresa!)).toBe(0);
  });

  it("data perto: aceita e avisa na resposta", async () => {
    const c = campos({ servico: "noite", data: somarDias(hoje(), 3) });
    const r = await receberOrcamento(c, outroEndereco());
    expect(r).toMatchObject({ situacao: "recebido", prazoCurto: true });
    expect(await registrosDaEmpresa(c.empresa!)).toBe(1);
  });

  it("limite por endereço: depois de 5 envios no minuto, recusa sem gravar; outro endereço segue", async () => {
    const end = outroEndereco();
    for (let i = 0; i < 5; i++) expect((await receberOrcamento(campos(), end)).situacao).toBe("recebido");
    const c = campos();
    const r = await receberOrcamento(c, end);
    expect(r.situacao).toBe("falha");
    if (r.situacao === "falha") expect(r.mensagem).toMatch(/Espere 1 minuto/);
    expect(await registrosDaEmpresa(c.empresa!)).toBe(0);
    expect((await receberOrcamento(campos(), outroEndereco())).situacao).toBe("recebido");
  });

  it("teto por hora no banco (migração 0132): passou do teto do endereço, recusa sem gravar e pede o WhatsApp; outro endereço segue", async () => {
    await tetos(2, 1_000_000, 0);
    try {
      const end = outroEndereco();
      // Dois pedidos (minutos diferentes não importam: a conta é da hora, no banco, e vale para todos os processos do site).
      expect((await receberOrcamento(campos(), end)).situacao).toBe("recebido");
      await zerarOrcamentoParaTeste(); // zera o limite da memória: só o banco segura
      expect((await receberOrcamento(campos(), end)).situacao).toBe("recebido");
      await zerarOrcamentoParaTeste();
      const c = campos();
      const r = await receberOrcamento(c, end);
      expect(r.situacao).toBe("falha");
      if (r.situacao === "falha") {
        expect(r.mensagem).toMatch(/WhatsApp/);
        expect(r.mensagem).not.toMatch(/limite_|erp_|postgres/i);
        expect(r.valores.empresa).toBe(c.empresa);
      }
      expect(await registrosDaEmpresa(c.empresa!)).toBe(0);
      expect((await receberOrcamento(campos(), outroEndereco())).situacao).toBe("recebido");
    } finally {
      await tetos(100_000, 1_000_000, 0);
    }
  });

  it("sem o banco configurado: falha com mensagem simples, sem dado interno", async () => {
    const antes = process.env.DATABASE_URL_SITE_ORCAMENTO;
    delete process.env.DATABASE_URL_SITE_ORCAMENTO;
    try {
      const r = await receberOrcamento(campos(), outroEndereco());
      expect(r.situacao).toBe("falha");
      if (r.situacao === "falha") expect(r.mensagem).not.toMatch(/postgres|erp_|senha|DATABASE/i);
    } finally {
      process.env.DATABASE_URL_SITE_ORCAMENTO = antes;
    }
  });

  it("senha errada do papel: falha simples e o registro de erro não leva dados da pessoa nem a URL", async () => {
    const antes = process.env.DATABASE_URL_SITE_ORCAMENTO!;
    const u = new URL(antes);
    u.password = "senha-errada-de-teste";
    process.env.DATABASE_URL_SITE_ORCAMENTO = u.toString();
    const linhas: string[] = [];
    const original = console.error;
    console.error = (...a: unknown[]) => void linhas.push(a.map(String).join(" "));
    try {
      const c = campos();
      const r = await receberOrcamento(c, outroEndereco());
      expect(r.situacao).toBe("falha");
      expect(linhas.length).toBeGreaterThan(0);
      for (const l of linhas) {
        expect(l).not.toContain(c.empresa!);
        expect(l).not.toContain("98888");
        expect(l).not.toContain("senha-errada-de-teste");
        expect(l).not.toContain("postgres://");
      }
    } finally {
      console.error = original;
      process.env.DATABASE_URL_SITE_ORCAMENTO = antes;
    }
  });
});
