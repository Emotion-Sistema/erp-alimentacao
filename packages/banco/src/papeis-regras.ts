/**
 * Em que banco o papeis.ts pode mexer (dono, permissões e migrações). Desde a E24 (decisão 0050) ele usa o banco da
 * URL_ADMIN (erp na homologação, erp_treino no treino), e não mais o nome fixo "erp". Por isso recusa os bancos de
 * sistema do PostgreSQL: "postgres" (o de manutenção) e os modelos "template*", que nunca podem virar o banco do ERP.
 */
export function nomeDoBancoDosPapeis(url: string): string {
  if (!URL.canParse(url)) throw new Error("URL_ADMIN inválida.");
  const nome = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!nome) throw new Error("URL_ADMIN sem o nome do banco (ex.: .../erp).");
  if (nome === "postgres" || /^template/i.test(nome))
    throw new Error(`Recusado: "${nome}" é um banco de sistema do PostgreSQL; os papéis e as migrações vão no banco do ERP (ex.: erp, erp_treino).`);
  return nome;
}
