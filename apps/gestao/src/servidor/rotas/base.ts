/**
 * O que todas as rotas usam: o banco (que os testes trocam), quem pede, a proteção (origem, fusível e resposta de erro), as
 * leituras do endereço e os tetos usados por mais de um assunto. Nada daqui é rota: `rotas.ts` só repassa `usarBanco`,
 * `usarBancoDoEnvio` e `Parametros`.
 */
import { banco, bancoDoEnvio, type Banco } from "@erp/banco";
import {
  ACOES,
  atorDaSessao,
  FOTO_BYTES_MAXIMO,
  ErroDeRegra,
  NOME_DO_CARGO,
  pode,
  LIMITE_DE_BYTES,
  LIMITE_DE_CORRECOES,
  type Ator,
} from "@erp/dominio";
import { conferirOrigem, ipDaRequisicao, respostaDeErro, tokenDaEstacao, tokenDaRequisicao, tokenDoAparelho } from "../http";
import { fusivelGeral } from "../limites";

export type Parametros = Record<string, string>;
type Manipulador = (req: Request) => Promise<Response>;
type ManipuladorComParametros = (req: Request, p: Parametros) => Promise<Response>;

/** Permite trocar o banco nos testes (a fila do envio vai junto: o mesmo banco, até `usarBancoDoEnvio`). */
export let obterBanco: () => Banco = banco;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  obterBancoDoEnvio = fn;
}
/**
 * A fila própria do envio (plano G3, PR 2; decisão 0027): poucas conexões, só para a transação do envio da comanda, que
 * trava o estoque. Na disputa pelo mesmo item, quem espera a trava ocupa só esta fila; as outras rotas seguem na geral.
 */
export let obterBancoDoEnvio: () => Banco = bancoDoEnvio;
export function usarBancoDoEnvio(fn: () => Banco) {
  obterBancoDoEnvio = fn;
}

export const ator = (req: Request) => atorDaSessao(obterBanco(), tokenDaRequisicao(req), ipDaRequisicao(req));

export async function protegido(req: Request, fn: () => Promise<Response>): Promise<Response> {
  try {
    if (req.method !== "GET") conferirOrigem(req);
    // Fusível largo por endereço em todas as rotas (Portão 3, A1), antes de qualquer trabalho.
    // Quem entrou conta pela sessão, estação ou aparelho; só quem não entrou conta pelo endereço (revisão do PR 467, ALTO).
    await fusivelGeral(obterBanco(), ipDaRequisicao(req), { sessao: tokenDaRequisicao(req), estacao: tokenDaEstacao(req), aparelho: tokenDoAparelho(req) });
    return await fn();
  } catch (e) {
    return respostaDeErro(e);
  }
}

export const seguro =
  (fn: Manipulador) =>
  (req: Request): Promise<Response> =>
    protegido(req, () => fn(req));

/** Rotas com parâmetro no caminho (ex.: /api/usuarios/[id]/...). */
export const seguroComId =
  (fn: ManipuladorComParametros) =>
  (req: Request, p: Parametros): Promise<Response> =>
    protegido(req, () => fn(req, p));

export function idDe(p: Parametros): number {
  const n = Number(p.id);
  if (!Number.isSafeInteger(n) || n <= 0) throw new ErroDeRegra("dados_invalidos", "Identificador inválido.");
  return n;
}

/** Id que vem no endereço (?id=). Ausente ou torto vira -1, que o domínio recusa depois de conferir quem pede. */
export function idDaUrl(req: Request, nome: string): number {
  const v = new URL(req.url).searchParams.get(nome) ?? "";
  return /^[0-9]{1,10}$/.test(v) ? Number(v) : -1;
}

/** Consulta que também grava (ou conta num limite): só vale vinda do próprio aplicativo, nunca aberta por outro site. */
export function recusarOutroSite(req: Request): void {
  if (req.headers.get("sec-fetch-site") === "cross-site") throw new ErroDeRegra("sem_permissao", "Origem não permitida.");
}

/** Uma foto guardada pelo sistema: só imagem, sem o navegador adivinhar o tipo nem executar nada. */
export function respostaDeFoto(conteudo: Uint8Array, tipo: string, guardar: { "cache-control": string; etag?: string }): Response {
  return new Response(new Uint8Array(conteudo), {
    status: 200,
    headers: {
      "content-type": tipo,
      "content-length": String(conteudo.length),
      ...guardar,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "inline",
    },
  });
}
/** Foto que nunca muda (trocar cria outra): fica guardada no aparelho da pessoa, nunca em cache compartilhado. */
export const fotoQueNaoMuda = (marca: string) => ({ "cache-control": "private, max-age=31536000, immutable", etag: `"${marca}"` });

/** O que a tela precisa saber de quem entrou (nunca hash nem segredo). */
export function resumo(a: Ator) {
  return {
    id: a.usuarioId,
    nome: a.nome,
    login: a.login,
    // Matrícula (decisão 0063): identifica, não autoriza.
    matricula: a.matricula ?? null,
    cargos: a.cargos.map((c) => ({ codigo: c, nome: NOME_DO_CARGO[c as keyof typeof NOME_DO_CARGO] ?? c })),
    cargoAtivo: a.cargoAtivo,
    segundoFator: a.segundoFator,
    segundoFatorConfigurado: a.segundoFatorConfigurado,
    // Só para montar o menu. O servidor confere de novo em cada ação.
    acoes: a.segundoFator === "pendente" ? [] : ACOES.filter((x) => pode(a.cargoAtivo, x)),
  };
}

// Foto do produto (decisão 0022). Confere a permissão ANTES de ler o arquivo.
export const LIMITE_DA_FOTO = Math.ceil(FOTO_BYTES_MAXIMO / 3) * 4 + 16 * 1024;

// ---------- importar planilha (E07 parte 3, decisão 0020) ----------

/**
 * O arquivo vai em base64 dentro do JSON: 2 MB viram cerca de 2,7 MB, mais folga para o resto e para
 * as correções do painel (até 2.000, cada uma com até 500 letras: cerca de 520 bytes no JSON).
 */
const TAMANHO_DO_ARQUIVO_NO_PEDIDO = Math.ceil(LIMITE_DE_BYTES / 3) * 4;
export const LIMITE_DO_PEDIDO = TAMANHO_DO_ARQUIVO_NO_PEDIDO + 64 * 1024 + LIMITE_DE_CORRECOES * 520;
const MENSAGEM_DO_LIMITE = `Arquivo grande demais: o máximo é ${LIMITE_DE_BYTES / 1024 / 1024} MB. Divida a planilha em partes.`;
const MENSAGEM_DAS_CORRECOES = `Correções demais de uma vez (máximo ${LIMITE_DE_CORRECOES.toLocaleString("pt-BR")}). Grave uma parte e importe o resto depois.`;
/** Passou do limite: foi o arquivo (o "conteudo" passa do tamanho dele) ou as correções? */
export function mensagemDoPedidoGrande(lido: Uint8Array): string {
  const texto = new TextDecoder().decode(lido);
  const inicio = texto.search(/"conteudo"\s*:\s*"/);
  if (inicio < 0) return MENSAGEM_DAS_CORRECOES;
  const comeco = texto.indexOf('"', texto.indexOf(":", inicio) + 1) + 1;
  const fim = texto.indexOf('"', comeco);
  return (fim < 0 ? texto.length : fim) - comeco > TAMANHO_DO_ARQUIVO_NO_PEDIDO ? MENSAGEM_DO_LIMITE : MENSAGEM_DAS_CORRECOES;
}
