/**
 * Formulário Para empresas (E25.3), do lado do site, contra PostgreSQL real e com o papel
 * erp_site_orcamento, como em produção: validação, limite por endereço, campo-armadilha, duplo envio
 * (mesma chave = um registro) e a resposta "Recebemos". Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ligarPapelDoSite, senhaLocalDoOrcamento, sql, type Banco } from "@erp/banco";
import { cnpjValido, conferirPedidoDeOrcamento, diasEntre, hojeNoFuso, linkDoWhatsApp, somarDias, temCaractereDeControle } from "@erp/dominio/empresas";
import { bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";
import { CAMPO_ARMADILHA, FUSO_DA_LOJA, mensagemDeRecebido, receberOrcamento, zerarOrcamentoParaTeste } from "../app/_partes/orcamento";
import { CONSENTIMENTO_DO_ORCAMENTO, PRAZOS_DE_ANTECEDENCIA } from "../app/conteudo";

let db: Banco;
const hoje = () => hojeNoFuso(FUSO_DA_LOJA);

/** Campos como o navegador manda (tudo texto). Empresa e pessoa inventadas; CNPJ de teste com dígito certo. */
const campos = (extra: Record<string, string> = {}): Record<string, string> => ({
  chave: randomUUID(),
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

const registrosDaChave = async (chave: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento WHERE chave = ${chave}::uuid`.execute(db)).rows[0]!.n;
const registrosDaEmpresa = async (empresa: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento WHERE empresa = ${empresa}`.execute(db)).rows[0]!.n;

let ip = 0;
const outroEndereco = () => `10.0.0.${++ip}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  const url = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
  process.env.DATABASE_URL_SITE_ORCAMENTO = await ligarPapelDoSite(url, senhaLocalDoOrcamento(), "erp_site_orcamento");
  process.env.ORCAMENTO_LIMITE_POR_MINUTO = "5";
});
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
      [{ whatsapp: "123" }, "whatsapp"],
      [{ whatsapp: "", email: "" }, "whatsapp"],
      [{ consentimento: "" }, "consentimento"],
      [{ chave: "nao-e-uuid" }, "chave"],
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

describe("receberOrcamento (como o formulário chama)", () => {
  it("grava pelo papel erp_site_orcamento, com o texto do consentimento aceito", async () => {
    const c = campos();
    const r = await receberOrcamento(c, outroEndereco());
    expect(r.situacao).toBe("recebido");
    expect(await registrosDaChave(c.chave!)).toBe(1);
    const linha = (await sql<{ texto: string; autor: string }>`SELECT consentimento_texto AS texto, autor FROM empresa_orcamento WHERE chave = ${c.chave!}::uuid`.execute(db)).rows[0]!;
    expect(linha.texto).toBe(CONSENTIMENTO_DO_ORCAMENTO);
    expect(linha.autor).toBe("site");
  });

  it("duplo envio (mesma chave, ao mesmo tempo e depois) cria um registro só e responde igual", async () => {
    const c = campos();
    const end = outroEndereco();
    const [a, b] = await Promise.all([receberOrcamento(c, end), receberOrcamento(c, end)]);
    const d = await receberOrcamento(c, end);
    for (const r of [a, b, d]) expect(r.situacao).toBe("recebido");
    expect(await registrosDaChave(c.chave!)).toBe(1);
  });

  it("campo-armadilha preenchido: responde 'Recebemos' e não grava nada", async () => {
    const c = campos({ [CAMPO_ARMADILHA]: "https://robo.exemplo" });
    const r = await receberOrcamento(c, outroEndereco());
    expect(r.situacao).toBe("recebido");
    expect(await registrosDaChave(c.chave!)).toBe(0);
    expect(await registrosDaEmpresa(c.empresa!)).toBe(0);
  });

  it("campo errado volta com a mensagem do campo e o que foi digitado; nada é gravado", async () => {
    const c = campos({ cnpj: "11.222.333/0001-82" });
    const r = await receberOrcamento(c, outroEndereco());
    expect(r.situacao).toBe("erro");
    if (r.situacao === "erro") {
      expect(r.erros.cnpj).toMatch(/CNPJ inválido/);
      expect(r.valores.empresa).toBe(c.empresa);
      expect(r.valores.chave).toBe(c.chave);
    }
    expect(await registrosDaChave(c.chave!)).toBe(0);
  });

  it("data perto: aceita e avisa na resposta", async () => {
    const c = campos({ servico: "noite", data: somarDias(hoje(), 3) });
    const r = await receberOrcamento(c, outroEndereco());
    expect(r).toMatchObject({ situacao: "recebido", prazoCurto: true });
    expect(await registrosDaChave(c.chave!)).toBe(1);
  });

  it("limite por endereço: depois de 5 envios no minuto, recusa sem gravar; outro endereço segue", async () => {
    const end = outroEndereco();
    for (let i = 0; i < 5; i++) expect((await receberOrcamento(campos(), end)).situacao).toBe("recebido");
    const c = campos();
    const r = await receberOrcamento(c, end);
    expect(r.situacao).toBe("falha");
    if (r.situacao === "falha") expect(r.mensagem).toMatch(/Espere 1 minuto/);
    expect(await registrosDaChave(c.chave!)).toBe(0);
    expect((await receberOrcamento(campos(), outroEndereco())).situacao).toBe("recebido");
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
