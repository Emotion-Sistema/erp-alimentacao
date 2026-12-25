/**
 * Qual fonte de dados o totem usa. Padrão: a FICTÍCIA (exemplo, nada real), em desenvolvimento e nos testes de tela. Com
 * `NEXT_PUBLIC_TOTEM_FONTE=servidor` na montagem, a REAL (fonte/servidor.ts: as rotas /api/totem, que começam por
 * exigirTotem e usam o papel erp_totem). As telas não mudam. Veja o README do app.
 */
import { criarFonteFicticia, opcoesDoEndereco } from "./ficticia";
import { criarFonteDoServidor } from "./servidor";
import type { FonteDoTotem } from "./tipos";

export type * from "./tipos";

export function escolherFonte(busca: string): FonteDoTotem {
  if (process.env.NEXT_PUBLIC_TOTEM_FONTE === "servidor") return criarFonteDoServidor();
  return criarFonteFicticia(opcoesDoEndereco(busca));
}
