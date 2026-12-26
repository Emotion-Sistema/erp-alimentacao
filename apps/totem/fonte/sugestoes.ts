/**
 * Sugestões ao cliente nunca trazem sobremesa (decisão do responsável, adendo de 26/12/2026 da 0066): a sobremesa só é
 * pedida na hora de comer, como pedido novo.
 *
 * CÓPIA da regra do domínio (`packages/dominio/src/sugestoes-comum.ts`): as telas e a fonte do
 * totem não importam o domínio (decisão 0066; `testes/telas.teste.ts`). `testes/sugestoes.teste.ts` confere que a cópia é
 * igual à do domínio: mudou lá, o teste fica vermelho até mudar aqui.
 */

/** As mesmas palavras do domínio (doce, sobremesa, bolo, torta), no nome da categoria. */
export const PALAVRAS_DE_SOBREMESA = /doce|sobremesa|bolo|torta/;

/** A categoria com este nome é de sobremesa? (sem diferença entre maiúsculas e minúsculas) */
export function ehCategoriaDeSobremesa(nomeDaCategoria: string): boolean {
  return PALAVRAS_DE_SOBREMESA.test(nomeDaCategoria.toLocaleLowerCase("pt-BR"));
}

/** Tira das sugestões tudo o que é de categoria de sobremesa, na mesma ordem. Sem categoria conhecida, também sai. */
export function sugestoesSemSobremesa<T>(sugestoes: readonly T[], nomeDaCategoria: (s: T) => string | null | undefined): T[] {
  return sugestoes.filter((s) => {
    const nome = nomeDaCategoria(s);
    return typeof nome === "string" && !ehCategoriaDeSobremesa(nome);
  });
}
