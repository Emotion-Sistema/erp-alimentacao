/**
 * Entradas no Clube para conferir (decisão 0072, H44; migração 0097): o que a tela da gestão e o servidor usam juntos, sem
 * banco (`@erp/dominio/clube-entradas`). Nenhum dado pessoal além do nome e do e-mail mascarado das contas: nem CPF, nem
 * nascimento, nem endereço, nem telefone (a lista diz só QUAL critério bateu).
 */

export const CRITERIOS_DA_ENTRADA = ["cpf", "nascimento", "endereco", "telefone"] as const;
export type CriterioDaEntrada = (typeof CRITERIOS_DA_ENTRADA)[number];
export const NOME_DO_CRITERIO: Readonly<Record<CriterioDaEntrada, string>> = {
  cpf: "CPF",
  nascimento: "Data de nascimento",
  endereco: "Endereço",
  telefone: "Telefone",
};
/** "CPF" / "Data de nascimento e telefone" / "Data de nascimento, endereço e telefone". */
export function textoDosCriterios(c: readonly CriterioDaEntrada[]): string {
  const nomes = CRITERIOS_DA_ENTRADA.filter((x) => c.includes(x)).map((x, i) => (i === 0 ? NOME_DO_CRITERIO[x] : NOME_DO_CRITERIO[x].toLowerCase()));
  return nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

export const SITUACOES_DA_ENTRADA = ["para_conferir", "liberada", "recusada", "vencida", "conta_apagada"] as const;
export type SituacaoDaEntrada = (typeof SITUACOES_DA_ENTRADA)[number];
export const NOME_DA_SITUACAO_DA_ENTRADA: Readonly<Record<SituacaoDaEntrada, string>> = {
  para_conferir: "Para conferir",
  liberada: "Liberada",
  recusada: "Recusada",
  vencida: "Venceu o prazo",
  conta_apagada: "Conta apagada",
};

/** Uma conta da lista: o nome e o e-mail mascarado (nulos: a conta foi apagada). */
export type ContaNaConferencia = { contaId: number; nome: string | null; emailMascarado: string | null };

export type EntradaParaConferir = {
  id: number;
  pedidaEm: string;
  situacao: SituacaoDaEntrada;
  /** Quem pediu para entrar. */
  quem: ContaNaConferencia;
  /** As contas do Clube com que bateu, e o quê (só o nome do critério). */
  batidas: (ContaNaConferencia & { criterios: CriterioDaEntrada[]; aindaNoClube: boolean })[];
  decisao: null | { em: string; por: string | null; motivo: string | null };
  /** O CPF bateu com uma conta que ainda está no Clube: liberar fica recusado até a outra conta sair (um CPF por conta). */
  cpfAindaEmOutraConta: boolean;
};
