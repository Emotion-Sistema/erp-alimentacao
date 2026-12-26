/**
 * Ajuste automático dos cartões da TV (pedido do responsável, 26/12/2026: "sempre faça todos os prontos e os em preparo
 * ficarem expostos [...] ajustáveis de forma automática de acordo com a quantidade de pedido, mas tendo sempre um tamanho
 * ideal máximo e mínimo"). Hipóteses H98 e H99 da decisão 0066.
 *
 * Cada coluna se ajusta pela própria quantidade, em níveis (do mais completo ao mais enxuto). Em cada nível o cartão tem um
 * tamanho ideal (o máximo: nunca cresce além dele) e uma escala mínima (abaixo dela não dá para ler a uns 5 metros: o
 * número da senha nunca fica com menos de 60 px na TV de 1920 x 1080). Para cada nível, procura quantas colunas e linhas
 * deixam o maior cartão possível no espaço da coluna, todos do mesmo tamanho. Usa o primeiro nível que cabe.
 * Se nem o nível mais enxuto couber no mínimo (caso extremo), as senhas que sobram vão para páginas que se alternam.
 *
 * Função pura (sem tela): os testes de unidade conferem a conta; os de tela conferem que nada corta nem rola.
 */

/** O menor número da senha, em px, na TV de 1920 x 1080 (H99: dá para ler a uns 5 metros). */
export const MENOR_NUMERO_PX = 60;

export type Molde<N extends string> = {
  nivel: N;
  /** Tamanho ideal do cartão (o máximo), em px da TV de 1920 x 1080. */
  largura: number;
  altura: number;
  /** Espaço entre os cartões. */
  vao: number;
  /** Tamanho do número da senha no ideal: a escala mínima sai dele (número nunca menor que MENOR_NUMERO_PX). */
  numero: number;
  /** Outros limites de leitura do nível (ex.: a etiqueta longa precisa de uns 22 px). */
  minimoExtra?: number;
};

/** Coluna "Pronto": completo grande (até 4), completo em linha, e enxuto (só número e "M12"/"Caixa"). */
export type NivelDoPronto = "grande" | "linha" | "compacto";
/** Coluna "Preparando": número e nome, ou só o número. */
export type NivelDoPreparo = "normal" | "compacto";

export const MOLDES_DO_PRONTO: readonly Molde<NivelDoPronto>[] = [
  // Número 160, nome 54 e a etiqueta longa (30, pode quebrar em duas linhas): a etiqueta precisa de 22 px.
  { nivel: "grande", largura: 496, altura: 340, vao: 20, numero: 160, minimoExtra: 22 / 30 },
  // Número 92 e nome 42 na mesma linha; a etiqueta longa (26) embaixo, numa linha: 22 px no mínimo.
  { nivel: "linha", largura: 496, altura: 152, vao: 18, numero: 92, minimoExtra: 22 / 26 },
  // Só o número (104) e a etiqueta curta (36): "M12", "Bancada" ou "Caixa", com o ícone de mesa ou de caixa (e o do app).
  { nivel: "compacto", largura: 252, altura: 160, vao: 12, numero: 104 },
];

export const MOLDES_DO_PREPARO: readonly Molde<NivelDoPreparo>[] = [
  // Número 84 e o primeiro nome (30).
  { nivel: "normal", largura: 196, altura: 150, vao: 16, numero: 84 },
  // Só o número (96). Os algarismos da senha são largos (3 deles ocupam quase 2 vezes a altura da letra).
  { nivel: "compacto", largura: 200, altura: 124, vao: 10, numero: 96 },
];

export type Ajuste<N extends string> = {
  nivel: N;
  /** Escala do cartão em relação ao ideal (1 = tamanho máximo). As letras acompanham. */
  escala: number;
  colunas: number;
  /** Tamanho do cartão em px da TV (arredondado para baixo: nunca passa do espaço). */
  largura: number;
  altura: number;
  vao: number;
  /** Quantas senhas por página (todas, quando não há páginas). */
  porPagina: number;
  /** 1 quando todas cabem; mais de 1 só no caso extremo (H98). */
  paginas: number;
};

/** A menor escala em que o nível ainda dá para ler. */
export function escalaMinima<N extends string>(m: Molde<N>): number {
  return Math.max(MENOR_NUMERO_PX / m.numero, m.minimoExtra ?? 0);
}

/** O maior cartão (até o ideal) para `n` senhas no espaço, e com quantas colunas. Empate: mais colunas. */
function melhor<N extends string>(m: Molde<N>, n: number, largura: number, altura: number): { escala: number; colunas: number } {
  let escolha = { escala: 0, colunas: 1 };
  for (let c = 1; c <= Math.max(1, n); c++) {
    const linhas = Math.ceil(Math.max(1, n) / c);
    const porLargura = (largura - (c - 1) * m.vao) / c / m.largura;
    const porAltura = (altura - (linhas - 1) * m.vao) / linhas / m.altura;
    const escala = Math.min(1, porLargura, porAltura);
    if (escala >= escolha.escala - 1e-9) escolha = { escala, colunas: c };
  }
  return escolha;
}

function montar<N extends string>(m: Molde<N>, escala: number, colunas: number, porPagina: number, paginas: number): Ajuste<N> {
  return {
    nivel: m.nivel,
    escala,
    colunas,
    largura: Math.floor(m.largura * escala),
    altura: Math.floor(m.altura * escala),
    vao: m.vao,
    porPagina,
    paginas,
  };
}

/**
 * O ajuste de uma coluna com `n` senhas num espaço de `largura` x `altura` (px da TV). Nunca devolve cartão maior que o
 * ideal nem menor que o mínimo de leitura; quando nem o mínimo cabe, divide em páginas.
 */
export function ajustarColuna<N extends string>(n: number, largura: number, altura: number, moldes: readonly Molde<N>[]): Ajuste<N> {
  for (const m of moldes) {
    const { escala, colunas } = melhor(m, n, largura, altura);
    if (escala >= escalaMinima(m)) return montar(m, escala, colunas, Math.max(n, 1), 1);
  }
  // Caso extremo (H98): o nível mais enxuto, no tamanho mínimo, em páginas.
  const m = moldes[moldes.length - 1]!;
  const minimo = escalaMinima(m);
  const cabemColunas = Math.max(1, Math.floor((largura + m.vao) / (Math.ceil(m.largura * minimo) + m.vao)));
  const cabemLinhas = Math.max(1, Math.floor((altura + m.vao) / (Math.ceil(m.altura * minimo) + m.vao)));
  const porPagina = cabemColunas * cabemLinhas;
  const { escala, colunas } = melhor(m, porPagina, largura, altura);
  return montar(m, Math.max(escala, minimo), colunas, porPagina, Math.ceil(n / porPagina));
}
