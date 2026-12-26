/**
 * Totens de autoatendimento, o aparelho (decisão 0066, PR T1a). Comum à gestão (Configurações, Totens), ao app do totem
 * (PR T3a) e às telas. Sem banco. A regra no banco (migração 0118) usa os mesmos números e o mesmo formato do código.
 */

/**
 * O código de pareamento: 10 caracteres sem os que se confundem (sem 0 e O, sem 1, I e L), como o código da loja online
 * (decisão 0061): 31^10, cerca de 8 × 10^14 combinações. Vale 10 minutos e serve uma vez só; um código novo encerra o
 * anterior. Hipótese H37 da 0066.
 */
export const ALFABETO_DO_CODIGO_DO_TOTEM = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CARACTERES_DO_CODIGO_DO_TOTEM = 10;
export const CODIGO_DO_TOTEM_VALE_MINUTOS = 10;
/**
 * Limites do pareamento (H37 da 0066; revisão do PR 430, M2), todos no banco (totem_pareamento_tentar, migração 0118):
 * - por IP: 10 tentativas a cada 10 minutos. Antes de parear não existe aparelho para contar (a 0066 pede limite por
 *   aparelho, não por IP, para o que vem depois do pareamento); sem IP, a tentativa é recusada;
 * - aviso: 20 tentativas erradas em 15 minutos, somando todas, avisam quem gerencia os totens (um aviso por unidade a cada
 *   hora). NÃO bloqueiam: bloquear todos deixaria qualquer pessoa com dois IPs travar o pareamento para sempre, e adivinhar
 *   o código já é inviável (31^10 combinações, 10 minutos);
 * - teto: 500 tentativas em 15 minutos, somando todas, só contra encher a tabela.
 */
export const LIMITE_DO_PAREAMENTO = { porIp: 10, janelaIpMinutos: 10, avisoErros: 20, janelaMinutos: 15, avisoACadaMinutos: 60, teto: 500 } as const;
/** Quantos códigos a mesma pessoa gera por hora (contra clique repetido sem fim). */
export const CODIGOS_DO_TOTEM_POR_HORA = 20;

/**
 * O cookie do aparelho no app do totem (PR T3a), no molde da estação: `__Host-` (só HTTPS, sem domínio, caminho "/"),
 * HttpOnly e SameSite=Strict. Guarda o token; o banco guarda só o resumo.
 */
export const COOKIE_DO_TOTEM = "__Host-erp_totem";

const FORMATO = /^[2-9A-HJKMNP-Z]{10}$/;

/** O que foi digitado no totem, sem espaços nem hífens e em maiúsculas; nulo se não tem o formato do código. */
export function normalizarCodigoDoTotem(digitado: string): string | null {
  const c = digitado.replace(/[\s-]/g, "").toUpperCase();
  return FORMATO.test(c) ? c : null;
}

/** Para ler e digitar: dois grupos de 5, "ABCDE-FGHJK". */
export function codigoDoTotemNaTela(codigo: string): string {
  return `${codigo.slice(0, 5)}-${codigo.slice(5)}`;
}

export const FORMATO_DO_CODIGO_DO_TOTEM = "O código tem 10 letras e números (não tem 0, O, 1, I nem L). Confira na tela da gestão e digite de novo.";
/** A MESMA mensagem para errado, vencido, já usado, trocado e totem revogado: o totem não descobre qual foi. */
export const CODIGO_DO_TOTEM_NAO_SERVIU = "Esse código não serviu. Peça a quem gerou para conferir ou gerar outro código na gestão.";
export const PAREAMENTO_BLOQUEADO = "Muitas tentativas deste lugar. Espere 10 minutos e peça um código novo na gestão.";
/** Sem o IP de quem pede, o limite por IP não vale: recusado (H37). */
export const ORIGEM_DESCONHECIDA = "Não foi possível identificar a origem deste aparelho. Confira a internet e tente de novo.";
export const TOTEM_NAO_PAREADO = "Este aparelho não está pareado como totem.";

/**
 * A situação do totem na lista da gestão (sempre com a palavra, decisão 0042):
 * - aguardando: cadastrado, com um código valendo, esperando ser digitado no aparelho;
 * - sem_codigo: cadastrado, sem código valendo (venceu ou nunca foi pareado): "Gerar outro código";
 * - pareado: o aparelho está ligado e vale até ser revogado;
 * - revogado: desligado de vez (nada se apaga; outro aparelho é outro cadastro).
 */
export type SituacaoDoTotem = "aguardando" | "sem_codigo" | "pareado" | "revogado";

export const NOME_DA_SITUACAO_DO_TOTEM: Readonly<Record<SituacaoDoTotem, string>> = {
  aguardando: "Esperando o código",
  sem_codigo: "Sem código",
  pareado: "Pareado",
  revogado: "Revogado",
};

export type TotemDaLista = {
  id: number;
  nome: string;
  situacao: SituacaoDoTotem;
  criadoEm: string;
  criadoPor: string;
  pareadoEm: string | null;
  pareadoPor: string | null;
  revogadoEm: string | null;
  revogadoPor: string | null;
  /** Com um código valendo: até quando (o código não aparece de novo; só ao gerar). */
  codigoAte: string | null;
  /** Só do totem pareado (não revogado); nulo nos outros (PR T1b). */
  sinal: SinalDoTotem | null;
  /** A última batida (nula: nunca bateu) e há quantos minutos inteiros, pelo relógio do banco. */
  ultimaConexaoEm: string | null;
  ultimaConexaoHaMinutos: number | null;
};

export type CodigoDoTotemGerado = { totemId: number; codigo: string; expiraEm: string; agora: string; valeMinutos: number };

/** O que o app do totem recebe ao parear e ao conferir o aparelho. Nunca o resumo do token. */
export type TotemDoAparelho = { id: number; nome: string; unidadeId: number };

// ---------------------------------------------------------------- batimento e "sem sinal" (PR T1b, migração 0121)

/**
 * O batimento do totem (H50 da 0066): o app do totem manda "estou vivo" a cada 30 segundos (só com a fonte de verdade); o
 * banco grava no máximo uma batida a cada 20 segundos por totem (a mais cedo não grava nada). Sem batida há 3 minutos, com a
 * loja aberta há pelo menos 3 minutos (H52), o worker abre um episódio "sem sinal" e manda UM alerta (H51); a batida de volta
 * encerra o episódio e manda o aviso "voltou". A regra está no banco (totem_batimento e totem_sinal_vigiar, migração 0121), com
 * os mesmos números.
 */
export const BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS = 30;
export const BATIMENTO_DO_TOTEM_MINIMO_SEGUNDOS = 20;
export const TOTEM_SEM_SINAL_MINUTOS = 3;

/**
 * H53 (H29 da 0066): papel, impressora e maquininha. O batimento já aceita este estado, OPCIONAL, mas ele é IGNORADO (não se
 * grava nem avisa) até existir o aparelho escolhido e testado na loja (RC-04). Nenhuma compatibilidade com equipamento é
 * presumida: os nomes só dizem o que a H29 pede para avisar.
 */
export type EstadoDoAparelhoDoTotem = {
  papel?: "ok" | "acabando" | "acabou";
  impressora?: "ok" | "parada";
  maquininha?: "ok" | "desligada";
};

/** O que o app do totem recebe da batida. */
export type BatimentoDoTotem = {
  /** Falso quando a batida veio cedo demais (menos de 20 s depois da última gravada): nada foi gravado. */
  gravado: boolean;
  ultimaEm: string;
  /** Daqui a quanto o app manda a próxima. */
  proximaEmSegundos: number;
};

/**
 * O sinal do totem pareado na lista da gestão (sempre com a palavra, decisão 0042), pela regra dos 3 minutos, a qualquer hora
 * (é um fato; o alerta é que só sai com a loja aberta):
 * - conectado: bateu nos últimos 3 minutos;
 * - sem_sinal: sem batida há 3 minutos ou mais (o totem que nunca bateu conta do pareamento);
 * - esperando: pareado há menos de 3 minutos e ainda sem a primeira batida.
 */
export type SinalDoTotem = "conectado" | "sem_sinal" | "esperando";

export const NOME_DO_SINAL_DO_TOTEM: Readonly<Record<SinalDoTotem, string>> = {
  conectado: "Com sinal",
  sem_sinal: "Sem sinal",
  esperando: "Esperando a primeira conexão",
};

/** "Última conexão: há X min" (minutos inteiros desde a última batida; nulo: nunca bateu). */
export function textoDaUltimaConexao(minutos: number | null): string {
  if (minutos === null) return "Ainda não se conectou.";
  if (minutos < 1) return "Última conexão: há menos de 1 min.";
  if (minutos < 60) return `Última conexão: há ${minutos} min.`;
  const horas = Math.floor(minutos / 60);
  if (horas < 48) return `Última conexão: há ${horas} h.`;
  return `Última conexão: há ${Math.floor(horas / 24)} dias.`;
}
