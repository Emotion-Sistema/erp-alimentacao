/**
 * Guarda da auditoria sem o financeiro (decisões 0011, 0041, 0044, 0047): varre a auditoria inteira COMO O GERENTE (o cargo
 * que vê a auditoria e não tem `financeiro.ver`) e acha todo registro que ainda mostra dinheiro: um campo terminado em
 * "Centavos" (ou com "centavos" no nome), um campo que começa com "valor", ou um texto com "R$". Cada par ação e alvo que
 * mostra dinheiro ao gerente tem de estar na lista aprovada abaixo, com o motivo (o que a decisão 0041 deixa o gerente ver).
 *
 * Roda em dois lugares: no fim de cada rodada da suíte (scripts/testes-preparar.ts, sobre tudo o que os testes gravaram na
 * auditoria naquela parte) e no próprio teste (auditoria-sem-financeiro.teste.ts). Registro novo com dinheiro fora da lista:
 * ou a regra da auditoria esconde (consultas.ts), ou o par entra aqui com a decisão que deixa o gerente ver.
 *
 * Dinheiro que não tem cara de dinheiro (um número em `{antes, depois}`, como o valor de referência do ponto): os alvos de
 * `ALVOS_SEMPRE_OCULTOS` têm de chegar ao gerente só com a operação e o aviso, seja qual for o nome dos campos.
 *
 * Limite conhecido: a guarda lê só o banco de teste principal da rodada. Os arquivos que trabalham num banco só deles
 * (`comBancoSoDoTeste`, `abrirBancoSoDoTeste`: cerca de 36 hoje) não são lidos; o que eles gravam na auditoria fica de fora.
 */
import { sql, type Banco } from "@erp/banco";
import { consultarAuditoria, type Ator } from "../src/index";

/** Par ação e alvo da auditoria que o gerente (não sócio) pode ver com o valor, e por quê (decisão 0011, lista da guarda). */
export type ParAprovado = { acao: string; alvo: string | null; porque: string };

/**
 * O que a decisão 0041 (e as que ela cita) deixa o gerente ver com o valor. Montada do que os testes gravam hoje; cada linha
 * com a decisão. Um par novo com dinheiro só entra aqui com a decisão que deixa o gerente ver; senão, a auditoria esconde.
 */
export const PARES_APROVADOS: readonly ParAprovado[] = [
  // O caixa (decisão 0041, item 4: o gerente confere o caixa; sangria cega, 0069: o valor só depois da recontagem).
  { acao: "caixa.operar", alvo: "caixa_sessao", porque: "abertura (fundo), fechamento (contado e troco) e passagem do caixa: 0041 item 4, cego até a recontagem (0069)" },
  { acao: "caixa.operar", alvo: "caixa_movimento", porque: "sangria e suprimento: 0041 item 4, cego até a recontagem (0069)" },
  { acao: "caixa.operar", alvo: "caixa_autorizacao", porque: "pedido de autorização pelo celular (sangria, suprimento, desconto): 0039 e 0041, cego até a recontagem (0069)" },
  { acao: "caixa.autorizar", alvo: "caixa_autorizacao", porque: "resposta do gerente à autorização (sangria, suprimento, desconto, estorno do pedido comum): 0039, 0041; cego até a recontagem (0069)" },
  { acao: "caixa.autorizar", alvo: "caixa_sessao", porque: "senha de quem autoriza (certa ou errada) com o valor da sangria ou do suprimento: 0039, 0041; cego até a recontagem (0069)" },
  // Hipótese do coordenador (29/12/2026, revisão do PR 728, L2): o histórico do limite do aviso da conta do funcionário
  // (`{antes, depois}` em centavos) fica visível ao gerente, que já lê o limite atual em Configurações (caixa.configurar, 0044 H7).
  { acao: "caixa.configurar", alvo: "funcionario_conta_aviso", porque: "histórico do limite do aviso da conta do funcionário: o gerente já vê o limite atual (0044 H7; hipótese do coordenador, 0011 seção 7)" },
  { acao: "caixa.configurar", alvo: "caixa_config", porque: "tolerância da diferença e limite da gaveta: o gerente configura o caixa (0039, 0041 item 5)" },
  { acao: "caixa.autorizar", alvo: "pedido", porque: "recusa da autorização pelo celular com a operação pedida (desconto do pedido comum): 0039" },
  { acao: "caixa.conferir", alvo: "caixa_sessao", porque: "conferência do fechamento e contagem surpresa (esperado, contado): 0041 item 4, 0069" },
  { acao: "caixa.conferir", alvo: "caixa_envelope", porque: "recontagem dos envelopes da sangria (contado e diferença): 0069, depois da recontagem" },
  { acao: "caixa.operar", alvo: "pedido", porque: "desconto do pedido comum no caixa: o gerente autoriza e vê (0039, 0041)" },
  { acao: "pagamento.marcar_pago", alvo: "pedido", porque: "pagamento e estorno do pedido comum (Pix, cartão, dinheiro): 0041 item 4; a conta do funcionário e a fatura têm regra própria" },
  // Cardápio e delivery (o gerente cadastra produtos e configura a loja online; 0011, 0041).
  { acao: "cadastros.gerenciar", alvo: "produto", porque: "preço de venda, tamanhos e combos do cardápio: o gerente cadastra (0011)" },
  { acao: "cadastros.gerenciar", alvo: "ingrediente_custo", porque: "custo do ingrediente: o gerente tem custos.ver (0025)" },
  { acao: "cadastros.gerenciar", alvo: "grupo_adicional", porque: "preço dos adicionais do cardápio: o gerente cadastra (0011)" },
  { acao: "delivery.configurar", alvo: "loja_online_bairro", porque: "taxa de entrega por bairro: o gerente configura a loja online (0073 H14)" },
  { acao: "delivery.configurar", alvo: "loja_online_config", porque: "pedido mínimo e limites da loja online: o gerente configura (0053, 0073)" },
  { acao: "delivery.pagar_na_entrega", alvo: "loja_online_config", porque: "o limite do pagar na entrega: o gerente configura (0073)" },
  // Clube (0072): regras e presentes, que o gerente vê na tela do Clube; o valor de referência do ponto, não (consultas.ts).
  { acao: "clube.gerenciar", alvo: "clube_presente", porque: "valor dos presentes do Clube (desconto de boas-vindas, aniversário): o gerente vê na tela (0072)" },
  { acao: "clube.gerenciar", alvo: "clube_regras", porque: "teto do desconto das regras do Clube: o gerente vê na tela (0072)" },
  // Entregas (0073): o recebimento e a falta do motoboy são da operação do caixa e da gerência.
  { acao: "motoboys.organizar", alvo: "entrega_recebimento", porque: "o dinheiro que o motoboy trouxe e a falta: prestação de contas da operação (0073 H32, H68)" },
  // Totem (0066): o Pix simulado de um pedido do totem (só na homologação) leva o valor do pedido, como o pagamento comum.
  { acao: "totens.gerenciar", alvo: "pedido", porque: "Pix simulado de um pedido do totem (homologação): o valor do pedido, como o pagamento do pedido comum (0041 item 4; 0066)" },
  // Incoerência conhecida (0047, item 7): o gerente cancela pedido online e a tela de cancelar já mostra a parte da fatura.
  { acao: "pagamento_online.devolver", alvo: "pedido", porque: "devolução e cancelamento do pedido online: o gerente cancela e a tela mostra o valor (0058; faturaCentavos: incoerência conhecida da 0047)" },
];

/**
 * Dinheiro que o gerente NUNCA vê, nem num par aprovado: a conta do funcionário (0044, item 10) e a fatura da empresa
 * (0047, item 7), pela forma ou pelo resumo ("Estorno de Conta do funcionário R$ ...").
 */
export function dinheiroSempreProibido(detalhes: unknown): boolean {
  const texto = JSON.stringify(detalhes ?? null);
  return /"forma":"(conta_funcionario|fatura_empresa)"/.test(texto) || /(Conta do funcionário|Fatura da empresa) R\$/.test(texto);
}

/**
 * Alvos cujo registro permitido chega ao gerente SEMPRE só com a operação e o aviso (`{ operacao, oculto }`), seja qual for o
 * nome dos campos: o valor de referência do ponto do Clube (`{antes, depois}`, 0072 H14), a regra de pagamento do motoboy
 * (0073), a conta do funcionário (0044), o convênio e a fatura da empresa (0047). E todo alvo do financeiro completo (`fin_`).
 * Não entram: `entrega_prestacao` (o fechamento da prestação só com quantidades é da operação, 0073) e
 * `funcionario_conta_aviso` (o histórico do limite do aviso; ver o par aprovado acima).
 */
export const ALVOS_SEMPRE_OCULTOS: readonly string[] = ["clube_ponto_referencia", "entrega_regra", "funcionario_conta", "convenio", "convenio_fatura"];
const sempreOculto = (alvo: string | null) => !!alvo && (ALVOS_SEMPRE_OCULTOS.includes(alvo) || alvo.startsWith("fin_"));
const soOAviso = (detalhes: unknown) => {
  const chaves = Object.keys(detalhes && typeof detalhes === "object" ? detalhes : {});
  return chaves.every((k) => k === "operacao" || k === "oculto") && chaves.includes("oculto");
};

const ehChaveDeDinheiro = (chave: string) => /centavos/i.test(chave) || /^valor/i.test(chave);

/** Onde o registro mostra dinheiro: o caminho de cada campo (ex.: "pedirAutorizacao.valorCentavos", "resumo"). */
export function dinheiroNoRegistro(detalhes: unknown): string[] {
  const achados: string[] = [];
  const andar = (v: unknown, caminho: string) => {
    if (v === null || v === undefined) return;
    if (typeof v === "string") {
      if (v.includes("R$")) achados.push(caminho || "(texto)");
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => andar(x, `${caminho}[${i}]`));
      return;
    }
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const aqui = caminho ? `${caminho}.${k}` : k;
        if (ehChaveDeDinheiro(k) && x !== null && x !== undefined && x !== false) achados.push(aqui);
        else andar(x, aqui);
      }
    }
  };
  andar(detalhes, "");
  return achados;
}

export type Vazamento = { acao: string; alvo: string | null; resultado: string; id: string; campos: string[] };

const aprovado = (lista: readonly ParAprovado[], acao: string, alvo: string | null) => lista.some((p) => p.acao === acao && p.alvo === alvo);

/** Varre a auditoria inteira (ou desde o id `desde`) como `gerente` e devolve o que mostra dinheiro fora da lista aprovada. */
export async function vazamentosDaAuditoria(db: Banco, gerente: Ator, opcoes: { desde?: number; lista?: readonly ParAprovado[] } = {}): Promise<Vazamento[]> {
  const lista = opcoes.lista ?? PARES_APROVADOS;
  const achados: Vazamento[] = [];
  let antesDe: number | undefined;
  for (;;) {
    const pagina = await consultarAuditoria(db, gerente, { limite: 200, ...(antesDe ? { antesDe } : {}) });
    for (const l of pagina) {
      if (opcoes.desde !== undefined && Number(l.id) < opcoes.desde) return achados;
      if (l.resultado === "permitido" && sempreOculto(l.alvoTipo) && !soOAviso(l.detalhes)) {
        achados.push({ acao: l.acao, alvo: l.alvoTipo, resultado: l.resultado, id: String(l.id), campos: Object.keys((l.detalhes ?? {}) as object).map((k) => `${k} (alvo sempre oculto)`) });
        continue;
      }
      const campos = dinheiroNoRegistro(l.detalhes);
      if (campos.length && (dinheiroSempreProibido(l.detalhes) || !aprovado(lista, l.acao, l.alvoTipo))) achados.push({ acao: l.acao, alvo: l.alvoTipo, resultado: l.resultado, id: String(l.id), campos });
    }
    if (pagina.length < 200) return achados;
    antesDe = Number(pagina[pagina.length - 1]!.id);
  }
}

/** Os vazamentos juntados por par ação e alvo, com um exemplo de cada (para a mensagem da guarda). */
export function resumoDosVazamentos(v: readonly Vazamento[]): string[] {
  const pares = new Map<string, { n: number; exemplo: Vazamento; campos: Set<string> }>();
  for (const x of v) {
    const chave = `${x.acao} / ${x.alvo ?? "(sem alvo)"} / ${x.resultado}`;
    const p = pares.get(chave) ?? { n: 0, exemplo: x, campos: new Set<string>() };
    p.n++;
    for (const c of x.campos) p.campos.add(c.replace(/\[\d+\]/g, "[]"));
    pares.set(chave, p);
  }
  return [...pares.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([chave, p]) => `${chave}: ${p.n} registro(s), campos ${[...p.campos].join(", ")} (ex.: auditoria ${p.exemplo.id})`);
}

/**
 * O gerente que a guarda usa: o "gerente" da semente (cargo vigente de gerente na unidade dele). Montado direto (a consulta
 * confere só o cargo ativo e, para a sangria cega, os cargos vigentes da pessoa no banco).
 */
export async function gerenteDaGuarda(db: Banco): Promise<Ator | null> {
  const r = (
    await sql<{ id: number; nome: string; login: string; unidade_id: number }>`
      SELECT u.id, u.nome, u.login, up.unidade_id FROM usuario u JOIN usuario_perfil up ON up.usuario_id = u.id
      WHERE up.perfil_codigo = 'gerente' AND up.removido_em IS NULL ORDER BY (u.login = 'gerente') DESC, u.id LIMIT 1`.execute(db)
  ).rows[0];
  if (!r) return null;
  return {
    usuarioId: r.id,
    nome: r.nome,
    login: r.login,
    cargos: ["gerente"],
    cargoAtivo: "gerente",
    unidadeId: r.unidade_id,
    sessaoId: null,
    estacaoId: null,
    segundoFator: "nao_exige",
    segundoFatorConfigurado: false,
    codigoConfirmado: false,
    ip: null,
  };
}
