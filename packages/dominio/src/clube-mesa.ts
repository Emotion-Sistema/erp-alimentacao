/**
 * Clube E-MOTION, parte 5e (decisão 0072; decisão do responsável de 25/12/2026, "Plano da mesa ok"; H170 a H184; migração
 * 0112): o Clube no QR da mesa.
 *
 * - O celular que entrou pelo QR da mesa fica ligado à conta do cliente da loja quando ela está logada nele (ou quando o
 *   cliente entra na conta a partir da mesa). Só pela função do banco `clube_mesa_ligar`, amarrada aos dois segredos.
 * - Membro ativo: os itens que ELE marca recebem o desconto do Clube (o do aplicativo: categorias e horários da versão vigente,
 *   o teto, nunca soma com o desconto do caixa: vale o maior), gravado pelo banco no envio para a cozinha, com a versão. Os
 *   pontos entram quando o caixa marca a conta paga (um ganho por conta, compensatório na reabertura), respeitando o teto de 2
 *   comandas por dia com pontos (a mesma contagem do código na comanda, H109). Troca de pontos por prêmio pelo app, na mesa.
 * - Alergias: os itens dele levam o alerta (na comanda e no ticket); "É para outra pessoa" tira o alerta de um item (H32 a H34).
 * - Comanda compartilhada: cada benefício só nos itens de cada membro; a conta dividida já vem com o desconto em cada item.
 * - "Só o atendente envia para a cozinha" e "só o caixa marca Pago" continuam: nada aqui envia, recebe ou marca pagamento.
 *
 * Este arquivo só lê (a loja e a gestão); as ações do celular ficam em mesa-qr.ts (que confere o celular e a trava).
 */
import { sql, type Banco } from "@erp/banco";
import { contaDaSessao } from "./cliente-conta";
import { textoDoPercentual } from "./clube-comum";
import { avisoDoClube, descontoDoClubeDaConta } from "./clube-membro";
import { textoDoAlertaDeAlergia } from "./clube-membro-comum";
import { premiosVigentes } from "./clube-premios";
import { descontoDoPresente, presenteParaMostrar, presentesDaConta } from "./clube-presentes";
import { saldoParaTrocar } from "./clube-pontos";
import { exigir, type Ator } from "./sessao";
import { pode, type Acao } from "./permissoes";
import { ErroDeRegra } from "./erros";

/** Textos ao cliente (mesa). */
export const CLUBE_NA_MESA_SEM_CONTA = "Entre na sua conta para usar o Clube E-MOTION nesta mesa.";
export const CLUBE_NA_MESA_NAO_MEMBRO = "O desconto e os pontos são para quem está no Clube E-MOTION. Entre no Clube em \"Sua conta\".";
export const CLUBE_NA_MESA_OUTRA_CONTA = "Este celular já está com o Clube de outra conta nesta mesa.";
export const CLUBE_NA_MESA_EM_OUTRO_CELULAR = "Sua conta do Clube já está em outro celular nesta mesa. Use o Clube naquele celular.";
export const CLUBE_NA_MESA_DESLIGADO = "O Clube E-MOTION está pausado agora. Você pode pedir normalmente.";
export const CLUBE_NA_MESA_SEM_PONTOS_HOJE =
  "Esta comanda não ganha pontos: sua conta já ganhou pontos em 2 comandas hoje (o limite do dia). O desconto, a troca de pontos e o aviso de alergia continuam valendo.";
export const CLUBE_NA_MESA_SO_SEU = "Só a conta que está usando o Clube nesta mesa troca os pontos dela. Entre de novo nessa conta.";
export const PARA_OUTRA_SO_ANTES = "Este item já foi para a cozinha: a escolha \"para outra pessoa\" não muda mais.";
/** M2 da revisão do PR 419: quem da equipe está de turno na unidade agora não usa o Clube na mesa. */
export const FUNCIONARIO_EM_SERVICO = "Funcionário em serviço não usa o Clube na mesa.";

/** O Clube do próprio celular na mesa, como o cliente vê. */
export type ClubeNoCelular =
  /** Sem conta logada neste celular: o convite para entrar (nunca obrigatório). */
  | { situacao: "entrar_na_conta" }
  /** Conta logada que não é do Clube: o convite para entrar no Clube. */
  | { situacao: "entrar_no_clube" }
  /** Membro logado, celular ainda não ligado (entrou na conta depois de entrar na mesa): "Usar meu Clube nesta mesa". */
  | { situacao: "pode_ligar" }
  /** O Clube está pausado. */
  | { situacao: "desligado" }
  /** O celular está ligado a uma conta que não é a logada agora (ou ninguém logado): o desconto e os pontos continuam. */
  | { situacao: "outra_conta" }
  | {
      situacao: "ligado";
      /** O primeiro nome da conta. */
      nome: string;
      /** "10%" (o desconto da versão vigente) ou nulo se o Clube não dá desconto agora. */
      percentual: string | null;
      /** Por que o desconto não vale agora (horário, dia), ou nulo. */
      aviso: string | null;
      /** H109 (teto 2): esta comanda ganha pontos quando paga; nulo até o primeiro envio com item dele (B3). */
      ganhaPontos: boolean | null;
      /** A conta tem alergias (os itens podem ser marcados "para outra pessoa"). */
      temAlergias: boolean;
      /** Os pontos que dão para trocar agora (é a própria conta da pessoa). */
      pontosParaTrocar: number;
      /** Os prêmios que valem (com produto), se os pontos alcançam. */
      premios: { premioId: number; nome: string; pontos: number; alcanca: boolean }[];
      /** A cortesia de aniversário que dá para pedir agora (H73), ou nula. */
      cortesia: { pontos: number; ate: string } | null;
      /** O desconto previsto nos itens dele ainda não enviados (o que vale é o do envio, gravado pelo banco). */
      previstoCentavos: number;
      /** Os presentes de desconto que dá para escolher agora (H198): vazio se já usou um nesta comanda. */
      presentes: { id: number; nome: string; texto: string; ate: string }[];
      /** O presente escolhido (entra no envio, se for o maior) ou o já usado nesta comanda. */
      presente: PresenteNoCelular | null;
    };

/**
 * O presente do membro no celular da mesa (H198 a H206): escolhido (ainda não foi para a cozinha; a prévia nos itens dele
 * ainda não enviados, se algum vale), usado e valendo (o desconto dele, gravado no envio) ou usado sem valer agora (o
 * desconto do Clube dele ficou maior, ou o caixa deu outro desconto: vale o maior, nunca os dois).
 */
export type PresenteNoCelular = {
  id: number;
  nome: string;
  texto: string;
  situacao: "escolhido" | "usado" | "usado_sem_valer";
  /** Escolhido: a prévia (ou nulo, se nenhum item dele ainda não enviado vale). Usado: o desconto gravado no envio. */
  centavos: number | null;
};

/**
 * A conta ligada a este celular da mesa (nula: não ligado), se a comanda ganha pontos (nulo até o primeiro envio, B3) e se a
 * sessão da conta logada agora (o segredo do cookie) é uma das que usaram o Clube neste celular e vale (B7).
 */
export async function clubeDaSessaoDaMesa(db: Banco, segredoMesa: string, segredoConta: unknown): Promise<{ contaId: number; ganhaPontos: boolean | null; acessoValendo: boolean } | null> {
  const conta = typeof segredoConta === "string" ? segredoConta : null;
  const r = (
    await sql<{ conta_id: number; ganha_pontos: boolean | null; acesso_valendo: boolean }>`SELECT conta_id, ganha_pontos, acesso_valendo FROM clube_mesa_da_sessao(${segredoMesa}, ${conta})`.execute(db)
  ).rows[0];
  return r ? { contaId: r.conta_id, ganhaPontos: r.ganha_pontos, acessoValendo: r.acesso_valendo } : null;
}

/** O desconto do Clube da mesa em cada item enviado (o do banco; sem dizer de quem é). */
export async function descontosDoClubeNaMesa(db: Banco, pedidoId: number): Promise<Map<number, number>> {
  const r = await sql<{ item: number; centavos: number }>`SELECT pedido_item_id AS item, desconto_centavos AS centavos FROM clube_mesa_descontos(${pedidoId})`.execute(db);
  return new Map(r.rows.map((x) => [x.item, x.centavos]));
}

/**
 * O Clube no celular (a página pública da mesa). `abertos`: os itens dele que ainda não foram para a cozinha (para a prévia do
 * desconto); `jaDescontado`: o desconto que ele já tem nos itens enviados (para o teto).
 */
export async function clubeNoCelular(
  db: Banco,
  ctx: {
    unidadeId: number;
    segredoMesa: string;
    segredoConta: unknown;
    abertos: { itemId: number; produtoId: number; totalCentavos: number; unitarioCentavos: number }[];
    jaDescontado: number;
  },
): Promise<ClubeNoCelular> {
  const ligado = await clubeDaSessaoDaMesa(db, ctx.segredoMesa, ctx.segredoConta);
  const conta = await contaDaSessao(db, ctx.segredoConta);
  if (ligado && (!conta || conta.contaId !== ligado.contaId)) return { situacao: "outra_conta" };
  // A conta saiu do celular e entrou de novo (B7): o que ele marcou depois de sair não é do membro; para voltar a valer, toca
  // "Usar meu Clube nesta mesa" de novo.
  if (ligado && !ligado.acessoValendo) return { situacao: "pode_ligar" };
  if (!ligado) {
    if (!conta) return { situacao: "entrar_na_conta" };
    const membro = (await sql<{ m: number | null }>`SELECT clube_membro_ativo(${conta.contaId}) AS m`.execute(db)).rows[0]!.m;
    if (membro === null) return { situacao: "entrar_no_clube" };
    const ligadoAgora = (await sql<{ l: boolean | null }>`SELECT v.ligado AS l FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)).rows[0]?.l;
    return ligadoAgora ? { situacao: "pode_ligar" } : { situacao: "desligado" };
  }
  const contaId = ligado.contaId;
  // O nome e se tem alergia, só da conta da sessão deste celular (a mesma do celular da mesa, conferido acima), pelas funções
  // do banco (Portão 3, M1): a loja não lê os dados pessoais das contas.
  const segredoConta = ctx.segredoConta as string;
  const nome = (await sql<{ nome: string }>`SELECT nome FROM loja_conta_dados(${segredoConta}) WHERE conta_id = ${contaId}`.execute(db)).rows[0]?.nome ?? "";
  // Nulo (a sessão acabou entre as duas consultas): sem o aviso nesta tela; a próxima leitura já pede para entrar de novo.
  const temAlergias = (await sql<{ x: boolean | null }>`SELECT loja_clube_tem_alergia(${segredoConta}) AS x`.execute(db)).rows[0]!.x === true;
  // A prévia: a mesma regra da loja online (o banco grava a de verdade no envio); o teto conta o que já foi descontado.
  const categorias = ctx.abertos.length
    ? new Map(
        (await sql<{ id: number; categoria_id: number | null }>`SELECT id, categoria_id FROM produto WHERE id = ANY(${[...new Set(ctx.abertos.map((i) => i.produtoId))]}::int[])`.execute(db)).rows.map(
          (x) => [x.id, x.categoria_id],
        ),
      )
    : new Map<number, number | null>();
  const d = await descontoDoClubeDaConta(
    db,
    ctx.unidadeId,
    contaId,
    ctx.abertos.map((i) => ({ categoriaId: categorias.get(i.produtoId) ?? null, totalCentavos: i.totalCentavos })),
  );
  const v = (await sql<{ ligado: boolean; desconto_pb: number; teto: number | null }>`
    SELECT v.ligado, v.desconto_pb, v.teto_desconto_centavos AS teto FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)).rows[0];
  let previsto = d?.resultado.descontoCentavos ?? 0;
  if (v?.teto != null) previsto = Math.max(0, Math.min(previsto, v.teto - ctx.jaDescontado));
  const aviso = d && ctx.abertos.length ? avisoDoClube(d.resultado) : null;
  const saldo = await saldoParaTrocar(db, contaId);
  const premios = (await premiosVigentes(db))
    .filter((p) => p.ativo && p.produtoId !== null)
    .sort((a, b) => a.pontos - b.pontos || a.nome.localeCompare(b.nome, "pt-BR"))
    .map((p) => ({ premioId: p.premioId, nome: p.nome, pontos: p.pontos, alcanca: saldo > 0 && saldo >= p.pontos }));
  const c = (
    await sql<{ ate: string | null; pontos: number | null }>`
      SELECT to_char(clube_cortesia_disponivel(${contaId}), 'YYYY-MM-DD') AS ate,
        (SELECT x.valor FROM clube_presente x WHERE x.tipo = 'aniversario' AND x.ligado AND x.beneficio = 'pontos') AS pontos`.execute(db)
  ).rows[0]!;
  // O presente (H198): o escolhido ou o usado nesta comanda; os que dá para escolher, só se ainda não usou um aqui.
  const meu = (
    await sql<{ presente_id: number; usado: boolean; desconto_centavos: number | null; vale: boolean }>`
      SELECT presente_id, usado, desconto_centavos, vale FROM clube_mesa_presente_da_sessao(${ctx.segredoMesa})`.execute(db)
  ).rows[0];
  let presente: PresenteNoCelular | null = null;
  if (meu) {
    const p = await presenteParaMostrar(db, meu.presente_id);
    if (p) {
      if (meu.usado) presente = { id: p.id, nome: p.nome, texto: p.texto, situacao: meu.vale ? "usado" : "usado_sem_valer", centavos: meu.desconto_centavos };
      else {
        const cats = new Map(
          ctx.abertos.length
            ? (await sql<{ id: number; categoria_id: number | null }>`SELECT id, categoria_id FROM produto WHERE id = ANY(${[...new Set(ctx.abertos.map((i) => i.produtoId))]}::int[])`.execute(db)).rows.map(
                (x) => [x.id, x.categoria_id] as const,
              )
            : [],
        );
        const d = descontoDoPresente(
          ctx.abertos.map((i, indice) => ({ indice, produtoId: i.produtoId, categoriaId: cats.get(i.produtoId) ?? -1, unitarioCentavos: i.unitarioCentavos })),
          { alvo: p.alvo, produtoId: p.produtoId, categoriaId: p.categoriaId, percentualPb: p.percentualPb },
        );
        presente = { id: p.id, nome: p.nome, texto: p.texto, situacao: "escolhido", centavos: d?.descontoCentavos ?? null };
      }
    }
  }
  const presentes = v?.ligado && !meu?.usado ? (await presentesDaConta(db, contaId, true)).map((x) => ({ id: x.id, nome: x.nome, texto: x.texto, ate: x.ate })) : [];
  // O escolhido que deixou de estar disponível (usado num pedido pela loja, vencido ou encerrado) não aparece: no envio ele
  // fica de fora.
  if (presente?.situacao === "escolhido" && !presentes.some((x) => x.id === presente!.id)) presente = null;
  return {
    situacao: "ligado",
    nome: nome.split(" ")[0] ?? "",
    percentual: v?.ligado && v.desconto_pb > 0 ? textoDoPercentual(v.desconto_pb) : null,
    aviso: aviso === "Nenhum item deste pedido tem o desconto do Clube." ? "Os itens que você marcou não têm o desconto do Clube." : aviso,
    ganhaPontos: ligado.ganhaPontos,
    temAlergias,
    pontosParaTrocar: saldo,
    premios: v?.ligado ? premios : [],
    cortesia: c.ate && c.pontos ? { pontos: Number(c.pontos), ate: c.ate } : null,
    previstoCentavos: previsto,
    presentes,
    presente,
  };
}

// ---------------------------------------------------------------- a comanda (gestão)

/** O membro de cada celular da comanda, para quem atende e para o caixa. Nunca CPF, telefone, e-mail ou saldo. */
export type MembroNaMesa = {
  sessaoId: number;
  /** O primeiro nome (nulo se apagou a conta). */
  nome: string | null;
  /** Saiu do Clube depois de ligar: o celular continua, sem alerta. */
  saiu: boolean;
  /** Nulo até o primeiro envio com item dele (B3). */
  ganhaPontos: boolean | null;
  /** A conta é de alguém da equipe (fora do serviço; M2): a linha dos sócios mostra isso. */
  funcionario: boolean;
  /** "ALERGIA: glúten, ovos" (só os nomes), ou nulo. */
  alerta: string | null;
  /** Os itens dele marcados "para outra pessoa" (sem o alerta na cozinha). */
  itensParaOutra: number[];
};

const MAIOR_ID = 2_147_483_647;

/** Os membros dos celulares da comanda (vazio: nenhum celular ligado ao Clube). */
export async function membrosDoClubeNaMesa(db: Banco, ator: Ator | null, pedidoId: unknown): Promise<MembroNaMesa[]> {
  const acoes: Acao[] = ["clube.atender_na_comanda", "clube.identificar_na_comanda"];
  const acao = acoes.find((a) => pode(ator?.cargoAtivo, a)) ?? acoes[0]!;
  const id = typeof pedidoId === "number" && Number.isInteger(pedidoId) && pedidoId > 0 && pedidoId <= MAIOR_ID ? pedidoId : null;
  const quem = await exigir(db, ator, acao, { tipo: "pedido", ...(id ? { id } : {}) });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  if (id === null) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const p = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${id}`.execute(db)).rows[0];
  if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const r = await sql<{ sessao_id: number; nome: string | null; ativo: boolean; ganha_pontos: boolean | null; alergias: string[] | null; outra: boolean | null; itens_para_outra: number[]; funcionario: boolean }>`
    SELECT sessao_id, nome, ativo, ganha_pontos, alergias, outra, itens_para_outra, funcionario FROM clube_mesa_membros(${id})`.execute(db);
  return r.rows.map((x) => ({
    sessaoId: x.sessao_id,
    nome: x.nome || null,
    saiu: !x.ativo || !x.nome,
    ganhaPontos: x.ganha_pontos,
    alerta: x.alergias !== null && x.ativo ? textoDoAlertaDeAlergia(x.alergias, x.outra ?? false) : null,
    itensParaOutra: x.itens_para_outra ?? [],
    funcionario: x.funcionario,
  }));
}
