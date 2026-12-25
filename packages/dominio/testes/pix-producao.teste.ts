/**
 * Trava do Pix (decisão 0043): a configuração de produção nunca liga o provedor de simulação. Roda o mesmo script
 * do fluxo implantar-producao.yml e da skill publicar (infra/conferir-sem-simulador.sh):
 * - a configuração de produção PRECISA declarar ERP_AMBIENTE=producao (literal, numa linha), que o código usa para
 *   recusar o simulador sempre;
 * - reforço: simulador, homologação, desenvolvimento, variável ou valor em várias linhas reprovam.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ambientePermiteEmissorSimulado, ambientePermiteSimulador, emissorPedido, provedorPedido } from "../src/index";

const RAIZ = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(RAIZ, "infra", "conferir-sem-simulador.sh");

function rodar(...args: string[]): { codigo: number; saida: string } {
  try {
    return { codigo: 0, saida: execFileSync("bash", [SCRIPT, ...args], { stdio: "pipe" }).toString() };
  } catch (e) {
    const x = e as { status: number; stderr: Buffer };
    return { codigo: x.status, saida: x.stderr.toString() };
  }
}

describe("a produção nunca liga o simulador Pix", () => {
  it("o repositório de hoje passa (ainda não há infra/producao: nasce na E23)", () => {
    expect(rodar()).toMatchObject({ codigo: 0 });
  });

  it("o arquivo de produção precisa declarar ERP_AMBIENTE=producao; o que o código faz com isso: recusa o simulador", () => {
    const pasta = mkdtempSync(join(tmpdir(), "pix-producao-"));
    try {
      const casos: [string, string, number][] = [
        ["certo.env", "NODE_ENV=production\nERP_AMBIENTE=producao\nERP_PIX_PROVEDOR=itau\n", 0],
        ["certo.yml", "services:\n  gestao:\n    environment:\n      ERP_AMBIENTE: producao # trava do Pix\n", 0],
        ["certo.json", '{\n  "NODE_ENV": "production",\n  "ERP_AMBIENTE": "producao",\n  "ERP_PIX_PROVEDOR": "itau"\n}\n', 0],
        ["sem-declarar.env", "NODE_ENV=production\n", 1],
        ["variavel.yml", "      ERP_AMBIENTE: ${AMBIENTE}\n", 1],
        ["varias-linhas.yml", "      ERP_AMBIENTE: >-\n        producao\n", 1],
        ["homologacao-copiada.yml", "      ERP_AMBIENTE: homologacao\n      ERP_PIX_PROVEDOR: simulador\n", 1],
        ["simulador.json", '{ "ERP_AMBIENTE": "producao",\n  "ERP_PIX_PROVEDOR": "simulador" }\n', 1],
        ["duas.env", "ERP_AMBIENTE=producao\nERP_AMBIENTE=desenvolvimento\n", 1],
        // Emissor fiscal de simulação (E20, decisão 0048): a mesma trava.
        ["fiscal-simulador.env", "ERP_AMBIENTE=producao\nERP_FISCAL_PROVEDOR=simulador\n", 1],
        ["fiscal-simulador.yml", "      ERP_AMBIENTE: producao\n      ERP_FISCAL_PROVEDOR: 'simulador'\n", 1],
        ["fiscal-simulador.json", '{ "ERP_AMBIENTE": "producao",\n  "ERP_FISCAL_PROVEDOR": "simulador" }\n', 1],
        ["fiscal-real.env", "ERP_AMBIENTE=producao\nERP_FISCAL_PROVEDOR=um_provedor\n", 0],
        ["fiscal-comentario.env", "# nunca ERP_FISCAL_PROVEDOR=simulador aqui\nERP_AMBIENTE=producao\n", 0],
        // Envio do código da conta do cliente (E26 parte 2, decisão 0053).
        ["codigo-simulador.env", "ERP_AMBIENTE=producao\nERP_CODIGO_ENVIO=simulador\n", 1],
        // Cartão da loja online (decisão 0058).
        ["cartao-simulador.env", "ERP_AMBIENTE=producao\nERP_CARTAO_PROVEDOR=simulador\n", 1],
        ["cartao-simulador.yml", "      ERP_AMBIENTE: producao\n      ERP_CARTAO_PROVEDOR: 'simulador'\n", 1],
        // Cartão presencial do totem (decisão 0066, H87).
        ["presencial-simulador.env", "ERP_AMBIENTE=producao\nERP_CARTAO_PRESENCIAL_PROVEDOR=simulador\n", 1],
        ["presencial-simulador.json", '{ "ERP_AMBIENTE": "producao",\n  "ERP_CARTAO_PRESENCIAL_PROVEDOR": "simulador" }\n', 1],
        ["presencial-real.env", "ERP_AMBIENTE=producao\nERP_CARTAO_PRESENCIAL_PROVEDOR=uma_adquirente\n", 0],
        ["codigo-simulador.yml", "      ERP_AMBIENTE: producao\n      ERP_CODIGO_ENVIO: \"simulador\"\n", 1],
        ["codigo-real.env", "ERP_AMBIENTE=producao\nERP_CODIGO_ENVIO=um_servico\n", 0],
        // Comentário não atribui nada (o próprio fluxo de produção explica a trava num comentário).
        ["comentario.env", "# nunca: ERP_AMBIENTE=homologacao nem ERP_PIX_PROVEDOR=simulador\nERP_AMBIENTE=producao\n", 0],
        // Declaração dentro de comentário, no fim da linha, não vale.
        ["comentario-no-fim.yml", "      NODE_ENV: production # ERP_AMBIENTE: producao\n", 1],
        ["valor-com-comentario.env", "ERP_AMBIENTE=producao # trava do Pix\n", 0],
      ];
      for (const [nome, conteudo, esperado] of casos) {
        const arq = join(pasta, nome);
        writeFileSync(arq, conteudo);
        expect(rodar("--exigir", arq).codigo, nome).toBe(esperado);
      }
      // Sem argumentos, os arquivos de infra/producao/ têm a exigência (simulado numa cópia do script).
      mkdirSync(join(pasta, "infra", "producao"), { recursive: true });
      execFileSync("cp", [SCRIPT, join(pasta, "infra", "conferir-sem-simulador.sh")]);
      writeFileSync(join(pasta, "infra", "producao", "compose.yml"), "services:\n  gestao:\n    environment:\n      NODE_ENV: production\n");
      const semDeclarar = (() => {
        try {
          execFileSync("bash", [join(pasta, "infra", "conferir-sem-simulador.sh")], { stdio: "pipe" });
          return 0;
        } catch (e) {
          return (e as { status: number }).status;
        }
      })();
      expect(semDeclarar).toBe(1);
      writeFileSync(join(pasta, "infra", "producao", "compose.yml"), "services:\n  gestao:\n    environment:\n      NODE_ENV: production\n      ERP_AMBIENTE: producao\n");
      expect(execFileSync("bash", [join(pasta, "infra", "conferir-sem-simulador.sh")], { stdio: "pipe" }).toString()).toContain("ok:");
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
    // O compose da homologação, de propósito, reprovaria (é por isso que ele fica de fora da conferência).
    expect(rodar(join(RAIZ, "infra", "homologacao", "compose.yml")).codigo).toBe(1);
    // E o código: com ERP_AMBIENTE=producao, nem pedindo o simulador ele liga.
    expect(ambientePermiteSimulador({ NODE_ENV: "production", ERP_AMBIENTE: "producao", ERP_PIX_PROVEDOR: "simulador" })).toBe(false);
    expect(provedorPedido({ NODE_ENV: "production", ERP_AMBIENTE: "producao" })).toBeNull();
    // O emissor fiscal de simulação (decisão 0048): a mesma regra no código.
    expect(ambientePermiteEmissorSimulado({ NODE_ENV: "production", ERP_AMBIENTE: "producao", ERP_FISCAL_PROVEDOR: "simulador" })).toBe(false);
    expect(emissorPedido({ NODE_ENV: "production", ERP_AMBIENTE: "producao" })).toBeNull();
  });
});
