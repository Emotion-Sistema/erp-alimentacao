/**
 * Pessoas de teste da HOMOLOGAÇÃO (responsável, 23/12/2026: "Crie todos os cargos necessários seguindo esse modelo", com
 * uma senha só para todos). Uma pessoa por cargo, no modelo que ele já usava em Pessoas > Funcionários: nome "Teste " + o
 * nome do cargo na tela, em minúsculas ("Teste cozinheira"), e usuário "teste." + o cargo em letras simples
 * ("teste.cozinheira"). Só pelo terminal do servidor (`erp pessoas-de-teste`), como o primeiro acesso e o zerar segundo
 * fator: não há rota nem tela. A senha é digitada no terminal por quem roda (nunca fica no código, que é público).
 *
 * O que faz (pode rodar quantas vezes quiser; a segunda vez, com a mesma senha, não muda nada):
 *   - quem não existe nasce com o cargo, a senha digitada (sem troca no primeiro acesso), um CPF FICTÍCIO e a matrícula
 *     que o banco dá;
 *   - quem já existe (o mesmo usuário) não é duplicado: ganha o cargo, se não tem, e a senha digitada, se a dele é outra
 *     (as sessões abertas dele caem); nome, matrícula, CPF que já tinha e os outros cargos ficam como estão;
 *   - o cargo dado aqui (ao criar ou ao acrescentar) grava a própria pessoa como quem deu (`criado_por`): assim conta como
 *     cargo dado pelo sistema e o Programador de teste começa na quarentena de 24 h (H5 e H7 da decisão 0011), como o
 *     criado pela tela. Com `criado_por` vazio ele nasceria fora da quarentena (revisão do PR 389);
 *   - cozinheira e auxiliar de cozinha ganham o código do tablet (4 números, a regra do código), diferente do código de
 *     todas as outras pessoas ativas;
 *   - o segundo fator NÃO muda: quem tem cargo que exige o aplicativo autenticador (sócio gerente, administrador,
 *     programador e, desde 26/12/2026, financeiro e contador) configura no primeiro acesso, como qualquer pessoa;
 *   - nada é apagado; cada mudança fica na auditoria (sem autor, `via: "terminal_do_servidor"`, com o comando), e o que
 *     mexe no Programador (ou na senha e no código de quem é protegido pela quarentena) avisa os sócios investidores (H5
 *     da decisão 0011), um aviso por mudança.
 * Fora: o sócio investidor (é o próprio responsável). Só mexe em usuários que começam com "teste.". Pula (e diz por quê)
 * quem está desligado, quem tem o cargo de sócio investidor e o Programador que já passou da quarentena sem ter
 * configurado o autenticador (a senha conhecida daria a conta, que já pode tudo, a quem entrasse primeiro).
 *
 * A trava: só com ERP_AMBIENTE=homologacao. Qualquer outra coisa (produção, vazio, desenvolvimento, treino) recusa: sem a
 * confirmação de que não é a produção, nada. O treino já nasce com as pessoas dele (semente do treino).
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { codigoValido } from "./estacao";
import { donoDoCpf, gravarCpf, resumoDoCpf } from "./funcionario-cpf";
import { cpfFicticio, formatarMatricula } from "./matricula-comum";
import { CARGOS, exigeSegundoFator, juntaCargoComContador, NOME_DO_CARGO, type Cargo } from "./permissoes";
import { conferirSenha, hashSenha } from "./senha";
import { cargosVigentes } from "./sessao";
import { avisaAoMexerNoAcesso, avisarSociosPeloTerminal, cargoForaDaQuarentena, horasDaQuarentenaDoSocio, TRAVA_DAS_MUDANCAS_DE_CARGO } from "./socio-investidor";
import { dadosNovoUsuario } from "./usuarios";

/** Só usuários que começam com isto são tocados. */
export const PREFIXO_DAS_PESSOAS_DE_TESTE = "teste.";
export const COMANDO_DAS_PESSOAS_DE_TESTE = "erp pessoas-de-teste";

/**
 * O usuário de cada cargo, depois de "teste." (letras simples, sem acento; ponto no lugar do espaço). `null`: o cargo não
 * ganha pessoa de teste. Um cargo novo em CARGOS obriga a escolher aqui (o tipo não fecha sem ele).
 */
const USUARIO_DO_CARGO: Readonly<Record<Cargo, string | null>> = {
  dono: null,
  administrador: "administrador",
  gerente_geral: "socio.gerente",
  gerente: "gerente",
  financeiro: "financeiro",
  supervisor: "supervisor",
  atendente: "atendente",
  caixa: "caixa",
  cozinheira: "cozinheira",
  auxiliar_cozinha: "auxiliar.cozinha",
  motoboy: "motoboy",
  contador: "contador",
  programador: "programador",
};

/** Por que um cargo fica sem pessoa de teste (vai no resumo do comando). */
export const CARGOS_SEM_PESSOA_DE_TESTE: readonly { cargo: Cargo; motivo: string }[] = [
  { cargo: "dono", motivo: "é o próprio responsável; não se cria um de teste, e ninguém de teste ganha esse cargo" },
];

/** Cargos de teste que ganham o código pessoal do tablet da cozinha. */
export const CARGOS_COM_CODIGO_DE_TESTE: readonly Cargo[] = ["cozinheira", "auxiliar_cozinha"];

/**
 * Códigos que as pessoas de teste podem receber, nesta ordem: 4 números todos diferentes, sem sequência (a regra do
 * código, `codigoValido`). Fixos, para a segunda rodada achar o mesmo código e não mudar nada.
 */
export const CODIGOS_DE_TESTE: readonly string[] = ["4719", "6283", "3957", "8146", "5392", "7064", "1835", "9271", "2648", "3509", "6814", "7302"];

export type PessoaDeTeste = { cargo: Cargo; login: string; nome: string };

export const PESSOAS_DE_TESTE: readonly PessoaDeTeste[] = CARGOS.flatMap((cargo) => {
  const usuario = USUARIO_DO_CARGO[cargo];
  return usuario === null ? [] : [{ cargo, login: `${PREFIXO_DAS_PESSOAS_DE_TESTE}${usuario}`, nome: `Teste ${NOME_DO_CARGO[cargo].toLocaleLowerCase("pt-BR")}` }];
});

export type AmbienteDasPessoasDeTeste = Partial<Record<"ERP_AMBIENTE" | "NODE_ENV" | "ERP_QUARENTENA_SOCIO_HORAS", string>>;

/** Motivo para RECUSAR neste ambiente; nulo quando pode (homologação declarada). */
export function motivoParaRecusarPessoasDeTeste(env: AmbienteDasPessoasDeTeste): string | null {
  if (env.ERP_AMBIENTE === "producao") return "este servidor é a PRODUÇÃO (ERP_AMBIENTE=producao); pessoas de teste nunca vão para a produção";
  if (env.ERP_AMBIENTE === "homologacao") return null;
  return `só roda na homologação (ERP_AMBIENTE=homologacao), e aqui ERP_AMBIENTE é "${env.ERP_AMBIENTE ?? ""}": sem a confirmação de que é a homologação, nada foi feito`;
}

/** A senha que quem roda digitou serve para todos? As regras do cadastro (pelo menos SENHA_MINIMO caracteres). */
export function motivoParaRecusarSenhaDeTeste(senha: string): string | null {
  const ok = dadosNovoUsuario.shape.senha.safeParse(senha);
  return ok.success ? null : ok.error.issues.map((i) => i.message).join(" ");
}

export type SituacaoDaPessoaDeTeste = "criado" | "senha_trocada" | "acertado" | "sem_mudanca" | "pulado";

export type PessoaDeTestePronta = {
  nome: string;
  login: string;
  cargo: Cargo;
  nomeDoCargo: string;
  /** "0004" (vazio se pulada sem matrícula). */
  matricula: string;
  /** O código do tablet, só para os da cozinha (e só se não foi pulada). */
  codigo: string | null;
  situacao: SituacaoDaPessoaDeTeste;
  /** O que mudou numa pessoa que já existia ("senha trocada", "cargo dado", "código novo"...), ou o motivo do pulo. */
  detalhes: string[];
  /** O cargo exige o aplicativo autenticador: o primeiro acesso pede para configurar. */
  pedeAutenticador: boolean;
};

export type ResultadoDasPessoasDeTeste = { unidade: string; pessoas: PessoaDeTestePronta[]; semPessoa: typeof CARGOS_SEM_PESSOA_DE_TESTE };

/** Confere a lista uma vez (prefixo, regras do cadastro): um erro aqui é de programação, nunca toca no banco. */
function conferirLista(senha: string): void {
  const vistos = new Set<string>();
  for (const p of PESSOAS_DE_TESTE) {
    if (!p.login.startsWith(PREFIXO_DAS_PESSOAS_DE_TESTE)) throw new Error(`pessoa de teste sem o prefixo: ${p.login}`);
    if (vistos.has(p.login)) throw new Error(`pessoa de teste repetida: ${p.login}`);
    vistos.add(p.login);
    const ok = dadosNovoUsuario.safeParse({ nome: p.nome, login: p.login, senha, cargo: p.cargo, cpf: cpfFicticio(1) });
    if (!ok.success || ok.data.login !== p.login) throw new Error(`pessoa de teste fora das regras do cadastro: ${p.login}`);
  }
  for (const c of CODIGOS_DE_TESTE) if (!codigoValido.safeParse(c).success || new Set(c).size !== 4) throw new Error(`código de teste fora da regra: ${c}`);
}

/** Um CPF fictício que ninguém tem (vigente), a partir de uma semente própria por cargo. */
async function cpfLivre(trx: Banco, indice: number): Promise<string> {
  for (let tentativa = 0; tentativa < 50; tentativa++) {
    const cpf = cpfFicticio(70_000 + indice + tentativa * 100);
    if (!(await donoDoCpf(trx, resumoDoCpf(cpf)))) return cpf;
  }
  throw new Error("não achei um CPF fictício livre para a pessoa de teste");
}

type Linha = {
  id: number;
  nome: string;
  login: string;
  matricula: number | null;
  ativo: boolean;
  senha_hash: string | null;
  senha_provisoria: boolean;
  senha_bloqueada: boolean;
  codigo_hash: string | null;
  codigo_bloqueado: boolean;
  autenticador: boolean;
};

const ler = async (trx: Banco, login: string): Promise<Linha | undefined> =>
  (
    await sql<Linha>`
      SELECT id, nome, login, matricula, ativo, senha_hash, senha_provisoria,
        coalesce(senha_bloqueada_ate > now(), false) AS senha_bloqueada,
        codigo_hash, codigo_bloqueado_em IS NOT NULL AS codigo_bloqueado, totp_segredo IS NOT NULL AS autenticador
      FROM usuario WHERE lower(login) = ${login} FOR UPDATE`.execute(trx)
  ).rows[0];

/** O que mudou numa pessoa (na ordem): cada uma vira, se for o caso, um aviso aos sócios investidores. */
type Operacao = "criar" | "dar_cargo" | "senha_de_teste" | "definir_codigo";

/**
 * Cria ou acerta as pessoas de teste (veja o começo do arquivo), todas com `senha`. Tudo numa transação, na trava das
 * mudanças de cargo (H4 da decisão 0011): ou fica tudo, ou nada.
 */
export async function prepararPessoasDeTeste(db: Banco, senha: string, env: AmbienteDasPessoasDeTeste = process.env as AmbienteDasPessoasDeTeste): Promise<ResultadoDasPessoasDeTeste> {
  // O ambiente primeiro: com ERP_AMBIENTE=producao (ou sem declarar) nem consulta o banco.
  const motivo = motivoParaRecusarPessoasDeTeste(env);
  if (motivo) throw new ErroDeRegra("sem_permissao", `Recusado: ${motivo}.`);
  const daSenha = motivoParaRecusarSenhaDeTeste(senha);
  if (daSenha) throw new ErroDeRegra("dados_invalidos", daSenha);
  conferirLista(senha);
  const horas = horasDaQuarentenaDoSocio(env);
  const via = { via: "terminal_do_servidor", comando: COMANDO_DAS_PESSOAS_DE_TESTE } as const;

  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DAS_MUDANCAS_DE_CARGO}))`.execute(trx);
    // A primeira loja (a do primeiro acesso). Quem já tem o cargo em outra loja fica como está.
    const unidade = (await sql<{ id: number; nome: string }>`SELECT id, nome FROM unidade ORDER BY id LIMIT 1`.execute(trx)).rows[0];
    if (!unidade) throw new ErroDeRegra("conflito", "Ainda não há loja cadastrada. Rode antes: erp primeiro-acesso.");
    // O cargo dado aqui tem como autor a própria pessoa (veja o começo do arquivo: a quarentena conta a partir de agora).
    const darCargo = (usuarioId: number, cargo: Cargo) =>
      trx.insertInto("usuario_perfil").values({ usuario_id: usuarioId, perfil_codigo: cargo, unidade_id: unidade.id, criado_por: usuarioId }).execute();

    const prontas: (PessoaDeTestePronta & { id: number | null; operacoes: Operacao[] })[] = [];
    for (const [indice, p] of PESSOAS_DE_TESTE.entries()) {
      const base = { nome: p.nome, login: p.login, cargo: p.cargo, nomeDoCargo: NOME_DO_CARGO[p.cargo], codigo: null, pedeAutenticador: exigeSegundoFator([p.cargo]) };
      const u = await ler(trx, p.login);
      if (!u) {
        const senhaHash = await hashSenha(senha);
        const novo = await trx
          .insertInto("usuario")
          .values({ nome: p.nome, login: p.login, senha_hash: senhaHash, senha_provisoria: false })
          .returning(["id", "matricula"])
          .executeTakeFirstOrThrow();
        await darCargo(novo.id, p.cargo);
        // CPF FICTÍCIO (decisão 0063: todo cadastro novo tem CPF; nunca de verdade). O autor do CPF é a própria pessoa (como
        // na semente do treino): não há quem age, e a auditoria diz que foi pelo terminal.
        await gravarCpf(trx, novo.id, await cpfLivre(trx, indice), novo.id);
        await auditar(trx, {
          usuarioId: null,
          acao: "usuarios.gerenciar",
          resultado: "permitido",
          alvoTipo: "usuario",
          alvoId: novo.id,
          detalhes: { operacao: "criar", login: p.login, cargo: p.cargo, matricula: novo.matricula, cpf: "ficticio", pessoaDeTeste: true, ...via },
        });
        prontas.push({ ...base, id: novo.id, matricula: formatarMatricula(novo.matricula), situacao: "criado", detalhes: [], operacoes: ["criar"] });
        continue;
      }
      const matricula = formatarMatricula(u.matricula);
      // Já existe com outro jeito de escrever (maiúsculas): é a mesma pessoa, mas o prefixo é conferido no gravado também.
      if (!u.login.toLowerCase().startsWith(PREFIXO_DAS_PESSOAS_DE_TESTE)) throw new Error(`login fora do prefixo: ${u.login}`);
      const pular = (porque: string) => prontas.push({ ...base, nome: u.nome, id: null, matricula, situacao: "pulado", detalhes: [porque], operacoes: [] });
      if (!u.ativo) {
        pular("está desligado: readmita pela tela Funcionários, se quiser, e rode de novo");
        continue;
      }
      const cargos = (await cargosVigentes(trx, u.id)).map((c) => c.cargo);
      if (cargos.includes("dono")) {
        pular("tem o cargo de Sócio investidor: a senha dele não é trocada por aqui");
        continue;
      }
      // Revisão do PR 389: o Programador que já passou da quarentena e ainda não configurou o autenticador não ganha a senha
      // conhecida (quem entrasse primeiro ficaria com uma conta que já pode tudo, inclusive mexer no sócio investidor).
      if (cargos.includes("programador") && !u.autenticador && (await cargoForaDaQuarentena(trx, u.id, "programador", horas))) {
        pular(`é Programador há mais de ${horas} h e não configurou o aplicativo autenticador: a senha não foi trocada. Entre com ele, configure o autenticador e rode de novo`);
        continue;
      }
      // Decisão 0041, item 9: o cargo de contador não fica junto com outro cargo (o contador é de empresa terceirizada, não
      // é funcionário), nem por aqui.
      if (!cargos.includes(p.cargo) && juntaCargoComContador(cargos, p.cargo)) {
        pular(`${p.cargo === "contador" ? "já tem outro cargo" : "tem o cargo de contador"}, e o cargo de contador não fica junto com outro cargo (o contador é de empresa terceirizada): acerte pela tela Funcionários e rode de novo`);
        continue;
      }
      const detalhes: string[] = [];
      const operacoes: Operacao[] = [];
      if (!cargos.includes(p.cargo)) {
        await darCargo(u.id, p.cargo);
        await auditar(trx, { usuarioId: null, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: u.id, detalhes: { operacao: "dar_cargo", cargo: p.cargo, pessoaDeTeste: true, ...via } });
        detalhes.push("cargo dado");
        operacoes.push("dar_cargo");
      }
      const senhaCerta = !!u.senha_hash && !u.senha_provisoria && (await conferirSenha(u.senha_hash, senha));
      if (!senhaCerta || u.senha_bloqueada) {
        const novaSenha = senhaCerta ? {} : { senha_hash: await hashSenha(senha) };
        await trx
          .updateTable("usuario")
          .set({ ...novaSenha, senha_provisoria: false, senha_erros: 0, senha_bloqueada_ate: null })
          .where("id", "=", u.id)
          .execute();
        let sessoesEncerradas = 0;
        if (!senhaCerta) {
          // Senha nova: as sessões abertas caem (como em "Definir nova senha").
          const r = await trx.updateTable("sessao").set({ revogada_em: new Date() }).where("usuario_id", "=", u.id).where("revogada_em", "is", null).executeTakeFirst();
          sessoesEncerradas = Number(r.numUpdatedRows);
          detalhes.unshift("senha trocada");
          operacoes.push("senha_de_teste");
        } else detalhes.push("bloqueio da senha tirado");
        // A senha nunca vai para a auditoria.
        await auditar(trx, {
          usuarioId: null,
          acao: "usuarios.nova_senha",
          resultado: "permitido",
          alvoTipo: "usuario",
          alvoId: u.id,
          detalhes: { operacao: senhaCerta ? "desbloquear_senha" : "senha_de_teste", senhaProvisoria: false, sessoesEncerradas, pessoaDeTeste: true, ...via },
        });
      }
      if (!(await sql<{ n: number }>`SELECT count(*)::int AS n FROM usuario_cpf WHERE usuario_id = ${u.id} AND ate IS NULL`.execute(trx)).rows[0]!.n) {
        await gravarCpf(trx, u.id, await cpfLivre(trx, indice), u.id);
        await auditar(trx, { usuarioId: null, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: u.id, detalhes: { operacao: "cpf", mudanca: "ficticio", pessoaDeTeste: true, ...via } });
        detalhes.push("CPF fictício informado");
      }
      const situacao: SituacaoDaPessoaDeTeste = detalhes.length === 0 ? "sem_mudanca" : detalhes[0] === "senha trocada" ? "senha_trocada" : "acertado";
      prontas.push({ ...base, nome: u.nome, id: u.id, matricula, situacao, detalhes, operacoes });
    }

    // O código do tablet, depois de todas existirem: cada um diferente do de todas as outras pessoas ativas.
    const usados = new Set<string>();
    for (const p of prontas) {
      if (p.id === null || !CARGOS_COM_CODIGO_DE_TESTE.includes(p.cargo)) continue;
      const id = p.id;
      const u = (await ler(trx, p.login))!;
      const outros = (
        await sql<{ codigo_hash: string }>`SELECT codigo_hash FROM usuario WHERE codigo_hash IS NOT NULL AND ativo AND id <> ${id}`.execute(trx)
      ).rows.map((r) => r.codigo_hash);
      let codigo: string | null = null;
      for (const c of CODIGOS_DE_TESTE) {
        if (usados.has(c)) continue;
        const colide = await Promise.all(outros.map((h) => conferirSenha(h, c)));
        if (colide.some(Boolean)) continue;
        codigo = c;
        break;
      }
      if (!codigo) throw new Error("não achei um código de tablet livre para a pessoa de teste");
      usados.add(codigo);
      p.codigo = codigo;
      const jaEra = !!u.codigo_hash && (await conferirSenha(u.codigo_hash, codigo));
      if (jaEra && !u.codigo_bloqueado) continue;
      await trx
        .updateTable("usuario")
        .set({ ...(jaEra ? {} : { codigo_hash: await hashSenha(codigo) }), codigo_erros: 0, codigo_bloqueado_em: null })
        .where("id", "=", id)
        .execute();
      // O código nunca vai para a auditoria.
      await auditar(trx, { usuarioId: null, acao: "codigo.definir", resultado: "permitido", alvoTipo: "usuario", alvoId: id, detalhes: { operacao: jaEra ? "desbloquear_codigo" : "definir_codigo", pessoaDeTeste: true, ...via } });
      if (p.situacao !== "criado") {
        p.detalhes.push(jaEra ? "código desbloqueado" : "código novo");
        if (p.situacao === "sem_mudanca") p.situacao = "acertado";
        if (!jaEra) p.operacoes.push("definir_codigo");
      }
    }

    // H5 da decisão 0011: o que mexe no Programador, ou na senha ou no código de quem é protegido pela quarentena (sócios e
    // programador), avisa na hora os sócios investidores (e a pessoa). Um aviso por mudança (revisão do PR 389: dar o
    // cargo e trocar a senha na mesma rodada são dois avisos, um não apaga o outro).
    for (const p of prontas) {
      if (p.id === null || p.operacoes.length === 0) continue;
      const cargos = (await cargosVigentes(trx, p.id)).map((c) => c.cargo);
      for (const operacao of p.operacoes) {
        const mexeuNoAcesso = operacao === "senha_de_teste" || operacao === "definir_codigo";
        if (cargos.includes("programador") || (mexeuNoAcesso && avisaAoMexerNoAcesso(cargos))) {
          await avisarSociosPeloTerminal(trx, COMANDO_DAS_PESSOAS_DE_TESTE, { operacao, alvoId: p.id, cargo: operacao === "definir_codigo" ? undefined : p.cargo });
        }
      }
    }

    return {
      unidade: unidade.nome,
      pessoas: prontas.map(({ id: _id, operacoes: _op, ...resto }) => resto),
      semPessoa: CARGOS_SEM_PESSOA_DE_TESTE,
    };
  });
}

/** Como a coluna "Situação" do resumo diz cada uma. */
export function situacaoEscrita(p: PessoaDeTestePronta): string {
  switch (p.situacao) {
    case "criado":
      return "criado";
    case "senha_trocada":
      return ["já existia, senha trocada", ...p.detalhes.slice(1)].join("; ");
    case "acertado":
      return ["já existia", ...p.detalhes].join("; ");
    case "sem_mudanca":
      return "já existia, já estava certo";
    case "pulado":
      return `NÃO MEXIDO: ${p.detalhes.join("; ")}`;
  }
}
