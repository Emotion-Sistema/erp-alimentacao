/**
 * A TV de retirada (decisão 0077; ideia 28, "senha para todos", PR 4: a porta da TV). Comum à gestão, ao app do totem (onde
 * a TV roda, em `/painel`) e às telas. Sem banco. A regra no banco (migração 0157) usa os mesmos números do totem (0118).
 *
 * O código de pareamento é o do totem: 10 caracteres sem 0, O, 1, I nem L, vale 10 minutos, serve uma vez só (as funções
 * `normalizarCodigoDoTotem` e `codigoDoTotemNaTela` servem aos dois aparelhos).
 */

/**
 * O cookie da TV no app do totem: `__Host-` (só HTTPS, sem domínio, caminho "/"), HttpOnly e SameSite=Strict. É OUTRO cookie,
 * não o do totem: o token da TV não abre nenhuma porta do totem, e o do totem não abre a fila da TV.
 */
export const COOKIE_DA_TV = "__Host-erp_tv";

export const TV_NAO_PAREADA = "Esta TV não está pareada. Peça um código de pareamento a quem cuida das TVs na gestão.";
/** Quantos códigos de TV a mesma pessoa gera por hora (contra clique repetido sem fim), como o totem. */
export const CODIGOS_DA_TV_POR_HORA = 20;

/**
 * De quanto em quanto tempo a TV pergunta a fila (a tela, no PR 5a). O limite da rota (apps/totem/servidor/rotas.ts,
 * LIMITES.painelFila) dá folga para recarregar a página e para a rede que atrasa e depois manda tudo junto.
 */
export const PAINEL_PERGUNTA_A_CADA_SEGUNDOS = 5;
/** Quanto tempo uma senha fica no "Pronto" (decisão do responsável de 25/12/2026; o mesmo `MINUTOS_NO_PRONTO` do painel). */
export const MINUTOS_DA_SENHA_NO_PRONTO = 5;

/** A situação da TV na lista da gestão (as mesmas palavras do totem). */
export type SituacaoDaTv = "aguardando" | "sem_codigo" | "pareada" | "revogada";

export const NOME_DA_SITUACAO_DA_TV: Readonly<Record<SituacaoDaTv, string>> = {
  aguardando: "Esperando o código",
  sem_codigo: "Sem código",
  pareada: "Pareada",
  revogada: "Revogada",
};

export type TvDaLista = {
  id: number;
  nome: string;
  situacao: SituacaoDaTv;
  criadoEm: string;
  criadoPor: string;
  pareadoEm: string | null;
  pareadoPor: string | null;
  revogadoEm: string | null;
  revogadoPor: string | null;
  /** Com um código valendo: até quando (o código não aparece de novo; só ao gerar). */
  codigoAte: string | null;
};

/** O código gerado, mostrado UMA vez a quem gerou. */
export type CodigoDaTvGerado = { tvId: number; codigo: string; expiraEm: string; agora: string; valeMinutos: number };

/** A TV do cookie, já conferida. */
export type TvDoAparelho = { id: number; nome: string; unidadeId: number };

/** De onde veio o pedido da senha (o símbolo na TV): o totem, o app (loja online) ou o balcão (atendimento ou caixa). */
export type OrigemDaSenhaNaTv = "totem" | "app" | "balcao";

/**
 * Uma senha na TV: SÓ isto. Nada de nome, itens, valores, telefone, mesa nem número de pedido (decisão 0077). O número da
 * senha é a própria chave do cartão na tela (não se repete no dia da unidade).
 */
export type SenhaNaTv = {
  /** A senha do dia, pronta para mostrar (ex.: "047"). */
  senha: string;
  /** Quando ficou pronta (ISO, relógio do servidor). Nulo enquanto prepara. */
  prontoEm: string | null;
  /** "aqui" (comer aqui: o atendente leva) ou "levar" (retire no caixa). Não é dado pessoal. */
  modo: "aqui" | "levar";
  origem: OrigemDaSenhaNaTv;
};

/**
 * Uma mesa pronta na TV (plano da senha, PR 6; S2 e D5; decisão 0077, H10 a H14): o pedido de MESA (a comanda, sem senha) que
 * ficou pronto. SÓ o número da mesa como a casa o mostra (o gravado ou o do mapa) e a hora do pronto: nada de nome, itens,
 * valores, código interno da mesa nem número de pedido. Só no Pronto (nunca no Preparando).
 */
export type MesaNaTv = {
  /** O número da mesa ("Mesa 12"): de 1 a 999. */
  mesa: number;
  /** Quando ficou pronta (ISO, relógio do servidor). */
  prontoEm: string;
};

/** A fila da TV. A fonte já tirou o que passou dos 5 minutos no Pronto e o que foi entregue ou encerrado. */
export type FilaDaTv = {
  /** Na ordem em que entraram (a mais antiga primeiro). */
  preparando: SenhaNaTv[];
  /** A que ficou pronta por último vem primeiro. */
  prontos: SenhaNaTv[];
  /** As mesas prontas (D5: só no Pronto), a que ficou pronta por último primeiro; uma vez cada número. */
  mesas: MesaNaTv[];
  /** A hora do servidor (ISO), para comparar com `prontoEm` sem confiar no relógio da TV. */
  lidoEm: string;
};
