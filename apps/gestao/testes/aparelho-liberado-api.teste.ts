/**
 * Aparelho liberado pelo QR do sócio (decisão 0075) pela API da gestão, contra o PostgreSQL de teste: o caminho inteiro num
 * banco só deste teste (o sócio libera o próprio aparelho, liga "Exigir aparelho liberado", gera o QR; o tablet novo lê; o
 * caixa entra no tablet e não entra sem ele; o QR não serve duas vezes; revogar derruba a sessão), as respostas sem dado
 * interno (nem resumo, nem número de quem gerou), o cookie do aparelho só HttpOnly, e a leitura pública com limite por
 * minuto (antes de ler o corpo), teto do corpo e recusa de outro site. Só dados fictícios.
 */
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP } from "otpauth";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { APARELHO_NAO_LIBERADO, QR_DO_APARELHO_NAO_SERVIU, semear, SENHA_DE_TESTE } from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { usarLimitesDaGestao } from "../src/servidor/limites";
import { comBancoSoDoTeste, noMesmoMinutoDoRelogio } from "../../../packages/dominio/testes/apoio";

const BASE = "http://gestao.teste";
let db: Banco;
const proxyAntes = process.env.CONFIAR_PROXY;
let proximoIp = randomInt(0, 60_000);
const novoIp = () => {
  const x = proximoIp++ % 60_000;
  return `198.51.${Math.floor(x / 250) % 250}.${(x % 250) + 1}`;
};

function pedido(caminho: string, o: { corpo?: unknown; cookie?: string; metodo?: string; ip?: string; cabecalhos?: Record<string, string> } = {}) {
  const headers = new Headers(o.cabecalhos ?? {});
  if (o.cookie) headers.set("cookie", o.cookie);
  if (o.ip) headers.set("x-forwarded-for", o.ip);
  if (o.corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: o.metodo ?? "POST", headers, body: o.corpo === undefined ? undefined : typeof o.corpo === "string" ? o.corpo : JSON.stringify(o.corpo) });
}
const cookieDe = (resp: Response, nome: string) => resp.headers.getSetCookie().find((c) => c.startsWith(`${nome}=`));
const valor = (c: string | undefined) => c!.split(";")[0]!;
const junto = (...partes: (string | undefined)[]) => partes.filter(Boolean).join("; ");
const codigoDe = (segredo: string) => TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });

/** Entra pela API como a pessoa faria (com o cookie do aparelho, se houver), passando o segundo fator quando o cargo pede. */
async function entrarComo(banco: Banco, login: string, aparelho?: string): Promise<Response & { sessao?: string; segredo?: string }> {
  const e = await r.entrarNaSessao(pedido("/api/sessao", { corpo: { login, senha: SENHA_DE_TESTE }, cookie: aparelho }));
  if (e.status !== 200) return e;
  const sessao = valor(cookieDe(e, "erp_sessao"));
  const corpo = (await e.clone().json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator === "pendente") {
    await banco.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
    const novo = await r.novoSegundoFator(pedido("/api/segundo-fator", { corpo: {}, cookie: sessao }));
    const { segredo } = (await novo.json()) as { segredo: string };
    const ok = await r.confirmarSegundo(pedido("/api/sessao/segundo-fator", { corpo: { codigo: codigoDe(segredo) }, cookie: junto(sessao, aparelho) }));
    expect(ok.status).toBe(200);
    return Object.assign(e, { sessao, segredo });
  }
  return Object.assign(e, { sessao });
}

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
});
afterAll(async () => {
  if (proxyAntes === undefined) delete process.env.CONFIAR_PROXY;
  else process.env.CONFIAR_PROXY = proxyAntes;
  usarLimitesDaGestao();
  r.usarBanco(() => db);
  await db.destroy();
});

describe("o caminho inteiro pela API (num banco só deste teste)", () => {
  it("liberar, ligar o portão, gerar o QR, ler no tablet, entrar só no tablet, QR uma vez só, revogar derruba a sessão", { timeout: 120_000 }, async () => {
    await comBancoSoDoTeste(db, "aparelhosapi", async (iso) => {
      r.usarBanco(() => iso);
      try {
        // O sócio entra no celular dele (portão em preparação: entra só com a senha e o segundo fator).
        const entrada = await entrarComo(iso, "gerente.geral");
        expect(entrada.status).toBe(200);
        const sessaoDoSocio = entrada.sessao!;
        expect(((await (await r.verSituacaoDoAparelho(pedido("/api/aparelho", { metodo: "GET" }))).json()) as object)).toEqual({ liberado: false, nome: null, exigido: null });
        // Com a sessão (de quem já entrou), a tela sabe se o portão está ligado (L8).
        expect(await (await r.verSituacaoDoAparelho(pedido("/api/aparelho", { metodo: "GET", cookie: sessaoDoSocio }))).json()).toEqual({ liberado: false, nome: null, exigido: false });

        // "Liberar este aparelho": o cookie novo, só HttpOnly.
        const este = await r.liberarOEsteAparelho(pedido("/api/aparelho/este", { corpo: { nome: "Celular do sócio" }, cookie: sessaoDoSocio }));
        expect(este.status).toBe(200);
        const cookieDoSocio = cookieDe(este, "erp_aparelho")!;
        expect(cookieDoSocio).toMatch(/HttpOnly/);
        const aparelhoDoSocio = valor(cookieDoSocio);
        const socio = junto(sessaoDoSocio, aparelhoDoSocio);
        expect(await (await r.verSituacaoDoAparelho(pedido("/api/aparelho", { metodo: "GET", cookie: aparelhoDoSocio }))).json()).toEqual({ liberado: true, nome: "Celular do sócio", exigido: false });

        // Liga o portão.
        const ligar = await r.mudarOPortaoDosAparelhos(pedido("/api/aparelhos/portao", { corpo: { exigir: true }, cookie: socio }));
        expect(ligar.status).toBe(200);

        // O QR: o código, o desenho e o endereço que ele abre (o código depois do #). Nada interno.
        const gerar = await r.novoQrDeAparelho(pedido("/api/aparelhos/qr", { corpo: { nome: "Tablet do caixa" }, cookie: socio }));
        expect(gerar.status).toBe(201);
        expect(gerar.headers.get("cache-control")).toBe("no-store");
        const qr = (await gerar.json()) as Record<string, unknown> & { codigo: string; codigoNaTela: string; qrSvg: string; endereco: string };
        expect(Object.keys(qr).sort()).toEqual(["agora", "codigo", "codigoNaTela", "endereco", "expiraEm", "id", "nome", "qrSvg", "valeSegundos"]);
        expect(qr.qrSvg).toMatch(/^<svg/);
        expect(qr.endereco).toBe(`http://gestao.teste/liberar-aparelho#${qr.codigoNaTela}`);

        // O tablet novo (sem cookie nenhum) lê o QR: o cookie novo e só o nome na resposta.
        const lido = await r.lerQrDoAparelho(pedido("/api/aparelho/liberar", { corpo: { codigo: qr.codigoNaTela } }));
        expect(lido.status).toBe(200);
        expect(await lido.clone().json()).toEqual({ liberado: true, nome: "Tablet do caixa", jaEstava: false });
        const tablet = valor(cookieDe(lido, "erp_aparelho"));
        expect(cookieDe(lido, "erp_aparelho")).toMatch(/HttpOnly; SameSite=Lax; Path=\//);
        // O mesmo QR em outro aparelho: a mesma recusa de sempre.
        const deNovo = await r.lerQrDoAparelho(pedido("/api/aparelho/liberar", { corpo: { codigo: qr.codigo } }));
        expect(deNovo.status).toBe(400);
        expect(((await deNovo.json()) as { mensagem: string }).mensagem).toBe(QR_DO_APARELHO_NAO_SERVIU);
        expect(cookieDe(deNovo, "erp_aparelho")).toBeUndefined();

        // O caixa: com a senha certa, sem o tablet, não entra (e a resposta não diz nada da senha); no tablet, entra.
        const semTablet = await r.entrarNaSessao(pedido("/api/sessao", { corpo: { login: "caixa", senha: SENHA_DE_TESTE } }));
        expect(semTablet.status).toBe(403);
        expect(await semTablet.json()).toEqual({ erro: "sem_permissao", mensagem: APARELHO_NAO_LIBERADO, dados: { aparelhoNaoLiberado: true } });
        expect(cookieDe(semTablet, "erp_sessao")).toBeUndefined();
        const errada = await r.entrarNaSessao(pedido("/api/sessao", { corpo: { login: "caixa", senha: "senha-errada-qualquer" } }));
        expect(errada.status).toBe(403);
        const noTablet = await entrarComo(iso, "caixa", tablet);
        expect(noTablet.status).toBe(200);
        const sessaoDoCaixa = noTablet.sessao!;
        expect((await r.quemSouEu(pedido("/api/eu", { metodo: "GET", cookie: sessaoDoCaixa }))).status).toBe(200);
        // O caixa não gera QR nem vê a lista (cargo sem permissão).
        expect((await r.novoQrDeAparelho(pedido("/api/aparelhos/qr", { corpo: { nome: "Outro" }, cookie: junto(sessaoDoCaixa, tablet) }))).status).toBe(403);
        expect((await r.verAparelhos(pedido("/api/aparelhos", { metodo: "GET", cookie: junto(sessaoDoCaixa, tablet) }))).status).toBe(403);

        // A lista do sócio: o tablet, com a sessão aberta; o aparelho dele marcado; nada interno.
        const lista = await r.verAparelhos(pedido("/api/aparelhos", { metodo: "GET", cookie: socio }));
        expect(lista.status).toBe(200);
        const textoDaLista = await lista.text();
        expect(textoDaLista).not.toMatch(/resumo|[0-9a-f]{64}/);
        expect(textoDaLista).not.toContain(tablet.split("=")[1]!);
        const { aparelhos } = JSON.parse(textoDaLista) as { aparelhos: { id: number; nome: string; sessoesAbertas: number; esteAparelho: boolean }[] };
        const doTablet = aparelhos.find((a) => a.nome === "Tablet do caixa")!;
        expect(doTablet).toMatchObject({ sessoesAbertas: 1, esteAparelho: false });
        expect(aparelhos.find((a) => a.nome === "Celular do sócio")!.esteAparelho).toBe(true);

        // Revogar: a sessão do caixa cai na hora e o tablet não entra mais.
        const rev = await r.revogarOAparelho(pedido(`/api/aparelhos/${doTablet.id}/revogar`, { corpo: { motivo: "Tablet roubado" }, cookie: socio }), { id: String(doTablet.id) });
        expect(rev.status).toBe(200);
        expect(((await rev.json()) as { sessoesEncerradas: number }).sessoesEncerradas).toBe(1);
        expect((await r.quemSouEu(pedido("/api/eu", { metodo: "GET", cookie: sessaoDoCaixa }))).status).toBe(401);
        expect((await r.entrarNaSessao(pedido("/api/sessao", { corpo: { login: "caixa", senha: SENHA_DE_TESTE }, cookie: tablet }))).status).toBe(403);

        // Desligar (com motivo) devolve a entrada só com a senha.
        expect((await r.mudarOPortaoDosAparelhos(pedido("/api/aparelhos/portao", { corpo: { exigir: false }, cookie: socio }))).status).toBe(400);
        // Um estranho (sem cookie nem sessão) não descobre que o portão está ligado (L8).
        expect(await (await r.verSituacaoDoAparelho(pedido("/api/aparelho", { metodo: "GET" }))).json()).toEqual({ liberado: false, nome: null, exigido: null });
        const semCodigo = await r.mudarOPortaoDosAparelhos(pedido("/api/aparelhos/portao", { corpo: { exigir: false, motivo: "Fim do teste" }, cookie: socio }));
        expect(semCodigo.status).toBe(400);
        expect(((await semCodigo.json()) as { dados: unknown }).dados).toEqual({ pedirCodigo: true });
        await iso.updateTable("usuario").set({ totp_ultimo_passo: null }).where("login", "=", "gerente.geral").execute();
        const desligar = await r.mudarOPortaoDosAparelhos(pedido("/api/aparelhos/portao", { corpo: { exigir: false, motivo: "Fim do teste", codigo: codigoDe(entrada.segredo!) }, cookie: socio }));
        expect(desligar.status).toBe(200);
        // O endereço do QR é o configurado no servidor, nunca o Host que chegou (L8).
        process.env.ENDERECO_DA_GESTAO = "https://gestao.configurada.teste";
        try {
          const comFixo = await r.novoQrDeAparelho(pedido("/api/aparelhos/qr", { corpo: { nome: "Outro tablet" }, cookie: socio, cabecalhos: { host: "atacante.teste" } }));
          const q2 = (await comFixo.json()) as { endereco: string; codigoNaTela: string };
          expect(q2.endereco).toBe(`https://gestao.configurada.teste/liberar-aparelho#${q2.codigoNaTela}`);
        } finally {
          delete process.env.ENDERECO_DA_GESTAO;
        }
        expect((await r.entrarNaSessao(pedido("/api/sessao", { corpo: { login: "caixa", senha: SENHA_DE_TESTE } }))).status).toBe(200);
        const total = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_qr`.execute(iso);
        expect(total.rows[0]!.n).toBe(2);
      } finally {
        r.usarBanco(() => db);
      }
    });
  });
});

describe("a leitura pública do QR", () => {
  it("limite por minuto por endereço antes de ler o corpo (429); corpo grande recusado; outro site recusado", async () => {
    process.env.CONFIAR_PROXY = "1";
    usarLimitesDaGestao({ qrDoAparelhoPorEndereco: 3 });
    try {
      await noMesmoMinutoDoRelogio(async () => {
        const ip = novoIp();
        const status: number[] = [];
        for (let i = 0; i < 5; i++) status.push((await r.lerQrDoAparelho(pedido("/api/aparelho/liberar", { corpo: { codigo: "ABCDE-FGHJK" }, ip }))).status);
        expect(status).toEqual([400, 400, 400, 429, 429]);
      });
      const grande = await r.lerQrDoAparelho(pedido("/api/aparelho/liberar", { corpo: JSON.stringify({ codigo: "x".repeat(4000) }), ip: novoIp() }));
      expect(grande.status).toBe(413);
      const deFora = await r.lerQrDoAparelho(pedido("/api/aparelho/liberar", { corpo: { codigo: "ABCDE-FGHJK" }, ip: novoIp(), cabecalhos: { origin: "https://outro.site.teste" } }));
      expect(deFora.status).toBe(403);
      const semCodigo = await r.lerQrDoAparelho(pedido("/api/aparelho/liberar", { corpo: { codigo: "ABCDE-FGHJK", extra: 1 }, ip: novoIp() }));
      expect(semCodigo.status).toBe(400);
    } finally {
      usarLimitesDaGestao();
      if (proxyAntes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = proxyAntes;
    }
  });
});
