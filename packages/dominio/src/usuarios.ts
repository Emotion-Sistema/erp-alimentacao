import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { CARGOS, CARGOS_COM_SEGUNDO_FATOR, pode, podeAtribuir } from "./permissoes";
import { hashSenha, SENHA_MINIMO } from "./senha";
import { ajustarAtivas, travarEstacoes } from "./estacao";
import { cargosVigentes, exigir, type Ator } from "./sessao";
import { chaveDoDesconto, chavesDoDesconto, type ChaveDoDesconto } from "./funcionario-desconto";

/** Unidade do cargo ATIVO de quem age: só mexe em gente dessa unidade. */
function unidadesDe(quem: Ator): Set<number> {
  return new Set(quem.unidadeId === null ? [] : [quem.unidadeId]);
}

export interface UsuarioResumo {
  id: number;
  nome: string;
  login: string;
  ativo: boolean;
  cargos: string[];
  codigoDefinido: boolean;
  codigoBloqueado: boolean;
  segundoFatorConfigurado: boolean;
  /**
   * Última vez que a pessoa entrou (decisão 0042, parte 9): a entrada mais recente com usuário e senha (`sessao`; para
   * quem exige segundo fator, só a que passou dele) ou com o código no tablet da cozinha (`estacao_presenca`). Só lê o que
   * já é gravado. ISO. `null` = nunca entrou, ou quem consulta não tem `auditoria.ver` (não pode saber).
   */
  ultimoAcesso: string | null;
  /** A chave "Desconto de funcionário" (decisão 0062): sim ou não, e quem mudou por último. */
  desconto: ChaveDoDesconto;
}

export async function listarUsuarios(db: Banco, ator: Ator | null): Promise<UsuarioResumo[]> {
  const quem = await exigir(db, ator, "usuarios.ver", { tipo: "usuario" });
  const unidades = [...unidadesDe(quem)];
  if (unidades.length === 0) return [];
  // Só gente que tem ou teve cargo numa unidade de quem consulta.
  const usuarios = await db
    .selectFrom("usuario")
    .select(["id", "nome", "login", "ativo", "codigo_hash", "codigo_bloqueado_em", "totp_segredo"])
    .where("id", "in", db.selectFrom("usuario_perfil").select("usuario_id").where("unidade_id", "in", unidades))
    .orderBy("nome")
    .execute();
  const perfis = await db.selectFrom("usuario_perfil").select(["usuario_id", "perfil_codigo"]).where("removido_em", "is", null).where("unidade_id", "in", unidades).execute();
  // Último acesso é dado de auditoria (quem entrou e quando): só para quem tem `auditoria.ver` (decisão 0042, parte 9).
  // Para os outros (ex.: o supervisor) nem é consultado e vai `null`.
  const acessos = pode(quem.cargoAtivo, "auditoria.ver") ? await ultimosAcessos(db, usuarios.map((u) => u.id)) : new Map<number, string>();
  const chaves = await chavesDoDesconto(db, usuarios.map((u) => u.id));
  // Nenhum hash ou segredo sai daqui: só se existe ou não.
  return usuarios.map((u) => ({
    id: u.id,
    nome: u.nome,
    login: u.login,
    ativo: u.ativo,
    cargos: perfis.filter((p) => p.usuario_id === u.id).map((p) => p.perfil_codigo),
    codigoDefinido: !!u.codigo_hash,
    codigoBloqueado: !!u.codigo_bloqueado_em,
    segundoFatorConfigurado: !!u.totp_segredo,
    ultimoAcesso: acessos.get(u.id) ?? null,
    desconto: chaves.get(u.id) ?? { ligado: false, origem: null, mudadoEm: null, mudadoPor: null },
  }));
}

/**
 * A entrada mais recente de cada pessoa (sessão da gestão ou tablet da cozinha). Nada de IP nem aparelho. Quem tem cargo
 * que exige segundo fator só conta a sessão que passou dele (`segundo_fator_ok`): senha certa sem o código não é acesso.
 */
async function ultimosAcessos(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const r = await sql<{ usuario_id: number; quando: Date }>`
    SELECT usuario_id, max(quando) AS quando FROM (
      SELECT s.usuario_id, max(s.criada_em) AS quando FROM sessao s
      WHERE s.usuario_id = ANY(${ids}::int[])
        AND (s.segundo_fator_ok OR NOT EXISTS (
          SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = s.usuario_id AND p.removido_em IS NULL
            AND p.perfil_codigo = ANY(${[...CARGOS_COM_SEGUNDO_FATOR]}::text[])))
      GROUP BY s.usuario_id
      UNION ALL
      SELECT usuario_id, max(entrou_em) AS quando FROM estacao_presenca WHERE usuario_id = ANY(${ids}::int[]) GROUP BY usuario_id
    ) x GROUP BY usuario_id`.execute(db);
  return new Map(r.rows.map((l) => [l.usuario_id, new Date(l.quando).toISOString()]));
}

export const dadosNovoUsuario = z.object({
  nome: z.string().trim().min(2).max(120),
  login: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, "Use de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado."),
  senha: z.string().min(SENHA_MINIMO, `A senha precisa de pelo menos ${SENHA_MINIMO} caracteres.`).max(200),
  cargo: z.enum(CARGOS),
  unidadeId: z.number().int().positive().optional(),
});

/** Recusa registrada na auditoria, com a mesma forma para todas as operações de pessoas. */
async function recusar(db: Banco, quem: Ator, operacao: string, alvoId: number | undefined, motivo: string, mensagem: string): Promise<never> {
  await auditar(db, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "recusado", alvoTipo: "usuario", alvoId, detalhes: { operacao, motivo }, ip: quem.ip });
  throw new ErroDeRegra("sem_permissao", mensagem);
}

export async function criarUsuario(db: Banco, ator: Ator | null, dados: unknown): Promise<UsuarioResumo> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario" });
  const parse = dadosNovoUsuario.safeParse(dados);
  if (!parse.success) {
    throw new ErroDeRegra("dados_invalidos", parse.error.issues.map((i) => i.message).join(" "));
  }
  const d = parse.data;
  // Cada cargo só pode ser dado por quem está na lista QUEM_ATRIBUI (ex.: gerente geral
  // não cria financeiro, dono nem administrador).
  if (!podeAtribuir(quem.cargoAtivo, [d.cargo])) await recusar(db, quem, "criar", undefined, `cargo_${d.cargo}`, "Seu cargo não pode criar um usuário com esse cargo.");
  const unidadeId = d.unidadeId ?? quem.unidadeId;
  if (!unidadeId) throw new ErroDeRegra("dados_invalidos", "Informe a unidade.");
  if (!unidadesDe(quem).has(unidadeId)) await recusar(db, quem, "criar", undefined, "outra_unidade", "Você só cadastra gente da sua unidade.");
  const senhaHash = await hashSenha(d.senha);
  try {
    return await db.transaction().execute(async (trx) => {
      const u = await trx
        .insertInto("usuario")
        .values({ nome: d.nome, login: d.login, senha_hash: senhaHash })
        .returning(["id", "nome", "login", "ativo"])
        .executeTakeFirstOrThrow();
      await trx.insertInto("usuario_perfil").values({ usuario_id: u.id, perfil_codigo: d.cargo, unidade_id: unidadeId, criado_por: quem.usuarioId }).execute();
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "usuarios.gerenciar",
        resultado: "permitido",
        alvoTipo: "usuario",
        alvoId: u.id,
        detalhes: { operacao: "criar", login: d.login, cargo: d.cargo },
        ip: quem.ip,
      });
      // A chave do desconto nasce com o primeiro cargo, pelo padrão do banco (decisão 0062: "sim", menos o contador).
      return { ...u, cargos: [d.cargo], codigoDefinido: false, codigoBloqueado: false, segundoFatorConfigurado: false, ultimoAcesso: null, desconto: await chaveDoDesconto(trx, u.id) };
    });
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    if (codigo === "23505") throw new ErroDeRegra("conflito", "Já existe um usuário com esse login.");
    if (codigo === "23503") throw new ErroDeRegra("dados_invalidos", "Unidade não encontrada.");
    throw e;
  }
}

/**
 * Para mexer em alguém, quem age precisa poder atribuir TODOS os cargos atuais da pessoa
 * (e o cargo mexido). Ninguém mexe nos próprios cargos.
 */
async function conferirAlvo(db: Banco, quem: Ator, usuarioId: number, operacao: string, cargoMexido?: string) {
  if (usuarioId === quem.usuarioId) await recusar(db, quem, operacao, usuarioId, "proprio_usuario", "Você não pode mexer nos seus próprios cargos nem se desligar.");
  const alvo = await db.selectFrom("usuario").select(["id", "ativo"]).where("id", "=", usuarioId).executeTakeFirst();
  if (!alvo) throw new ErroDeRegra("nao_encontrado", "Usuário não encontrado.");
  const vigentes = await cargosVigentes(db, usuarioId);
  const cargosAlvo = vigentes.map((c) => c.cargo);
  if (!podeAtribuir(quem.cargoAtivo, [...cargosAlvo, ...(cargoMexido ? [cargoMexido] : [])])) {
    await recusar(db, quem, operacao, usuarioId, "cargo_acima", "Seu cargo não pode mexer nesse usuário ou nesse cargo.");
  }
  const unidades = unidadesDe(quem);
  if (!vigentes.every((c) => unidades.has(c.unidadeId))) await recusar(db, quem, operacao, usuarioId, "outra_unidade", "Essa pessoa não é da sua unidade.");
  return { ativo: alvo.ativo, cargosAlvo };
}

/**
 * Dentro da transação da escrita: trava a pessoa e confere de novo os cargos, para duas
 * mudanças ao mesmo tempo não furarem a regra (ex.: alguém promovido no mesmo instante,
 * ou duas retiradas deixando a pessoa sem cargo).
 */
async function travarEConferir(trx: Banco, quem: Ator, usuarioId: number, cargosVistos: string[], cargoMexido?: string) {
  await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
  const agora = (await cargosVigentes(trx, usuarioId)).map((c) => c.cargo);
  const mudou = agora.length !== cargosVistos.length || agora.some((c) => !cargosVistos.includes(c));
  if (mudou || !podeAtribuir(quem.cargoAtivo, [...agora, ...(cargoMexido ? [cargoMexido] : [])])) {
    throw new ErroDeRegra("conflito", "Os cargos dessa pessoa mudaram agora há pouco. Atualize a tela e tente de novo.");
  }
  return agora;
}

/** Os tablets (estações) onde a pessoa tem presença aberta, em ordem de id. */
async function tabletsDaPessoa(db: Banco, usuarioId: number): Promise<number[]> {
  const r = await sql<{ estacao_id: number }>`
    SELECT DISTINCT estacao_id FROM estacao_presenca WHERE usuario_id = ${usuarioId} AND saiu_em IS NULL ORDER BY estacao_id`.execute(db);
  return r.rows.map((x) => x.estacao_id);
}

/** Sinal interno: a pessoa entrou em outro tablet entre a leitura e a trava; a transação é desfeita e refeita. */
class EntrouEmOutroTablet extends Error {}
const TENTATIVAS_NA_ORDEM = 3;

/**
 * Transação de quem tira a pessoa dos tablets (tirar cargo, desligar), na ordem de travas de toda a estação (decisão
 * 0064, item e): primeiro os tablets onde ela está (em ordem de id), depois a linha dela, depois as presenças. É a ordem
 * da entrada (estações, depois a pessoa), do "Sair", da troca de tela e da limpeza das vencidas (estação, depois a
 * presença e a auditoria em nome dela, que segura a linha dela pela chave estrangeira). Antes a linha da pessoa vinha
 * primeiro e o tablet por último: com a entrada em outro tablet, o "Sair" ou a troca de tela no mesmo instante, as duas
 * esperavam uma pela outra (impasse).
 *
 * Os tablets são lidos antes da transação. Com a linha da pessoa travada ninguém a põe em outro tablet (a entrada também
 * trava essa linha), então a lista é conferida de novo ali: se ela entrou em um tablet que não foi travado, a transação
 * é desfeita e refeita com a lista nova (até 3 vezes; depois, 409 para tentar de novo).
 */
async function naOrdemDosTablets<T>(db: Banco, usuarioId: number, fazer: (trx: Banco) => Promise<T>): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    const tablets = await tabletsDaPessoa(db, usuarioId);
    try {
      return await db.transaction().execute(async (trx) => {
        await travarEstacoes(trx, tablets);
        await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
        if ((await tabletsDaPessoa(trx, usuarioId)).some((id) => !tablets.includes(id))) throw new EntrouEmOutroTablet();
        return fazer(trx);
      });
    } catch (e) {
      if (!(e instanceof EntrouEmOutroTablet)) throw e;
      if (tentativa >= TENTATIVAS_NA_ORDEM) throw new ErroDeRegra("conflito", "Essa pessoa acabou de entrar em outro tablet. Tente de novo.");
    }
  }
}

const dadosCargo = z.object({ cargo: z.enum(CARGOS), unidadeId: z.number().int().positive().optional() });

/** Dá mais um cargo a alguém (uma pessoa pode ter mais de um). */
export async function darCargo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCargo.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Cargo inválido.");
  const { cargo } = parse.data;
  const unidadeId = parse.data.unidadeId ?? quem.unidadeId;
  if (!unidadeId) throw new ErroDeRegra("dados_invalidos", "Informe a unidade.");
  const alvo = await conferirAlvo(db, quem, usuarioId, "dar_cargo", cargo);
  if (!alvo.ativo) throw new ErroDeRegra("conflito", "Este usuário está desligado.");
  if (!unidadesDe(quem).has(unidadeId)) await recusar(db, quem, "dar_cargo", usuarioId, "outra_unidade", "Você só dá cargo na sua unidade.");
  try {
    await db.transaction().execute(async (trx) => {
      await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo, cargo);
      await trx.insertInto("usuario_perfil").values({ usuario_id: usuarioId, perfil_codigo: cargo, unidade_id: unidadeId, criado_por: quem.usuarioId }).execute();
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "dar_cargo", cargo }, ip: quem.ip });
    });
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    if (codigo === "23505") throw new ErroDeRegra("conflito", "Essa pessoa já tem esse cargo.");
    if (codigo === "23503") throw new ErroDeRegra("dados_invalidos", "Unidade não encontrada.");
    throw e;
  }
}

/** Tira um cargo (fica no histórico com data e autor). O último cargo não sai: use desligar. */
export async function tirarCargo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCargo.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Cargo inválido.");
  const { cargo } = parse.data;
  const alvo = await conferirAlvo(db, quem, usuarioId, "tirar_cargo", cargo);
  if (!alvo.cargosAlvo.includes(cargo)) throw new ErroDeRegra("conflito", "Essa pessoa não tem esse cargo.");
  if (alvo.cargosAlvo.length === 1) throw new ErroDeRegra("conflito", "Este é o único cargo da pessoa. Para tirar o acesso, desligue o usuário.");
  // Tablets dela, depois a linha dela, depois as presenças (decisão 0064, item e).
  await naOrdemDosTablets(db, usuarioId, async (trx) => {
    const atuais = await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo, cargo);
    if (atuais.length <= 1) throw new ErroDeRegra("conflito", "Este é o único cargo da pessoa. Para tirar o acesso, desligue o usuário.");
    const agora = new Date();
    await trx
      .updateTable("usuario_perfil")
      .set({ removido_em: agora, removido_por: quem.usuarioId })
      .where("usuario_id", "=", usuarioId)
      .where("perfil_codigo", "=", cargo)
      .where("removido_em", "is", null)
      .execute();
    // Se ela estava na estação com esse cargo, sai na hora.
    const saidas = await trx
      .updateTable("estacao_presenca")
      .set({ saiu_em: agora, motivo_saida: "saiu", ativa_desde: null })
      .where("usuario_id", "=", usuarioId)
      .where("cargo", "=", cargo)
      .where("saiu_em", "is", null)
      .returning("estacao_id")
      .execute();
    await ajustarAtivas(trx, saidas.map((x) => x.estacao_id));
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "tirar_cargo", cargo }, ip: quem.ip });
  });
}

/**
 * Desliga o funcionário: corta o acesso na hora (sessões abertas revogadas e saída de
 * qualquer estação) e registra. Nada é apagado.
 */
export async function desligarUsuario(db: Banco, ator: Ator | null, usuarioId: number): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const alvo = await conferirAlvo(db, quem, usuarioId, "desligar");
  // Tablets dela, depois a linha dela, depois as sessões e as presenças (decisão 0064, item e).
  await naOrdemDosTablets(db, usuarioId, async (trx) => {
    await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo);
    const agora = new Date();
    const r = await trx.updateTable("usuario").set({ ativo: false, desligado_em: agora }).where("id", "=", usuarioId).where("ativo", "=", true).executeTakeFirst();
    if (r.numUpdatedRows === 0n) throw new ErroDeRegra("conflito", "Este usuário já está desligado.");
    await trx.updateTable("sessao").set({ revogada_em: agora }).where("usuario_id", "=", usuarioId).where("revogada_em", "is", null).execute();
    const saidas = await trx
      .updateTable("estacao_presenca")
      .set({ saiu_em: agora, motivo_saida: "desligado", ativa_desde: null })
      .where("usuario_id", "=", usuarioId)
      .where("saiu_em", "is", null)
      .returning("estacao_id")
      .execute();
    await ajustarAtivas(trx, saidas.map((x) => x.estacao_id));
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "desligar" }, ip: quem.ip });
  });
}
