/**
 * Os documentos dos roteiros de treino (docs/treinamento/<cargo>.md), gerados de treino-roteiros.ts (E24, decisão 0050).
 * `pnpm treino:documentos` grava; o teste treino-documentos.teste.ts falha se algum arquivo estiver diferente do que sai
 * daqui. Assim o papel impresso, a tela Meu treino e a conferência na tela são sempre o mesmo roteiro.
 */
import { CODIGO_DO_TREINO, SENHA_DO_TREINO } from "./treino";
import { ROTEIROS, textoDoPasso, type Roteiro } from "./treino-roteiros";

const COZINHA = new Set(["cozinheira", "auxiliar_cozinha"]);

export function documentoDoRoteiro(r: Roteiro): string {
  const l: string[] = [];
  l.push(`# ${r.titulo}`, "");
  l.push("> Gerado de `packages/dominio/src/treino-roteiros.ts` com `pnpm treino:documentos`. Não edite à mão: a conferência automática faz cada passo na tela do treino.", "");
  l.push("**Onde treinar:** no ambiente de treino, que tem a faixa amarela e preta **AMBIENTE DE TREINO** em todas as telas. Nada do treino vale de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.", "");
  const outros = r.logins.slice(1);
  l.push(`**Entre com:** \`${r.logins[0]}\`${outros.length ? ` (quem treina junto: ${outros.map((x) => `\`${x}\``).join(", ")})` : ""}. **Senha:** \`${SENHA_DO_TREINO}\`.${COZINHA.has(r.cargo) ? ` **Código do tablet da cozinha:** \`${CODIGO_DO_TREINO}\`.` : ""}`, "");
  l.push(`**Aparelho:** ${r.aparelho}`, "");
  l.push(r.intro, "");
  l.push("Ao terminar cada tarefa, marque **Fiz esta tarefa** na tela **Meu treino** (toque em **Meu roteiro**, na faixa do treino). O sistema guarda quem marcou e a hora.", "");
  r.tarefas.forEach((t, i) => {
    l.push(`## ${i + 1}. ${t.titulo}`, "");
    if (t.noTablet) l.push("*No tablet da cozinha.*", "");
    if (t.antes) l.push(`**Antes:** ${t.antes}`, "");
    t.passos.forEach((p, k) => l.push(`${k + 1}. ${textoDoPasso(p)}`));
    l.push("", `**Como saber que deu certo:** ${t.deuCerto.texto}`, "");
    if (t.erros.length) {
      l.push("**Erros comuns**", "");
      for (const e of t.erros) l.push(`- **${e.problema}** ${e.solucao}`);
      l.push("");
    }
  });
  l.push("---", "", "Quem treinou (só o primeiro nome): ____________________  Data: ____/____", "", "Quem acompanhou: ____________________", "");
  return l.join("\n");
}

/** Arquivo -> conteúdo, para gravar ou conferir. */
export function documentosDosRoteiros(): Map<string, string> {
  return new Map(ROTEIROS.map((r) => [r.arquivo, documentoDoRoteiro(r)]));
}
