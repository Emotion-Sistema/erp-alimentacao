/**
 * Limites de requisições da gestão por endereço (Portão 3, revisão de segurança B, A1; decisão 0014, "Limites da gestão
 * na internet"). Contados no banco (`limite_publico`, por minuto, a mesma tabela da loja e do aviso do Pix), ANTES de
 * qualquer trabalho caro (o argon2 da senha) e antes de gravar qualquer recusa na auditoria.
 *
 * O endereço só é confiável atrás do nosso proxy (CONFIAR_PROXY=1, que sobrescreve o X-Forwarded-For). Sem ele
 * (desenvolvimento, testes sem proxy), não há endereço e estes limites não contam: valem os limites por pessoa do domínio.
 * Na homologação e na produção o compose liga CONFIAR_PROXY=1.
 *
 * A recusa por limite vai para a auditoria uma vez por endereço (ou aparelho) a cada 10 minutos.
 */
import { auditarUmaVezNaJanela, ErroDeRegra, limitarRequisicoes, resumoDoAparelho, resumoDoEndereco } from "@erp/dominio";
import type { Banco } from "@erp/banco";

export const LIMITES_PADRAO_DA_GESTAO = {
  /**
   * Fusível largo de todas as rotas, por endereço e por minuto. Todos os aparelhos da loja saem pelo MESMO endereço (a
   * internet da loja): as telas que mais consultam pedem a cada 2 segundos (30 por minuto por tela), e uma loja cheia fica
   * bem abaixo de 600 por minuto. 3.000 por minuto (50 por segundo) só segura a enxurrada.
   */
  geralPorEndereco: 3000,
  /** Entrar (login), de fora dos aparelhos conhecidos: por endereço e no total de todos os endereços (contado por último). */
  entrarPorEndereco: 30,
  entrarTotalDeFora: 600,
  /** Entrar de um aparelho conhecido (o cookie assinado): por aparelho, sem o limite do endereço (a loja inteira divide um). */
  entrarPorAparelho: 30,
  /** Código do segundo fator: por endereço (o domínio ainda conta por pessoa: 5 em 15 minutos e o teto do dia). */
  segundoFatorPorEndereco: 20,
  /** Estação da cozinha (entrar, ativar, sair): por estação (o cookie) e, sem o cookie, por endereço. */
  estacaoPorAparelho: 60,
  estacaoSemAparelhoPorEndereco: 20,
} as const;

type Limites = { -readonly [K in keyof typeof LIMITES_PADRAO_DA_GESTAO]: number };
let LIMITES_DA_GESTAO: Limites = { ...LIMITES_PADRAO_DA_GESTAO };
/** Só para os testes: troca alguns limites (sem argumento, volta aos de sempre). */
export function usarLimitesDaGestao(trocar: Partial<Limites> = {}): void {
  LIMITES_DA_GESTAO = { ...LIMITES_PADRAO_DA_GESTAO, ...trocar };
}

const MENSAGEM = "Muitos pedidos seguidos deste endereço. Espere um minuto e tente de novo.";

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

/** O fusível de todas as rotas da gestão (no `protegido`). */
export async function fusivelGeral(db: Banco, ip: string | null): Promise<void> {
  if (ip === null) return;
  const e = resumoDoEndereco(ip);
  await limitar(db, [{ chave: `g:geral:${e}`, maximo: LIMITES_DA_GESTAO.geralPorEndereco }], { acao: "gestao.limite", quem: e, ip });
}

/**
 * A porta de entrada (login), antes de ler o corpo e de conferir a senha. Aparelho conhecido: conta por aparelho (um
 * estranho na internet, ou na mesma rede da loja, não gasta o limite dele). De fora: por endereço e um teto geral.
 */
export async function limitarEntrada(db: Banco, ip: string | null, aparelhoConhecido: string | null): Promise<void> {
  if (ip === null) return;
  if (aparelhoConhecido) {
    const a = resumoDoAparelho(aparelhoConhecido);
    await limitar(db, [{ chave: `g:entrar-ap:${a}`, maximo: LIMITES_DA_GESTAO.entrarPorAparelho }], { acao: "sessao.entrar", quem: `a:${a}`, ip });
    return;
  }
  const e = resumoDoEndereco(ip);
  await limitar(
    db,
    [
      { chave: `g:entrar-ip:${e}`, maximo: LIMITES_DA_GESTAO.entrarPorEndereco },
      { chave: "g:entrar-fora", maximo: LIMITES_DA_GESTAO.entrarTotalDeFora },
    ],
    { acao: "sessao.entrar", quem: `e:${e}`, ip },
  );
}

/** O código do segundo fator, por endereço. */
export async function limitarSegundoFator(db: Banco, ip: string | null): Promise<void> {
  if (ip === null) return;
  const e = resumoDoEndereco(ip);
  await limitar(db, [{ chave: `g:2f-ip:${e}`, maximo: LIMITES_DA_GESTAO.segundoFatorPorEndereco }], { acao: "segundo_fator.confirmar", quem: e, ip });
}

/**
 * Entrar, ativar e sair na estação da cozinha: por estação (o cookie que veio; o domínio confere se vale) e, sem o cookie,
 * por endereço (um estranho sem estação não gasta o limite da cozinha).
 */
export async function limitarEstacao(db: Banco, ip: string | null, tokenDaEstacao: string | null): Promise<void> {
  if (ip === null) return;
  if (tokenDaEstacao) {
    const a = resumoDoAparelho(`estacao:${tokenDaEstacao.slice(0, 200)}`);
    await limitar(db, [{ chave: `g:estacao:${a}`, maximo: LIMITES_DA_GESTAO.estacaoPorAparelho }], { acao: "estacao.acesso", quem: `a:${a}`, ip });
    return;
  }
  const e = resumoDoEndereco(ip);
  await limitar(db, [{ chave: `g:estacao-ip:${e}`, maximo: LIMITES_DA_GESTAO.estacaoSemAparelhoPorEndereco }], { acao: "estacao.acesso", quem: `e:${e}`, ip });
}
