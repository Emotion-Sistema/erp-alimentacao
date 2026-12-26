/**
 * Sugestões de produto ao cliente ("Combina com" do totem, H31 da decisão 0066, e qualquer sugestão futura no app).
 * Comum ao servidor, ao app do totem e à loja. Sem banco.
 *
 * Regra do responsável (26/12/2026, adendo da 0066): **nunca sugerir sobremesa** enquanto o cliente faz o pedido, nem
 * quando ela é "a mais pedida junto". A sobremesa só é pedida na hora de comer, como pedido novo; sugerida antes, a
 * pessoa quer na hora e dá confusão.
 *
 * Como o sistema reconhece a sobremesa: pelo NOME DA CATEGORIA, o mesmo critério do ícone "doces" do totem
 * (`apps/totem/fonte/servidor.ts`). O cadastro de categorias ainda não tem uma marca de "sobremesa"; quando tiver, esta
 * função passa a olhar a marca e continua sendo a única regra.
 */

/**
 * Palavras que fazem uma categoria ser de sobremesa ("Sobremesas", "Doces", "Bolos", "Tortas"...). O app do totem não
 * importa o domínio (decisão 0066): ele tem uma cópia em `apps/totem/fonte/sugestoes.ts`, e um teste confere que é igual.
 */
export const PALAVRAS_DE_SOBREMESA = /doce|sobremesa|bolo|torta/;

/** A categoria com este nome é de sobremesa? (sem diferença entre maiúsculas e minúsculas) */
export function ehCategoriaDeSobremesa(nomeDaCategoria: string): boolean {
  return PALAVRAS_DE_SOBREMESA.test(nomeDaCategoria.toLocaleLowerCase("pt-BR"));
}

/**
 * Tira das sugestões tudo o que é de categoria de sobremesa, na mesma ordem. `nomeDaCategoria` diz o nome da categoria
 * de cada sugestão; sem categoria conhecida (null), a sugestão também sai (na dúvida, não sugerir).
 */
export function sugestoesSemSobremesa<T>(sugestoes: readonly T[], nomeDaCategoria: (s: T) => string | null | undefined): T[] {
  return sugestoes.filter((s) => {
    const nome = nomeDaCategoria(s);
    return typeof nome === "string" && !ehCategoriaDeSobremesa(nome);
  });
}
