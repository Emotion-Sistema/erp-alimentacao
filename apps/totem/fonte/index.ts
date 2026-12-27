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
import { criarFontePainelDoServidor } from "./painel-servidor";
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
 * A TV de retirada (painel). Pela mesma escolha de montagem do totem (`fonteDaMontagem`, montagem.ts; L5 da 0077, H202): com `NEXT_PUBLIC_TOTEM_FONTE=servidor` (ou `?fonte=servidor`
 * na montagem de exemplo, para os testes de tela), a REAL (`painel-servidor.ts`: a fila da TV pareada, PR 5a do plano da senha,
 * decisão 0077); senão, a FICTÍCIA.
 */
export function escolherFonteDoPainel(busca: string): FonteDoPainel {
  if (fonteDaMontagem() === "servidor" || new URLSearchParams(busca).get("fonte") === "servidor") return criarFontePainelDoServidor();
  return criarFontePainelFicticia(opcoesDoPainelPeloEndereco(busca));
}

/**
 * "Acompanhe pelo celular" deste app (T4): sempre a FICTÍCIA. O acompanhamento de verdade é o link da loja
 * (`/acompanhe/<segredo>`, decisão 0076); o QR do totem passa a apontar para ele no PR 8.
 */
export function escolherFonteDoAcompanhe(busca: string): FonteDoPainel {
  return criarFontePainelFicticia(opcoesDoPainelPeloEndereco(busca));
}
