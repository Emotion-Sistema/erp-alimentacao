/**
 * "Baixar uma cópia dos meus dados" (Clube, parte 5 da 0072, H24; LGPD: direito de acesso do titular). Na conta da loja, a
 * própria pessoa logada baixa um arquivo com o que a E-MOTION guarda dela: a conta, os aceites, o Clube (com o CPF
 * COMPLETO, só aqui e só para ela), as alergias, os pontos e os pedidos.
 *
 * - Só a conta do aparelho (o cookie da sessão); nunca de outra pessoa. A gestão não tem este caminho.
 * - Limite por conta (H92): 3 por hora e 10 por dia, além dos limites por minuto da rota (IP, aparelho, fusível). Cada cópia
 *   fica registrada (evento `copia_baixada` da conta, sem o dado).
 * - O CPF vem decifrado com a chave do Clube (só a loja tem). Sem a chave (ou num banco de outro ambiente), o CPF sai como
 *   "indisponível", e o resto da cópia sai igual.
 * - Nada interno: sem ids de outras tabelas, sem resumo do CPF, sem quem da equipe mexeu, sem o IP.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { contaDaSessao, traduzirSessaoTerminada } from "./cliente-conta";
import { chaveDoClube } from "./clube-membro";
import { saldoDePontos } from "./clube-pontos";
import { ErroDeRegra } from "./erros";
import { reservarTentativa } from "./limite-tentativa";
import { decifrarCom } from "./segredos";
import { validar } from "./validar";

/** Versão do formato do arquivo (muda quando o conteúdo muda). */
/** 2026-12-29: "pontosGanhos" de cada pedido vem do extrato (o ganho menos o estorno dele), não do previsto no pedido. */
export const VERSAO_DA_COPIA = "2026-12-29";
/** Tetos por conta (H92). */
export const LIMITES_DA_COPIA = { contaHora: 3, contaDia: 10 } as const;
/** Pedidos na cópia (proteção do servidor; a casa não chega perto disso por pessoa). */
export const PEDIDOS_NA_COPIA = 2000;
export const COPIA_BLOQUEADA = "Você já baixou a cópia dos seus dados várias vezes agora. Espere um pouco e tente de novo.";

export type CopiaDosDados = {
  formato: { nome: "E-MOTION: cópia dos dados da conta"; versao: string };
  geradaEm: string;
  conta: {
    criadaEm: string;
    nome: string;
    email: string;
    telefone: string;
    ultimoEndereco: unknown;
    ultimoCarrinho: unknown;
    funcionario: boolean;
  };
  aceites: { tipo: string; versao: string; em: string }[];
  /** Os vínculos da conta: o de funcionário (desde quando, até quando) e os pedidos de convênio (o código, a situação, a empresa). */
  vinculos: {
    funcionario: { desde: string; ate: string | null }[];
    convenios: { codigo: string; pedidoEm: string; situacao: "aguardando" | "aprovado" | "recusado" | "encerrado"; empresa: string | null }[];
  };
  clube: {
    /** Cada vez que a pessoa esteve no Clube (a marca fica, sem dado pessoal, depois de sair). */
    participacoes: { entrouEm: string; saiuEm: string | null; motivoDaSaida: string | null }[];
    /** A entrada no Clube que espera a conferência do gerente (o cadastro guardado só até a decisão, no máximo 30 dias). */
    entradaEmConferencia: { pedidaEm: string; cpf: string; nascimento: string; cep: string; endereco: unknown; ofertas: boolean; alergias: { nomes: string[]; outra: boolean } | null }[];
    /** O cadastro de agora (nulo se não está no Clube: ao sair, ele é apagado). */
    cadastro: {
      cpf: string;
      nascimento: string;
      cep: string;
      endereco: unknown;
      ofertas: boolean;
      alergias: { nomes: string[]; outra: boolean } | null;
    } | null;
    pontos: { saldo: number; extrato: { tipo: string; pontos: number; em: string; venceEm: string | null; pedido: number | null }[] };
  };
  pedidos: {
    pedido: number;
    feitoEm: string;
    receber: string;
    contato: { nome: string; telefone: string; endereco: unknown };
    itens: { produto: string; quantidade: number; totalCentavos: number | null; para: string | null }[];
    subtotalCentavos: number;
    taxaEntregaCentavos: number;
    descontoCentavos: number;
    totalCentavos: number;
    pontosGanhos: number;
    pontosUsados: number;
    pagamento: string | null;
    encerrado: string | null;
  }[];
};

const esquemaCopia = z.object({}, { error: "Dados inválidos." }).strict();
const iso = (d: Date | string) => new Date(d).toISOString();

/** A cópia dos dados da conta logada neste aparelho (H24). */
export async function copiaDosDadosDaConta(db: Banco, segredo: unknown, dados: unknown): Promise<CopiaDosDados> {
  validar(esquemaCopia, dados ?? {});
  const sessao = await contaDaSessao(db, segredo);
  if (!sessao) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  const contaId = sessao.contaId;
  if (
    !(await reservarTentativa(db, [
      { chave: `copia:hora:conta:${contaId}`, maximo: LIMITES_DA_COPIA.contaHora, janela: "hora" },
      { chave: `copia:dia:conta:${contaId}`, maximo: LIMITES_DA_COPIA.contaDia, janela: "dia" },
    ]))
  )
    throw new ErroDeRegra("bloqueado", COPIA_BLOQUEADA);

  // Sessão terminada no meio: "Entre na sua conta de novo" (revisão do PR 797, L1).
  return db
    .transaction()
    .execute(async (trx) => {
    // Tudo num retrato só (a mesma transação, só leitura até o registro no fim).
    // Os dados da conta e o cadastro do Clube vêm só pelas funções do banco que recebem o segredo da sessão (Portão 3, M1):
    // a loja não lê as tabelas dos dados pessoais.
    const c = (
      await sql<{ criada_em: Date; nome: string; email: string; telefone: string; endereco: unknown; carrinho: unknown }>`
        SELECT criada_em, nome, email, telefone, endereco, carrinho FROM loja_conta_dados(${segredo as string}) WHERE conta_id = ${contaId}`.execute(trx)
    ).rows[0];
    if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
    const funcionario = (await sql<{ vinculo_id: number }>`SELECT vinculo_id FROM loja_funcionario_da_conta(${contaId})`.execute(trx)).rows.length > 0;
    const aceites = (
      await sql<{ tipo: string; versao: string; em: Date }>`SELECT tipo, versao, em FROM cliente_aceite WHERE conta_id = ${contaId} ORDER BY id`.execute(trx)
    ).rows.map((a) => ({ tipo: a.tipo, versao: a.versao, em: iso(a.em) }));

    // O Clube: as participações (a marca), o cadastro de agora (com o CPF completo) e os pontos.
    const participacoes = (
      await sql<{ entrou_em: Date; saiu_em: Date | null; motivo: string | null }>`
        SELECT m.entrou_em, f.em AS saiu_em, f.motivo FROM clube_membro m LEFT JOIN clube_membro_fim f ON f.membro_id = m.id
        WHERE m.conta_id = ${contaId} ORDER BY m.id`.execute(trx)
    ).rows.map((p) => ({ entrouEm: iso(p.entrou_em), saiuEm: p.saiu_em ? iso(p.saiu_em) : null, motivoDaSaida: p.motivo }));
    const d = (
      await sql<{ cpf_cifrado: string; nascimento: string; cep: string; endereco: unknown; ofertas: boolean; nomes: string[] | null; outra: boolean | null }>`
        SELECT d.cpf_cifrado, to_char(d.nascimento, 'YYYY-MM-DD') AS nascimento, d.cep, d.endereco, d.ofertas, d.outra,
          (SELECT array_agg(coalesce(x.nome, c.codigo) ORDER BY coalesce(x.ordem, 99999), c.codigo)
             FROM unnest(d.alergenicos) AS c(codigo) LEFT JOIN alergenico x ON x.codigo = c.codigo) AS nomes
        FROM loja_clube_cadastro(${segredo as string}) d`.execute(trx)
    ).rows[0];
    const k = chaveDoClube();
    // O CPF completo, só aqui e só para o titular logado (decifrado com a chave do Clube, que só a loja tem).
    const decifrar = (cifrado: string) => {
      if (!k) return "indisponível";
      try {
        const digitos = decifrarCom(k, cifrado);
        return /^\d{11}$/.test(digitos) ? `${digitos.slice(0, 3)}.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-${digitos.slice(9)}` : digitos;
      } catch {
        return "indisponível"; // banco de outro ambiente, com outra chave
      }
    };
    const cpf = d ? decifrar(d.cpf_cifrado) : "indisponível";
    // A entrada que espera a conferência (revisão do PR 404, item 3): pela função estreita, que recebe o segredo da sessão e
    // acha a conta pelo resumo calculado dentro do banco (revisão do PR 404, rodada 2, e do PR 408, BAIXO 5).
    const nomesDoCatalogo = new Map(
      (await sql<{ codigo: string; nome: string }>`SELECT codigo, nome FROM alergenico ORDER BY ordem, codigo`.execute(trx)).rows.map((a) => [a.codigo, a.nome]),
    );
    const entradaEmConferencia = (
      await sql<{ pedida_em: Date; cpf_cifrado: string; nascimento: string; cep: string; endereco: unknown; ofertas: boolean; alergenicos: string[] | null; outra: boolean | null }>`
        SELECT pedida_em, cpf_cifrado, to_char(nascimento, 'YYYY-MM-DD') AS nascimento, cep, endereco, ofertas, alergenicos, outra FROM clube_entrada_da_sessao(${segredo as string})`.execute(trx)
    ).rows.map((e) => ({
      pedidaEm: iso(e.pedida_em),
      cpf: decifrar(e.cpf_cifrado),
      nascimento: e.nascimento,
      cep: e.cep,
      endereco: e.endereco,
      ofertas: e.ofertas,
      alergias: e.alergenicos || e.outra ? { nomes: (e.alergenicos ?? []).map((c) => nomesDoCatalogo.get(c) ?? c), outra: !!e.outra } : null,
    }));
    // Os vínculos (revisão do PR 404, item 3): o de funcionário e os pedidos de convênio, com a empresa só depois da aprovação.
    const funcionarioVinculos = (
      await sql<{ ligado_em: Date; fim: Date | null }>`
        SELECT f.ligado_em, (SELECT x.em FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id) AS fim FROM cliente_funcionario f WHERE f.conta_id = ${contaId} ORDER BY f.id`.execute(trx)
    ).rows.map((f) => ({ desde: iso(f.ligado_em), ate: f.fim ? iso(f.fim) : null }));
    const convenios = (
      await sql<{ codigo: string; pedido_em: Date; aprovado: boolean | null; fim: boolean; empresa: string | null }>`
        SELECT p.codigo, p.pedido_em, d.aprovado, EXISTS (SELECT 1 FROM cliente_convenio_fim x WHERE x.pedido_id = p.id) AS fim,
          CASE WHEN d.aprovado THEN (SELECT v.empresa FROM convenio_versao v WHERE v.convenio_id = p.convenio_id ORDER BY v.id DESC LIMIT 1) END AS empresa
        FROM cliente_convenio_pedido p LEFT JOIN cliente_convenio_decisao d ON d.pedido_id = p.id
        WHERE p.conta_id = ${contaId} ORDER BY p.id`.execute(trx)
    ).rows.map((c) => ({
      codigo: c.codigo,
      pedidoEm: iso(c.pedido_em),
      situacao: (c.fim ? "encerrado" : c.aprovado === null ? "aguardando" : c.aprovado ? "aprovado" : "recusado") as "aguardando" | "aprovado" | "recusado" | "encerrado",
      empresa: c.empresa,
    }));
    const extrato = (
      await sql<{ tipo: string; pontos: number; em: Date; expira_em: Date | null; pedido_id: number | null }>`
        SELECT m.tipo, m.pontos, m.em, CASE WHEN m.tipo IN ('ganho', 'presente') THEN m.expira_em END AS expira_em, o.pedido_id
        FROM clube_ponto_movimento m LEFT JOIN loja_pedido o ON o.id = m.loja_pedido_id
        WHERE m.conta_id = ${contaId} ORDER BY m.id`.execute(trx)
    ).rows.map((m) => ({ tipo: m.tipo, pontos: m.pontos, em: iso(m.em), venceEm: m.expira_em ? iso(m.expira_em) : null, pedido: m.pedido_id }));
    const saldo = await saldoDePontos(trx, contaId);

    // Os pedidos online da conta, com os itens (o nome do produto, a quantidade, o valor e, com alergia, para quem era).
    const pedidos = (
      await sql<{
        pedido_id: number;
        criado_em: Date;
        receber: string;
        nome: string;
        telefone: string;
        endereco: unknown;
        subtotal_centavos: number;
        taxa_entrega_centavos: number;
        desconto_centavos: number;
        total_centavos: number;
        resgate_pontos: number;
        pontos_ganhos: number;
        pagamento: string | null;
        encerrado: string | null;
        itens: { produto: string; quantidade: number; totalCentavos: number | null; para: string | null }[];
      }>`
        SELECT o.pedido_id, o.criado_em, o.receber, k.nome, k.telefone, k.endereco, o.subtotal_centavos, o.taxa_entrega_centavos,
          o.desconto_centavos, o.total_centavos, o.resgate_pontos,
          -- Os pontos que o pedido de fato deu (o extrato, revisão do PR 714, L5): o ganho dele menos o estorno desse ganho
          -- (o estorno tira só o que ainda não tinha vencido, H40). O previsto no "Pagar" (loja_pedido.clube_pontos) não serve: o
          -- pedido não pago não deu nada.
          (SELECT coalesce(sum(m.pontos), 0)::int FROM clube_ponto_movimento g JOIN clube_ponto_movimento m ON m.id = g.id OR (m.lote_id = g.id AND m.tipo = 'estorno')
             WHERE g.loja_pedido_id = o.id AND g.tipo = 'ganho') AS pontos_ganhos,
          (SELECT lp.estado FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id ORDER BY lp.id DESC LIMIT 1) AS pagamento,
          (SELECT f.situacao FROM pedido_fim f WHERE f.pedido_id = o.pedido_id) AS encerrado,
          (SELECT coalesce(jsonb_agg(jsonb_build_object('produto', pr.nome, 'quantidade', i.quantidade, 'totalCentavos', i.total_centavos,
                    'para', q.para) ORDER BY i.id), '[]')
             FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id JOIN produto pr ON pr.id = i.produto_id
             LEFT JOIN pedido_item_para_quem q ON q.pedido_item_id = i.id
             WHERE r.pedido_id = o.pedido_id AND i.removido_em IS NULL) AS itens
        FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
        WHERE o.conta_id = ${contaId} ORDER BY o.id DESC LIMIT ${PEDIDOS_NA_COPIA}`.execute(trx)
    ).rows.map((p) => ({
      pedido: p.pedido_id,
      feitoEm: iso(p.criado_em),
      receber: p.receber,
      contato: { nome: p.nome, telefone: p.telefone, endereco: p.endereco },
      itens: p.itens,
      subtotalCentavos: p.subtotal_centavos,
      taxaEntregaCentavos: p.taxa_entrega_centavos,
      descontoCentavos: p.desconto_centavos,
      totalCentavos: p.total_centavos,
      pontosGanhos: p.pontos_ganhos,
      pontosUsados: p.resgate_pontos,
      pagamento: p.pagamento,
      encerrado: p.encerrado,
    }));

    // O registro da cópia (sem o dado), na mesma transação: sem registro, sem cópia.
    // Com o segredo da sessão nesta transação (Segurança S8e, migração 0227).
    await sql`SELECT set_config('erp.loja_sessao', ${segredo as string}, true)`.execute(trx);
    await sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${contaId}, 'copia_baixada')`.execute(trx);
    return {
      formato: { nome: "E-MOTION: cópia dos dados da conta" as const, versao: VERSAO_DA_COPIA },
      geradaEm: new Date().toISOString(),
      conta: { criadaEm: iso(c.criada_em), nome: c.nome, email: c.email, telefone: c.telefone, ultimoEndereco: c.endereco, ultimoCarrinho: c.carrinho, funcionario },
      aceites,
      vinculos: { funcionario: funcionarioVinculos, convenios },
      clube: {
        participacoes,
        entradaEmConferencia,
        cadastro: d
          ? { cpf, nascimento: d.nascimento, cep: d.cep, endereco: d.endereco, ofertas: d.ofertas, alergias: d.nomes || d.outra ? { nomes: d.nomes ?? [], outra: !!d.outra } : null }
          : null,
        pontos: { saldo, extrato },
      },
      pedidos,
    };
  })
    .catch(traduzirSessaoTerminada);
}
