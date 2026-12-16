/**
 * CPF do funcionário (decisão 0063; migração 0081). O CPF em claro nunca vai para o banco, para a auditoria nem para o
 * registro do servidor:
 * - **resumo com chave** (HMAC-SHA256, chave tirada de ERP_CHAVE_SEGREDOS, que fica no cofre e não no banco): acha a
 *   pessoa pelo CPF (readmissão) e recusa o mesmo CPF em duas pessoas. Quem só tem o banco não consegue testar os CPFs;
 * - **cifrado** (AES-256-GCM, `segredos.ts`): só para quem cadastra funcionários conferir (mascarado na lista; inteiro
 *   só em "Mostrar CPF", registrado na auditoria sem o número).
 * Mesmo cuidado do CPF do cliente (RC-21: cifrado, um por pessoa).
 */
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { cpfValido, somenteDigitos } from "./matricula-comum";
import { cifrar, decifrar, resumoComChave } from "./segredos";

const ROTULO_DO_RESUMO = "cpf-funcionario";

/** O CPF digitado, só os 11 números, ou erro de dados (sem repetir o que foi digitado na mensagem). */
export function cpfDoCadastro(v: unknown): string {
  if (typeof v !== "string" || v.length > 40) throw new ErroDeRegra("dados_invalidos", "Informe o CPF (11 números).");
  const d = somenteDigitos(v);
  if (!d) throw new ErroDeRegra("dados_invalidos", "Informe o CPF (11 números).");
  if (!cpfValido(d)) throw new ErroDeRegra("dados_invalidos", "CPF inválido: confira os 11 números.");
  return d;
}

export const resumoDoCpf = (digitos: string) => resumoComChave(ROTULO_DO_RESUMO, digitos);

export const cifrarCpf = (digitos: string) => cifrar(digitos);

/** O CPF guardado, ou null se não dá para ler (ex.: banco copiado de outro ambiente, com outra chave). */
export function decifrarCpf(cifrado: string): string | null {
  try {
    const d = decifrar(cifrado);
    return /^[0-9]{11}$/.test(d) ? d : null;
  } catch {
    return null;
  }
}

/** O CPF vigente de cada pessoa (cifrado), para quem pode ver. */
export async function cpfsVigentes(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const r = await db.selectFrom("usuario_cpf").select(["usuario_id", "cpf_cifrado"]).where("usuario_id", "in", ids).where("ate", "is", null).execute();
  return new Map(r.map((l) => [l.usuario_id, l.cpf_cifrado]));
}

/** Quem tem este CPF vigente (ativa ou desligada), travando a linha do CPF até o fim da transação. */
export async function donoDoCpf(trx: Banco, resumo: string): Promise<{ usuarioId: number; cpfId: string } | null> {
  const r = await sql<{ usuario_id: number; id: string }>`
    SELECT usuario_id, id FROM usuario_cpf WHERE cpf_resumo = ${resumo} AND ate IS NULL FOR UPDATE`.execute(trx);
  const l = r.rows[0];
  return l ? { usuarioId: l.usuario_id, cpfId: String(l.id) } : null;
}

/**
 * Grava o CPF vigente da pessoa (dentro da transação de quem chama): encerra o anterior, se houver, e grava o novo. Mesmo
 * CPF de antes: não faz nada (devolve false). O índice único recusa o CPF vigente de outra pessoa (23505).
 */
export async function gravarCpf(trx: Banco, usuarioId: number, digitos: string, por: number): Promise<boolean> {
  const resumo = resumoDoCpf(digitos);
  const atual = await sql<{ id: string; cpf_resumo: string }>`
    SELECT id, cpf_resumo FROM usuario_cpf WHERE usuario_id = ${usuarioId} AND ate IS NULL FOR UPDATE`.execute(trx);
  const antes = atual.rows[0];
  if (antes?.cpf_resumo === resumo) return false;
  if (antes) await sql`UPDATE usuario_cpf SET ate = now(), ate_por = ${por} WHERE id = ${antes.id}`.execute(trx);
  await trx.insertInto("usuario_cpf").values({ usuario_id: usuarioId, cpf_resumo: resumo, cpf_cifrado: cifrarCpf(digitos), por }).execute();
  return true;
}
