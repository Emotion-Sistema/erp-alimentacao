/** Ajudas pequenas dos testes, sem banco (as que mexem no banco e na sessão ficam em apoio.ts). */
import { ErroDeRegra } from "../src/erros";

/** O erro de REGRA que a ação tem de dar. Se ela for aceita, ou falhar por outro motivo (banco, código), o teste cai. */
export async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
