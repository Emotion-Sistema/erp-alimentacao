/**
 * Importar o extrato do banco (E30 PR 13; decisão 0079, adendo do PR 13): os limites e os tipos que a tela (PR 15) também usa.
 * Nada aqui conhece o banco nem lê arquivo.
 */

/** O arquivo do extrato (OFX ou CSV) como veio: até 5 MB (D92). */
export const EXTRATO_BYTES_MAXIMO = 5 * 1024 * 1024;
/** Lançamentos por arquivo (D92): um mês de uma conta movimentada fica bem abaixo. */
export const EXTRATO_LINHAS_MAXIMO = 20_000;
export const EXTRATO_DESCRICAO_MAXIMA = 300;
export const EXTRATO_IDENTIFICADOR_MAXIMO = 255;
/** Linhas devolvidas por consulta (a tela pede um período menor quando passa disso). */
export const EXTRATO_LINHAS_POR_CONSULTA = 500;
/** Importações listadas (as mais recentes). */
export const EXTRATO_IMPORTACOES_POR_LISTA = 100;
/** Divergências guardadas e devolvidas por importação (o total fica no contador). */
export const EXTRATO_DIVERGENCIAS_MAXIMO = 50;

export const SEPARADORES_DO_CSV = [";", ",", "\t", "|"] as const;
export const CODIFICACOES_DO_CSV = ["utf-8", "windows-1252"] as const;
export const FORMATOS_DE_DATA_DO_CSV = ["dd/mm/aaaa", "aaaa-mm-dd", "dd-mm-aaaa"] as const;
export const DECIMAIS_DO_CSV = [",", "."] as const;

/**
 * O "modelo de colunas" de um CSV de banco: onde está cada coisa. Nenhum modelo de banco vem no sistema (pergunta R2 do plano:
 * só depois de ver um exemplo de verdade); o financeiro cadastra.
 */
export type ModeloDeColunas = {
  separador: (typeof SEPARADORES_DO_CSV)[number];
  codificacao: (typeof CODIFICACOES_DO_CSV)[number];
  /** Linhas antes do cabeçalho (nome do banco, agência, período), puladas sem ler. */
  linhasAntes: number;
  formatoData: (typeof FORMATOS_DE_DATA_DO_CSV)[number];
  decimal: (typeof DECIMAIS_DO_CSV)[number];
  colunaData: string;
  colunaDescricao: string;
  /** O valor numa coluna só (negativo = saída) OU em duas (entrada e saída). */
  colunaValor: string | null;
  colunaEntrada: string | null;
  colunaSaida: string | null;
  colunaIdentificador: string | null;
};

export type ModeloDeExtrato = ModeloDeColunas & { id: number; nome: string; por: string; em: string };

/** Uma linha lida do arquivo, antes de gravar. */
export type LinhaLidaDoExtrato = {
  /** O número da linha no arquivo (para a pessoa achar). */
  linha: number;
  dia: string;
  /** Negativo = saiu da conta. */
  valorCentavos: number;
  descricao: string;
  identificador: string | null;
  /** A ordem entre as linhas iguais (dia, valor, descrição) daquele dia no arquivo; só sem identificador (D90). */
  ordem: number | null;
  tipoNoBanco: string | null;
};

export type ExtratoLido = {
  formato: "ofx" | "csv";
  contaNoBanco: string | null;
  saldo: { centavos: number; dia: string } | null;
  /** Os lançamentos (sem os repetidos dentro do próprio arquivo e sem os ignorados). */
  linhas: LinhaLidaDoExtrato[];
  /** Lançamentos no arquivo, contando os ignorados e os repetidos dentro dele. */
  noArquivo: number;
  /** Valor zero, ou linha do CSV sem data (saldo do dia, rodapé). */
  ignoradas: number;
  /** O mesmo identificador duas vezes no arquivo, com o mesmo dia e valor (conta como já importada). */
  repetidasNoArquivo: number;
};

export type DivergenciaDoExtrato = {
  linha: number;
  identificador: string;
  dia: string;
  valorCentavos: number;
  diaGravado: string;
  valorGravadoCentavos: number;
};

export type ImportacaoDoExtrato = {
  id: number;
  contaId: number;
  conta: string;
  formato: "ofx" | "csv";
  modelo: string | null;
  nome: string | null;
  bytes: number;
  contaNoBanco: string | null;
  inicio: string;
  fim: string;
  saldoCentavos: number | null;
  saldoDia: string | null;
  linhasNoArquivo: number;
  novas: number;
  jaImportadas: number;
  ignoradas: number;
  divergentes: number;
  divergencias: DivergenciaDoExtrato[];
  por: string;
  em: string;
  /** O estorno (a importação desfeita), quando houver: as linhas dela não valem mais. */
  estorno: { motivo: string; por: string; em: string } | null;
};

export type LinhaDoExtrato = {
  id: number;
  importacaoId: number;
  linhaNoArquivo: number;
  dia: string;
  valorCentavos: number;
  descricao: string;
  identificador: string | null;
  tipoNoBanco: string | null;
};
