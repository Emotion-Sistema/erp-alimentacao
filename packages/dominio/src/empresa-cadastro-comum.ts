/**
 * Dados da empresa que vão na capa do pacote contábil (E31, decisão 0082, H11): razão social, CNPJ e nome fantasia, por
 * loja, com histórico (migração 0181, `empresa_cadastro`). Sem banco: serve à tela (navegador), ao servidor e aos testes.
 *
 * Nenhum dado real fica no código: quem cuida das configurações preenche na tela (Configurações, Empresa).
 */
import { cnpjValido, temCaractereDeControle } from "./empresas-comum";

/** Os limites do banco (migração 0181): a tela e o servidor usam os mesmos. */
export const LIMITES_DA_EMPRESA = { razaoSocial: { min: 3, max: 150 }, nomeFantasia: { min: 2, max: 80 } } as const;

export type DadosDaEmpresa = { razaoSocial: string; cnpj: string; nomeFantasia: string | null };
export type MudancaDosDadosDaEmpresa = DadosDaEmpresa & { por: string; em: string };

export type TelaDosDadosDaEmpresa = {
  /** Os dados que valem agora (a última mudança). Nulo: ainda não preenchidos (o pacote contábil não é gerado). */
  atual: MudancaDosDadosDaEmpresa | null;
  /** As mudanças, da mais nova para a mais antiga (até 20). A primeira é a atual. */
  historico: MudancaDosDadosDaEmpresa[];
  podeMudar: boolean;
};

/** Os que separam palavras (tabulação, quebras de linha e de página, separadores de linha e de parágrafo): viram espaço. */
const SEPARAM = /[\t\n\v\f\r\u0085\u2028\u2029]/u;
/** Metade de um par (surrogate solto): não é letra nenhuma e o banco recusa o texto (o JSON da auditoria dá erro). */
const METADE_SOLTA = /^[\uD800-\uDFFF]$/u;

/**
 * Limpa o texto digitado ou colado:
 * - tira a metade solta de um par (surrogate sem o outro lado);
 * - junta o acento à letra (NFC): "é" digitado de um jeito ou de outro é o mesmo texto, e não vira mudança no histórico;
 * - os que separam palavras (quebra de linha, tabulação, separador de linha...) viram espaço;
 * - tira os que não aparecem (de controle, de largura zero, de direção: a mesma lista da `empresa_texto_limpo` do banco,
 *   migração 0053);
 * - junta os espaços repetidos e tira os das pontas.
 * Assim o banco nunca recusa por um caractere que a pessoa nem vê (comum ao copiar de um site ou de um PDF).
 */
export function limparTextoDaEmpresa(t: string): string {
  let inteiro = "";
  for (const ch of t) if (!METADE_SOLTA.test(ch)) inteiro += ch;
  let saida = "";
  for (const ch of inteiro.normalize("NFC")) {
    if (SEPARAM.test(ch)) saida += " ";
    else if (!temCaractereDeControle(ch)) saida += ch;
  }
  return saida.replace(/\s+/gu, " ").trim();
}

/** No CNPJ, além dos números, só pontos, barra, traço e espaço. */
const SO_NUMEROS_DO_CNPJ = /^[0-9./\- ]*$/;

/** Só os números do CNPJ ("66.776.259/0001-37" vira "66776259000137"). */
export const digitosDoCnpj = (t: string) => t.replace(/\D/g, "");

/** "11222333000181" vira "11.222.333/0001-81" (com outro tamanho, volta como veio). */
export function cnpjFormatado(digitos: string): string {
  return /^\d{14}$/.test(digitos) ? digitos.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : digitos;
}

export type CampoDaEmpresa = "razaoSocial" | "cnpj" | "nomeFantasia";

/**
 * Confere e arruma o que veio da tela: devolve os dados limpos ou a mensagem de cada campo, em palavras simples. A MESMA
 * regra do banco (tamanho, CNPJ com os dígitos certos, nada invisível), para nenhum erro do banco chegar à pessoa.
 */
export function conferirDadosDaEmpresa(campos: { razaoSocial?: unknown; cnpj?: unknown; nomeFantasia?: unknown }):
  | { ok: true; dados: DadosDaEmpresa }
  | { ok: false; erros: Partial<Record<CampoDaEmpresa, string>> } {
  const erros: Partial<Record<CampoDaEmpresa, string>> = {};
  const texto = (v: unknown) => (typeof v === "string" ? v.slice(0, 1000) : "");
  const razaoSocial = limparTextoDaEmpresa(texto(campos.razaoSocial));
  const { min, max } = LIMITES_DA_EMPRESA.razaoSocial;
  if (!razaoSocial) erros.razaoSocial = "Escreva a razão social (o nome da empresa no CNPJ).";
  else if ([...razaoSocial].length < min || [...razaoSocial].length > max) erros.razaoSocial = `A razão social vai de ${min} a ${max} letras.`;
  const cnpjDigitado = limparTextoDaEmpresa(texto(campos.cnpj));
  const cnpj = digitosDoCnpj(cnpjDigitado);
  // Letra no CNPJ não some calada (o CNPJ com letras da Receita ainda não é aceito: pendência na decisão 0082).
  if (!SO_NUMEROS_DO_CNPJ.test(cnpjDigitado)) erros.cnpj = "O CNPJ tem só números (e, se quiser, pontos, barra e traço). Confira se não entrou uma letra.";
  else if (!cnpj) erros.cnpj = "Escreva o CNPJ (os 14 números; os pontos, a barra e o traço são opcionais).";
  else if (cnpj.length !== 14) erros.cnpj = `O CNPJ tem 14 números; este tem ${cnpj.length}.`;
  else if (!cnpjValido(cnpj)) erros.cnpj = "CNPJ inválido: confira os 14 números (os dois últimos não batem com os outros).";
  const fantasia = limparTextoDaEmpresa(texto(campos.nomeFantasia));
  const f = LIMITES_DA_EMPRESA.nomeFantasia;
  if (fantasia && ([...fantasia].length < f.min || [...fantasia].length > f.max)) erros.nomeFantasia = `O nome fantasia vai de ${f.min} a ${f.max} letras (ou deixe em branco).`;
  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return { ok: true, dados: { razaoSocial, cnpj, nomeFantasia: fantasia || null } };
}
