/**
 * A rota da batida do totem (decisão 0066, PR T1b; checklist da revisão do PR 440, B2): `POST /api/totem/batimento`, o "estou
 * vivo" do aparelho a cada 30 s (fonte/batimento.ts). Toda regra fica no domínio (`registrarBatimentoDoTotem`, totens.ts, que
 * começa por `exigirTotem` e grava pela função estreita `totem_batimento` do papel `erp_totem`); aqui só HTTP:
 *   - origem conferida e corpo pequeno (o estado do papel, da impressora e da maquininha cabe; ele é IGNORADO, H53);
 *   - limite POR IP antes do banco para quem o servidor ainda não conhece (sem cookie, token inventado, totem revogado): uma
 *     enxurrada de batidas falsas não chega ao banco nem à auditoria (H205);
 *   - o totem que já bateu nesta rota não conta no limite do IP (todos os totens saem pelo mesmo IP da loja, e do wi-fi dos
 *     clientes: um estranho ali não pode deixar o totem de verdade "sem sinal"), mas é conferido no banco a CADA batida (a
 *     revogação vale na hora) e tem o limite POR TOTEM (H206), além do fusível geral;
 *   - o banco grava no máximo uma batida a cada 20 s por totem (H50): a batida cedo demais só lê, sem trava nem escrita;
 *   - resposta sem nada interno (nem o id do totem, nem se gravou, nem a hora da última conexão): só quando bater de novo e a
 *     hora do servidor (H207); totem não pareado ou revogado: recusa (401), sem cache e fora da busca.
 * Os limites deste assunto ficam aqui (não no `LIMITES` de rotas.ts).
 */
import type { Banco } from "@erp/banco";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { ErroDeRegra, hashToken, registrarBatimentoDoTotem } from "@erp/dominio";
import { bancoDoTotem } from "./banco";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro, tokenDoTotem } from "./http";
import { unidadeDoServidor } from "./rotas";

/** `{}` ou `{ "estado": { "papel": "acabando", "impressora": "ok", "maquininha": "ok" } }` cabem com folga. */
export const CORPO_MAXIMO_DA_BATIDA = 256;
const FORA_DO_AR = "O totem está fora do ar agora. Peça no caixa, por favor.";
const MUITAS = "Muitas batidas seguidas. Espere um minuto.";

/**
 * Por minuto (H205 e H206). O totem bate 2 vezes por minuto; 6 dão folga para a tela que recarrega. Por IP, só quem o servidor
 * não conhece: 30 cobrem o religar de muitos totens juntos (a primeira batida de cada um depois de o servidor subir). O fusível
 * soma tudo (todos os totens e os desconhecidos).
 */
export const LIMITES_DA_BATIDA = { porTotem: 6, porIpDesconhecido: 30, todos: 6_000 } as const;
/** Quantos totens conhecidos o servidor guarda (proteção da memória; passou disso, sai o mais antigo, que volta a contar no IP). */
const TETO_DE_CONHECIDOS = 1_000;

let obterBanco: () => Banco | null = bancoDoTotem;
let porTotem = new LimitePorMinuto(LIMITES_DA_BATIDA.porTotem);
let porIp = new LimitePorMinuto(LIMITES_DA_BATIDA.porIpDesconhecido);
let todos = new LimitePorMinuto(LIMITES_DA_BATIDA.todos);
/**
 * Os resumos dos tokens que já bateram aqui (um token por totem: o resumo é a chave do limite por totem). Só serve para não
 * contar no IP; quem decide é sempre o banco, a cada batida. Na ordem da última batida aceita (o mais antigo sai primeiro).
 */
const conhecidos = new Map<string, true>();

/** Os testes trocam o banco (e começam os limites do zero). */
export function usarBancoDaBatida(fn: () => Banco | null) {
  obterBanco = fn;
  porTotem = new LimitePorMinuto(LIMITES_DA_BATIDA.porTotem);
  porIp = new LimitePorMinuto(LIMITES_DA_BATIDA.porIpDesconhecido);
  todos = new LimitePorMinuto(LIMITES_DA_BATIDA.todos);
  conhecidos.clear();
}

function lembrar(resumo: string) {
  conhecidos.delete(resumo);
  conhecidos.set(resumo, true);
  if (conhecidos.size > TETO_DE_CONHECIDOS) {
    const maisAntigo = conhecidos.keys().next().value;
    if (maisAntigo !== undefined) conhecidos.delete(maisAntigo);
  }
}

/** POST /api/totem/batimento: o "estou vivo" (H50). Responde `{ proximaEmSegundos, agora }`. */
export async function batimento(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const token = tokenDoTotem(req);
    const resumo = token && token.length <= 200 ? hashToken(token) : null;
    const conhecido = resumo !== null && conhecidos.has(resumo);
    // Quem o servidor não conhece conta no IP ANTES do banco e da auditoria.
    if (!conhecido && !porIp.permitir(`ip:${ipDe(req) ?? "desconhecido"}`)) throw new ErroDeRegra("bloqueado", MUITAS);
    if (conhecido && !porTotem.permitir(resumo)) throw new ErroDeRegra("bloqueado", MUITAS);
    if (!todos.permitir("todos")) throw new ErroDeRegra("bloqueado", MUITAS);
    // O corpo só pode ser pequeno; o que vem nele (o estado do aparelho) é ignorado até existir o aparelho testado (H53).
    await corpoJson(req, CORPO_MAXIMO_DA_BATIDA);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", FORA_DO_AR);
    const unidade = unidadeDoServidor();
    let b;
    try {
      b = await registrarBatimentoDoTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    } catch (e) {
      // Recusado (revogado, de outra unidade) ou erro: deixa de ser conhecido e volta a contar no IP.
      if (resumo !== null) conhecidos.delete(resumo);
      throw e;
    }
    // Aceita: o totem passa a ser conhecido (a primeira batida também conta no limite dele).
    if (!conhecido) porTotem.permitir(resumo!);
    lembrar(resumo!);
    return json({ proximaEmSegundos: b.proximaEmSegundos, agora: new Date().toISOString() });
  } catch (e) {
    return respostaDeErro(e);
  }
}
