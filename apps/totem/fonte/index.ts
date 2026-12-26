/**
 * Qual fonte de dados o totem usa. Padrão: a FICTÍCIA (exemplo, nada real), em desenvolvimento e nos testes de tela. Com
 * `NEXT_PUBLIC_TOTEM_FONTE=servidor` na montagem, a REAL (fonte/servidor.ts: as rotas /api/totem, que começam por
 * exigirTotem e usam o papel erp_totem). As telas não mudam. Veja o README do app. Na montagem de exemplo, `?fonte=servidor`
 * no endereço abre as telas com a real (os testes de tela imitam as respostas); quem não é totem pareado vê "fora do ar".
 */
import { criarFonteFicticia, opcoesDoEndereco } from "./ficticia";
import { fonteDaMontagem } from "./montagem";
import type { FonteDoPainel } from "./painel";
import { criarFontePainelFicticia, opcoesDoPainelPeloEndereco } from "./painel-ficticio";
import { criarFonteDoServidor } from "./servidor";
import type { RetomaCobranca } from "./retomada";
import type { FonteDoTotem } from "./tipos";

export type * from "./tipos";

/** A fonte que as telas usam. Retomar a cobrança depois de recarregar é só da real (a de exemplo vive na página). */
export type FonteDaTela = FonteDoTotem & Partial<RetomaCobranca>;

export function escolherFonte(busca: string): FonteDaTela {
  if (fonteDaMontagem() === "servidor" || new URLSearchParams(busca).get("fonte") === "servidor") return criarFonteDoServidor();
  return criarFonteFicticia(opcoesDoEndereco(busca));
}

/**
 * Senha pronta (T4): painel de retirada e "Acompanhe pelo celular". Hoje: SEMPRE a FICTÍCIA, em qualquer montagem (não lê
 * NEXT_PUBLIC_TOTEM_FONTE): a real vem no PR da TV ligada ao sistema. Por isso a homologação mostra a TV de exemplo (H202).
 */
export function escolherFonteDoPainel(busca: string): FonteDoPainel {
  return criarFontePainelFicticia(opcoesDoPainelPeloEndereco(busca));
}
