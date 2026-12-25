/**
 * API pública da comanda pela mesa (E13 parte 3; RC-20; decisão 0034). Sem login: o código do QR no
 * endereço e o segredo do celular num cookie HttpOnly. Toda regra fica no domínio (mesa-qr.ts); aqui só
 * HTTP: limite de requisições (por celular, por mesa e por IP), origem do POST, corpo pequeno, cookie
 * e erros sem detalhe interno.
 *
 * O Clube E-MOTION na mesa (decisão 0072, parte 5e): o cookie da conta do cliente (o mesmo da loja online, `erp_cliente`)
 * também vai para o domínio: com a conta logada, o celular fica ligado ao Clube (desconto, pontos, troca e alergias).
 */
import { type Banco } from "@erp/banco";
import { bancoDaLoja } from "./banco";
import {
  chamarPelaMesa,
  ligarClubePelaMesa,
  paraOutraPessoaPelaMesa,
  presenteDoClubePelaMesa,
  trocarPontosPelaMesa,
  chaveDoLimite,
  encerrarPelaMesa,
  entrarNaMesa,
  lancarPelaMesa,
  limitarRequisicoes,
  mudarPelaMesa,
  tirarPelaMesa,
  verMesaPublica,
} from "@erp/dominio";
import { lerCookieDoCliente } from "./conta";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro } from "./http";

const PREFIXO = process.env.NODE_ENV === "production" ? "__Host-" : "";
export const COOKIE_MESA = `${PREFIXO}erp_mesa`;
/** O celular sai sozinho depois de 12 h (a comanda fechada já derruba antes). */
const DURACAO_S = 12 * 60 * 60;
const CORPO_MAXIMO = 8 * 1024;

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = bancoDaLoja;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
}

function lerCookie(req: Request): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [nome, ...valor] = parte.trim().split("=");
    if (nome === COOKIE_MESA) return valor.join("=") || null;
  }
  return null;
}

const corpo = (req: Request) => corpoJson(req, CORPO_MAXIMO);
const ip = ipDe;

type Acao = (db: Banco, codigo: string, segredo: string | null, req: Request) => Promise<Response>;

/**
 * Embrulha cada rota: confere a origem do POST e o limite (por IP: uma rede de Wi-Fi tem várias
 * pessoas; por mesa; por celular) antes de qualquer regra.
 */
function rota(acao: Acao, limites: { ip: number; mesa: number; celular: number }) {
  return async (req: Request, { params }: { params: Promise<{ codigo: string }> }): Promise<Response> => {
    try {
      if (req.method !== "GET") conferirOrigem(req);
      const { codigo } = await params;
      const segredo = lerCookie(req);
      const db = obterBanco();
      const quem = ip(req);
      await limitarRequisicoes(db, [
        ...(quem ? [{ chave: chaveDoLimite("ip", quem), maximo: limites.ip }] : []),
        { chave: chaveDoLimite("mesa", codigo), maximo: limites.mesa },
        ...(segredo ? [{ chave: chaveDoLimite("cel", segredo), maximo: limites.celular }] : []),
      ]);
      return await acao(db, codigo, segredo, req);
    } catch (e) {
      return respostaDeErro(e);
    }
  };
}

// Leitura a cada 2 s por celular = 30/min; mesa cheia (30 celulares) = 900/min: o dobro de folga.
const LER = { ip: 1800, mesa: 1800, celular: 90 };
const MEXER = { ip: 300, mesa: 300, celular: 60 };

export const verMesa = rota(async (db, codigo, segredo, req) => json(await verMesaPublica(db, codigo, segredo, lerCookieDoCliente(req))), LER);

export const entrar = rota(
  async (db, codigo, segredo, req) => {
    const r = await entrarNaMesa(db, codigo, await corpo(req), segredo, lerCookieDoCliente(req));
    const seguro = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return json({ numero: r.numero, ...(r.clube ? { clube: r.clube } : {}) }, 200, { "set-cookie": `${COOKIE_MESA}=${r.segredo}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DURACAO_S}${seguro}` });
  },
  // Entrar cria uma linha no banco: bem menos vezes.
  { ip: 5, mesa: 30, celular: 10 },
);

export const lancar = rota(async (db, codigo, segredo, req) => json(await lancarPelaMesa(db, codigo, segredo, await corpo(req))), MEXER);
export const mudar = rota(async (db, codigo, segredo, req) => json(await mudarPelaMesa(db, codigo, segredo, await corpo(req))), MEXER);
export const tirar = rota(async (db, codigo, segredo, req) => json(await tirarPelaMesa(db, codigo, segredo, await corpo(req))), MEXER);
export const encerrei = rota(async (db, codigo, segredo) => json(await encerrarPelaMesa(db, codigo, segredo)), MEXER);
export const chamar = rota(async (db, codigo, segredo, req) => json(await chamarPelaMesa(db, codigo, segredo, await corpo(req))), { ip: 20, mesa: 20, celular: 10 });

/** O Clube E-MOTION na mesa (parte 5e da 0072): ligar o celular à conta logada, trocar pontos por prêmio, "para outra pessoa". */
type AcaoDoClube = (db: Banco, codigo: string, segredo: string | null, req: Request) => Promise<unknown>;
const ACOES_DO_CLUBE: Record<"ligar" | "trocar" | "para-outra" | "presente", AcaoDoClube> = {
  ligar: (db, codigo, segredo, req) => ligarClubePelaMesa(db, codigo, segredo, lerCookieDoCliente(req)),
  trocar: async (db, codigo, segredo, req) => trocarPontosPelaMesa(db, codigo, segredo, lerCookieDoCliente(req), await corpo(req)),
  "para-outra": async (db, codigo, segredo, req) => paraOutraPessoaPelaMesa(db, codigo, segredo, lerCookieDoCliente(req), await corpo(req)),
  // H198: o presente de desconto em produto pelo celular da mesa (escolher ou "Não usar").
  presente: async (db, codigo, segredo, req) => presenteDoClubePelaMesa(db, codigo, segredo, lerCookieDoCliente(req), await corpo(req)),
};

const agirNoClube = (acao: keyof typeof ACOES_DO_CLUBE) => rota(async (db, codigo, segredo, req) => json(await ACOES_DO_CLUBE[acao](db, codigo, segredo, req)), MEXER);
export const clubeLigar = agirNoClube("ligar");
export const clubeTrocar = agirNoClube("trocar");
export const clubeParaOutra = agirNoClube("para-outra");
export const clubePresente = agirNoClube("presente");
