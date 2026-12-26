/**
 * O endereço da gestão que o QR de liberação do aparelho abre (decisão 0075; revisão do PR 574, rodada 2, L-c):
 * `ENDERECO_DA_GESTAO`, no compose da homologação e do treino (na produção, obrigatória). Sem a variável (desenvolvimento,
 * testes), vale o endereço que o navegador pediu. Com a variável torta (sem http ou https, com caminho, usuário ou senha),
 * a gestão NÃO sobe (instrumentation.ts): voltar ao Host em silêncio esconderia o erro, e o QR apontaria para onde quem
 * pediu quisesse.
 */
export function enderecoConfiguradoDaGestao(valor: string | undefined = process.env.ENDERECO_DA_GESTAO): string | null {
  if (valor === undefined || valor.trim() === "") return null;
  const erro = `ENDERECO_DA_GESTAO inválido ("${valor.slice(0, 80)}"): use o endereço da gestão com https, sem caminho (ex.: https://gestao.exemplo.com.br).`;
  if (!URL.canParse(valor.trim())) throw new Error(erro);
  const u = new URL(valor.trim());
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash)
    throw new Error(erro);
  return u.origin;
}
