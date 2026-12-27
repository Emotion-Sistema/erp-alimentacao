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
 * (`app/api/painel`, decisão 0077), e cada uma vai para um arquivo da lista FECHADA `ROTAS_DO_SERVIDOR` (`servidor/rotas.ts` ou `servidor/rotas-<assunto>.ts`): arquivo novo sem entrada deixa o
 * teste vermelho. Em cada rota: `conferirOrigem` antes da porta (o aparelho), a porta antes de ler o corpo ou o banco, salvo
 * exceção escrita no próprio arquivo e na 0066 (`EXCECOES_DA_PORTA`), e um limite de requisições.
 */
/**
 * Uma entrada por arquivo do servidor do totem que as rotas podem chamar. `rotas`: exatamente as funções que recebem o Request.
 * `porta`: a chamada que confere o aparelho (em rotas.ts, `doTotem`, que chama exigirTotem e o limite do aparelho).
 */
const ROTAS_DO_SERVIDOR: Record<string, { rotas: string[]; porta: string }> = {
  "rotas.ts": {
    rotas: ["cancelar", "cardapio", "conta", "contaConfirmacao", "contaConfirmacaoSituacao", "contaConfirmar", "contaQr", "contaSair", "filaDoPainel", "pagamento", "pagar", "parear", "parearPainel", "procurar", "revisar"],
    porta: "doTotem(",
  },
  // O QR do "Acompanhe" na tela final (decisão 0076). Só GET, sem corpo; sem o cookie, o limite por IP (limitarSemTotem) antes da porta.
  "rotas-acompanhe.ts": { rotas: ["acompanheDoPagamento"], porta: "exigirTotem(" },
  // A foto (PR A3). Sem o cookie do totem, o limite por IP vem antes da porta (não lê o banco; escrito no arquivo e na 0066, H217).
  // A batida (A2). O corpo pequeno é lido antes da porta, de propósito (escrito no arquivo e na 0066, H208).
  "rotas-batimento.ts": { rotas: ["batimento"], porta: "registrarBatimentoDoTotem(" },
  // O cartão na maquininha (T5-2c). Sem o cookie do totem, o limite por IP (limitarSemTotem) vem antes da porta (não lê o banco).
  "rotas-cartao.ts": { rotas: ["cancelarCartao", "pagarComCartao", "situacaoDoCartao"], porta: "exigirTotem(" },
  // "Chamar atendente" (PR A5, migração 0163). Sem o cookie do totem, o limite por IP (limitarSemTotem) vem antes da porta (não lê o banco).
  "rotas-chamado.ts": { rotas: ["chamar"], porta: "exigirTotem(" },
  // O "Combina com" (A4). Sem o cookie do totem, o limite por IP (`limitarSemTotem`, o de rotas.ts) vem antes da porta e não lê o banco.
  "rotas-combina.ts": { rotas: ["combina"], porta: "exigirTotem(" },
  // Repetir o último pedido (PR T3b parte 2c). Sem o cookie do totem, o limite por IP vem antes da porta (não lê o banco).
  "rotas-repetir.ts": { rotas: ["contaRepetir"], porta: "exigirTotem(" },
  // A última cobrança do totem (item 1 da lista T3a, H275). Sem o cookie do totem, o limite por IP vem antes da porta (não lê o banco).
  "rotas-ultima-cobranca.ts": { rotas: ["ultimaCobranca"], porta: "exigirTotem(" },
  "rotas-vitrine.ts": { rotas: ["foto"], porta: "exigirTotem(" },
};
/**
 * Exceções às conferências da porta, com o motivo escrito no próprio arquivo (`noArquivo`) e na 0066 (ou na 0077, a TV). Formas:
 *   - `semPorta`: a rota não tem porta (só os pareamentos: antes de parear não existe aparelho); ainda assim exige `conferirOrigem(`;
 *   - `permitidoAntes`: o que PODE vir antes da porta (e só isso). Todas as outras conferências continuam valendo: a porta presente,
 *     nada de banco antes dela e `conferirOrigem` antes dela;
 *   - `porta`: a rota de OUTRO aparelho no mesmo arquivo (a TV de retirada, em rotas.ts) tem a porta dele no lugar da do arquivo;
 *     todas as outras conferências continuam valendo.
 */
const EXCECOES_DA_PORTA: Record<string, { noArquivo: string; semPorta?: true; permitidoAntes?: RegExp; porta?: string }> = {
  // Antes de parear não existe aparelho: o limite é por IP e o banco tem o limite de verdade (H37).
  "rotas.ts:parear": { noArquivo: "O pareamento conta por IP (antes de parear não existe aparelho", semPorta: true },
  // A TV de retirada (decisão 0077): o pareamento dela, como o do totem, antes de existir a TV.
  "rotas.ts:parearPainel": { noArquivo: "a TV troca o código por um token, no cookie da TV", semPorta: true },
  // A fila da TV: a porta é a TV do cookie dela (exigirTv). Só GET, sem corpo (sem conferirOrigem); sem o cookie, o limite por IP
  // (semTv) vem antes, sem ler o banco.
  // A batida lê o corpo pequeno (256 bytes) antes do banco, depois dos limites: o corpo grande ou quebrado não chega ao banco (H208).
  "rotas-batimento.ts:batimento": { noArquivo: "EXCEÇÃO (H208): o corpo é lido ANTES da porta (registrarBatimentoDoTotem), de propósito", permitidoAntes: /corpoJson\(/ },
  "rotas.ts:filaDoPainel": { noArquivo: "Só GET, sem corpo: nada a conferir de origem", porta: "exigirTv(" },
};
describe("o app do totem: telas só de tela, rotas só pelo servidor do totem", () => {
  const arquivos = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(pasta, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(pasta, e.name)] : []));
  const doApp = arquivos(join(APP, "app"));
  const rotas = doApp.filter((f) => /[/\\]app[/\\]api[/\\]/.test(f));
  const telas = doApp.filter((f) => !rotas.includes(f));
  const codigo = [...telas, ...arquivos(join(APP, "fonte"))];

  it("as rotas ficam só em app/api/totem e app/api/painel, e cada uma chama um arquivo da lista fechada do servidor do totem", () => {
    expect(rotas.length).toBeGreaterThan(0);
    for (const r of rotas) {
      expect(r, r).toMatch(/[/\\]app[/\\]api[/\\](totem|painel)[/\\].*route\.ts$/);
      const importados = [...readFileSync(r, "utf8").matchAll(/from "(?:\.\.\/)+servidor\/([\w-]+)"/g)].map((m) => `${m[1]}.ts`);
      expect(importados.length, r).toBeGreaterThan(0);
      for (const f of importados) expect(Object.keys(ROTAS_DO_SERVIDOR), `${r} importa servidor/${f}`).toContain(f);
    }
  });
  it("a lista é fechada: todo servidor/rotas*.ts tem entrada, e as rotas de cada um são exatamente as da lista", () => {
    const noServidor = readdirSync(join(APP, "servidor")).filter((f) => /^rotas.*\.ts$/.test(f));
    expect(noServidor.sort()).toEqual(Object.keys(ROTAS_DO_SERVIDOR).sort());
    for (const [arquivo, { rotas: lista }] of Object.entries(ROTAS_DO_SERVIDOR)) {
      const fonte = readFileSync(join(APP, "servidor", arquivo), "utf8");
      // Todo export que responde a um Request (função, função assíncrona ou constante que devolve Response) é uma rota: tem de
      // estar na lista. (Ajudantes que só leem o Request, como enderecoDaLojaParaOTotem, devolvem outra coisa.)
      const recebemRequest = [
        ...fonte.matchAll(/export (?:async )?function (\w+)\(req: Request[^)]*\): (?:Promise<)?Response\b/g),
        ...fonte.matchAll(/export const (\w+)\s*=\s*(?:async\s*)?\(req: Request[^)]*\)(?::\s*(?:Promise<)?Response\b|\s*=>)/g),
      ].map((m) => m[1]);
      expect(recebemRequest.sort(), arquivo).toEqual([...lista].sort());
    }
  });
  it("cada rota: a origem antes da porta, a porta antes de ler o corpo ou o banco, e o limite de requisições", () => {
    for (const [arquivo, { rotas: lista, porta }] of Object.entries(ROTAS_DO_SERVIDOR)) {
      const fonte = readFileSync(join(APP, "servidor", arquivo), "utf8");
      // A porta própria do arquivo (ex.: doTotem em rotas.ts) confere o aparelho e o limite dele.
      const propria = porta.slice(0, -1);
      if (new RegExp(`async function ${propria}\\(`).test(fonte)) {
        const corpoDaPorta = new RegExp(`async function ${propria}\\([^]*?\\n\\}`).exec(fonte)![0];
        expect(corpoDaPorta, `${arquivo}: ${porta}`).toMatch(/exigirTotem\(/);
        expect(corpoDaPorta, `${arquivo}: ${porta}`).toMatch(/limitar\(|permitir\(/);
      }
      const funcoes = new Map([...fonte.matchAll(/export async function (\w+)\(req: Request[^)]*\): Promise<Response> \{([^]*?)\n\}/g)].map((m) => [m[1]!, m[2]!]));
      for (const nome of lista) {
        const corpo = funcoes.get(nome);
        expect(corpo, `${arquivo}: ${nome}`).toBeDefined();
        expect(corpo, `${arquivo}: ${nome} sem limite`).toMatch(/limitar\(|permitir\(|doTotem\(/);
        const excecao = EXCECOES_DA_PORTA[`${arquivo}:${nome}`];
        // A exceção tem de estar escrita no próprio arquivo, junto da rota.
        if (excecao) expect(fonte, `${arquivo}: ${nome}`).toContain(excecao.noArquivo);
        if (excecao?.semPorta) {
          expect(corpo, `${arquivo}: ${nome} sem conferirOrigem`).toContain("conferirOrigem(");
          continue;
        }
        const portaDaRota = excecao?.porta ?? porta;
        const i = corpo!.indexOf(portaDaRota);
        expect(i, `${arquivo}: ${nome} sem a porta ${portaDaRota}`).toBeGreaterThan(-1);
        const antes = corpo!.slice(0, i);
        // Só o que a exceção permite sai da conferência; o resto do que vem antes da porta continua conferido.
        const conferido = excecao?.permitidoAntes ? antes.replace(new RegExp(excecao.permitidoAntes.source, "g"), "") : antes;
        // O aparelho vem antes de qualquer leitura do corpo ou do banco (pegar a conexão, `banco()`, não lê nada).
        expect(conferido, `${arquivo}: ${nome}`).not.toMatch(/corpoJson|\.execute\(|sql`|NoTotem\(|cardapioDoTotem|acharCobrancaDoTotem|fotosDoTotem|versoesDasFotos|fotoDoCardapioOnline|filaDaTv|parearTv|maisPedidosJuntos|guardado\(/);
        // POST: a origem conferida antes da porta.
        if (/corpoJson/.test(corpo!)) expect(antes, `${arquivo}: ${nome} sem conferirOrigem antes da porta`).toContain("conferirOrigem(");
        const origem = corpo!.indexOf("conferirOrigem(");
        if (origem > -1) expect(origem, `${arquivo}: ${nome}`).toBeLessThan(i);
      }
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
    // O cartão (T5-2c) pelo mesmo lugar da tela e pelo mesmo caminho da fonte: a porta única e só depois o pedido ao servidor.
    expect(vezes(/\bfonte\.pagarComCartao\(/g)).toEqual([join("app", "partes", "pix.ts")]);
    expect(vezes(/["'`](?:\/api\/totem\/)?cartao\/pagar["'`]/g)).toEqual([join("fonte", "servidor.ts")]);
    const real = readFileSync(join(APP, "fonte", "servidor.ts"), "utf8");
    expect(real).toMatch(/await passarPelaPorta\(t\);[^]{0,300}c = await enviar\(/);
    expect([...real.matchAll(/\benviar\(/g)]).toHaveLength(1);
    expect(real).toMatch(/pagarPelaPorta\(pedido, totalVistoCentavos, comConta, "pix", \(corpo\) => chamar<CobrancaNaResposta>\("pagar", corpo\)/);
    expect(real).toMatch(/pagarPelaPorta\(pedido, totalVistoCentavos, comConta, "cartao", \(corpo\) => chamar<CobrancaDoCartaoNaResposta>\("cartao\/pagar", corpo\)/);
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
      SEM_INATIVIDADE: ["cancelado", "cartao", "descanso", "pix", "pronto", "semrede"],
      FIM_DO_PAGAMENTO: ["devolucao", "pronto"],
      semRede: undefined,
    });
  });
  it("as telas só falam com a fonte, nunca direto com a rede", () => {
    expect(telas.filter((f) => /\bfetch\(|XMLHttpRequest|WebSocket/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
