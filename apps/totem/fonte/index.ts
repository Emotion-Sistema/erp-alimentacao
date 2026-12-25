/**
 * Qual fonte de dados o totem usa. Hoje: a FICTÍCIA (exemplo, nada real). Os PRs T1a, T2a e T2b trocam aqui pela fonte
 * real (servidor), sem mudar as telas. Veja o README do app.
 */
import { criarFonteFicticia, opcoesDoEndereco } from "./ficticia";
import type { FonteDoPainel } from "./painel";
import { criarFontePainelFicticia, opcoesDoPainelPeloEndereco } from "./painel-ficticio";
import type { FonteDoTotem } from "./tipos";

export type * from "./tipos";

export function escolherFonte(busca: string): FonteDoTotem {
  return criarFonteFicticia(opcoesDoEndereco(busca));
}

/** Senha pronta (T4): painel de retirada e "Acompanhe pelo celular". Hoje: a FICTÍCIA; a real vem depois da T2a e da T2b. */
export function escolherFonteDoPainel(busca: string): FonteDoPainel {
  return criarFontePainelFicticia(opcoesDoPainelPeloEndereco(busca));
}
