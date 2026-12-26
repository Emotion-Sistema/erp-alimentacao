/**
 * Limites de requisições da gestão (Portão 3, revisão de segurança B, A1; revisão do PR 467; decisão 0014, "Limites da
 * gestão na internet"). Contados no banco (`limite_publico`, por minuto, a mesma tabela da loja e do aviso do Pix), ANTES de
 * qualquer trabalho caro (o argon2 da senha) e antes de gravar qualquer recusa na auditoria.
 *
 * **Quem entrou conta por quem é, nunca pelo endereço** (revisão do PR 467, ALTO): toda a loja sai pelo MESMO endereço, e
 * há wi-fi aberto para os clientes. Uma sessão válida conta pela sessão; uma estação válida, pela estação; um aparelho
 * conhecido, pelo aparelho (com um teto do endereço para quem tem o cookie). Só quem não entrou conta pelo endereço.
 *
 * O endereço só é confiável atrás do nosso proxy (CONFIAR_PROXY=1, que sobrescreve o X-Forwarded-For). Sem ele
 * (desenvolvimento, testes sem proxy), os limites por endereço não contam: valem os limites por pessoa do domínio. Em
 * produção, isso é um erro de configuração: o log registra uma vez e os sócios e o programador recebem um aviso.
 *
 * A recusa por limite vai para a auditoria uma vez por quem (endereço, sessão, estação ou aparelho) a cada 10 minutos.
 */
import { auditarUmaVezNaJanela, avisarGestaoSemEndereco, ErroDeRegra, limitarRequisicoes, quemPedeNaGestao, resumoDoEndereco } from "@erp/dominio";
import type { Banco } from "@erp/banco";

export const LIMITES_PADRAO_DA_GESTAO = {
  /**
   * Fusível de todas as rotas, por minuto. Uma tela que consulta a cada 2 segundos faz 30 por minuto; 1.200 por sessão ou
   * estação cobre um aparelho com várias telas abertas e ainda segura um script descontrolado.
   */
  geralPorSessao: 1200,
  geralPorEstacao: 1200,
  geralPorAparelho: 600,
  /** Teto do endereço para os pedidos com cookie de aparelho conhecido (a loja inteira divide um endereço). */
  geralAparelhoPorEndereco: 3000,
  /**
   * Teto alto do endereço para quem entrou (várias sessões ou estações somariam os tetos de cada uma; revisão do PR 467,
   * 2ª rodada, BAIXO). Bem acima do que uma loja cheia faz: só segura muitas sessões num endereço só.
   */
  geralQuemEntrouPorEndereco: 6000,
  /** Quem não entrou (nem sessão, nem estação, nem aparelho conhecido), por endereço. */
  geralSemEntrarPorEndereco: 600,
  /** Entrar (login) sem aparelho conhecido, por endereço. Sem teto geral (revisão do PR 467, MÉDIO 3). */
  entrarPorEndereco: 30,
  /** Entrar de um aparelho conhecido: por aparelho, e um teto do endereço para quem tem o cookie. */
  entrarPorAparelho: 30,
  entrarAparelhoPorEndereco: 120,
  /** Código do segundo fator: por PESSOA, depois da senha certa (sem sessão, por endereço). */
  segundoFatorPorPessoa: 20,
  segundoFatorSemSessaoPorEndereco: 20,
  /** Estação da cozinha (entrar, ativar, sair): por estação válida; cookie inválido ou sem cookie, por endereço. */
  estacaoPorEstacao: 60,
  estacaoSemEstacaoPorEndereco: 20,
  /** Leitura do QR de liberação do aparelho (decisão 0075), por endereço; os erros têm o teto próprio no domínio. */
  qrDoAparelhoPorEndereco: 20,
} as const;

type Limites = { -readonly [K in keyof typeof LIMITES_PADRAO_DA_GESTAO]: number };
let LIMITES_DA_GESTAO: Limites = { ...LIMITES_PADRAO_DA_GESTAO };
/** Só para os testes: troca alguns limites (sem argumento, volta aos de sempre). */
export function usarLimitesDaGestao(trocar: Partial<Limites> = {}): void {
  LIMITES_DA_GESTAO = { ...LIMITES_PADRAO_DA_GESTAO, ...trocar };
}

const MENSAGEM = "Muitos pedidos seguidos. Espere um minuto e tente de novo.";

/**
 * Conta nas chaves dadas (na ordem; a mais geral por último: quem passou do próprio limite não gasta o dos outros) e
 * recusa com 429. A primeira recusa de cada `quem` na janela fica na auditoria (`acao`, com o endereço).
 */
async function limitar(db: Banco, chaves: { chave: string; maximo: number }[], recusa: { acao: string; quem: string; ip: string | null }): Promise<void> {
  try {
    await limitarRequisicoes(db, chaves);
  } catch (e) {
    if (!(e instanceof ErroDeRegra) || e.codigo !== "bloqueado") throw e;
    await auditarUmaVezNaJanela(db, `limite-gestao:${recusa.acao}:${recusa.quem}`, {
      usuarioId: null,
      acao: recusa.acao,
      resultado: "recusado",
      detalhes: { motivo: "limite_de_requisicoes" },
      ip: recusa.ip,
    });
    throw new ErroDeRegra("bloqueado", MENSAGEM);
  }
}

let semEnderecoAvisado = false;
/** Só para os testes: esquece que já avisou. */
export function esquecerAvisoSemEndereco(): void {
  semEnderecoAvisado = false;
}
/**
 * Em produção, sem o endereço de quem pede, os limites por endereço não contam (revisão do PR 467, MÉDIO 4): erro no log
 * (uma vez por processo) e aviso aos sócios e ao programador (uma vez por dia e unidade). `producao` vem do NODE_ENV.
 */
export async function conferirEnderecoConfiavel(db: Banco, ip: string | null, producao = process.env.NODE_ENV === "production"): Promise<void> {
  if (ip !== null || !producao || semEnderecoAvisado) return;
  semEnderecoAvisado = true;
  console.error(
    JSON.stringify({
      nivel: "erro",
      mensagem: "gestão em produção sem o endereço de quem pede (confira CONFIAR_PROXY=1 atrás do Caddy): os limites por endereço estão desligados",
    }),
  );
  await avisarGestaoSemEndereco(db).catch((e: unknown) => console.error(JSON.stringify({ nivel: "erro", mensagem: "aviso sem endereço falhou", erro: (e as Error)?.message })));
}

export type Tokens = { sessao: string | null; estacao: string | null; aparelho: string | null };

/** O fusível de todas as rotas da gestão (no `protegido`). */
export async function fusivelGeral(db: Banco, ip: string | null, tokens: Tokens): Promise<void> {
  await conferirEnderecoConfiavel(db, ip);
  const quem = await quemPedeNaGestao(db, tokens);
  const e = ip === null ? null : resumoDoEndereco(ip);
  const doEnderecoDeQuemEntrou = e ? [{ chave: `g:geral-qe:${e}`, maximo: LIMITES_DA_GESTAO.geralQuemEntrouPorEndereco }] : [];
  if (quem?.tipo === "sessao")
    return limitar(db, [{ chave: `g:geral-s:${quem.chave}`, maximo: LIMITES_DA_GESTAO.geralPorSessao }, ...doEnderecoDeQuemEntrou], { acao: "gestao.limite", quem: `s:${quem.chave}`, ip });
  if (quem?.tipo === "estacao")
    return limitar(db, [{ chave: `g:geral-e:${quem.chave}`, maximo: LIMITES_DA_GESTAO.geralPorEstacao }, ...doEnderecoDeQuemEntrou], { acao: "gestao.limite", quem: `t:${quem.chave}`, ip });
  if (quem?.tipo === "aparelho")
    return limitar(
      db,
      [{ chave: `g:geral-a:${quem.chave}`, maximo: LIMITES_DA_GESTAO.geralPorAparelho }, ...(e ? [{ chave: `g:geral-ai:${e}`, maximo: LIMITES_DA_GESTAO.geralAparelhoPorEndereco }] : [])],
      { acao: "gestao.limite", quem: `a:${quem.chave}`, ip },
    );
  if (e === null) return;
  await limitar(db, [{ chave: `g:geral:${e}`, maximo: LIMITES_DA_GESTAO.geralSemEntrarPorEndereco }], { acao: "gestao.limite", quem: e, ip });
}

/**
 * A porta de entrada (login), antes de ler o corpo e de conferir a senha. Aparelho conhecido (cookie assinado e não
 * revogado): por aparelho, com um teto do endereço para quem tem o cookie (um estranho na rede da loja não gasta o limite
 * dos aparelhos). Sem ele: por endereço. Sem teto geral de todos os endereços (revisão do PR 467, MÉDIO 3).
 */
export async function limitarEntrada(db: Banco, ip: string | null, aparelho: string | null): Promise<void> {
  if (ip === null) return;
  const e = resumoDoEndereco(ip);
  const quem = aparelho ? await quemPedeNaGestao(db, { sessao: null, estacao: null, aparelho }) : null;
  if (quem) {
    await limitar(
      db,
      [
        { chave: `g:entrar-ap:${quem.chave}`, maximo: LIMITES_DA_GESTAO.entrarPorAparelho },
        { chave: `g:entrar-ap-ip:${e}`, maximo: LIMITES_DA_GESTAO.entrarAparelhoPorEndereco },
      ],
      { acao: "sessao.entrar", quem: `a:${quem.chave}`, ip },
    );
    return;
  }
  await limitar(db, [{ chave: `g:entrar-ip:${e}`, maximo: LIMITES_DA_GESTAO.entrarPorEndereco }], { acao: "sessao.entrar", quem: `e:${e}`, ip });
}

/** O código do segundo fator: por PESSOA (a sessão já passou da senha certa); sem sessão, por endereço. */
export async function limitarSegundoFator(db: Banco, ip: string | null, usuarioId: number | null): Promise<void> {
  // Como os outros limites da rota: sem o endereço confiável (sem o nosso proxy), vale só o controle por pessoa do domínio
  // (5 erros em 15 minutos e o teto do dia; H-P3-8).
  if (ip === null) return;
  if (usuarioId !== null) {
    await limitar(db, [{ chave: `g:2f-pessoa:${usuarioId}`, maximo: LIMITES_DA_GESTAO.segundoFatorPorPessoa }], { acao: "segundo_fator.confirmar", quem: `u:${usuarioId}`, ip });
    return;
  }
  const e = resumoDoEndereco(ip);
  await limitar(db, [{ chave: `g:2f-ip:${e}`, maximo: LIMITES_DA_GESTAO.segundoFatorSemSessaoPorEndereco }], { acao: "segundo_fator.confirmar", quem: e, ip });
}

/**
 * Entrar, ativar e sair na estação da cozinha: por estação VÁLIDA; cookie inválido (um token sorteado) ou sem cookie, por
 * endereço (revisão do PR 467: sortear tokens não abre baldes novos).
 */
export async function limitarEstacao(db: Banco, ip: string | null, tokenDaEstacao: string | null): Promise<void> {
  const quem = tokenDaEstacao ? await quemPedeNaGestao(db, { sessao: null, estacao: tokenDaEstacao, aparelho: null }) : null;
  if (quem) {
    await limitar(db, [{ chave: `g:estacao:${quem.chave}`, maximo: LIMITES_DA_GESTAO.estacaoPorEstacao }], { acao: "estacao.acesso", quem: `t:${quem.chave}`, ip });
    return;
  }
  if (ip === null) return;
  const e = resumoDoEndereco(ip);
  await limitar(db, [{ chave: `g:estacao-ip:${e}`, maximo: LIMITES_DA_GESTAO.estacaoSemEstacaoPorEndereco }], { acao: "estacao.acesso", quem: `e:${e}`, ip });
}

/**
 * A leitura do QR de liberação do aparelho (decisão 0075): pública (o aparelho ainda não entrou), por endereço, antes de ler
 * o corpo. Os erros (código errado, vencido, usado) têm o teto próprio, por aparelho da loja ou endereço, no domínio.
 */
export async function limitarLeituraDoQr(db: Banco, ip: string | null): Promise<void> {
  if (ip === null) return;
  const e = resumoDoEndereco(ip);
  await limitar(db, [{ chave: `g:aparelho-qr-ip:${e}`, maximo: LIMITES_DA_GESTAO.qrDoAparelhoPorEndereco }], { acao: "aparelhos.liberar", quem: `e:${e}`, ip });
}
