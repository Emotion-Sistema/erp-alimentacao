import { sql, type Banco } from "@erp/banco";
import { listarConvenios, salvarConvenio, type Ator } from "../src/index";

/** O que a lista mostra além das regras (o cadastro recusa campo a mais). */
const SO_DA_LISTA = ["id", "versao", "situacao", "pessoasAtivas", "atualizadoEm", "atualizadoPor", "nomesDasCategorias"];

/**
 * Desliga no fim os convênios que o teste criou. Ligar uma conta da loja a um convênio calcula um resumo lento (de propósito)
 * para CADA convênio de delivery ativo, e o banco de teste é dividido com a suíte inteira: cada convênio que sobra ativo deixa
 * mais lentos os testes seguintes deste arquivo e dos outros. Chame no beforeAll (anota os que já existem) e a função
 * devolvida no afterEach ou no afterAll (desliga os criados depois, com uma versão nova: nada é apagado).
 */
export async function anotarConvenios(db: Banco, dono: Ator): Promise<() => Promise<void>> {
  const ultimo = (await sql<{ id: number }>`SELECT coalesce(max(id), 0)::int AS id FROM convenio`.execute(db)).rows[0]!.id;
  return async () => {
    for (const c of await listarConvenios(db, dono)) {
      if (c.id <= ultimo || !c.ativo) continue;
      const regras = Object.fromEntries(Object.entries(c).filter(([campo]) => !SO_DA_LISTA.includes(campo)));
      await salvarConvenio(db, dono, { id: c.id, regras: { ...regras, ativo: false }, motivo: "Fim do teste" });
    }
  };
}
