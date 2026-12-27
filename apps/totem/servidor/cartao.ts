/**
 * O provedor do cartão presencial deste servidor do totem (Totem T5-2c). Fica num arquivo à parte porque o cardápio (rotas.ts) e as
 * rotas do cartão (rotas-cartao.ts) usam.
 *
 * H297 (decisão a tomar antes da T5-2c, na 0066; caminho 2, como hipótese até o responsável escolher): o servidor do totem NUNCA tem
 * a credencial da Mercado Pago (`ERP_MP_POINT_TOKEN`, que é da conta inteira: quem tomasse este servidor poderia ver e devolver
 * pagamentos da conta toda). Por isso, aqui:
 *   - só o SIMULADOR é montado (ele passa pelo banco, sem credencial nenhuma; e só fora da produção, como sempre);
 *   - com `ERP_CARTAO_PRESENCIAL_PROVEDOR=mercado_pago_point`, o totem fica SEM cartão (só o Pix, H10) até entrar o trajeto em que um
 *     processo nosso que já tem a credencial cria, consulta e cancela a ordem (a parte seguinte da T5-2c); nada do adaptador real é
 *     montado neste servidor;
 *   - com a credencial no ambiente deste servidor, ele NÃO sobe (`conferirSemCredencialDoCartao`, na partida).
 */
import type { Banco } from "@erp/banco";
import { cartaoPresencialPedido, NOME_DO_CARTAO_PRESENCIAL_SIMULADO, provedorCartaoPresencialDoAmbiente, type ProvedorCartaoPresencial } from "@erp/dominio";

/** Os nomes das variáveis com segredo da Mercado Pago que este servidor nunca pode ter (H258, H297). Só os nomes. */
const CREDENCIAIS_PROIBIDAS = ["ERP_MP_POINT_TOKEN", "ERP_MP_POINT_SEGREDO_AVISO"] as const;

/** Na partida (instrumentation.ts): com a credencial da Mercado Pago no ambiente, erro (o servidor não sobe). Não lê o valor. */
export function conferirSemCredencialDoCartao(env: Record<string, string | undefined> = process.env): void {
  const achadas = CREDENCIAIS_PROIBIDAS.filter((nome) => (env[nome] ?? "") !== "");
  if (achadas.length)
    throw new Error(`${achadas.join(" e ")} não pode estar no servidor do totem (decisão 0066, H297): tire a variável do ambiente deste servidor e suba de novo.`);
}

/** Só o simulador; o real nunca é montado aqui (H297). `env`: os testes trocam. */
export function provedorDoCartaoNoTotem(db: Banco, env: Record<string, string | undefined> = process.env): ProvedorCartaoPresencial | null {
  const ambiente = env as Parameters<typeof provedorCartaoPresencialDoAmbiente>[1];
  // O nome pedido é conferido ANTES de montar: com outro nome, nada do adaptador real é montado (nem lida a credencial).
  if (cartaoPresencialPedido(ambiente) !== "simulador") return null;
  const p = provedorCartaoPresencialDoAmbiente(db, ambiente).provedor;
  return p?.nome === NOME_DO_CARTAO_PRESENCIAL_SIMULADO ? p : null;
}

let obterCartao: (db: Banco) => ProvedorCartaoPresencial | null = (db) => provedorDoCartaoNoTotem(db);

/** O provedor do cartão para este banco (nulo: sem cartão). */
export const provedorDoCartao = (db: Banco): ProvedorCartaoPresencial | null => obterCartao(db);

/** Os testes trocam o provedor. */
export function usarCartao(fn: (db: Banco) => ProvedorCartaoPresencial | null) {
  obterCartao = fn;
}
