/**
 * O "Acompanhe" público sem conta (ideia 28, S4; plano da senha para todos, PR 7; decisão 0076; migração 0158). Quem pediu
 * no balcão, no totem ou no app abre um link (depois, num QR no comprovante e no totem) e vê só a senha, a situação e
 * quantos estão na frente.
 *
 * - O segredo do link: o servidor sorteia um SAL (16 bytes) para o pedido e tira o segredo do sal e de uma chave do cofre
 *   (HMAC-SHA256, 32 bytes em base64url, 43 letras; a chave PRÓPRIA do Acompanhe, ERP_CHAVE_ACOMPANHE, só no cofre e só de
 *   quem DÁ o link: a gestão e, no PR 8, o totem; a loja só confere o resumo e não a recebe). O banco guarda só o sal e o
 *   RESUMO SHA-256 do segredo (pedido_acompanhe); nenhum id no link. Uma cópia do banco sozinha não abre link nenhum.
 * - UM link por pedido, para sempre: a primeira vez grava o sal (a chave é o pedido; dois pedidos de link ao mesmo tempo
 *   ficam com o mesmo); as outras refazem o MESMO segredo a partir do sal guardado. Reimpressão, reenvio à cozinha, a tela
 *   do totem perguntando de novo: o mesmo link, nunca dois.
 * - Só pedido com senha do dia, e só enquanto vale (D8): no dia da senha, no fuso da unidade, e até 2 h depois do fim do
 *   pedido. A regra mora no banco (pedido_acompanhe_vale), a mesma para quem dá e para quem lê.
 * - A página (a loja, no papel restrito dela) acha o pedido só pela função estreita acompanhe_do_link (pelo resumo). Errado,
 *   vencido ou inexistente: nulo (a mesma resposta lá fora). Qualquer texto vira resumo e passa pela MESMA consulta (o
 *   tempo de um "não achei" não depende do formato).
 * - A situação, a fila e a previsão são CALCULADAS do que já existe (a mesma leitura do link do pedido online, E28): nada
 *   aqui mexe em estoque, ticket, pagamento, senha ou entrega (RC-01).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { permiteChaveDeMentira } from "./entregas-codigo";
import { filaDoPedidoNaCozinha, lerEtapaDoPedido, type EtapaDoPedido, type FornecedorDeCenario } from "./loja-acompanhar";
import { lerCenario } from "./estimativa";
import { textoDaSenha } from "./pedidos-comum";
import { respostaDoAcompanhe, type AcompanhePublico, type SituacaoDoAcompanhe } from "./acompanhe-comum";

export * from "./acompanhe-comum";

/** O rótulo da chave do uso (a chave do cofre nunca assina nada direto). */
const ROTULO = "erp:acompanhe-link";

type AmbienteDaChave = Partial<Record<"ERP_CHAVE_ACOMPANHE" | "ERP_AMBIENTE" | "NODE_ENV", string>>;

/**
 * A chave do uso, tirada da chave própria do Acompanhe (ERP_CHAVE_ACOMPANHE: 32 bytes em base64, no cofre). Sem ela, só nos
 * testes e no desenvolvimento, uma chave fixa de mentira (a mesma regra da chave das entregas). Em qualquer outro ambiente
 * sem a chave, ou com uma que não tem 32 bytes: nula (não há link). Quem dá o link confere na partida
 * (`conferirChaveDoAcompanhe`): sem ela, o servidor não sobe.
 */
export function chaveDoAcompanhe(env: AmbienteDaChave = process.env): Buffer | null {
  const t = env.ERP_CHAVE_ACOMPANHE?.trim();
  let k: Buffer | null = null;
  if (t) {
    const lida = Buffer.from(t, "base64");
    k = lida.length === 32 ? lida : null;
  } else if (permiteChaveDeMentira(env)) k = createHash("sha256").update("chave-do-acompanhe-de-desenvolvimento-nao-usar-em-producao").digest();
  return k ? createHmac("sha256", k).update(ROTULO, "utf8").digest() : null;
}

/**
 * Na partida de quem DÁ o link (a gestão e o totem). Chave torta (não tem 32 bytes em base64): erro claro e o
 * servidor NÃO sobe. Chave faltando (fora dos testes e do desenvolvimento): devolve a mensagem para o registro e o servidor
 * sobe sem dar link (o comprovante sai sem o QR). Quem garante que ela existe no ar é o compose (`${ERP_CHAVE_ACOMPANHE:?}`:
 * sem ela, o próprio "compose up" recusa com o nome da variável). Não recusar aqui a chave faltando é de propósito: o
 * ensaio do atualizador (e uma volta de versão) roda o código novo com o compose anterior, que ainda não tem a variável.
 * Nunca o valor da chave na mensagem. Nulo: chave certa (ou a de mentira dos testes e do desenvolvimento).
 */
export function conferirChaveDoAcompanhe(env: AmbienteDaChave = process.env): string | null {
  if (chaveDoAcompanhe(env)) return null;
  if (env.ERP_CHAVE_ACOMPANHE?.trim()) throw new Error("ERP_CHAVE_ACOMPANHE precisa ter 32 bytes em base64 (a chave do link do Acompanhe, decisão 0076).");
  return "ERP_CHAVE_ACOMPANHE vazia: este servidor não dá o link do Acompanhe (decisão 0076). A chave vem do cofre (na homologação, segredos/erp.env, criada pelo atualizar.sh).";
}

/** O segredo do link do pedido: HMAC da chave do uso sobre o pedido e o sal, em base64url (43 letras). */
export function segredoDoAcompanhe(chaveDoUso: Buffer, pedidoId: number, sal: Buffer): string {
  return createHmac("sha256", chaveDoUso).update(`${pedidoId}:`, "utf8").update(sal).digest().toString("base64url");
}

/** O resumo do segredo (só ele vai ao banco). Qualquer texto vira resumo: o errado só não acha nada. */
export const resumoDoAcompanhe = (segredo: string) => createHash("sha256").update(`acompanhe:${segredo}`, "utf8").digest();

/** O maior texto que a página aceita como segredo (o de verdade tem 43; o resto é cortado antes do resumo). */
const SEGREDO_NO_MAXIMO = 200;

/** O aviso de chave trocada sai uma vez por processo (nunca o valor da chave). */
let avisou = false;

/**
 * Chame FORA de uma transação, ou numa transação READ COMMITTED (revisão do PR 627, L7): com duas chamadas ao mesmo tempo, a
 * segunda espera a primeira no INSERT ... ON CONFLICT e depois LÊ o sal gravado por ela. Numa transação REPEATABLE READ ou
 * SERIALIZABLE, a leitura não veria a linha da outra (o retrato é de antes) e a chamada devolveria nulo, ou daria erro de
 * serialização.
 *
 * O segredo do link do pedido (o mesmo em toda chamada). Nulo: o pedido não tem senha do dia, o link já venceu (D8) ou o
 * servidor está sem a chave. Quem chama (a gestão no comprovante, o totem na tela final: PRs 8 e 9) já conferiu quem pede.
 * Não mexe em nada do pedido: só grava o sal e o resumo na primeira vez.
 */
export async function linkDoAcompanhe(db: Banco, pedidoId: number, chaveDoUso: Buffer | null = chaveDoAcompanhe()): Promise<string | null> {
  if (!Number.isInteger(pedidoId) || pedidoId <= 0 || pedidoId > 2_147_483_647) throw new ErroDeRegra("dados_invalidos", "Pedido inválido.");
  if (!chaveDoUso) return null;
  const sal = randomBytes(16);
  // A primeira vez grava; ao mesmo tempo, a segunda espera a primeira e não grava nada (a chave é o pedido).
  await sql`INSERT INTO pedido_acompanhe (pedido_id, sal, resumo)
    SELECT ${pedidoId}, ${sal}, ${resumoDoAcompanhe(segredoDoAcompanhe(chaveDoUso, pedidoId, sal))}
    WHERE pedido_acompanhe_vale(${pedidoId}, now())
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  const r = (
    await sql<{ sal: Buffer; resumo: Buffer }>`SELECT a.sal, a.resumo FROM pedido_acompanhe a
      WHERE a.pedido_id = ${pedidoId} AND pedido_acompanhe_vale(a.pedido_id, now())`.execute(db)
  ).rows[0];
  if (!r) return null;
  const segredo = segredoDoAcompanhe(chaveDoUso, pedidoId, r.sal);
  // A chave do cofre foi trocada depois do link dado: o segredo refeito não abre mais (o link de antes vence no mesmo dia).
  if (!timingSafeEqual(resumoDoAcompanhe(segredo), r.resumo)) {
    if (!avisou) {
      avisou = true;
      console.error(JSON.stringify({ nivel: "erro", mensagem: "Acompanhe: a ERP_CHAVE_ACOMPANHE mudou depois de um link dado; os links de antes não abrem mais." }));
    }
    return null;
  }
  return segredo;
}

/** A etapa do pedido (a mesma leitura do link do pedido online) vista no "Acompanhe". */
function situacaoDaEtapa(etapa: EtapaDoPedido): SituacaoDoAcompanhe {
  if (etapa === "recebido" || etapa === "na_fila") return "na_fila";
  if (etapa === "em_preparo") return "preparando";
  if (etapa === "entregue") return "entregue";
  return "pronto";
}

/**
 * A situação do pedido como o "Acompanhe" mostra (a mesma leitura das telas da cozinha, das retiradas e do fim do pedido).
 * Usada pela página e pelo aviso "Senha 047 pronta" (plano da senha, PR 10): os dois dizem "pronto" no mesmo instante.
 */
export async function situacaoNoAcompanhe(
  db: Banco,
  o: { pedidoId: number; unidadeId: number; fim: "fechado" | "cancelado" | null },
): Promise<{ situacao: SituacaoDoAcompanhe; rodadas: number[]; agora: Date }> {
  if (o.fim === "cancelado") return { situacao: "cancelado", rodadas: [], agora: new Date() };
  // Balcão, totem e app para retirar: o cliente busca o pedido (a linha de etapas da retirada).
  const { etapa, rodadas, agora } = await lerEtapaDoPedido(db, { pedidoId: o.pedidoId, unidadeId: o.unidadeId, receber: "retirada", fechado: o.fim === "fechado" });
  return { situacao: situacaoDaEtapa(etapa), rodadas, agora };
}

/**
 * A página pública pelo segredo. Nulo para todo "não achei" (errado, fora do formato, vencido, inexistente). `agora` só nos
 * testes, pelo dono do banco (a regra com o instante não é de nenhum papel).
 */
export async function acompanhePublico(
  db: Banco,
  segredo: unknown,
  opcoes: { cenario?: FornecedorDeCenario; agora?: Date; aoAchar?: () => Promise<void> } = {},
): Promise<AcompanhePublico | null> {
  const texto = typeof segredo === "string" ? segredo.slice(0, SEGREDO_NO_MAXIMO) : "";
  const resumo = resumoDoAcompanhe(texto);
  const o = (
    await sql<{ pedido_id: number; unidade_id: number; numero: number; fim: "fechado" | "cancelado" | null; online: boolean }>`
      SELECT * FROM ${opcoes.agora ? sql`acompanhe_do_link_em(${resumo}, ${opcoes.agora}::timestamptz)` : sql`acompanhe_do_link(${resumo})`}`.execute(db)
  ).rows[0];
  if (!o) return null;
  // Achou o pedido: o limite por segredo conta só aqui (revisão do PR 627, L4: um segredo inventado não cria contador), antes
  // da conta da fila (a parte pesada).
  await opcoes.aoAchar?.();
  // O número da senha do dia (a coluna não se chama "senha": nenhuma função da loja devolve algo com esse nome).
  const senha = textoDaSenha(o.numero);
  if (o.fim === "cancelado") return respostaDoAcompanhe({ senha, situacao: "cancelado", aFrente: null, previsao: null, calculadoEm: new Date().toISOString() });

  const cenario = opcoes.cenario ?? ((u: number) => lerCenario(db, u));
  const { situacao, rodadas, agora } = await situacaoNoAcompanhe(db, { pedidoId: o.pedido_id, unidadeId: o.unidade_id, fim: o.fim });
  let aFrente: number | null = null;
  let previsao: AcompanhePublico["previsao"] = null;
  if (situacao === "na_fila" || situacao === "preparando") {
    // O pedido da loja (app ou totem) soma o prazo a mais da casa, como no link do pedido online; o do balcão, não.
    const prazoExtraMin = o.online
      ? ((await sql<{ m: number }>`SELECT prazo_extra_min AS m FROM loja_online_config WHERE unidade_id = ${o.unidade_id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]?.m ?? 0)
      : 0;
    const f = await filaDoPedidoNaCozinha(db, { pedidoId: o.pedido_id, unidadeId: o.unidade_id, rodadas, segundosAMais: prazoExtraMin * 60 }, cenario);
    if (f) {
      previsao = { texto: f.previsao.texto, previstoPara: f.previsao.previstoPara };
      // A posição só enquanto espera: preparando, "você é o 2º" confundiria.
      if (situacao === "na_fila") aFrente = f.pedidosAFrente;
    }
  }
  return respostaDoAcompanhe({ senha, situacao, aFrente, previsao, calculadoEm: agora.toISOString() });
}
