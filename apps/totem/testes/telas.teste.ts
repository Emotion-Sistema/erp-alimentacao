import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { horaDaqui, reais } from "../app/comum";
import * as tempos from "../app/partes/tempos";

const APP = join(import.meta.dirname, "..");

describe("dinheiro na tela do totem", () => {
  it("formata centavos inteiros sem float", () => {
    expect(reais(0)).toBe("R$ 0,00");
    expect(reais(3490)).toBe("R$ 34,90");
    expect(reais(123456)).toBe("R$ 1.234,56");
    expect(reais(-450)).toBe("-R$ 4,50");
  });
  it("hora prevista arredonda os minutos de 5 em 5", () => {
    expect(horaDaqui(18, new Date(2026, 11, 21, 19, 30).getTime())).toBe("19:45");
    expect(horaDaqui(35, new Date(2026, 11, 21, 11, 39).getTime())).toBe("12:10");
  });
});

/**
 * As telas do totem só mostram (decisão 0066): não falam com banco, provedor de pagamento nem com a rede; tudo passa pela
 * fonte (`fonte/`). As únicas rotas são as do servidor do totem (`app/api/totem`, PR T2a) e as da TV de retirada
 * (`app/api/painel`, decisão 0077), e cada uma vai para `servidor/rotas.ts`, onde toda função do totem (menos o pareamento)
 * começa por exigirTotem, e a da fila da TV, por exigirTv.
 */
describe("o app do totem: telas só de tela, rotas só pelo servidor do totem", () => {
  const arquivos = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(pasta, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(pasta, e.name)] : []));
  const doApp = arquivos(join(APP, "app"));
  const rotas = doApp.filter((f) => /[/\\]app[/\\]api[/\\]/.test(f));
  const telas = doApp.filter((f) => !rotas.includes(f));
  const codigo = [...telas, ...arquivos(join(APP, "fonte"))];

  it("as rotas ficam só em app/api/totem e app/api/painel, e cada uma chama o servidor do totem", () => {
    expect(rotas.length).toBeGreaterThan(0);
    for (const r of rotas) {
      expect(r, r).toMatch(/[/\\]app[/\\]api[/\\](totem|painel)[/\\].*route\.ts$/);
      expect(readFileSync(r, "utf8"), r).toMatch(/from "(\.\.\/)+servidor\/rotas"/);
    }
  });
  it("toda rota do servidor do totem, menos o pareamento, começa por exigirTotem (doTotem)", () => {
    const fonte = readFileSync(join(APP, "servidor", "rotas.ts"), "utf8");
    expect(fonte).toMatch(/async function doTotem[^]*?exigirTotem\(/);
    const funcoes = [...fonte.matchAll(/export async function (\w+)\(req: Request[^)]*\): Promise<Response> \{([^]*?)\n\}/g)];
    // A conta do app (PR T3b; ligadas na parte 2a): conta, contaConfirmar, contaQr e contaSair; a confirmação no celular (parte 2b):
    // contaConfirmacao e contaConfirmacaoSituacao.
    expect(funcoes.map((f) => f[1]).sort()).toEqual([
      "cancelar", "cardapio", "conta", "contaConfirmacao", "contaConfirmacaoSituacao", "contaConfirmar", "contaQr", "contaSair", "filaDoPainel", "pagamento", "pagar", "parear", "parearPainel", "procurar", "revisar",
    ]);
    for (const [, nome, corpo] of funcoes) {
      if (nome === "parear" || nome === "parearPainel") continue;
      // A TV de retirada (decisão 0077): a TV do cookie dela vem antes da leitura da fila.
      if (nome === "filaDoPainel") {
        expect(corpo!.indexOf("exigirTv("), nome).toBeGreaterThan(0);
        expect(corpo!.indexOf("exigirTv("), nome).toBeLessThan(corpo!.indexOf("filaDaTvConferida("));
        continue;
      }
      // O totem do cookie vem antes de qualquer leitura do corpo ou do banco.
      const antes = corpo!.slice(0, corpo!.indexOf("doTotem("));
      expect(corpo, nome).toContain("doTotem(");
      expect(antes, nome).not.toMatch(/corpoJson|NoTotem\(|cardapioDoTotem|acharCobrancaDoTotem/);
    }
  });
  it("telas e fonte não importam banco nem domínio", () => {
    expect(codigo.filter((f) => /@erp\/(banco|dominio)|from "pg"/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("do servidor do totem, a fonte só lê o formato das respostas, e só os tipos: nada dele vai para o navegador", () => {
    const montar = (texto: string) => ts.transpileModule(texto, { compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, verbatimModuleSyntax: true, removeComments: true } }).outputText;
    /** O que o arquivo importa do servidor do totem, pelo caminho a partir da pasta do app. */
    const doServidor = (f: string, texto: string) =>
      ts.preProcessFile(texto, true, true).importedFiles.flatMap(({ fileName }) => (fileName.startsWith(".") ? [relative(APP, join(dirname(f), fileName))] : [])).filter((c) => c.split(sep)[0] === "servidor");
    const lidos = codigo.flatMap((f) => doServidor(f, readFileSync(f, "utf8")));
    expect(new Set(lidos)).toEqual(new Set([join("servidor", "formato")]));
    expect(codigo.filter((f) => doServidor(f, montar(readFileSync(f, "utf8"))).length)).toEqual([]);
    // O arquivo do formato, montado, fica vazio: só tem tipos.
    expect(montar(readFileSync(join(APP, "servidor", "formato.ts"), "utf8")).trim()).toBe("export {};");
  });
  it("uma porta só para cobrar: um lugar da tela pede a cobrança, e um da fonte, depois de passar pela regra única", () => {
    const vezes = (r: RegExp) => codigo.flatMap((f) => [...readFileSync(f, "utf8").matchAll(r)].map(() => relative(APP, f)));
    expect(vezes(/\bfonte\.pagarComPix\(/g)).toEqual([join("app", "partes", "pix.ts")]);
    expect(vezes(/["'`](?:\/api\/totem\/)?pagar["'`]\s*,/g).filter((f) => f !== join("app", "partes", "pix.ts"))).toEqual([join("fonte", "servidor.ts")]);
    expect(readFileSync(join(APP, "fonte", "servidor.ts"), "utf8")).toMatch(/await passarPelaPorta\(t\);[^]{0,300}chamar<CobrancaNaResposta>\("pagar"/);
  });
  it("os relógios da tela, em milissegundos, são os combinados", () => {
    expect({ ...tempos, SEM_INATIVIDADE: [...tempos.SEM_INATIVIDADE].sort(), FIM_DO_PAGAMENTO: [...tempos.FIM_DO_PAGAMENTO].sort(), semRede: undefined }).toEqual({
      AVISO_DE_INATIVIDADE_MS: 75_000, // e mais 15 s na janela: 90 s (H8)
      VOLTA_AO_DESCANSO_MS: 20_000,
      CONSULTA_DO_PAGAMENTO_MS: 2_000,
      CONSULTA_DO_QR_MS: 2_000,
      VIGIA_DA_CONTA_MS: 5_000,
      VIGIA_DA_CONFIRMACAO_MS: 2_000,
      RETOMAR_DE_NOVO_MS: [5_000, 10_000, 20_000, 30_000],
      ESPERAR_A_DE_ANTES_MS: 5_000,
      TENTAR_VOLTAR_MS: 15_000,
      ATUALIZAR_O_DESCANSO_MS: 120_000,
      REVISAR_DE_NOVO_MS: { muitosToques: 10_000, semResposta: 3_000 },
      FALHAS_DA_REVISAO: 3,
      SEM_INATIVIDADE: ["cancelado", "descanso", "pix", "pronto", "semrede"],
      FIM_DO_PAGAMENTO: ["devolucao", "pronto"],
      semRede: undefined,
    });
  });
  it("as telas só falam com a fonte, nunca direto com a rede", () => {
    expect(telas.filter((f) => /\bfetch\(|XMLHttpRequest|WebSocket/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
