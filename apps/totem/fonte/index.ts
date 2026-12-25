/**
 * Qual fonte de dados o totem usa. Hoje: a FICTÍCIA (exemplo, nada real). Os PRs T1a, T2a e T2b trocam aqui pela fonte
 * real (servidor), sem mudar as telas. Veja o README do app.
 */
import { criarFonteFicticia, opcoesDoEndereco } from "./ficticia";
import type { FonteDoTotem } from "./tipos";

export type * from "./tipos";

export function escolherFonte(busca: string): FonteDoTotem {
  return criarFonteFicticia(opcoesDoEndereco(busca));
}
