/**
 * A fonte REAL da TV de retirada (ideia 28, "senha para todos", PR 5a; decisão 0077). A TV pareada (cookie `__Host-erp_tv`,
 * que a página não lê) pergunta `GET /api/painel/fila` a cada `PAINEL_PERGUNTA_A_CADA_SEGUNDOS` (5 s) e traduz a resposta para
 * o formato das telas do painel (`fonte/painel.ts`). A unidade vem da TV pareada (o servidor ignora o que o endereço disser).
 *
 * - A hora que vale é a do servidor (`lidoEm`): o relógio da TV pode estar errado. Os 5 minutos no Pronto o servidor já conta.
 * - Nada de nome: a fila (`painel_fila`) não o devolve (o nome por escolha entra depois). A mesa (PR 6, D5): o pedido de mesa
 *   pronto vem à parte, só com o número da mesa e a hora do pronto ("Mesa 12" no Pronto; nunca no Preparando).
 * - TV não pareada, revogada ou de outra unidade (401 ou 403): `TvDesligadaDoSistema`. A tela mostra "TV desligada do
 *   sistema", sem dado interno, e o caminho para parear de novo. O sistema respondeu com outro erro (429, 409, 5xx):
 *   `RespostaComErro`, com o código. Sem rede ou sem resposta: falha comum (a tela mostra "sem conexão" e continua perguntando).
 * - Só a TV usa: o "Acompanhe pelo celular" é o link da loja (decisão 0076), não esta fonte.
 */
import type { ErroNaResposta, FilaDoPainelNaResposta, PainelPareadoNaResposta } from "../servidor/formato";
import { RespostaComErro, TvDesligadaDoSistema, type AcompanhamentoDaSenha, type FilaDoPainel, type FonteDoPainel, type MesaProntaNoPainel, type SenhaNoPainel } from "./painel";

/**
 * De quanto em quanto tempo a TV pergunta: o `PAINEL_PERGUNTA_A_CADA_SEGUNDOS` do domínio (5 s), com o qual o limite da rota foi
 * dimensionado (30 por minuto por TV). A fonte não importa o domínio (só tela); um teste confere que os dois batem.
 */
export const PAINEL_PERGUNTA_A_CADA_MS = 5_000;

/** Quanto a TV espera a resposta da fila antes de desistir (e mostrar "sem conexão"). */
const ESPERA_DA_FILA_MS = 10_000;

type SenhaNaResposta = FilaDoPainelNaResposta["preparando"][number];

const ORIGENS = new Set(["totem", "app", "balcao"]);
/**
 * A senha como o banco a dá: só números, de 3 (o "047") a 5 (o teto do dia, 99.999; pedido_senha). Fora disso, o cartão não
 * aparece (revisão do PR 647, L1).
 */
const FORMATO_DA_SENHA = /^\d{3,5}$/;

/** Uma senha da resposta no formato das telas. O que vier fora do formato é deixado de fora (não derruba a TV). */
function senhaNaTela(s: SenhaNaResposta): SenhaNoPainel | null {
  if (!s || typeof s.senha !== "string" || !FORMATO_DA_SENHA.test(s.senha) || (s.modo !== "aqui" && s.modo !== "levar") || !ORIGENS.has(s.origem)) return null;
  const prontoEm = typeof s.prontoEm === "string" && !Number.isNaN(Date.parse(s.prontoEm)) ? s.prontoEm : null;
  return { senha: s.senha, primeiroNome: null, prontoEm, modo: s.modo, mesa: null, origem: s.origem };
}

type MesaNaResposta = NonNullable<FilaDoPainelNaResposta["mesas"]>[number];

/** Uma mesa pronta da resposta: o número de 1 a 999 e a hora do pronto. Fora do formato, fica de fora (não derruba a TV). */
function mesaNaTela(m: MesaNaResposta): MesaProntaNoPainel | null {
  if (!m || !Number.isInteger(m.mesa) || m.mesa < 1 || m.mesa > 999 || typeof m.prontoEm !== "string" || Number.isNaN(Date.parse(m.prontoEm))) return null;
  return { mesa: m.mesa, prontoEm: m.prontoEm };
}

/** A resposta da fila no formato das telas. Sem a hora do servidor, a resposta não serve (falha comum). */
export function filaNaTela(r: FilaDoPainelNaResposta): FilaDoPainel {
  if (!r || typeof r.lidoEm !== "string" || Number.isNaN(Date.parse(r.lidoEm)) || !Array.isArray(r.preparando) || !Array.isArray(r.prontos))
    throw new Error("Resposta da fila fora do formato.");
  // A senha é a chave do cartão na tela: repetida (na mesma coluna ou nas duas), fica só a primeira vez (o Preparando vem antes).
  const vistas = new Set<string>();
  const lista = (l: SenhaNaResposta[]) =>
    l.map(senhaNaTela).filter((s): s is SenhaNoPainel => s !== null && !vistas.has(s.senha) && vistas.add(s.senha) !== undefined);
  // As mesas (PR 6): o número é a chave do cartão; repetido, fica só a primeira vez (a mais recente). Sem a lista: nenhuma.
  const mesasVistas = new Set<number>();
  const mesas = (Array.isArray(r.mesas) ? r.mesas : [])
    .map(mesaNaTela)
    .filter((m): m is MesaProntaNoPainel => m !== null && !mesasVistas.has(m.mesa) && mesasVistas.add(m.mesa) !== undefined);
  return { preparando: lista(r.preparando), prontos: lista(r.prontos), mesas, lidoEm: r.lidoEm };
}

export function criarFontePainelDoServidor(buscar: typeof fetch = (...a) => fetch(...a)): FonteDoPainel {
  return {
    ficticia: false,
    lerACadaMs: PAINEL_PERGUNTA_A_CADA_MS,
    // A unidade é a da TV pareada: o número que a tela passa não vai ao servidor.
    async filaDoPainel(): Promise<FilaDoPainel> {
      const parar = new AbortController();
      const t = setTimeout(() => parar.abort(), ESPERA_DA_FILA_MS);
      try {
        const r = await buscar("/api/painel/fila", { credentials: "same-origin", cache: "no-store", signal: parar.signal });
        if (r.status === 401 || r.status === 403) throw new TvDesligadaDoSistema();
        if (!r.ok) throw new RespostaComErro(r.status);
        return filaNaTela((await r.json()) as FilaDoPainelNaResposta);
      } finally {
        clearTimeout(t);
      }
    },
    async acompanharPedido(): Promise<AcompanhamentoDaSenha> {
      throw new Error("O acompanhamento pelo celular é o link da loja (decisão 0076), não a TV.");
    },
  };
}

/** Pareia esta TV com o código que a gestão gerou (Configurações, Totens e TVs). O token fica só no cookie da TV. */
export async function parearATv(codigo: string, buscar: typeof fetch = (...a) => fetch(...a)): Promise<{ nome: string }> {
  let r: Response;
  try {
    r = await buscar("/api/painel/parear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codigo }), credentials: "same-origin" });
  } catch {
    throw new Error("Sem conexão agora. Confira a internet da TV e tente de novo.");
  }
  const dados = (await r.json().catch(() => null)) as Partial<PainelPareadoNaResposta & ErroNaResposta> | null;
  if (!r.ok || !dados || typeof dados.nome !== "string") throw new Error(dados?.mensagem ?? "Não deu para parear agora. Tente de novo.");
  return { nome: dados.nome };
}
