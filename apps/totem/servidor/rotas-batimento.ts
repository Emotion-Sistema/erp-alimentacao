/**
 * A rota da batida do totem (decisão 0066, PR T1b; checklist da revisão do PR 440, B2): `POST /api/totem/batimento`, o "estou
 * vivo" do aparelho a cada 30 s (fonte/batimento.ts). Toda regra fica no domínio (`registrarBatimentoDoTotem`, totens.ts, que
 * começa por `exigirTotem` e grava pela função estreita `totem_batimento` do papel `erp_totem`); aqui só HTTP:
 *   - origem conferida e corpo pequeno (o estado do papel, da impressora e da maquininha cabe; ele é IGNORADO, H53);
 *   - quem o servidor ainda não conhece (sem cookie, token inventado, totem revogado) conta POR IP no MESMO limitador das
 *     outras rotas para quem não é totem (`limitarSemTotem`, o `semTotem` de rotas.ts, com o fusível dele), antes do banco: uma
 *     enxurrada de batidas falsas não chega ao banco nem à auditoria (H205);
 *   - o totem que já bateu nesta rota (conhecido) não conta no IP nem no fusível dos desconhecidos (todos os totens saem pelo
 *     mesmo IP da loja, e do wi-fi dos clientes: um estranho ali, ou de muitos IPs, não pode deixar o totem de verdade "sem
 *     sinal"); ele é conferido no banco a CADA batida (a revogação vale na hora) e tem o limite POR TOTEM e um fusível só dos
 *     conhecidos (H206), que nenhum estranho gasta (só um token aceito pelo banco vira conhecido);
 *   - o banco grava no máximo uma batida a cada 20 s por totem (H50): a batida cedo demais só lê, sem trava nem escrita;
 *   - resposta sem nada interno (nem o id do totem, nem se gravou, nem a hora da última conexão): só quando bater de novo e a
 *     hora do servidor (H207); totem não pareado ou revogado: recusa (401), sem cache e fora da busca.
 * Os limites do totem conhecido ficam aqui (não no `LIMITES` de rotas.ts); o de quem não é totem é o comum, de rotas.ts.
 */
import type { Banco } from "@erp/banco";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { ErroDeRegra, hashToken, registrarBatimentoDoTotem } from "@erp/dominio";
import { bancoDoTotem } from "./banco";
import { conferirOrigem, corpoJson, ipDe, json as jsonSemTipo, respostaDeErro, tokenDoTotem } from "./http";
import type { BatimentoNaResposta } from "./formato";
import { limitarSemTotem, unidadeDoServidor } from "./rotas";

/** `{}` ou `{ "estado": { "papel": "acabando", "impressora": "ok", "maquininha": "ok" } }` cabem com folga. */
export const CORPO_MAXIMO_DA_BATIDA = 256;
const FORA_DO_AR = "O totem está fora do ar agora. Peça no caixa, por favor.";
const MUITAS = "Muitas batidas seguidas. Espere um minuto.";
/** A resposta com o formato de formato.ts (como em rotas.ts): campo a mais ou a menos é acusado pelo `pnpm tipos`. */
const json = <Formato = never>(dados: NoInfer<Formato>) => jsonSemTipo(dados);

/**
 * Por minuto, só do totem conhecido (H206); o de quem não é totem é o `semTotem` de rotas.ts (H205).
 *   - porTotem: o totem bate 2 vezes por minuto; 6 dão folga para a tela que recarrega.
 *   - conhecidos: fusível só dos totens conhecidos (1.000 totens a 6 por minuto), que nenhum desconhecido gasta.
 */
export const LIMITES_DA_BATIDA = { porTotem: 6, conhecidos: 6_000 } as const;
/** Quantos totens conhecidos o servidor guarda (proteção da memória; passou disso, sai o mais antigo, que volta a contar no IP). */
export const TETO_DE_CONHECIDOS = 1_000;

const novosLimites = () => ({
  porTotem: new LimitePorMinuto(LIMITES_DA_BATIDA.porTotem),
  conhecidos: new LimitePorMinuto(LIMITES_DA_BATIDA.conhecidos),
});
let obterBanco: () => Banco | null = bancoDoTotem;
let limites = novosLimites();
let teto: number = TETO_DE_CONHECIDOS;
/**
 * Os resumos dos tokens que já bateram aqui (um token por totem: o resumo é a chave do limite por totem). Só serve para não
 * contar no IP; quem decide é sempre o banco, a cada batida. Na ordem da última batida aceita (o mais antigo sai primeiro).
 */
const conhecidos = new Map<string, true>();

/**
 * Os testes trocam o banco (e começam os limites do totem e os conhecidos do zero; o `semTotem` recomeça com `usarBanco` de
 * rotas.ts); `teto` diminui o de conhecidos.
 */
export function usarBancoDaBatida(fn: () => Banco | null, opcoes: { teto?: number } = {}) {
  obterBanco = fn;
  limites = novosLimites();
  teto = opcoes.teto ?? TETO_DE_CONHECIDOS;
  conhecidos.clear();
}

/** Só para os testes: quantos totens o servidor conhece agora. */
export const totensConhecidos = () => conhecidos.size;

function lembrar(resumo: string) {
  conhecidos.delete(resumo);
  conhecidos.set(resumo, true);
  if (conhecidos.size > teto) {
    const maisAntigo = conhecidos.keys().next().value;
    if (maisAntigo !== undefined) conhecidos.delete(maisAntigo);
  }
}

/** Os limites antes do banco: o conhecido só nos dele; o desconhecido só no comum de quem não é totem (`semTotem`). */
function limitar(req: Request, resumo: string | null, conhecido: boolean) {
  if (!conhecido) return limitarSemTotem(req);
  if (!limites.porTotem.permitir(resumo!) || !limites.conhecidos.permitir("todos")) throw new ErroDeRegra("bloqueado", MUITAS);
}

/** POST /api/totem/batimento: o "estou vivo" (H50). Responde `{ proximaEmSegundos, agora }`. */
export async function batimento(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const token = tokenDoTotem(req);
    const resumo = token && token.length <= 200 ? hashToken(token) : null;
    const conhecido = resumo !== null && conhecidos.has(resumo);
    limitar(req, resumo, conhecido);
    // EXCEÇÃO (H208): o corpo é lido ANTES da porta (registrarBatimentoDoTotem), de propósito: é pequeno (256 bytes), já passou
    // pelos limites, e o corpo grande ou quebrado não chega ao banco. O que vem nele (o estado do aparelho) é ignorado (H53).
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
    if (!conhecido) limites.porTotem.permitir(resumo!);
    lembrar(resumo!);
    return json<BatimentoNaResposta>({ proximaEmSegundos: b.proximaEmSegundos, agora: new Date().toISOString() });
  } catch (e) {
    return respostaDeErro(e);
  }
}
