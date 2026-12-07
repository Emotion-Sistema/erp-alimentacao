/**
 * Busca geral da gestão (decisão 0042, layout novo, parte 3; Ctrl+K no computador, lupa no celular): o que
 * o servidor devolve, os limites e o catálogo das ações. Sem banco: serve à tela e ao servidor.
 */
import type { IconeDoMenu } from "./aplicativos";
import { pode, type Acao } from "./permissoes";

/** Termo: de 1 a 60 letras. Com 1 letra só, a busca olha as telas e as ações (não o banco). */
export const TERMO_MAXIMO = 60;
export const TERMO_MINIMO_NO_BANCO = 2;
/** Resultados por grupo e no total. */
export const POR_GRUPO = 5;
export const MAXIMO_DE_RESULTADOS = 25;
/** Buscas por minuto de cada pessoa (a tela espera a pessoa parar de digitar antes de buscar). */
export const BUSCAS_POR_MINUTO = 60;

export const GRUPOS_DA_BUSCA = ["telas", "produtos", "fichas", "pedidos", "pessoas", "acoes"] as const;
export type GrupoDaBusca = (typeof GRUPOS_DA_BUSCA)[number];

export const NOME_DO_GRUPO_DA_BUSCA: Readonly<Record<GrupoDaBusca, string>> = {
  telas: "Telas",
  produtos: "Produtos",
  fichas: "Fichas técnicas",
  pedidos: "Pedidos",
  pessoas: "Pessoas",
  acoes: "Ações",
};

/** Um resultado: o que aparece e para onde leva. Nunca valor em dinheiro, custo nem dado de acesso. */
export type ResultadoDaBusca = {
  chave: string;
  titulo: string;
  detalhe: string | null;
  caminho: string;
  icone: IconeDoMenu;
};

export type RespostaDaBusca = {
  termo: string;
  grupos: { codigo: GrupoDaBusca; nome: string; itens: ResultadoDaBusca[] }[];
};

/**
 * Ações que a busca oferece: só as que já existem numa tela (o botão está lá) e que o cargo pode fazer.
 * `exige`: a ação da página de destino mais a da própria ação (todas). `palavras`: outros jeitos de pedir.
 */
export type AcaoDaBusca = { texto: string; caminho: string; exige: readonly Acao[]; palavras: string; icone: IconeDoMenu };

export const ACOES_DA_BUSCA: readonly AcaoDaBusca[] = [
  { texto: "Novo produto", caminho: "/cadastros/produtos", exige: ["cadastros.ver", "cadastros.gerenciar"], palavras: "cadastrar criar produto cardapio", icone: "adicional" },
  { texto: "Criar ficha técnica", caminho: "/cadastros/fichas", exige: ["cadastros.ver", "cadastros.gerenciar"], palavras: "nova ficha receita", icone: "receita" },
  { texto: "Abrir o caixa", caminho: "/caixa", exige: ["caixa.operar"], palavras: "abrir caixa turno", icone: "dinheiro" },
  { texto: "Novo pedido", caminho: "/atendimento/novo-pedido", exige: ["pedidos.lancar"], palavras: "lancar pedido comanda mesa", icone: "recibo" },
  { texto: "Mandar comunicado", caminho: "/comunicados", exige: ["comunicados.enviar"], palavras: "recado aviso equipe", icone: "megafone" },
  { texto: "Novo funcionário", caminho: "/funcionarios", exige: ["usuarios.ver", "usuarios.gerenciar"], palavras: "cadastrar pessoa funcionario", icone: "pessoas" },
  { texto: "Pausar a venda", caminho: "/configuracoes?secao=loja&tela=horarios", exige: ["cadastros.ver", "horarios.gerenciar"], palavras: "pausa parar venda horario", icone: "calendario" },
  { texto: "Contagem surpresa do caixa", caminho: "/fechamentos-do-caixa", exige: ["caixa.fechamentos_ver", "caixa.conferir"], palavras: "contar caixa surpresa", icone: "dinheiro" },
];

/** As ações da busca que o cargo pode fazer. */
export function acoesDaBuscaDoCargo(cargoAtivo: string | null | undefined): AcaoDaBusca[] {
  return ACOES_DA_BUSCA.filter((a) => a.exige.every((x) => pode(cargoAtivo, x)));
}

/** Texto sem acento, minúsculo e com espaços simples (para comparar). */
export function normalizarBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();
}

/** Todas as palavras do termo aparecem no texto (sem acento, em qualquer ordem). */
export function combinaComBusca(texto: string, termo: string): boolean {
  const alvo = normalizarBusca(texto);
  return normalizarBusca(termo)
    .split(" ")
    .filter(Boolean)
    .every((p) => alvo.includes(p));
}

/**
 * Número de pedido ou de mesa no termo: "1245", "pedido 1245", "comanda 1245", "#1245" (pedido) e
 * "mesa 4", "m4" (mesa). Só número: pode ser pedido ou mesa.
 */
export function numerosDaBusca(termo: string): { pedido: number | null; mesa: number | null } {
  const t = normalizarBusca(termo);
  const mesa = /^(?:mesa|m)\s*(\d{1,3})$/.exec(t);
  if (mesa) return { pedido: null, mesa: Number(mesa[1]) };
  const pedido = /^(?:pedido|comanda|#)\s*(\d{1,9})$/.exec(t);
  if (pedido) return { pedido: Number(pedido[1]), mesa: null };
  const so = /^\d{1,9}$/.exec(t);
  if (so) {
    const n = Number(t);
    return { pedido: n > 0 ? n : null, mesa: n >= 1 && n <= 999 ? n : null };
  }
  return { pedido: null, mesa: null };
}
