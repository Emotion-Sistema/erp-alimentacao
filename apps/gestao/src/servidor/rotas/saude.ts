/** A rota pública de saúde do servidor, com o limite e a resposta guardada dela. */
import { sql } from "@erp/banco";
import { saudeDoBanco, saudePublica } from "@erp/dominio";
import { ipDaRequisicao, json } from "../http";
import { obterBanco, ator, protegido } from "./base";

/**
 * Saúde (pública: a implantação, o Caddy e quem estiver de fora podem chamar). Para todos: só "ok" (este aplicativo e o
 * banco respondem) e a versão no ar (a implantação confere que é o commit que acabou de implantar, ERP_VERSAO).
 * Só para quem entrou (sessão confirmada): worker ("ok" | "parado" | "sem_sinal") e outbox ("ok" | "atrasada"), em
 * palavras (E22, decisão 0049). O vigia do servidor não passa por aqui: lê o banco direto. A conta é guardada por 5 s
 * e cada endereço pode pedir 60 vezes por minuto (chamada interna, sem endereço do proxy: 600).
 */
const SAUDE_GUARDADA_MS = 5_000;
export const SAUDE_POR_MINUTO = 60;
const SAUDE_POR_MINUTO_INTERNA = 600;
let saudeGuardada: { em: number; operacao: { worker: string; outbox: string } } | null = null;
const pedidosDaSaude = new Map<string, { minuto: number; n: number }>();
function saudeDentroDoLimite(req: Request): boolean {
  const ip = ipDaRequisicao(req);
  const minuto = Math.floor(Date.now() / 60_000);
  const chave = ip ?? "interno";
  const c = pedidosDaSaude.get(chave);
  if (!c || c.minuto !== minuto) {
    if (pedidosDaSaude.size > 10_000) pedidosDaSaude.clear();
    pedidosDaSaude.set(chave, { minuto, n: 1 });
    return true;
  }
  return ++c.n <= (ip ? SAUDE_POR_MINUTO : SAUDE_POR_MINUTO_INTERNA);
}
/** Só para os testes: esquece a conta guardada e os contadores. */
export function esquecerSaudeGuardada() {
  saudeGuardada = null;
  pedidosDaSaude.clear();
}
export const saude = async (req: Request): Promise<Response> => {
  if (!saudeDentroDoLimite(req)) return json({ erro: "muitas_requisicoes" }, 429);
  return protegido(req, async () => {
    const db = obterBanco();
    if (!saudeGuardada || Date.now() - saudeGuardada.em > SAUDE_GUARDADA_MS) {
      await sql`SELECT 1`.execute(db);
      const operacao = await saudeDoBanco(db)
        .then((s) => saudePublica(s))
        .catch(() => ({ worker: "desconhecido", outbox: "desconhecido" }));
      saudeGuardada = { em: Date.now(), operacao };
    }
    const versao = process.env.ERP_VERSAO;
    const corpo = { ok: true, versao: versao && /^[0-9a-f]{40}$/.test(versao) ? versao : "desenvolvimento" };
    const quem = await ator(req).catch(() => null);
    return json(quem && quem.segundoFator !== "pendente" ? { ...corpo, ...saudeGuardada.operacao } : corpo);
  });
};
