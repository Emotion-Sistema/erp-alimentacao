/**
 * Peças de rede das portas públicas (loja e totem): o código HTTP de cada erro, a resposta JSON e a leitura do corpo com teto.
 * Correção de segurança aqui vale para as duas. Fica de fora, de propósito, o que é diferente em cada uma: a frase do erro
 * interno e o `motivo` público (loja), a conferência da origem (o totem sempre exige) e os cookies.
 * Só para o servidor. Sai por `erros.ts` (o index do domínio reexporta).
 */
import { ErroDeRegra } from "./erros";

/** O código HTTP de cada erro de regra nas portas públicas. */
export const STATUS_DO_ERRO: Record<ErroDeRegra["codigo"], number> = {
  nao_autenticado: 401,
  sem_permissao: 403,
  dados_invalidos: 400,
  conflito: 409,
  nao_encontrado: 404,
  bloqueado: 429,
  segundo_fator: 401,
  confirmar_codigo: 401,
  trocar_senha: 409,
  desatualizado: 409,
};

/** Resposta JSON sem cache e fora da busca. */
export function json(dados: unknown, status = 200, cabecalhos: HeadersInit = {}): Response {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...cabecalhos },
  });
}

/** Lê o corpo JSON com teto de bytes: recusa antes de ler (cabeçalho) e corta ao ler (quem mente ou manda em pedaços). */
export async function corpoJson(req: Request, maximo: number): Promise<unknown> {
  const GRANDE = "Pedido grande demais.";
  if (Number(req.headers.get("content-length") ?? 0) > maximo) throw new ErroDeRegra("dados_invalidos", GRANDE);
  const partes: Uint8Array[] = [];
  let bytes = 0;
  if (req.body) {
    const leitor = req.body.getReader();
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximo) {
        await leitor.cancel().catch(() => undefined);
        throw new ErroDeRegra("dados_invalidos", GRANDE);
      }
      partes.push(value);
    }
  }
  const texto = Buffer.concat(partes).toString("utf8");
  if (!texto) return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErroDeRegra("dados_invalidos", "Corpo da requisição inválido.");
  }
}
