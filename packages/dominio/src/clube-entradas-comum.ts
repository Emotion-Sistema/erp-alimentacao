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

/**
 * Alterações do Clube para conferir (decisão 0072, responsável, 24/12/2026; migração 0098): o membro trocou o endereço do
 * Clube ou o telefone da conta, e a troca bateu 2 entre 3 (nascimento, endereço e telefone) com outra conta do Clube. A
 * troca já valeu; o gerente marca "Está certo" ou "Tirar do Clube" (o mesmo caminho do "Sair do Clube").
 */
export const O_QUE_MUDOU = ["endereco", "telefone"] as const;
export type OQueMudou = (typeof O_QUE_MUDOU)[number];
export const NOME_DO_QUE_MUDOU: Readonly<Record<OQueMudou, string>> = { endereco: "Mudou o endereço", telefone: "Mudou o telefone" };

export const SITUACOES_DA_ALTERACAO = ["para_conferir", "certo", "tirada", "saiu", "conta_apagada"] as const;
export type SituacaoDaAlteracao = (typeof SITUACOES_DA_ALTERACAO)[number];
export const NOME_DA_SITUACAO_DA_ALTERACAO: Readonly<Record<SituacaoDaAlteracao, string>> = {
  para_conferir: "Para conferir",
  certo: "Está certo",
  tirada: "Tirada do Clube",
  saiu: "Saiu do Clube antes",
  conta_apagada: "Conta apagada",
};

export type AlteracaoParaConferir = {
  id: number;
  em: string;
  mudou: OQueMudou;
  situacao: SituacaoDaAlteracao;
  /** O membro que trocou o dado. */
  quem: ContaNaConferencia;
  /** Ainda está no Clube (senão, só "Está certo" fecha a alteração). */
  noClube: boolean;
  /** As outras contas do Clube com que bateu, e o quê (só o nome do critério). */
  batidas: (ContaNaConferencia & { criterios: CriterioDaEntrada[]; aindaNoClube: boolean })[];
  decisao: null | { em: string; por: string | null; motivo: string | null };
};
