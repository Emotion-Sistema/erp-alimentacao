/**
 * Etiqueta do lote (ideia nº 16; decisão 0029): as regras puras, sem banco, para a tela e o servidor lerem a etiqueta IGUAL.
 * Na tela serve para achar na lista carregada e decidir se pergunta ao servidor; quem decide é o servidor (etiquetas.ts).
 */

/** Mesma regra do banco: começa com letra; o resto letra ou número; 2 a 5. */
export const FORMATO_DO_CODIGO = /^[A-Z][A-Z0-9]{1,4}$/;
const FORMATO_DA_ETIQUETA = /^[A-Z][A-Z0-9]{1,4}-[0-9]{3,9}$/;

/** Número como etiqueta: 2 -> 002, 1234 -> 1234. Nulo se não for número válido. */
function comNumero(codigo: string, numero: string): string | null {
  const n = Number(numero);
  if (!FORMATO_DO_CODIGO.test(codigo) || !/^[0-9]{1,9}$/.test(numero) || !Number.isSafeInteger(n) || n < 1) return null;
  const e = `${codigo}-${n < 1000 ? String(n).padStart(3, "0") : String(n)}`;
  return FORMATO_DA_ETIQUETA.test(e) ? e : null;
}

/**
 * As etiquetas que o texto pode ser. Com traço ou espaço: uma só ("bac 2" -> BAC-002). Sem: o código
 * pode ter número (BA1), então vale cada divisão em que o número tem o formato impresso (3 dígitos,
 * ou mais sem zero na frente) e a divisão no primeiro número ("bac2" -> BAC-002; "BA1005" -> BA1-005
 * ou BA-1005). Vazio se não parece etiqueta.
 */
export function leiturasDaEtiqueta(texto: unknown): string[] {
  if (typeof texto !== "string" || texto.length > 40) return [];
  const t = texto.trim().toUpperCase();
  const comSeparador = /^([A-Z0-9]+)[\s-]+([0-9]+)$/.exec(t);
  if (comSeparador) {
    const e = comNumero(comSeparador[1]!, comSeparador[2]!);
    return e ? [e] : [];
  }
  if (!/^[A-Z][A-Z0-9]+$/.test(t)) return [];
  const primeiroNumero = t.search(/[0-9]/);
  const saida = new Set<string>();
  for (let i = 2; i <= 5 && i < t.length; i++) {
    const numero = t.slice(i);
    const impresso = numero.length === 3 || (numero.length > 3 && numero[0] !== "0");
    if (!impresso && i !== primeiroNumero) continue;
    const e = comNumero(t.slice(0, i), numero);
    if (e) saida.add(e);
  }
  return [...saida];
}

/** A leitura quando só há uma (com traço ou sem ambiguidade); nulo se não parece etiqueta ou se há várias. */
export function normalizarEtiqueta(texto: unknown): string | null {
  const l = leiturasDaEtiqueta(texto);
  return l.length === 1 ? l[0]! : null;
}
