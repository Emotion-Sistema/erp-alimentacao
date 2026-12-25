/**
 * Fonte FICTÍCIA da senha pronta (T4): imita o servidor só para ver e testar o painel de retirada (TV) e a página
 * "Acompanhe pelo celular". Não fala com banco nem com API nenhuma; não grava nada. Senhas e nomes são de EXEMPLO.
 *
 * O painel segue um roteiro fixo contado a partir do momento em que a tela abre (os testes controlam o relógio):
 *  - 10 s: a 047 (Ana) fica pronta;   25 s: a 050 (Davi) entra na cozinha;   40 s: a 046 é retirada;
 *  - 50 s: a 048 fica pronta;   100 s: a 045 (Carla) sai do "Pronto" porque passaram `MINUTOS_NO_PRONTO`;
 *  - 120 s: a 049 (Bruno) fica pronta;   200 s: a 050 fica pronta.
 * O acompanhamento anda sozinho: Recebido até 10 s, Preparando até 40 s, Pronto até 3 min e, depois, retirado.
 *
 * Para revisar as telas (só nesta fonte; a real ignora):
 *  - `?simular=semrede`: a fonte sempre falha (sem conexão). Com o aparelho sem internet ela também falha;
 *  - `?simular=cheio`: o painel com muitas senhas (para ver como a TV se ajeita);
 *  - `?etapa=recebido|preparando|pronto|retirado`: o acompanhamento parado numa etapa.
 */
import { MINUTOS_NO_PRONTO, type AcompanhamentoDaSenha, type EtapaDaSenha, type FilaDoPainel, type FonteDoPainel, type SenhaNoPainel } from "./painel";

export type EtapaFixa = EtapaDaSenha | "retirado";

export type OpcoesDoPainelFicticio = {
  semRede?: boolean;
  cheio?: boolean;
  etapa?: EtapaFixa | null;
  /** Relógio (os testes de tela controlam o do navegador). */
  agora?: () => number;
  /** Sem internet no aparelho (no navegador: `navigator.onLine`). */
  online?: () => boolean;
};

const ETAPAS_FIXAS: EtapaFixa[] = ["recebido", "preparando", "pronto", "retirado"];
const ehEtapaFixa = (v: unknown): v is EtapaFixa => typeof v === "string" && (ETAPAS_FIXAS as string[]).includes(v);

export function opcoesDoPainelPeloEndereco(busca: string): OpcoesDoPainelFicticio {
  const p = new URLSearchParams(busca);
  const simular = new Set((p.get("simular") ?? "").split(",").map((s) => s.trim()));
  const etapa = p.get("etapa");
  return { semRede: simular.has("semrede"), cheio: simular.has("cheio"), etapa: ehEtapaFixa(etapa) ? etapa : null };
}

/** Uma senha do roteiro: segundos contados da abertura da tela (negativo: antes de abrir). */
type SenhaDoRoteiro = { senha: string; nome: string | null; entra: number; pronto: number | null; retira: number | null };

const ROTEIRO: SenhaDoRoteiro[] = [
  { senha: "045", nome: "Carla", entra: -900, pronto: -200, retira: null },
  { senha: "046", nome: null, entra: -800, pronto: -60, retira: 40 },
  { senha: "047", nome: "Ana", entra: -500, pronto: 10, retira: null },
  { senha: "048", nome: null, entra: -300, pronto: 50, retira: null },
  { senha: "049", nome: "Bruno", entra: -120, pronto: 120, retira: null },
  { senha: "050", nome: "Davi", entra: 25, pronto: 200, retira: null },
];

const NOMES_DE_EXEMPLO = ["Ana", "Bruno", "Carla", "Davi", "Elisa", "Fábio", null, "Gabi", null, "Heitor", "Iara", null];

/** Muitas senhas ao mesmo tempo (`?simular=cheio`): 16 preparando e 10 prontas. */
function roteiroCheio(): SenhaDoRoteiro[] {
  return Array.from({ length: 26 }, (_, i) => ({
    senha: String(60 + i).padStart(3, "0"),
    nome: NOMES_DE_EXEMPLO[i % NOMES_DE_EXEMPLO.length] ?? null,
    entra: -2000 + i * 60,
    pronto: i < 10 ? -280 + i * 20 : null,
    retira: null,
  }));
}

const PREPARANDO_ATE_S = 10;
const PRONTO_ATE_S = 40;
const RETIRADO_EM_S = 180;
/** Formato do código de exemplo (o real é um segredo longo, sem significado). */
const CODIGO = /^[A-Za-z0-9_-]{20,64}$/;
const PREVISAO_MIN = 18;

/** Senha de exemplo tirada do código (sempre a mesma para o mesmo código). */
function senhaDoCodigo(codigo: string): string {
  let h = 7;
  for (const c of codigo) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return String((h % 199) + 1).padStart(3, "0");
}

export function criarFontePainelFicticia(o: OpcoesDoPainelFicticio = {}): FonteDoPainel {
  const agora = o.agora ?? (() => Date.now());
  const online = o.online ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const inicio = agora();
  const roteiro = o.cheio ? roteiroCheio() : ROTEIRO;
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
      const comoSenha = (r: SenhaDoRoteiro): SenhaNoPainel => ({ senha: r.senha, primeiroNome: r.nome, prontoEm: r.pronto !== null && r.pronto <= t ? quando(r.pronto) : null });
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
      const naCozinha = etapa === "recebido" || etapa === "preparando";
      return {
        encontrado: true,
        senha: senhaDoCodigo(codigo),
        etapa: retirado ? "pronto" : etapa,
        previsao: naCozinha ? { faixa: "15 a 20 min", prontoPorVolta: new Date(comeco + PREVISAO_MIN * 60_000).toISOString() } : null,
        retirado,
        lidoEm: new Date(agoraMs).toISOString(),
      };
    },
  };
}
