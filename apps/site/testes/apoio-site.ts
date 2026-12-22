/** Apoio dos testes do site: papel erp_site ligado e um produto fictício com foto. */
import { createHash, randomUUID } from "node:crypto";
import { ligarPapelDoSite, senhaLocalDoSite, sql, type Banco } from "@erp/banco";
import { salvarCategoria, salvarProduto, salvarTipoDeProducao } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";

export const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
/** Banco que não responde (porta fechada): o site com o banco fora. */
export const URL_MORTA = "postgres://erp_site:x@127.0.0.1:9/erp_teste";

export async function prepararSite(): Promise<{ db: Banco; urlDoSite: string; produto: { slug: string; categoria: string; nome: string; versao: string; bytes: Buffer } }> {
  const db = bancoDeTeste();
  await prepararDados(db);
  const gerente = await atorDoCargo(db, "gerente_geral");
  const sufixo = randomUUID().slice(0, 8).replace(/[^a-z0-9]/g, "x");
  const cat = await salvarCategoria(db, gerente, { nome: `Fotos ${sufixo}` });
  const tipo = await salvarTipoDeProducao(db, gerente, { nome: `Chapa F ${sufixo}`, area: "cozinha" });
  const nome = `Lanche com foto ${sufixo}`;
  const p = await salvarProduto(db, gerente, { nome, categoriaId: cat.id, precoCentavos: 1990, tipoProducaoId: tipo.id, tempoPreparoMin: 5 });
  // Só os bytes importam para a rota (não é uma imagem de verdade).
  const bytes = Buffer.from(`RIFF0000WEBPVP8 foto de teste ${sufixo}`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  await sql`INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por)
    VALUES (${p.id}, ${bytes}, 640, 800, ${sha}, ${gerente.usuarioId})`.execute(db);
  const slugs = (await sql<{ slug: string; categoria: string }>`
    SELECT p.slug, c.slug AS categoria FROM site_produto_publico p JOIN site_categoria_publica c ON c.id = p.categoria_id WHERE p.id = ${p.id}`.execute(db)).rows[0]!;
  const urlDoSite = await ligarPapelDoSite(URL_TESTE, senhaLocalDoSite());
  return { db, urlDoSite, produto: { ...slugs, nome, versao: sha.slice(0, 16), bytes } };
}

/**
 * Fecha as conexões do site carregado antes de recarregar os módulos (vi.resetModules + apagar o globalThis). O papel
 * erp_site tem LIMITE DE 10 CONEXÕES (papeis.ts, migração 0052), e o papel vale para o PostgreSQL inteiro, não para um
 * banco: as suítes de outras sessões na mesma máquina dividem as mesmas 10. Sem fechar, cada recarga deixava os pools
 * velhos com conexões paradas por até 30 s (o cms.teste.ts chegava a 8 de uma vez), e a 11ª, de quem fosse, levava
 * "too many connections for role erp_site": a página caía no aviso de fora do ar e a foto respondia 503 (visto em
 * 22/12/2026 no registro do PostgreSQL, com outra suíte rodando junto). Fechando antes, cada arquivo usa no máximo 4.
 */
export async function fecharConexoesDoSite(): Promise<void> {
  const g = globalThis as { __vitrine?: { pools: Record<"dados" | "fotos" | "previa", { end: () => Promise<void> }> | null } };
  const p = g.__vitrine?.pools;
  if (p) await Promise.all([p.dados.end(), p.fotos.end(), p.previa.end()].map((x) => x.catch(() => undefined)));
}
