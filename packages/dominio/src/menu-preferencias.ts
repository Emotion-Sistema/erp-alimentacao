import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { ehItemDoMenu } from "./menu-da-gestao";
import type { Ator } from "./sessao";

/**
 * Preferências do menu de cada pessoa (decisão 0042, layout novo, parte 1): favoritos (a estrela),
 * itens escondidos do próprio menu (decisão 0041, item 8) e os 3 visitados por último.
 * Só muda o MENU: a permissão continua a mesma e a tela continua no endereço.
 * A pessoa só lê e só muda as próprias: o servidor usa o usuário da sessão e o corpo nunca diz de quem é.
 */
export type PreferenciasDoMenu = { favoritos: string[]; escondidos: string[]; visitados: string[] };

export const PREFERENCIAS_DO_MENU_PADRAO: PreferenciasDoMenu = { favoritos: [], escondidos: [], visitados: [] };
export const MAXIMO_DE_FAVORITOS = 12;
export const QUANTOS_VISITADOS = 3;

/** Só o que ainda está no catálogo (um item que saiu do menu some das preferências sem erro). */
const doCatalogo = (l: readonly string[]) => l.filter(ehItemDoMenu);

/**
 * Lê as preferências de uma pessoa pelo id (a casca, no servidor, com o ator já carregado da sessão).
 * Quem nunca escolheu nada: o padrão (sem favoritos, nada escondido, nada visitado).
 */
export async function preferenciasDoMenu(db: Banco, usuarioId: number): Promise<PreferenciasDoMenu> {
  const linha = await db.selectFrom("menu_preferencia").select(["favoritos", "escondidos", "visitados"]).where("usuario_id", "=", usuarioId).executeTakeFirst();
  if (!linha) return { favoritos: [], escondidos: [], visitados: [] };
  return { favoritos: doCatalogo(linha.favoritos), escondidos: doCatalogo(linha.escondidos), visitados: doCatalogo(linha.visitados) };
}

/** Sessão aberta e segundo fator em dia (a rota confere antes de ler o corpo). */
export function conferirSessaoDoMenu(ator: Ator | null): asserts ator is Ator {
  if (!ator?.sessaoId) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  if (ator.segundoFator === "pendente") throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
}

/** A pessoa lê as próprias preferências do menu (qualquer cargo; só precisa estar dentro). */
export async function verPreferenciasDoMenu(db: Banco, ator: Ator | null): Promise<PreferenciasDoMenu> {
  conferirSessaoDoMenu(ator);
  return preferenciasDoMenu(db, ator.usuarioId);
}

const item = z.string().max(120).refine(ehItemDoMenu, "item fora do menu");
const esquema = z.union([
  z.object({ favorito: item, marcar: z.boolean() }).strict(),
  z.object({ esconder: item, escondido: z.boolean() }).strict(),
  z.object({ visitou: item }).strict(),
]);
export type MudancaNoMenu = z.infer<typeof esquema>;

const sem = (l: readonly string[], c: string) => l.filter((x) => x !== c);

/** Aplica uma mudança (função pura; o teste confere as regras sem banco). */
export function aplicarMudancaNoMenu(antes: PreferenciasDoMenu, m: MudancaNoMenu): PreferenciasDoMenu {
  if ("favorito" in m) {
    if (!m.marcar) return { ...antes, favoritos: sem(antes.favoritos, m.favorito) };
    if (antes.favoritos.includes(m.favorito)) return antes;
    if (antes.favoritos.length >= MAXIMO_DE_FAVORITOS)
      throw new ErroDeRegra("dados_invalidos", `Você já tem ${MAXIMO_DE_FAVORITOS} favoritos. Tire a estrela de um antes de marcar outro.`);
    // Marcar a estrela num item escondido o traz de volta ao menu.
    return { ...antes, favoritos: [...antes.favoritos, m.favorito], escondidos: sem(antes.escondidos, m.favorito) };
  }
  if ("esconder" in m) {
    if (!m.escondido) return { ...antes, escondidos: sem(antes.escondidos, m.esconder) };
    if (antes.escondidos.includes(m.esconder)) return antes;
    // Escondido não aparece em lugar nenhum do menu: sai também dos favoritos e dos visitados.
    return {
      favoritos: sem(antes.favoritos, m.esconder),
      escondidos: [...antes.escondidos, m.esconder],
      visitados: sem(antes.visitados, m.esconder),
    };
  }
  if (antes.escondidos.includes(m.visitou) || antes.visitados[0] === m.visitou) return antes;
  return { ...antes, visitados: [m.visitou, ...sem(antes.visitados, m.visitou)].slice(0, QUANTOS_VISITADOS) };
}

/**
 * A pessoa muda o próprio menu: marca ou tira a estrela, esconde ou mostra um item, ou registra uma
 * visita. Só aceita itens do catálogo do menu. Numa transação, com a linha da pessoa travada: duas
 * mudanças quase juntas não se apagam. Estrela e esconder ficam na auditoria; a visita não (só navegação).
 */
export async function mudarPreferenciasDoMenu(db: Banco, ator: Ator | null, dados: unknown): Promise<PreferenciasDoMenu> {
  conferirSessaoDoMenu(ator);
  const lido = esquema.safeParse(dados);
  if (!lido.success) throw new ErroDeRegra("dados_invalidos", "Escolha um item do menu para marcar, esconder ou abrir.");
  const m = lido.data;
  return db.transaction().execute(async (t) => {
    await t.insertInto("menu_preferencia").values({ usuario_id: ator.usuarioId }).onConflict((oc) => oc.column("usuario_id").doNothing()).execute();
    const linha = await t
      .selectFrom("menu_preferencia")
      .select(["favoritos", "escondidos", "visitados"])
      .where("usuario_id", "=", ator.usuarioId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const antes: PreferenciasDoMenu = { favoritos: doCatalogo(linha.favoritos), escondidos: doCatalogo(linha.escondidos), visitados: doCatalogo(linha.visitados) };
    const depois = aplicarMudancaNoMenu(antes, m);
    // Compara o conteúdo: marcar o que já está marcado (ou tirar o que não está) não grava nem audita.
    if (JSON.stringify(depois) !== JSON.stringify(antes)) {
      await t.updateTable("menu_preferencia").set({ ...depois, atualizado_em: sql`now()` }).where("usuario_id", "=", ator.usuarioId).execute();
      if (!("visitou" in m))
        await auditar(t, {
          usuarioId: ator.usuarioId,
          acao: "menu.preferencias",
          resultado: "permitido",
          detalhes: { mudanca: m, de: { favoritos: antes.favoritos, escondidos: antes.escondidos }, para: { favoritos: depois.favoritos, escondidos: depois.escondidos } },
          ip: ator.ip,
        });
    }
    return depois;
  });
}
