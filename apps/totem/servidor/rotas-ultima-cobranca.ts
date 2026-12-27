/**
 * A rota da última cobrança do totem (lista "Para o T3a, da faxina", item 1; decisão 0066, H270 a H274): `GET /api/totem/ultima`.
 * O modo quiosque pode apagar o armazenamento do navegador ao reiniciar; o aparelho que abre sem nada guardado pergunta aqui pela
 * cobrança aberta ou recém-paga dele e retoma o Pix ou a senha. Toda regra fica no domínio (`ultimaCobrancaDoTotem`,
 * totem-ultima-cobranca.ts); aqui só HTTP:
 *   - a porta (`doTotemDaUltima`): quem chama sem o cookie do totem conta POR IP no mesmo limitador das outras rotas para quem
 *     não é totem (`limitarSemTotem`, o `semTotem` de rotas.ts), antes do banco e da auditoria; depois `exigirTotem` (totem
 *     revogado, token inventado ou de outra unidade: recusado e registrado, 401/403) e o limite POR TOTEM desta rota (aqui, não no
 *     `LIMITES` de rotas.ts);
 *   - só leitura (GET, sem corpo): nada é gravado e nenhum Pix é gerado (o Pix só nasce no "Pagar", pela porta única);
 *   - resposta sem nada interno: o número da cobrança, comer aqui ou levar, o vencimento e a hora do servidor (formato.ts).
 * O cookie do pareamento apagado junto continua "fora do ar" (H273): sem o cookie, esta rota também recusa.
 */
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { ErroDeRegra, exigirTotem, hashToken, ultimaCobrancaDoTotem, type TotemNoServidor } from "@erp/dominio";
import type { Banco } from "@erp/banco";
import { ipDe, json as jsonSemTipo, respostaDeErro, tokenDoTotem } from "./http";
import type { UltimaCobrancaNaResposta } from "./formato";
import { banco, limitarSemTotem, unidadeDoServidor } from "./rotas";

/** A resposta com o formato de formato.ts (como em rotas.ts): campo a mais ou a menos é acusado pelo `pnpm tipos`. */
const json = <Formato = never>(dados: NoInfer<Formato>) => jsonSemTipo(dados);

/**
 * Por minuto: o totem pergunta ao abrir e antes do "Pagar" enquanto não teve resposta (e a cada 5, 10, 20 e 30 s sem resposta);
 * 20 por totem dão folga para a página que recarrega. O fusível soma todos os totens.
 */
export const LIMITES_DA_ULTIMA = { porTotem: 20, todos: 2_400 } as const;
let limites = { porTotem: new LimitePorMinuto(LIMITES_DA_ULTIMA.porTotem), todos: new LimitePorMinuto(LIMITES_DA_ULTIMA.todos) };
/** Só para os testes: os limites desta rota recomeçam do zero. */
export function zerarLimitesDaUltima() {
  limites = { porTotem: new LimitePorMinuto(LIMITES_DA_ULTIMA.porTotem), todos: new LimitePorMinuto(LIMITES_DA_ULTIMA.todos) };
}

/** A porta: o totem do cookie (recusa e registra se não valer) e o limite desta rota por aparelho. */
async function doTotemDaUltima(req: Request, db: Banco): Promise<TotemNoServidor> {
  const token = tokenDoTotem(req);
  if (!token) limitarSemTotem(req);
  const unidade = unidadeDoServidor();
  const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
  if (!limites.porTotem.permitir(`totem:${totem.id}`) || !limites.todos.permitir("todos")) throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
  return { ...totem, tokenResumo: hashToken(token!) };
}

/** GET /api/totem/ultima: `{ cobrancaId, modo, venceEm, agora }` (sem cobrança: os três nulos). */
export async function ultimaCobranca(req: Request): Promise<Response> {
  try {
    const db = banco();
    const totem = await doTotemDaUltima(req, db);
    return json<UltimaCobrancaNaResposta>({ ...(await ultimaCobrancaDoTotem(db, totem)), agora: new Date().toISOString() });
  } catch (e) {
    return respostaDeErro(e);
  }
}
