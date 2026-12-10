/**
 * Pedido de orçamento de empresas (E25.3, migração 0053). Só no servidor (o pacote `pg` não vai para o
 * navegador). O site grava com um papel próprio, `erp_site_orcamento`, que não lê nada: só executa a
 * função registrar_orcamento, que valida tudo de novo no banco e cria o pedido, a situação "novo" (autor
 * "site") e o aviso no sino. O papel de leitura do site (`erp_site`) continua só de leitura.
 *
 * Proteções (skill pagina-publica §2): limite por endereço (5 por minuto, ORCAMENTO_LIMITE_POR_MINUTO
 * troca), campo-armadilha (robô que preenche recebe "Recebemos" e nada é gravado), chave de idempotência
 * (duplo toque ou reenvio da mesma página não cria outro registro), validação completa aqui e no banco,
 * consentimento gravado com o texto e a data. A resposta nunca leva dado interno.
 */
import { Pool } from "pg";
import { conferirPedidoDeOrcamento, diasEntre, hojeNoFuso, type CampoDoOrcamento, type PedidoDeOrcamento } from "@erp/dominio/empresas";
import { CONSENTIMENTO_DO_ORCAMENTO, HORARIO_DE_RESPOSTA, PRAZOS_DE_ANTECEDENCIA } from "../conteudo";
import { LimitePorMinuto } from "./limite";

/** Fuso da loja (o mesmo da unidade no cadastro). */
export const FUSO_DA_LOJA = "America/Sao_Paulo";

/** Nome do campo-armadilha: escondido de quem vê a página, mas um robô preenche. */
export const CAMPO_ARMADILHA = "site_da_empresa";

/** Campos que voltam para o formulário (sem JavaScript, a página é feita de novo com o que a pessoa digitou). */
const CAMPOS_QUE_VOLTAM = ["servico", "pacote", "data", "horario", "pessoas", "onde", "detalhes", "empresa", "cnpj", "nome", "email", "whatsapp", "consentimento", "chave"] as const;
export type ValoresDoFormulario = Partial<Record<(typeof CAMPOS_QUE_VOLTAM)[number], string>>;

export type EstadoDoOrcamento =
  | { situacao: "inicio" }
  | { situacao: "erro"; erros: Partial<Record<CampoDoOrcamento, string>>; valores: ValoresDoFormulario; mensagem: string }
  | { situacao: "recebido"; mensagem: string; prazoCurto: boolean }
  | { situacao: "falha"; mensagem: string; valores: ValoresDoFormulario };

const g = globalThis as unknown as { __orcamento?: { pool: Pool | null; url: string; limite: LimitePorMinuto | null; papelConferido: boolean } };
const estado = (g.__orcamento ??= { pool: null, url: "", limite: null, papelConferido: false });

function limite(): LimitePorMinuto {
  estado.limite ??= new LimitePorMinuto(Math.max(1, Number(process.env.ORCAMENTO_LIMITE_POR_MINUTO ?? 5) || 5));
  return estado.limite;
}

function pool(): Pool | null {
  const url = process.env.DATABASE_URL_SITE_ORCAMENTO;
  if (!url) return null;
  if (!estado.pool || estado.url !== url) {
    if (estado.pool) void estado.pool.end().catch(() => undefined);
    estado.pool = new Pool({ connectionString: url, max: 2, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 3_000, statement_timeout: 5_000 });
    estado.pool.on("error", () => undefined);
    estado.url = url;
    estado.papelConferido = false;
  }
  return estado.pool;
}

/**
 * O pool do papel de gravação do site (erp_site_orcamento), também usado pela medição própria (E25.7, medicao.ts) para
 * somar as contagens uma vez por minuto. Nulo sem DATABASE_URL_SITE_ORCAMENTO.
 */
export function poolDeGravacaoDoSite(): Pool | null {
  return pool();
}

/** Grava pela função do banco. true = registrado agora; false = esta chave já tinha sido registrada. */
async function registrar(p: Pool, pedido: PedidoDeOrcamento, prazoMinimo: number): Promise<boolean> {
  const c = await p.connect();
  try {
    // Em produção só grava com o papel próprio (nunca com o dono do banco nem com o papel de leitura).
    if (process.env.NODE_ENV === "production" && !estado.papelConferido) {
      const quem = (await c.query<{ u: string }>("SELECT current_user AS u")).rows[0]?.u;
      if (quem !== "erp_site_orcamento") throw new Error("o formulário só grava com o papel erp_site_orcamento");
      estado.papelConferido = true;
    }
    const r = await c.query<{ novo: boolean }>(
      "SELECT registrar_orcamento($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) AS novo",
      [
        pedido.chave,
        pedido.servico,
        pedido.pacote,
        pedido.data,
        pedido.horario,
        pedido.pessoas,
        pedido.onde,
        pedido.detalhes,
        pedido.empresa,
        pedido.cnpj,
        pedido.nome,
        pedido.email,
        pedido.whatsapp,
        CONSENTIMENTO_DO_ORCAMENTO,
        prazoMinimo,
      ],
    );
    return r.rows[0]?.novo === true;
  } finally {
    c.release();
  }
}

/** "Respondemos hoje até as 18h" dentro do horário de resposta; fora dele, no próximo dia de atendimento. */
export function mensagemDeRecebido(agora: Date, prazoCurto: boolean): string {
  const partes = new Intl.DateTimeFormat("en-GB", { timeZone: FUSO_DA_LOJA, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(agora);
  const v = (t: string) => partes.find((x) => x.type === t)?.value ?? "";
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(v("weekday"));
  const hora = `${v("hour")}:${v("minute")}`;
  const fim = `${Number(HORARIO_DE_RESPOSTA.fim.slice(0, 2))}h${HORARIO_DE_RESPOSTA.fim.endsWith(":00") ? "" : HORARIO_DE_RESPOSTA.fim.slice(3)}`;
  const hoje = HORARIO_DE_RESPOSTA.dias.includes(dia) && hora < HORARIO_DE_RESPOSTA.fim;
  const base = hoje ? `Recebemos. Respondemos hoje até as ${fim} no contato informado.` : `Recebemos. Respondemos no próximo dia de atendimento, até as ${fim}, no contato informado.`;
  return prazoCurto ? `${base} A data está perto: vamos conferir se conseguimos atender e avisamos logo.` : base;
}

function valoresDe(campos: Record<string, unknown>): ValoresDoFormulario {
  const v: ValoresDoFormulario = {};
  for (const k of CAMPOS_QUE_VOLTAM) {
    const x = campos[k];
    // Só texto, e curto: nada de devolver um campo gigante para a página.
    if (typeof x === "string") v[k] = x.slice(0, k === "detalhes" ? 1000 : 200);
  }
  return v;
}

/**
 * Recebe o formulário (como chegou) e o endereço de quem enviou. Usado pela ação do Next e pelos testes.
 */
export async function receberOrcamento(campos: Record<string, unknown>, endereco: string, agora = new Date()): Promise<EstadoDoOrcamento> {
  const valores = valoresDe(campos);
  if (!limite().permitir(endereco, agora.getTime())) {
    return { situacao: "falha", mensagem: "Muitos envios em pouco tempo. Espere 1 minuto e tente de novo.", valores };
  }
  // Robô: finge que deu certo e não grava nada.
  const armadilha = campos[CAMPO_ARMADILHA];
  if (typeof armadilha === "string" && armadilha.trim() !== "") return { situacao: "recebido", mensagem: mensagemDeRecebido(agora, false), prazoCurto: false };

  const hoje = hojeNoFuso(FUSO_DA_LOJA, agora);
  const c = conferirPedidoDeOrcamento(campos, hoje);
  if (!c.ok) return { situacao: "erro", erros: c.erros, valores, mensagem: "Confira os campos marcados." };
  const prazoMinimo = PRAZOS_DE_ANTECEDENCIA[c.pedido.servico];
  const prazoCurto = diasEntre(hoje, c.pedido.data) < prazoMinimo;

  const p = pool();
  if (!p) return { situacao: "falha", mensagem: "O formulário está fora do ar agora. Chame a gente no WhatsApp.", valores };
  try {
    await registrar(p, c.pedido, prazoMinimo);
  } catch (e) {
    // Uma linha no registro, sem dados da pessoa nem a URL do banco.
    console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem: "pedido de orçamento não gravado", erro: e instanceof Error ? e.message.slice(0, 200) : "?" }));
    return { situacao: "falha", mensagem: "Não conseguimos registrar o pedido agora. Tente de novo em alguns minutos ou chame a gente no WhatsApp.", valores };
  }
  // Gravado agora ou já gravado antes com a mesma chave (duplo toque, reenvio): a resposta é a mesma.
  return { situacao: "recebido", mensagem: mensagemDeRecebido(agora, prazoCurto), prazoCurto };
}

/** Só para os testes: zera o limite e o pool. */
export async function zerarOrcamentoParaTeste() {
  estado.limite = null;
  if (estado.pool) await estado.pool.end().catch(() => undefined);
  estado.pool = null;
  estado.url = "";
}
