/**
 * Dados da empresa da loja (E31, PR 2; decisão 0082, H11): razão social, CNPJ e nome fantasia, que vão na capa do pacote
 * contábil. Ver e mudar: quem cuida das configurações (`configuracao.gerenciar`: sócios, administrador e programador).
 * Mudar é gravar uma linha nova em `empresa_cadastro` (migração 0181, só de inserção; vale a última); a antiga fica no
 * histórico, com quem mudou e quando. Gravar o mesmo de novo não grava nada.
 *
 * O texto é limpo antes de gravar (caractere invisível sai) e o CNPJ é conferido aqui com a mesma regra do banco: o erro
 * chega à pessoa em palavras simples, nunca a mensagem do banco.
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { conferirDadosDaEmpresa, type DadosDaEmpresa, type MudancaDosDadosDaEmpresa, type TelaDosDadosDaEmpresa } from "./empresa-cadastro-comum";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

type Linha = { id: number; razao_social: string; cnpj: string; nome_fantasia: string | null; nome: string; em: Date };

const daLinha = (l: Linha): MudancaDosDadosDaEmpresa => ({
  razaoSocial: l.razao_social,
  cnpj: l.cnpj,
  nomeFantasia: l.nome_fantasia,
  por: l.nome,
  em: new Date(l.em).toISOString(),
});

async function linhas(db: Banco, unidadeId: number, quantas: number): Promise<Linha[]> {
  return (
    await sql<Linha>`
      SELECT c.id, c.razao_social, c.cnpj, c.nome_fantasia, u.nome, c.em
      FROM empresa_cadastro c JOIN usuario u ON u.id = c.por
      WHERE c.unidade_id = ${unidadeId} ORDER BY c.id DESC LIMIT ${quantas}`.execute(db)
  ).rows;
}

/**
 * Os dados que valem agora na loja, com o número da linha (o pacote contábil grava qual linha usou). Nulo: ainda não
 * preenchidos. Sem permissão própria: quem chama (o pacote) já conferiu a dele.
 */
export async function dadosDaEmpresaDaUnidade(db: Banco, unidadeId: number): Promise<(DadosDaEmpresa & { id: number }) | null> {
  const l = (await linhas(db, unidadeId, 1))[0];
  return l ? { id: l.id, razaoSocial: l.razao_social, cnpj: l.cnpj, nomeFantasia: l.nome_fantasia } : null;
}

async function daUnidade(db: Banco, ator: Ator | null) {
  const quem = await exigir(db, ator, "configuracao.gerenciar", { tipo: "empresa_cadastro" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

export async function verDadosDaEmpresa(db: Banco, ator: Ator | null): Promise<TelaDosDadosDaEmpresa> {
  const quem = await daUnidade(db, ator);
  const historico = (await linhas(db, quem.unidadeId, 20)).map(daLinha);
  return { atual: historico[0] ?? null, historico, podeMudar: pode(quem.cargoAtivo, "configuracao.gerenciar") };
}

/** Grava os dados da empresa (uma linha nova, se algo mudou), com a auditoria do antes e do depois. */
export async function salvarDadosDaEmpresa(db: Banco, ator: Ator | null, dados: unknown): Promise<TelaDosDadosDaEmpresa> {
  const quem = await daUnidade(db, ator);
  if (typeof dados !== "object" || dados === null || Array.isArray(dados)) throw new ErroDeRegra("dados_invalidos", "Dados inválidos.");
  const campos = dados as Record<string, unknown>;
  if (Object.keys(campos).some((k) => !["razaoSocial", "cnpj", "nomeFantasia"].includes(k))) throw new ErroDeRegra("dados_invalidos", "Dados inválidos.");
  const r = conferirDadosDaEmpresa(campos);
  if (!r.ok) throw new ErroDeRegra("dados_invalidos", Object.values(r.erros).join(" "));
  const d = r.dados;
  await db.transaction().execute(async (trx) => {
    // Duas gravações ao mesmo tempo na mesma loja: uma depois da outra (a segunda vê a primeira e não repete a linha).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`empresa_cadastro:${quem.unidadeId}`}))`.execute(trx);
    const antes = await dadosDaEmpresaDaUnidade(trx, quem.unidadeId);
    if (antes && antes.razaoSocial === d.razaoSocial && antes.cnpj === d.cnpj && antes.nomeFantasia === d.nomeFantasia) return;
    try {
      await sql`INSERT INTO empresa_cadastro (unidade_id, razao_social, cnpj, nome_fantasia, por)
        VALUES (${quem.unidadeId}, ${d.razaoSocial}, ${d.cnpj}, ${d.nomeFantasia}, ${quem.usuarioId})`.execute(trx);
    } catch (e) {
      // A conferência acima é a mesma do banco; se ainda assim o banco recusar, a pessoa lê uma frase, não o erro dele.
      if ((e as { code?: string }).code === "23514") throw new ErroDeRegra("dados_invalidos", "Os dados da empresa não foram aceitos: confira a razão social, o CNPJ e o nome fantasia.");
      throw e;
    }
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "configuracao.gerenciar",
      resultado: "permitido",
      alvoTipo: "empresa_cadastro",
      alvoId: quem.unidadeId,
      detalhes: { antes: antes ? { razaoSocial: antes.razaoSocial, cnpj: antes.cnpj, nomeFantasia: antes.nomeFantasia } : null, depois: d },
      ip: quem.ip,
    });
  });
  return verDadosDaEmpresa(db, quem);
}
