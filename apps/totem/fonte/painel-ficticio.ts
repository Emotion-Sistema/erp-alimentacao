/**
 * Fonte FICTÍCIA da senha pronta (T4): imita o servidor só para ver e testar o painel de retirada (TV) e a página
 * "Acompanhe pelo celular". Não fala com banco nem com API nenhuma; não grava nada. Senhas e nomes são de EXEMPLO.
 *
 * O painel segue um roteiro fixo contado a partir do momento em que a tela abre (os testes controlam o relógio):
 *  - 10 s: a 047 (Ana) fica pronta;   25 s: a 050 (Davi) entra na cozinha;   40 s: a 046 é retirada;
 *  - 50 s: a 048 fica pronta;   100 s: a 045 (Carla) sai do "Pronto" porque passaram `MINUTOS_NO_PRONTO`;
 *  - 30 s: a 051 (Elisa) e a 052 entram na cozinha (pedidos do balcão);
 *  - 120 s: a 049 (Bruno), a 051 e a 052 ficam prontas JUNTAS (a TV toca um som só);   200 s: a 050 fica pronta.
 * Os dois modos (H3) se misturam: 045 (mesa 7), 047 (mesa 3) e 049 (mesa 10) são "Comer aqui" (o atendente leva até a
 * mesa, H90); 046, 048 e 050 são "Levar" (retire no caixa). A 048 e a 050 vieram do app (loja online, retirada): a TV
 * mostra o símbolo do app (H96). A 051 (Comer aqui, sem mesa) e a 052 (Levar) foram feitas com a equipe (atendente ou
 * caixa): a TV mostra o símbolo do balcão (ideia 28, PR 5b).
 * O acompanhamento anda sozinho: Recebido até 10 s, Preparando até 40 s, Pronto até 3 min e, depois, entregue. O modo
 * e a mesa saem do código (sempre os mesmos para o mesmo código; o de exemplo do README é "Comer aqui", mesa 5).
 *
 * Para revisar as telas (só nesta fonte; a real ignora):
 *  - `?simular=semrede`: a fonte sempre falha (sem conexão). Com o aparelho sem internet ela também falha;
 *  - `?simular=cheio`: o painel com muitas senhas (para ver como a TV se ajeita);
 *  - `?senhas=N` (1 a 200): N senhas em preparo e N prontas, para conferir o ajuste automático dos cartões (H98/H99);
 *  - `?etapa=recebido|preparando|pronto|retirado`: o acompanhamento parado numa etapa;
 *  - `?modo=aqui|levar`: o acompanhamento em "Comer aqui" ou "Levar";
 *  - `?mesa=N` (1 a 999): a mesa do acompanhamento no Comer aqui; `?mesa=bancada`: a bancada (H97); `?mesa=nenhuma`: sem.
 */
import { MINUTOS_NO_PRONTO, type AcompanhamentoDaSenha, type EtapaDaSenha, type FilaDoPainel, type FonteDoPainel, type LugarNaLoja, type ModoDeComer, type OrigemDaSenha, type SenhaNoPainel } from "./painel";

export type EtapaFixa = EtapaDaSenha | "retirado";

export type OpcoesDoPainelFicticio = {
  semRede?: boolean;
  cheio?: boolean;
  /** N senhas em cada coluna (`?senhas=N`), para o ajuste automático. */
  quantidade?: number | null;
  etapa?: EtapaFixa | null;
  /** O acompanhamento num modo fixo (sem isto, o modo sai do código). */
  modo?: ModoDeComer | null;
  /** O lugar fixo do acompanhamento (só no Comer aqui): número, "bancada", "nenhuma" (sem lugar) ou nulo (sai do código). */
  mesa?: LugarNaLoja | "nenhuma" | null;
  /** Relógio (os testes de tela controlam o do navegador). */
  agora?: () => number;
  /** Sem internet no aparelho (no navegador: `navigator.onLine`). */
  online?: () => boolean;
};

const ETAPAS_FIXAS: EtapaFixa[] = ["recebido", "preparando", "pronto", "retirado"];
const ehEtapaFixa = (v: unknown): v is EtapaFixa => typeof v === "string" && (ETAPAS_FIXAS as string[]).includes(v);
const ehModo = (v: unknown): v is ModoDeComer => v === "aqui" || v === "levar";

export function opcoesDoPainelPeloEndereco(busca: string): OpcoesDoPainelFicticio {
  const p = new URLSearchParams(busca);
  const simular = new Set((p.get("simular") ?? "").split(",").map((s) => s.trim()));
  const etapa = p.get("etapa");
  const modo = p.get("modo");
  return {
    semRede: simular.has("semrede"),
    cheio: simular.has("cheio"),
    etapa: ehEtapaFixa(etapa) ? etapa : null,
    modo: ehModo(modo) ? modo : null,
    mesa: mesaDoEndereco(p.get("mesa")),
    quantidade: quantidadeDoEndereco(p.get("senhas")),
  };
}

function quantidadeDoEndereco(v: string | null): number | null {
  const n = Number(v);
  return v !== null && /^\d{1,3}$/.test(v) && n >= 1 && n <= 200 ? n : null;
}

function mesaDoEndereco(v: string | null): LugarNaLoja | "nenhuma" | null {
  if (v === "nenhuma" || v === "bancada") return v;
  const n = Number(v);
  return v !== null && /^\d{1,3}$/.test(v) && n >= 1 ? n : null;
}

/** Uma senha do roteiro: segundos contados da abertura da tela (negativo: antes de abrir). */
type SenhaDoRoteiro = {
  senha: string;
  nome: string | null;
  modo: ModoDeComer;
  /** Só no Comer aqui (H90/H97). */
  mesa: LugarNaLoja | null;
  /** H96: "app" quando veio da loja online; "balcao" quando foi feito com a equipe (atendente ou caixa). */
  origem: OrigemDaSenha;
  entra: number;
  pronto: number | null;
  retira: number | null;
};

const ROTEIRO: SenhaDoRoteiro[] = [
  { senha: "045", nome: "Carla", modo: "aqui", mesa: 7, origem: "totem", entra: -900, pronto: -200, retira: null },
  { senha: "046", nome: null, modo: "levar", mesa: null, origem: "totem", entra: -800, pronto: -60, retira: 40 },
  { senha: "047", nome: "Ana", modo: "aqui", mesa: 3, origem: "totem", entra: -500, pronto: 10, retira: null },
  { senha: "048", nome: null, modo: "levar", mesa: null, origem: "app", entra: -300, pronto: 50, retira: null },
  { senha: "049", nome: "Bruno", modo: "aqui", mesa: 10, origem: "totem", entra: -120, pronto: 120, retira: null },
  { senha: "050", nome: "Davi", modo: "levar", mesa: null, origem: "app", entra: 25, pronto: 200, retira: null },
  { senha: "051", nome: "Elisa", modo: "aqui", mesa: null, origem: "balcao", entra: 30, pronto: 120, retira: null },
  { senha: "052", nome: null, modo: "levar", mesa: null, origem: "balcao", entra: 30, pronto: 120, retira: null },
];

/**
 * Lugares do painel cheio. Inclui uma mesa de 3 algarismos (o cadastro aceita até 999), a bancada e uma sem lugar, para
 * conferir que a etiqueta cabe no cartão em todos os casos.
 */
const MESAS_DO_CHEIO: (LugarNaLoja | null)[] = [11, null, 9, 108, 4, null, "bancada", 6, 8, 5];

const NOMES_DE_EXEMPLO = ["Ana", "Bruno", "Carla", "Davi", "Elisa", "Fábio", null, "Gabi", null, "Heitor", "Iara", null];

/** Muitas senhas ao mesmo tempo (`?simular=cheio`): 16 preparando e 10 prontas. */
function roteiroCheio(): SenhaDoRoteiro[] {
  return Array.from({ length: 26 }, (_, i) => ({
    senha: String(60 + i).padStart(3, "0"),
    nome: NOMES_DE_EXEMPLO[i % NOMES_DE_EXEMPLO.length] ?? null,
    // A cada três, uma é "Levar".
    modo: i % 3 === 1 ? "levar" : "aqui",
    mesa: i % 3 === 1 ? null : (MESAS_DO_CHEIO[i % MESAS_DO_CHEIO.length] ?? null),
    // H96: algumas vieram do app; outras, do balcão (prontas e em preparo), para ver os símbolos nas duas colunas.
    origem: i % 5 === 2 ? "app" : i % 5 === 4 ? "balcao" : "totem",
    entra: -2000 + i * 60,
    pronto: i < 10 ? -280 + i * 20 : null,
    retira: null,
  }));
}

/**
 * `?senhas=N`: N prontas (ficaram prontas nos últimos 4 minutos, a mais nova primeiro) e N em preparo. Misturam modos, lugares
 * (mesa, bancada, sem lugar), origem (totem, app e balcão) e nomes (curtos, longos e sem nome).
 */
function roteiroComQuantidade(n: number): SenhaDoRoteiro[] {
  const nomes = ["Ana", null, "Maximiliano", "Bruno", null, "Iara", "Heitor", null];
  const lugares: (LugarNaLoja | null)[] = [12, "bancada", 108, null, 3];
  return Array.from({ length: 2 * n }, (_, i) => {
    const pronta = i < n;
    const modo: ModoDeComer = i % 3 === 1 ? "levar" : "aqui";
    return {
      senha: String(100 + i).padStart(3, "0"),
      nome: nomes[i % nomes.length] ?? null,
      modo,
      mesa: modo === "aqui" ? (lugares[i % lugares.length] ?? null) : null,
      origem: i % 4 === 2 ? "app" : i % 4 === 3 ? "balcao" : "totem",
      entra: -1000 + i,
      pronto: pronta ? -240 + Math.floor((i * 230) / n) : null,
      retira: null,
    };
  });
}

const PREPARANDO_ATE_S = 10;
const PRONTO_ATE_S = 40;
const RETIRADO_EM_S = 180;
/** Formato do código de exemplo (o real é um segredo longo, sem significado). */
const CODIGO = /^[A-Za-z0-9_-]{20,64}$/;
const PREVISAO_MIN = 18;

function resumoDoCodigo(codigo: string): number {
  let h = 7;
  for (const c of codigo) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return h;
}

/** Senha de exemplo tirada do código (sempre a mesma para o mesmo código). */
function senhaDoCodigo(codigo: string): string {
  return String((resumoDoCodigo(codigo) % 199) + 1).padStart(3, "0");
}

/** Mesa de exemplo tirada do código (1 a 11, como o mapa padrão da loja). */
function mesaDoCodigo(codigo: string): number {
  return (resumoDoCodigo(codigo) % 11) + 1;
}

/** Modo de exemplo tirado do código (sempre o mesmo para o mesmo código). */
function modoDoCodigo(codigo: string): ModoDeComer {
  return Math.floor(resumoDoCodigo(codigo) / 199) % 2 === 0 ? "levar" : "aqui";
}

export function criarFontePainelFicticia(o: OpcoesDoPainelFicticio = {}): FonteDoPainel {
  const agora = o.agora ?? (() => Date.now());
  const online = o.online ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const inicio = agora();
  const roteiro = o.quantidade ? roteiroComQuantidade(o.quantidade) : o.cheio ? roteiroCheio() : ROTEIRO;
  const abertos = new Map<string, number>();

  const conferirRede = () => {
    if (o.semRede || !online()) throw new Error("Sem conexão (exemplo)");
  };

  return {
    ficticia: true,

    async filaDoPainel(_unidadeId: number): Promise<FilaDoPainel> {
      conferirRede();
      const t = (agora() - inicio) / 1000;
      const quando = (s: number) => new Date(inicio + s * 1000).toISOString();
      const vale = roteiro.filter((r) => r.entra <= t && !(r.retira !== null && r.retira <= t) && !(r.pronto !== null && t >= r.pronto + MINUTOS_NO_PRONTO * 60));
      const comoSenha = (r: SenhaDoRoteiro): SenhaNoPainel => ({ senha: r.senha, primeiroNome: r.nome, prontoEm: r.pronto !== null && r.pronto <= t ? quando(r.pronto) : null, modo: r.modo, mesa: r.modo === "aqui" ? r.mesa : null, origem: r.origem });
      const prontos = vale.filter((r) => r.pronto !== null && r.pronto <= t).sort((a, b) => b.pronto! - a.pronto!);
      const preparando = vale.filter((r) => r.pronto === null || r.pronto > t).sort((a, b) => a.entra - b.entra);
      return { preparando: preparando.map(comoSenha), prontos: prontos.map(comoSenha), lidoEm: new Date(agora()).toISOString() };
    },

    async acompanharPedido(codigo: string): Promise<AcompanhamentoDaSenha> {
      conferirRede();
      if (!CODIGO.test(codigo)) return { encontrado: false };
      const agoraMs = agora();
      if (!abertos.has(codigo)) abertos.set(codigo, agoraMs);
      const comeco = abertos.get(codigo)!;
      const t = (agoraMs - comeco) / 1000;
      const etapa: EtapaFixa = o.etapa ?? (t < PREPARANDO_ATE_S ? "recebido" : t < PRONTO_ATE_S ? "preparando" : t < RETIRADO_EM_S ? "pronto" : "retirado");
      const retirado = etapa === "retirado";
      const modo = o.modo ?? modoDoCodigo(codigo);
      const naCozinha = etapa === "recebido" || etapa === "preparando";
      return {
        encontrado: true,
        senha: senhaDoCodigo(codigo),
        modo,
        mesa: modo === "levar" || o.mesa === "nenhuma" ? null : (o.mesa ?? mesaDoCodigo(codigo)),
        etapa: retirado ? "pronto" : etapa,
        previsao: naCozinha ? { faixa: "15 a 20 min", prontoPorVolta: new Date(comeco + PREVISAO_MIN * 60_000).toISOString() } : null,
        retirado,
        lidoEm: new Date(agoraMs).toISOString(),
      };
    },
  };
}
