import { criarBanco, nomeDoBancoNaUrl, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TOTP } from "otpauth";
import {
  conferirPagamentoPedido,
  confirmarSegundoFator,
  DINHEIRO,
  EmissorFiscalSimulado,
  encerrarSemPagamento,
  entrar,
  exigeSegundoFator,
  iniciarSegundoFator,
  MESAS_DA_LOJA,
  pedidosNaFaixa,
  ProvedorPixSimulado,
  recontarEnvelope,
  resumoDaChaveDoCarrinho,
  rodarFiscal,
  semear,
  SENHA_DE_TESTE,
  tratarAvisoPix,
  type Ator,
  type NotaParaEmitir,
  type ProvedorDePagamento,
} from "../src/index";
import { turnosDoDiaTodo } from "../src/semente";
import { LOGINS_TECNICOS } from "../src/usuarios-tecnicos";
import { copiarDoMolde } from "../../banco/src/molde-de-teste";

export function bancoDeTeste(): Banco {
  return criarBanco(urlDoBancoDeTeste(), 5);
}

export async function prepararDados(db: Banco) {
  const r = await semear(db);
  await abrirSempre(db);
  return r;
}

/** Volta a semana padrão do responsável (migração 0010) em todas as unidades: para testes de horário. */
export async function semanaPadrao(db: Banco) {
  await sql`UPDATE horario_unidade SET aberta = dia <> 1,
    abre = CASE WHEN dia = 1 THEN NULL WHEN dia BETWEEN 2 AND 4 THEN time '10:00' ELSE time '09:00' END,
    ultimo_pedido = CASE WHEN dia = 1 THEN NULL ELSE time '23:00' END,
    fecha = CASE WHEN dia = 1 THEN NULL ELSE time '23:30' END`.execute(db);
}

/**
 * Loja sempre aberta nos testes (todo dia, 00:00 às 24:00, sem data especial, horário de canal ou
 * categoria nem pausa): o lançamento do pedido confere o horário de venda (E12) e os testes não podem
 * depender do dia e da hora em que rodam. Quem testa horário monta o próprio estado depois disto.
 */
export async function abrirSempre(db: Banco) {
  await sql`UPDATE horario_unidade SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  await sql`UPDATE horario_unidade_data SET ativo = false WHERE ativo`.execute(db);
  await sql`UPDATE horario_venda SET modo = 'segue', inicio = NULL, fim = NULL WHERE modo <> 'segue'`.execute(db);
  await sql`UPDATE horario_venda_data SET ativo = false WHERE ativo`.execute(db);
  // Uma pessoa da equipe, nunca o autor técnico da loja online (o primeiro usuário de um banco novo; decisão 0059).
  await sql`UPDATE pausa_venda SET encerrada_em = now(), encerrada_por = (SELECT id FROM usuario WHERE login <> ALL(${[...LOGINS_TECNICOS]}::text[]) ORDER BY id LIMIT 1) WHERE encerrada_em IS NULL`.execute(db);
}

/**
 * Todo mundo sai dos tablets da loja (decisão 0065: com alguém num tablet da área, a capacidade de cada tipo passa a ser
 * quantas pessoas entraram nos tablets que mostram o tipo). Para o teste que mede a previsão com a capacidade cadastrada:
 * outro arquivo pode ter deixado gente entrada (num tablet de tela "Tudo", ela conta em todo tipo, até no recém-criado), e a
 * ordem dos arquivos é sorteada.
 */
export async function ninguemNosTablets(db: Banco, unidadeId: number) {
  await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL
    WHERE saiu_em IS NULL AND estacao_id IN (SELECT id FROM estacao WHERE unidade_id = ${unidadeId})`.execute(db);
}

/**
 * Os nomes que a gestão cadastrou (produto, categoria, tamanho, adicional, grupo de adicionais e parte do combo), lidos do
 * banco do teste na hora: o que `procurarNaResposta` aceita sob a chave `nome`, venha de que arquivo vier.
 */
export async function nomesDoCadastro(db: Banco): Promise<ReadonlySet<string>> {
  const r = await sql<{ nome: string }>`
    SELECT nome FROM produto UNION SELECT nome FROM categoria UNION SELECT nome FROM produto_tamanho
    UNION SELECT nome FROM adicional UNION SELECT nome FROM grupo_adicional UNION SELECT nome FROM combo_parte`.execute(db);
  return new Set(r.rows.map((x) => x.nome));
}

/** Nome e login de todas as pessoas da equipe no banco do teste (as dos outros arquivos também). */
export async function nomesELoginsDaEquipe(db: Banco): Promise<string[]> {
  const r = await sql<{ nome: string; login: string }>`SELECT nome, login FROM usuario`.execute(db);
  return r.rows.flatMap((x) => [x.nome, x.login]);
}

/**
 * Procura palavras proibidas (custo, estoque, margem...) numa resposta, chave por chave e, com `textos`, valor por valor.
 * NÃO procura no texto inteiro da resposta: o cardápio e as listas de produtos trazem os nomes criados por outros arquivos
 * de teste no mesmo banco, como os produtos fictícios "Sem estoque" e "Na margem" do carrinho-nos-dois-canais (CI e suíte
 * local de 26/12/2026, com ele rodando antes).
 * - Chave: recusada em qualquer nível.
 * - Texto (só com `textos`): recusado em qualquer chave. Sob a chave `nome`, só passa o que é igual a um nome do cadastro
 *   (`nomesDoCadastro`), ou "produto (tamanho)" com as duas partes no cadastro (a opção do combo; cardapio.ts). Um nome
 *   montado pelo código com outra coisa dentro ("X (3 em estoque)") continua recusado (revisão do PR 568).
 * A procura usa `search`, que sempre começa do início: uma expressão com /g não guarda posição entre uma chamada e outra
 * (com `.test`, a segunda procura começaria de onde a primeira parou e deixaria passar).
 * Devolve "caminho: motivo"; vazia quando nada casou.
 */
export function procurarNaResposta(resposta: unknown, palavras: RegExp, opcoes: { textos?: boolean; nomesDoCadastro?: ReadonlySet<string> } = {}): string[] {
  const cadastro = opcoes.nomesDoCadastro ?? new Set<string>();
  const casa = (t: string) => t.search(palavras) >= 0;
  const doCadastro = (t: string) => {
    if (cadastro.has(t)) return true;
    const m = /^(.+) \(([^()]+)\)$/.exec(t);
    return !!m && cadastro.has(m[1]!) && cadastro.has(m[2]!);
  };
  const achados: string[] = [];
  const andar = (x: unknown, caminho: string, chave: string): void => {
    if (Array.isArray(x)) return x.forEach((y, i) => andar(y, `${caminho}[${i}]`, chave));
    if (x && typeof x === "object") {
      for (const [k, y] of Object.entries(x)) {
        if (casa(k)) achados.push(`${caminho}.${k}: chave proibida`);
        andar(y, `${caminho}.${k}`, k);
      }
      return;
    }
    if (opcoes.textos && typeof x === "string" && casa(x) && !(chave === "nome" && doCadastro(x))) achados.push(`${caminho}: texto proibido ("${x}")`);
  };
  andar(resposta, "$", "");
  return achados;
}

/** Segredos do segundo fator dos usuários de teste (configurados na primeira entrada). */
const segredos = new Map<number, string>();

/**
 * Um banco de teste NOVO, só de um teste: com todas as migrações (cópia do molde, packages/banco/src/molde-de-teste.ts), a
 * semente, turnos do dia todo e a loja aberta (o mesmo que o globalSetup faz), e apagado no fim. `fn` recebe a conexão e a
 * URL dele (para abrir uma segunda conexão).
 *
 * Para o teste que mede uma contagem do banco INTEIRO que nenhum filtro do teste separa. Exemplo: o limite de pedidos por
 * faixa conta todos os pedidos do delivery da loja online (a primeira unidade) na faixa de agora; no banco de teste
 * compartilhado pelos arquivos, em ordem sorteada, os outros deixam ali quantos quiserem (com mais de 499, o "limite =
 * ocupados + 1" passava do máximo de 500 e o teste caía). Aqui a faixa começa vazia, sempre.
 *
 * O nome vem do banco de teste da sessão (erp_x_teste -> erp_x_isolado_<rotulo>_teste): cada sessão e cada parte do CI têm
 * o seu. O "_isolado_" no meio é para não cair no banco de teste de outra sessão (sem ele, o erp_teste compartilhado daria
 * erp_faixa_teste, que pode ser o banco próprio de alguém). Não dê a um banco seu um nome com "_isolado_".
 * Os segredos do segundo fator guardados aqui voltam como estavam (os usuários do banco novo têm os mesmos ids da semente).
 */
export async function comBancoSoDoTeste<T>(db: Banco, rotulo: string, fn: (isolado: Banco, url: string) => Promise<T>): Promise<T> {
  const b = await abrirBancoSoDoTeste(db, rotulo);
  try {
    return await fn(b.isolado, b.url);
  } finally {
    await b.fechar();
  }
}

/**
 * O mesmo banco só do teste de `comBancoSoDoTeste`, aberto e fechado à parte: para o ARQUIVO inteiro (aberto no beforeAll,
 * `fechar` no afterAll). Exemplo: o painel do caixa mostra no máximo 300 contas abertas da loja, do pedido mais antigo para o
 * mais novo; na suíte inteira num banco só, os outros arquivos deixam centenas de contas abertas (271 numa suíte local de
 * 26/12/2026), e as do teste do painel, as mais novas, ficavam de fora.
 */
export async function abrirBancoSoDoTeste(db: Banco, rotulo: string): Promise<{ isolado: Banco; url: string; fechar: () => Promise<void> }> {
  if (!/^[a-z0-9]{1,16}$/.test(rotulo)) throw new Error(`Rótulo do banco só do teste: até 16 letras minúsculas ou números (veio "${rotulo}").`);
  const url = new URL(urlDoBancoDeTeste());
  const nome = `${nomeDoBancoNaUrl(url.href).replace(/_teste$/, "")}_isolado_${rotulo}_teste`;
  if (!/^[a-z0-9_]{1,63}$/.test(nome)) throw new Error(`Nome do banco só do teste inválido: "${nome}".`);
  url.pathname = `/${nome}`;
  await copiarDoMolde(url.href);
  const isolado = criarBanco(url.href, 5);
  const segredosAntes = new Map(segredos);
  const fechar = async () => {
    segredos.clear();
    for (const [id, segredo] of segredosAntes) segredos.set(id, segredo);
    await isolado.destroy();
    // Sem FORCE: derrubar uma conexão que ainda está fechando vira um erro solto no vitest ("terminating connection due to
    // administrator command"). Espera as conexões do banco novo terminarem (até 10 s) e só então apaga.
    for (let i = 0; i < 100; i++) {
      const abertas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = ${nome}`.execute(db)).rows[0]!.n;
      if (abertas === 0) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    await sql`DROP DATABASE IF EXISTS ${sql.id(nome)}`.execute(db);
  };
  try {
    const { unidadeId } = await semear(isolado);
    await turnosDoDiaTodo(isolado, unidadeId);
    await abrirSempre(isolado);
  } catch (e) {
    await fechar();
    throw e;
  }
  return { isolado, url: url.href, fechar };
}

export const codigoAgora = (segredo: string) => TOTP.generate({ secret: segredoDe(segredo) });
const segredoDe = (base32: string) => new TOTP({ secret: base32 }).secret;

/**
 * Passa pelo segundo fator como a pessoa faria. Em teste, a mesma pessoa entra várias vezes
 * no mesmo intervalo de 30 s; por isso o "último código usado" é zerado direto no banco
 * (só aqui; no sistema, código repetido é recusado).
 */
export async function passarSegundoFator(db: Banco, ator: Ator): Promise<Ator> {
  let segredo = segredos.get(ator.usuarioId);
  if (!ator.segundoFatorConfigurado || !segredo) {
    if (ator.segundoFatorConfigurado) {
      await db.updateTable("usuario").set({ totp_segredo: null, totp_ultimo_passo: null }).where("id", "=", ator.usuarioId).execute();
      ator = { ...ator, segundoFatorConfigurado: false };
    }
    segredo = (await iniciarSegundoFator(db, ator)).segredo;
    segredos.set(ator.usuarioId, segredo);
  }
  await db.updateTable("usuario").set({ totp_ultimo_passo: null }).where("id", "=", ator.usuarioId).execute();
  return confirmarSegundoFator(db, ator, { codigo: codigoAgora(segredo) });
}

export function segredoDoTeste(usuarioId: number): string | undefined {
  return segredos.get(usuarioId);
}

/** Entra como o usuário fictício do cargo (logins da semente: cargo com "_" trocado por "."). */
export async function atorDoCargo(db: Banco, cargo: string, login = cargo.replace("_", ".")): Promise<Ator> {
  const r = await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" });
  return exigeSegundoFator(r.ator.cargos) ? passarSegundoFator(db, r.ator) : r.ator;
}

/**
 * Dá mais um cargo direto no banco, por fora do `darCargo`: o DADO ANTIGO de antes de 26/12/2026, quando o contador ainda
 * podia ter outro cargo junto (hoje o `darCargo` recusa; decisão 0041, item 9). Mesma unidade do primeiro cargo da pessoa;
 * `por` é o autor gravado. Desde a migração 0176 o banco também recusa juntar o cargo de contador com outro: só aqui (teste,
 * como dono da tabela) a trava `usuario_perfil_contador_sozinho` sai, na mesma transação do INSERT, e volta antes do fim
 * (ninguém de fora a vê desligada). Os outros gatilhos do banco rodam (a chave do desconto).
 */
export async function cargoDeDadoAntigo(db: Banco, usuarioId: number, cargo: string, por: number | null, unidadeId?: number): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TABLE usuario_perfil DISABLE TRIGGER usuario_perfil_contador_sozinho`.execute(trx);
    if (unidadeId !== undefined)
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${usuarioId}, ${cargo}, ${unidadeId}, ${por})`.execute(trx);
    else
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por)
        SELECT ${usuarioId}, ${cargo}, unidade_id, ${por} FROM usuario_perfil WHERE usuario_id = ${usuarioId} ORDER BY criado_em LIMIT 1`.execute(trx);
    await sql`ALTER TABLE usuario_perfil ENABLE TRIGGER usuario_perfil_contador_sozinho`.execute(trx);
  });
}

/**
 * Mexe nos turnos da unidade de teste sem atrapalhar outro arquivo que roda junto: um arquivo por vez
 * (trava consultiva numa conexão própria). `fn` muda os turnos e os devolve como estavam.
 */
export async function comTurnosSoMeus<T>(db: Banco, fn: () => Promise<T>): Promise<T> {
  return db.connection().execute(async (c) => {
    await sql`SELECT pg_advisory_lock(hashtext('testes-turnos'))`.execute(c);
    try {
      return await fn();
    } finally {
      await sql`SELECT pg_advisory_unlock(hashtext('testes-turnos'))`.execute(c);
    }
  });
}

/**
 * Uma conexão no papel da loja pública (`erp_loja`, decisão 0059), com as MESMAS permissões que a implantação aplica
 * (permissoesDaLoja). O usuário do teste entra como ele (SET ROLE), sem login próprio: os testes da loja rodam com o que a
 * loja de verdade pode fazer.
 */
export async function bancoDaLoja(db: Banco): Promise<Banco> {
  const { permissoesDaLoja } = await import("../../banco/src/papeis-regras");
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
    END $$`.execute(db);
  await sql`GRANT erp_loja TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  await sql.raw(permissoesDaLoja()).execute(db);
  const u = new URL(urlDoBancoDeTeste());
  // Plano genérico sempre: o PostgreSQL confere a permissão de toda tabela da consulta do gatilho mesmo quando a condição
  // já é falsa, mas só quando o plano é o genérico (depois de algumas execuções na mesma conexão). Forçado aqui, uma
  // tabela que falte na lista da loja aparece no primeiro teste, e não depois de muitas vendas no servidor.
  u.searchParams.set("options", "-c role=erp_loja -c plan_cache_mode=force_generic_plan");
  return criarBanco(u.href, 5);
}

/**
 * Uma conexão no papel do worker (`erp_worker`) ou do aplicativo da gestão (`erp_app`), com as MESMAS permissões que a
 * implantação aplica (PERMISSOES_DAS_TABELAS), como `bancoDaLoja`. Com `url`, no banco dessa url (o banco só do teste de
 * `abrirBancoSoDoTeste`, com `db` sendo ele mesmo), como `bancoDoTotem`; sem, no banco de teste da suíte.
 */
export async function bancoDoPapel(db: Banco, papel: "erp_worker" | "erp_app", url = urlDoBancoDeTeste()): Promise<Banco> {
  // O worker entra com o LOGIN dele (Segurança S11c): com a troca de papel (`role=`), o teste escondia o que só o login de
  // verdade recusa (as regressões do Pix do caixa e do cancelamento da nota, revisões dos PRs 796 e 807).
  if (papel === "erp_worker") return loginDoWorker(db, url);
  await aplicarPermissoesDosPapeis(db);
  const u = new URL(url);
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 4);
}

/** As permissões da implantação (PERMISSOES_DAS_TABELAS) neste banco, com os papéis criados se faltarem. */
async function aplicarPermissoesDosPapeis(db: Banco): Promise<void> {
  const { PERMISSOES_DAS_TABELAS } = await import("../../banco/src/papeis-regras");
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  // Sem tabela temporária, como na implantação: o papeis.ts tira tudo do PUBLIC no banco (`REVOKE ALL ON DATABASE ... FROM
  // PUBLIC`, fica só o CONNECT de cada papel). O PostgreSQL dá TEMP ao PUBLIC em todo banco novo; sem isto o papel do
  // teste poderia criar uma temporária que o de verdade não pode (o mesmo que permissoesDaLoja faz para a loja).
  await sql`DO $$ BEGIN EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC, erp_app, erp_worker', current_database()); END $$`.execute(db);
}

/**
 * O worker com o LOGIN dele (Segurança S11a-2): `session_user` e `current_user` são `erp_worker`, como na homologação, onde o
 * worker entra com a senha do servidor. O `bancoDoPapel` entra como o superusuário dos testes e só troca de papel (`role=`):
 * a conexão pode voltar a ser superusuário (`RESET ROLE`), não precisa do CONNECT no banco e não pega as regras do papel. As
 * permissões são as mesmas (PERMISSOES_DAS_TABELAS, aplicadas aqui). Só no banco de teste e fora de produção.
 * A senha: o papel vale para o servidor inteiro, e vários arquivos de teste ligam o mesmo login ao mesmo tempo; por isso ela
 * sai do endereço do superusuário dos testes (o usuário, a senha e o servidor; não do banco), igual para todos. Quem a calcula
 * já tem o superusuário: não dá nada a mais.
 */
export function urlDoLoginDoWorker(url = urlDoBancoDeTeste(), opcoes = ""): string {
  const u = new URL(url);
  const senha = createHash("sha256").update(`erp_worker-teste:${u.username}:${u.password}@${u.host}`).digest("hex");
  u.username = "erp_worker";
  u.password = senha;
  // O plano genérico sempre, como no bancoDoPapel (a permissão de toda tabela da consulta do gatilho aparece no primeiro teste).
  u.search = "";
  u.searchParams.set("options", `-c plan_cache_mode=force_generic_plan${opcoes ? ` ${opcoes}` : ""}`);
  return u.href;
}

export async function loginDoWorker(db: Banco, url = urlDoBancoDeTeste()): Promise<Banco> {
  if (process.env.NODE_ENV === "production") throw new Error("O login do worker nos testes é recusado em produção.");
  if (!/_teste$/.test(nomeDoBancoNaUrl(url))) throw new Error("O login do worker só no banco de teste (terminado em _teste).");
  await aplicarPermissoesDosPapeis(db);
  await sql`DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO erp_worker', current_database()); END $$`.execute(db);
  const doWorker = urlDoLoginDoWorker(url);
  const tentar = criarBanco(doWorker, 1);
  const entra = await sql`SELECT 1`.execute(tentar).then(() => true, () => false);
  await tentar.destroy();
  if (!entra) {
    const senha = decodeURIComponent(new URL(doWorker).password);
    // O comando com a senha não vai para o registro do PostgreSQL se der erro.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL log_min_error_statement = panic`.execute(trx);
      await sql.raw(`ALTER ROLE erp_worker LOGIN PASSWORD '${senha}'`).execute(trx);
    });
  }
  return criarBanco(doWorker, 4);
}

/**
 * O worker na conferência pedida pela loja (Portão 3, M2): a loja pede a conferência e quem consulta o provedor e confirma
 * é o worker, pela conexão do papel dele. Nos testes, a ConferenciaPedida do "Pagar" e do "Simular pagamento".
 */
export function conferenciaDoWorker(worker: Banco, provedores: { pix?: ProvedorDePagamento | null; cartao?: ProvedorDePagamento | null }) {
  return (pagamentoId: number, esperaDoProvedorMs?: number) => conferirPagamentoPedido(worker, pagamentoId, provedores, esperaDoProvedorMs);
}

/**
 * Uma conexão no papel do totem de autoatendimento (`erp_totem`, decisão 0066, migração 0118), com as MESMAS permissões
 * que a implantação aplica (permissoesDoTotem), como `bancoDaLoja`. Com `url`, no banco dessa url (o banco só do teste de
 * `abrirBancoSoDoTeste`, com `db` sendo ele mesmo); sem, no banco de teste da suíte.
 */
export async function bancoDoTotem(db: Banco, url = urlDoBancoDeTeste()): Promise<Banco> {
  const { permissoesDoTotem } = await import("../../banco/src/papeis-regras");
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN CREATE ROLE erp_totem NOLOGIN; END IF;
    END $$`.execute(db);
  await sql`GRANT erp_totem TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  await sql.raw(permissoesDoTotem()).execute(db);
  const u = new URL(url);
  u.searchParams.set("options", "-c role=erp_totem -c plan_cache_mode=force_generic_plan");
  return criarBanco(u.href, 5);
}

/**
 * Pareamento do totem (migração 0118): as janelas dos limites (10 minutos por IP, 15 minutos somando todas) são do banco
 * inteiro. Antes de cada teste que depende delas, as tentativas já gravadas saem da janela (recuam 16 minutos) e o aviso de
 * muitos erros sai da janela de uma hora (recua 61 minutos); a contagem de códigos gerados por pessoa na hora recomeça. Só no banco de teste e só pelo usuário dos testes (superusuário), com os gatilhos desligados nesta
 * transação.
 */
export async function zerarJanelaDoTotem(db: Banco) {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE totem_tentativa SET criada_em = criada_em - interval '16 minutes' WHERE criada_em > now() - interval '16 minutes'`.execute(trx);
    await sql`UPDATE aviso SET criado_em = criado_em - interval '61 minutes' WHERE tipo = 'totem.pareamento_erros' AND criado_em > now() - interval '61 minutes'`.execute(trx);
    // Revisão do PR 439 (B1): os códigos gerados por pessoa nesta hora (20 por hora, CODIGOS_DO_TOTEM_POR_HORA) também
    // recomeçam. O sócio gerente gera quase todos os códigos do totens.teste.ts: sem isto, um teste a mais com ele (aqui
    // ou noutro arquivo, que roda antes pela ordem embaralhada) estourava o limite no meio. O limite em si tem um teste
    // próprio, com uma pessoa só dele. São contadores (a contagem do app também apaga os vencidos), não histórico.
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(trx);
  });
}

/**
 * Código de uso único da loja (decisão 0061): a janela de 15 minutos do limite de tentativas (por conta e no total) é do
 * banco inteiro, e a suíte divide o mesmo banco. Antes de cada teste que depende dela, as tentativas já gravadas saem da
 * janela (a hora delas recua 16 minutos), para o teste não depender do que os outros arquivos gastaram. Só no banco de
 * teste e só pelo usuário dos testes (superusuário): os gatilhos que travam a tabela ficam desligados nesta transação.
 */
export async function zerarJanelaDoCodigoDaLoja(db: Banco) {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE loja_codigo_tentativa SET criada_em = criada_em - interval '16 minutes' WHERE criada_em > now() - interval '16 minutes'`.execute(trx);
    await sql`UPDATE aviso SET criado_em = criado_em - interval '16 minutes' WHERE tipo = 'loja_online.codigo_limite_total' AND criado_em > now() - interval '16 minutes'`.execute(trx);
  });
}

/** Cédulas e moedas que somam o valor (a maior primeiro). */
export function emCedulas(centavos: number): Record<string, number> {
  const r: Record<string, number> = {};
  let resto = centavos;
  for (const v of [...DINHEIRO].sort((x, y) => y - x)) {
    const q = Math.floor(resto / v);
    if (q > 0) {
      r[String(v)] = q;
      resto -= q * v;
    }
  }
  return r;
}

/**
 * Reconta no cofre, sem diferença, todos os envelopes do caixa que ainda esperam (decisão 0069: antes disso não há
 * números da gaveta nem conferência do fechamento). O valor vem direto do banco, só para o teste contar certo.
 */
export async function recontarEnvelopesDoCaixa(db: Banco, quem: Ator, sessaoId: number): Promise<void> {
  const envs = (
    await sql<{ id: number; valor: number }>`SELECT en.id, en.valor_centavos AS valor FROM caixa_envelope en WHERE en.sessao_id = ${sessaoId}
      AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id) ORDER BY en.id`.execute(db)
  ).rows;
  for (const e of envs) await recontarEnvelope(db, quem, { envelopeId: e.id, encontrado: true, contado: emCedulas(e.valor) });
}

/** As chaves de carrinho sorteadas por `chaveDe`, por prefixo (no banco fica só o resumo delas; Portão 3, M5). */
const chavesSorteadas = new Map<string, string[]>();
/** Uma chave de carrinho `<prefixo>-<sorteio>`, guardada para `encerrarOsAbertos` achar o pedido dela pelo resumo. */
export function chaveDe(prefixo: string): string {
  const chave = `${prefixo}-${randomUUID()}`;
  chavesSorteadas.set(prefixo, [...(chavesSorteadas.get(prefixo) ?? []), chave]);
  return chave;
}

/**
 * Encerra (vencido, como o worker faria) os pagamentos online ainda abertos dos pedidos cujo carrinho foi sorteado por
 * `chaveDe(prefixo)`. Para o arquivo de teste que deixa pedidos esperando o Pix de propósito: um Pix aberto para sempre
 * ocuparia a volta da conferência do worker em outro arquivo (ela trata no máximo 20 por vez, do mais antigo para o mais
 * novo). No banco, só o resumo da chave (migração 0132): por isso as chaves ficam guardadas aqui.
 * O Pix que o banco simulado diz que foi PAGO (o teste fez a confirmação falhar de propósito: o aviso "se perdeu") não fica
 * "pago e encerrado" para os outros arquivos: depois de encerrar, o aviso chega e ele vai para a devolução (sem baixa e sem
 * cozinha), o mesmo fim que a conferência do worker daria na volta seguinte. Antes ele ficava na fila dos Pix encerrados por
 * 30 minutos, e a volta de outro arquivo o achava pago (loja-pagamento: 3 pagos em vez de 2; suíte local de 26/12/2026).
 */
export async function encerrarOsAbertos(db: Banco, prefixo: string): Promise<void> {
  const resumos = (chavesSorteadas.get(prefixo) ?? []).map(resumoDaChaveDoCarrinho);
  if (!resumos.length) return;
  const abertos = await sql<{ id: number; txid: string | null; pago: boolean }>`
    SELECT lp.id, lp.txid, (lp.provedor = 'simulador' AND EXISTS (SELECT 1 FROM pix_simulador_pagamento sp WHERE sp.txid = lp.txid)) AS pago
    FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
    WHERE o.chave = ANY(${resumos}::text[]) AND lp.estado IN ('criando', 'aguardando')`.execute(db);
  for (const x of abertos.rows) {
    await encerrarSemPagamento(db, x.id, "expirado");
    if (x.pago && x.txid) {
      // Pagar de novo no banco simulado devolve o MESMO pagamento, com o aviso assinado.
      const pix = new ProvedorPixSimulado(db);
      await tratarAvisoPix(db, pix, (await pix.pagar(x.txid)).aviso);
    }
  }
}

/**
 * Clube (decisão 0072, parte 2): uma versão das regras que começa a valer daqui a `segundos` (pode ser poucos segundos,
 * para o teste ver a hora chegar). O banco só aceita troca agendada de 5 minutos a 90 dias (gatilho da 0091); aqui, só no
 * banco de teste e só pelo usuário dos testes (superusuário), os gatilhos ficam desligados NESTA inserção. Devolve o id.
 */
export async function versaoDoClubeDaquiA(
  db: Banco,
  segundos: number,
  r: { ligado?: boolean; descontoPb: number; horarios: { dia: number; modo: string; inicio: string | null; fim: string | null }[]; pontosPorReal?: number; pontosValidadeMeses?: number | null },
): Promise<number> {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    return (
      await sql<{ id: number }>`INSERT INTO clube_regras_versao (vale_desde, ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios)
        VALUES (clock_timestamp() + make_interval(secs => ${segundos}), ${r.ligado ?? true}, ${r.descontoPb}, true, '{}', ${r.pontosPorReal ?? 0},
          ${r.pontosValidadeMeses ?? null}, ${JSON.stringify(r.horarios)}::jsonb) RETURNING id`.execute(trx)
    ).rows[0]!.id;
  });
}

/**
 * O limite de pedidos por faixa recomeça a contagem na virada da faixa (15, 30 ou 60 minutos, pelo relógio do banco). Se
 * faltam menos de `margemS` segundos para a virada, espera a faixa nova: o teste que enche a faixa e confere "cheia" leva
 * poucos segundos e não pode atravessar a virada. Espera no máximo `margemS` + 1 s (o teste precisa de tempo para isso).
 */
export async function longeDaViradaDaFaixa(db: Banco, unidadeId: number, faixaMinutos: 15 | 30 | 60, margemS = 15): Promise<void> {
  const faltamMs = (await pedidosNaFaixa(db, unidadeId, faixaMinutos)).acaba.getTime() - Date.now();
  if (faltamMs < margemS * 1000) await new Promise((ok) => setTimeout(ok, Math.max(faltamMs, 0) + 1000));
}

/** As janelas fixas dos limites: `limite_publico` (minuto) e `limite_tentativa` (10 minutos, hora, dia). */
export type JanelaDoLimite = "minuto" | "10min" | "hora" | "dia";

const INICIO_DA_JANELA: Record<JanelaDoLimite, string> = {
  minuto: "date_trunc('minute', now())",
  "10min": "date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00')",
  hora: "date_trunc('hour', now())",
  dia: "date_trunc('day', now())",
};
const TAMANHO_DA_JANELA: Record<JanelaDoLimite, string> = { minuto: "1 minute", "10min": "10 minutes", hora: "1 hour", dia: "1 day" };

async function janelasDoBanco(db: Banco, janelas: readonly JanelaDoLimite[]): Promise<{ chave: string; faltamS: number }> {
  const partes = janelas.map((j) => `(${INICIO_DA_JANELA[j]})::text || ' ' || extract(epoch FROM (${INICIO_DA_JANELA[j]}) + interval '${TAMANHO_DA_JANELA[j]}' - clock_timestamp())::text`);
  const linha = (await sql.raw<{ v: string[] }>(`SELECT ARRAY[${partes.join(", ")}] AS v`).execute(db)).rows[0]!.v;
  const chave = linha.map((x) => x.slice(0, x.lastIndexOf(" "))).join("|");
  const faltamS = Math.min(...linha.map((x) => Number(x.slice(x.lastIndexOf(" ") + 1))));
  return { chave, faltamS };
}

/**
 * Uma rajada contra um limite de janela FIXA (a contagem recomeça na virada do minuto, dos 10 minutos, da hora ou do
 * dia, pelo relógio do BANCO). Se a rajada atravessa a virada, o pedido que devia dar 429 passa (visto em 16 e 22/12/2026
 * nas suítes com a máquina carregada). Então: perto da virada (faltando menos de `margemS`), espera a janela nova; roda;
 * e, se mesmo assim a janela virou no meio (máquina muito lenta), roda de novo, até 3 vezes. Por isso a rajada tem de
 * começar do zero a cada vez: código, IP ou pedido NOVOS dentro dela. Um erro dentro da rajada só sobe se a janela não
 * virou (com a virada, é a contagem que recomeçou, não o sistema que errou).
 */
export async function naMesmaJanela<T>(db: Banco, janelas: readonly JanelaDoLimite[], rajada: () => Promise<T>, margemS = 5): Promise<T> {
  for (let vez = 1; ; vez++) {
    let antes = await janelasDoBanco(db, janelas);
    if (antes.faltamS < margemS) {
      await new Promise((ok) => setTimeout(ok, Math.ceil(antes.faltamS * 1000) + 200));
      antes = await janelasDoBanco(db, janelas);
    }
    let resultado: T | undefined;
    let erro: unknown = null;
    let falhou = false;
    try {
      resultado = await rajada();
    } catch (e) {
      erro = e;
      falhou = true;
    }
    const depois = await janelasDoBanco(db, janelas);
    if (depois.chave === antes.chave || vez >= 3) {
      if (falhou) throw erro;
      return resultado as T;
    }
  }
}

/** O mesmo, para um limite que conta em memória pelo relógio do PROCESSO, por minuto cheio (a saúde da gestão). */
export async function noMesmoMinutoDoRelogio<T>(rajada: () => Promise<T>, margemS = 5): Promise<T> {
  for (let vez = 1; ; vez++) {
    const faltamMs = 60_000 - (Date.now() % 60_000);
    if (faltamMs < margemS * 1000) await new Promise((ok) => setTimeout(ok, faltamMs + 200));
    const antes = Math.floor(Date.now() / 60_000);
    let resultado: T | undefined;
    let erro: unknown = null;
    let falhou = false;
    try {
      resultado = await rajada();
    } catch (e) {
      erro = e;
      falhou = true;
    }
    if (Math.floor(Date.now() / 60_000) === antes || vez >= 3) {
      if (falhou) throw erro;
      return resultado as T;
    }
  }
}

/**
 * Telefone fictício que não se repete na rodada (DDD 32, celular): a entrada no Clube compara o telefone da conta com o das
 * outras contas do Clube (decisão 0072, H44), e dois testes com o mesmo telefone sorteado cairiam na conferência por acaso.
 * A base vem do relógio (cada arquivo começa num milissegundo diferente, segundos depois do anterior) e anda de 1 em 1.
 */
let telefoneDaRodada = (Date.now() % 10_000_000) * 9;
export const telefoneDeTeste = () => `329${String(++telefoneDaRodada % 100_000_000).padStart(8, "0")}`;
/** Um complemento de endereço único (o endereço do Clube é comparado pelo CEP, número e complemento, H44). */
let complementoDaRodada = 0;
export const complementoDeTeste = () => `Apto ${randomUUID().slice(0, 8)}-${++complementoDaRodada}`;

// ---------------------------------------------------------------- dado pessoal numa resposta pública

/** Chaves que nunca vão numa resposta pública: dado pessoal do cliente ou o número interno da conta. */
const CHAVE_PESSOAL = /cpf|e-?mail|telefone|whatsapp|nascimento|^cep$|endereco|^conta$|contaId|conta_id|segredo/i;
/** Um valor com cara de e-mail (alguém@domínio.algo). */
const PARECE_EMAIL = /[^\s@"<>]+@[^\s@"<>]+\.[a-z]{2,}/i;
/** Um valor com cara de CPF: 11 dígitos seguidos ou no formato 000.000.000-00 (pega também o celular de 11 dígitos). */
const PARECE_CPF = /(?<!\d)(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{11})(?!\d)/;
/** Um pedaço de hash: só hexadecimal, 16 ou mais caracteres (ex.: a versão da foto, os 16 primeiros do sha256). */
const PARECE_HASH = /^[0-9a-f]{16,}$/i;

/**
 * Procura dado pessoal numa resposta pública percorrendo o JSON chave por chave e valor por valor. NÃO procura texto na
 * resposta inteira: o cardápio e os prêmios do Clube trazem nomes criados por outros arquivos de teste no mesmo banco, com
 * sufixos aleatórios que às vezes formam "cpf" (CI do PR 440) ou levam "atendente" (PR 426).
 *
 * Recusa: (1) chave de dado pessoal em qualquer nível; (2) valor com cara de e-mail ou de CPF; (3) valor que contém um dos
 * `contem` (os dados únicos plantados no teste: o e-mail, o CPF, o telefone, o complemento do cliente fictício; no mínimo
 * 6 caracteres, para não bater por acaso); (4) texto igual a um dos `iguais` (nome ou login de funcionário, o número da
 * conta escrito como texto; um número solto não, porque um id do cardápio pode ser igual por acaso).
 * `chavesPermitidas`: numa tela INTERNA (ex.: "Comandas do Clube" dos sócios), as chaves que ela mostra de propósito e que a
 * regra (1) recusaria (ex.: "contaId"); só o nome exato da chave, o resto continua conferido.
 * `chavesDeHash`: as chaves cujo valor é um pedaço de hash sorteado (ex.: "versao" da foto, os 16 primeiros caracteres do
 * sha256). Um hash tem 10 dígitos em 16 caracteres, e às vezes sorteia 11 dígitos seguidos, que a regra (2) leria como CPF
 * (CI do PR 465). Nessas chaves, e só quando o valor é mesmo um hash (16 ou mais caracteres hexadecimais), a cara de CPF não
 * é conferida; o resto (as regras 1, 3 e 4 e a cara de e-mail) continua. Um CPF solto (11 dígitos) ou formatado não tem cara
 * de hash e continua recusado na mesma chave.
 * Devolve a lista do que achou, "caminho: motivo"; vazia quando nada vazou.
 */
export function dadosPessoaisNaResposta(
  resposta: unknown,
  plantados: {
    contem?: readonly string[];
    iguais?: readonly (string | number)[];
    chavesPermitidas?: readonly string[];
    chavesDeHash?: readonly string[];
  } = {},
): string[] {
  const permitidas = new Set(plantados.chavesPermitidas ?? []);
  const deHash = new Set(plantados.chavesDeHash ?? []);
  const contem = (plantados.contem ?? []).map(String);
  for (const c of contem) if (c.length < 6) throw new Error(`dado plantado curto demais para procurar dentro do texto: "${c}" (use "iguais")`);
  const soDigitos = (t: string) => t.replace(/[.\-\s/()]/g, "");
  const iguais = new Set((plantados.iguais ?? []).map(String));
  const achados: string[] = [];
  const andar = (x: unknown, caminho: string, chave: string): void => {
    if (Array.isArray(x)) return x.forEach((y, i) => andar(y, `${caminho}[${i}]`, chave));
    if (x && typeof x === "object") {
      for (const [k, y] of Object.entries(x)) {
        if (CHAVE_PESSOAL.test(k) && !permitidas.has(k)) achados.push(`${caminho}.${k}: chave de dado pessoal`);
        andar(y, `${caminho}.${k}`, k);
      }
      return;
    }
    if (typeof x !== "string" && typeof x !== "number") return;
    const t = String(x);
    // Número só pela cara de CPF: um id do cardápio ou de um prêmio pode, por acaso, ser igual ao número da conta.
    if (typeof x !== "string") {
      if (PARECE_CPF.test(t)) achados.push(`${caminho}: número com cara de CPF`);
      return;
    }
    if (iguais.has(t)) achados.push(`${caminho}: igual a um dado plantado ("${t}")`);
    if (PARECE_EMAIL.test(t)) achados.push(`${caminho}: valor com cara de e-mail`);
    const hashSorteado = deHash.has(chave) && PARECE_HASH.test(t);
    if (PARECE_CPF.test(t) && !hashSorteado) achados.push(`${caminho}: valor com cara de CPF`);
    for (const c of contem) if (t.toLowerCase().includes(c.toLowerCase()) || (/^\d+$/.test(soDigitos(c)) && soDigitos(t).includes(soDigitos(c))))
      achados.push(`${caminho}: contém um dado plantado`);
  };
  andar(resposta, "$", "");
  return achados;
}

// ---------------------------------------------------------------- valor em dinheiro numa resposta "às cegas"

/** Chaves de id (do envelope, da sessão, do movimento, de usuário) e o número do envelope: nunca são dinheiro. */
const CHAVE_DE_ID = /^id$|Id$|^numero$/;

/**
 * Procura VALORES em dinheiro (centavos) numa resposta que deve vir sem eles (a recontagem cega do caixa), campo por campo.
 * NÃO procura o número no texto inteiro: os ids (do envelope, da sessão, do movimento, do caixa que operou) crescem com os
 * outros arquivos de teste no mesmo banco, e um deles pode ser 3000 ou 13000 por acaso, conforme a ordem sorteada.
 *
 * Recusa: (1) número igual a um dos `centavos` fora das chaves de id ("id", "...Id", "numero"); (2) texto igual ao número
 * ("3000"), com o número solto entre espaços ou pontuação ("de 3000.") ou o valor em reais ("30,00", "30.00", "R$ 30"); (3) com
 * `semChaveCentavos`, qualquer chave com "Centavos" no nome (nem nula: a tela às cegas não tem o campo).
 * Devolve a lista do que achou, "caminho: motivo"; vazia quando nada vazou.
 */
export function valoresNaResposta(resposta: unknown, centavos: readonly number[], opcoes: { semChaveCentavos?: boolean } = {}): string[] {
  const textos = centavos.map((c) => {
    const reais = Math.trunc(c / 100);
    const resto = String(c % 100).padStart(2, "0");
    return new RegExp(`(?<![\\p{L}\\d])${c}(?![\\p{L}\\d])|(?<![\\d.,])${reais}[.,]${resto}(?!\\d)|R\\$\\s?${reais}(?![\\d])`, "u");
  });
  const achados: string[] = [];
  const andar = (x: unknown, caminho: string, chave: string): void => {
    if (Array.isArray(x)) return x.forEach((y, i) => andar(y, `${caminho}[${i}]`, chave));
    if (x && typeof x === "object") {
      for (const [k, y] of Object.entries(x)) {
        if (opcoes.semChaveCentavos && /Centavos/.test(k)) achados.push(`${caminho}.${k}: chave de valor`);
        andar(y, `${caminho}.${k}`, k);
      }
      return;
    }
    if (CHAVE_DE_ID.test(chave)) return;
    if (typeof x === "number" && centavos.includes(x)) achados.push(`${caminho}: o valor ${x}`);
    if (typeof x === "string" && textos.some((r) => r.test(x))) achados.push(`${caminho}: texto com o valor ("${x}")`);
  };
  andar(resposta, "$", "");
  return achados;
}

// ---------------------------------------------------------------- a nota fiscal do pedido (emissor simulado)

/**
 * Liga a emissão de nota (decisão 0048) em todas as unidades enquanto `fn` roda e desliga no fim (os outros arquivos não
 * pedem nota). Só o Pago feito com a emissão ligada pede a nota.
 */
export async function comNotaFiscal<T>(db: Banco, porUsuarioId: number, fn: () => Promise<T>): Promise<T> {
  const ligar = (ligada: boolean) =>
    sql`INSERT INTO fiscal_config (unidade_id, emissao_ligada, ambiente, regime, numeracao, por)
      SELECT id, ${ligada}, 'homologacao', 'a_definir', 'provedor', ${porUsuarioId} FROM unidade`.execute(db);
  await ligar(true);
  try {
    return await fn();
  } finally {
    await ligar(false);
  }
}

const nuncaEstoura = () => new Promise<never>(() => undefined);
/**
 * A nota do pedido como foi ao emissor simulado: dá aos produtos do pedido que não têm o cadastro fiscal um FICTÍCIO (só o
 * formato vale), roda o worker fiscal com o banco dado (o papel erp_worker, como no servidor) e devolve a última nota
 * enviada e a situação. Erro se nenhuma nota foi enviada.
 */
export async function notaEnviadaDoPedido(db: Banco, worker: Banco, pedidoId: number, porUsuarioId: number): Promise<{ situacao: string; nota: NotaParaEmitir }> {
  await sql`INSERT INTO produto_fiscal (produto_id, ncm, cfop, cst, origem, por)
    SELECT DISTINCT i.produto_id, '12345678', '1234', '123', '9', ${porUsuarioId}::int
    FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
    WHERE r.pedido_id = ${pedidoId} AND NOT EXISTS (SELECT 1 FROM produto_fiscal f WHERE f.produto_id = i.produto_id)`.execute(db);
  await rodarFiscal(worker, new EmissorFiscalSimulado(worker, { env: { NODE_ENV: "test" } }), { limiteEsgotado: nuncaEstoura, esperaSegundos: 0, perdidoSegundos: 0 });
  const r = (
    await sql<{ situacao: string; conteudo: NotaParaEmitir }>`
      SELECT s.situacao, e.conteudo FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
      JOIN fiscal_envio e ON e.documento_id = d.id AND e.operacao = 'emitir'
      WHERE d.pedido_id = ${pedidoId} ORDER BY d.sequencia DESC, e.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  if (!r) throw new Error(`Nenhuma nota enviada do pedido ${pedidoId}.`);
  return { situacao: r.situacao, nota: r.conteudo };
}

/** Confere a nota: o desconto de cada item entre 0 e o valor dele, e a soma dos itens (mais o que ficou fora) o da nota. */
export function descontoDaNotaFecha(nota: NotaParaEmitir): boolean {
  const soma = nota.itens.reduce((t, i) => t + i.descontoCentavos, 0) + nota.descontoForaDosItensCentavos;
  return soma === nota.descontoCentavos && nota.itens.every((i) => Number.isSafeInteger(i.descontoCentavos) && i.descontoCentavos >= 0 && i.descontoCentavos <= i.totalCentavos);
}

// ---------------------------------------------------------------- os workers com lote, no banco dividido pela suíte

/**
 * "A fila toda" para os workers que trabalham em lote (`porVolta` das devoluções online e das conferências do Pix e dos
 * pagamentos online). O banco de teste é um só para a suíte inteira (um arquivo de cada vez, em ordem sorteada): o que os
 * arquivos de antes deixaram na fila (Pix aguardando, cartão incerto, devolução pendente) vem ANTES do item do teste, que é
 * o mais novo. Com o lote do servidor (20), o item do teste podia ficar para a próxima volta e o teste falhava conforme a
 * ordem dos arquivos (CI dos PRs 414, 436 e 442). Com a fila toda numa volta só, o item do teste sempre é visto. O lote
 * do servidor e a ordem da fila têm os próprios testes (loja-estorno, "fila" e "fila cheia"; loja-pagamento e pix, "no
 * máximo ... por volta").
 */
export const TODA_A_FILA = 10_000;

/**
 * Uma sessão de conta da loja só para o teste (o segredo do cookie), para a conta que o teste criou direto no banco. Pelo
 * usuário dos testes (dono das tabelas), só no banco de teste. Desde a 0133 (Portão 3, M1) os dados pessoais da conta só saem
 * do banco com o segredo da sessão: o "Pagar" da conta precisa dele.
 */
export async function sessaoDeTeste(db: Banco, contaId: number): Promise<string> {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  const segredo = randomBytes(32).toString("base64url");
  await sql`INSERT INTO cliente_sessao (conta_id, resumo, expira_em) VALUES (${contaId}, ${createHash("sha256").update(segredo, "utf8").digest()}, now() + interval '1 day')`.execute(db);
  return segredo;
}

/**
 * Um pedido da conta, só para o teste: a comanda em que ela estava identificada, gravada direto no banco (sem os gatilhos,
 * como os outros ajustes de relógio daqui). Por padrão, PAGO (um pagamento de R$ 10,00 que não foi devolvido) e encerrado
 * (fechado). Desde a 0137 (decisão do responsável de 26/12/2026; revisão do PR 493, M4) o presente de aniversário do Clube só
 * vale com pelo menos 1 pedido pago; os testes do aniversário que não são sobre essa regra usam isto para cumprir a condição.
 * As opções montam os casos que NÃO contam (cancelado, sem pagamento, pagamento devolvido, conta tirada da comanda), para os
 * testes da regra; o caminho de verdade (o pedido online pago e entregue) está em loja-acompanhar.teste.ts.
 *
 * O pagamento é de caixa (o banco exige a sessão de caixa) e vai para a sessão própria destes pedidos
 * (`sessaoDosPedidosPagosDeTeste`), que existe de verdade. Antes ia para a sessão de id 1, gravada sem os gatilhos e sem as
 * chaves estrangeiras: quando ainda não havia a sessão 1, o primeiro caixa aberto depois por outro arquivo de teste nascia
 * com esse id e "herdava" os Pix de R$ 10,00 no relatório do fechamento (CI do PR 567, caixa-fechamento.teste.ts, 12 Pix a
 * mais na ordem sorteada em que clube-premios rodou antes).
 */
export async function pedidoPagoDeTeste(
  db: Banco,
  contaId: number,
  opcoes: { situacao?: "fechado" | "cancelado"; pagamentoCentavos?: number | null; devolvido?: boolean; tirada?: boolean } = {},
): Promise<number> {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  const { situacao = "fechado", pagamentoCentavos = 1000, devolvido = false, tirada = false } = opcoes;
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const u = (await sql<{ unidade: number; usuario: number }>`SELECT (SELECT id FROM unidade ORDER BY id LIMIT 1) AS unidade, (SELECT id FROM usuario ORDER BY id LIMIT 1) AS usuario`.execute(trx)).rows[0]!;
    const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${u.unidade}, 'balcao', ${u.usuario}) RETURNING id`.execute(trx)).rows[0]!.id;
    const pc = (
      await sql<{ id: number }>`INSERT INTO pedido_clube (pedido_id, conta_id, por, origem, ganha_pontos) VALUES (${pedidoId}, ${contaId}, ${u.usuario}, 'app', false) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    if (tirada) await sql`INSERT INTO pedido_clube_fim (pedido_clube_id, por) VALUES (${pc}, ${u.usuario})`.execute(trx);
    if (pagamentoCentavos !== null) {
      const s = await sessaoDosPedidosPagosDeTeste(trx, u.unidade, u.usuario);
      const g = (
        await sql<{ id: number }>`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, em)
          VALUES (${pedidoId}, ${s.id}, 'pix', ${pagamentoCentavos}, ${`teste-pago-${pedidoId}`}, ${u.usuario}, ${s.abertaEm}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      if (devolvido) await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, motivo, autorizado_por, por) VALUES (${g}, 'Teste: devolvido', ${u.usuario}, ${u.usuario})`.execute(trx);
    }
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, ${situacao}, ${u.usuario})`.execute(trx);
    return pedidoId;
  });
}

/** O instante (fixo, no passado) da sessão de caixa dos pedidos pagos de teste: fora do "hoje" e de qualquer período dos testes. */
const ABERTURA_DOS_PEDIDOS_PAGOS_DE_TESTE = "2000-01-03T13:00:00Z";

/**
 * A sessão de caixa dos pedidos pagos de teste (`pedidoPagoDeTeste`), a mesma para todos os pedidos da unidade: criada na
 * primeira vez, com um terminal só dela, desativado (não aparece para abrir caixa), aberta e fechada no mesmo instante, em
 * 03/01/2000 (fora do resumo do dia, do "a lançar" do financeiro e de qualquer período dos testes). Sem fechamento nem
 * apuração: não aparece na lista de fechamentos. Nunca é um caixa de outro teste, e nenhum caixa de outro teste é ela.
 */
async function sessaoDosPedidosPagosDeTeste(trx: Banco, unidadeId: number, usuarioId: number): Promise<{ id: number; abertaEm: Date }> {
  const nome = "Pedidos pagos (teste)";
  const novo = (
    await sql<{ id: number }>`INSERT INTO caixa_terminal (unidade_id, nome, por) VALUES (${unidadeId}, ${nome}, ${usuarioId})
      ON CONFLICT (unidade_id, lower(btrim(nome))) DO NOTHING RETURNING id`.execute(trx)
  ).rows[0];
  if (novo) await sql`INSERT INTO caixa_terminal_estado (terminal_id, ativo, por) VALUES (${novo.id}, false, ${usuarioId})`.execute(trx);
  const terminalId = novo?.id ?? (await sql<{ id: number }>`SELECT id FROM caixa_terminal WHERE unidade_id = ${unidadeId} AND lower(btrim(nome)) = lower(${nome})`.execute(trx)).rows[0]!.id;
  const chave = `teste-pedidos-pagos-${unidadeId}`;
  const abertaEm = new Date(ABERTURA_DOS_PEDIDOS_PAGOS_DE_TESTE);
  await sql`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fechada_em, fundo_centavos, fundo_detalhe, checklist, chave)
    VALUES (${unidadeId}, ${terminalId}, ${usuarioId}, ${abertaEm}, ${abertaEm}, 0, '{}', '[]', ${chave}) ON CONFLICT (chave) DO NOTHING`.execute(trx);
  const id = (await sql<{ id: number }>`SELECT id FROM caixa_sessao WHERE chave = ${chave}`.execute(trx)).rows[0]!.id;
  return { id, abertaEm };
}

/** Conta as consultas que passam por este Banco (um plugin do Kysely vê cada consulta antes de ir ao PostgreSQL). */
export function contadorDeConsultas(db: Banco): { banco: Banco; zerar: () => void; total: () => number } {
  let n = 0;
  const banco = db.withPlugin({
    transformQuery: (a) => {
      n++;
      return a.node;
    },
    transformResult: async (a) => a.result,
  });
  return { banco, zerar: () => void (n = 0), total: () => n };
}

/**
 * Só no banco de teste: marca como "já avisados" todos os tickets parados que não são destes pedidos (sem os gatilhos), para o
 * próximo `avisarParados` gravar um aviso só com os destes (o aviso mostra no máximo 5 pedidos; os de outros arquivos de teste,
 * que ficaram parados no banco compartilhado, empurrariam os do teste para fora do texto).
 */
export async function soEstesParados(db: Banco, pedidoIds: number[]): Promise<void> {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO producao_ticket_parado (ticket_id, aviso_id)
      SELECT t.id, 0 FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id
      WHERE r.pedido_id <> ALL(${pedidoIds}::int[]) AND NOT EXISTS (SELECT 1 FROM producao_ticket_parado x WHERE x.ticket_id = t.id)`.execute(trx);
  });
}

/**
 * Roda `fazer` numa transação e conta, pelo próprio PostgreSQL, quantas linhas de cada tabela ELA leu (`seq`: leitura
 * sequencial; `idx`: pelos índices). Conta a DIFERENÇA entre o começo e o fim da transação: do PostgreSQL 15 em diante,
 * pg_stat_xact_user_tables também mostra o que as transações ANTERIORES da mesma conexão leram e ainda não foi passado às
 * estatísticas gerais (isso só acontece com a conexão parada e no máximo uma vez por segundo). Lido uma vez só, no fim, o
 * número soma o que o teste fez logo antes (montar o histórico, tocar um item), conforme a pressa da máquina e a conexão que o
 * pool entregou: o histórico grande da produção caiu assim no CI do PR 624 (26/12/2026), com 3.921 linhas que não eram da fila.
 * Dentro da transação o PostgreSQL não passa nada adiante, então a diferença é exatamente o que `fazer` leu.
 */
export async function contandoLeituras<T>(
  banco: Banco,
  tabelas: readonly string[],
  fazer: (trx: Banco) => Promise<T>,
): Promise<{ r: T; lidas: Record<string, { seq: number; idx: number }> }> {
  return banco.transaction().execute(async (trx) => {
    const ler = async () => {
      const linhas = (
        await sql<{ relname: string; seq: string; idx: string }>`
          SELECT relname, coalesce(seq_tup_read, 0)::text AS seq, coalesce(idx_tup_fetch, 0)::text AS idx
          FROM pg_stat_xact_user_tables WHERE relname = ANY(${[...tabelas]}::text[])`.execute(trx)
      ).rows;
      return new Map(linhas.map((l) => [l.relname, { seq: Number(l.seq), idx: Number(l.idx) }]));
    };
    const antes = await ler();
    const r = await fazer(trx);
    const depois = await ler();
    const lidas: Record<string, { seq: number; idx: number }> = {};
    for (const t of tabelas) {
      const a = antes.get(t);
      const d = depois.get(t);
      if (!a || !d) throw new Error(`a tabela ${t} não aparece em pg_stat_xact_user_tables`);
      lidas[t] = { seq: d.seq - a.seq, idx: d.idx - a.idx };
    }
    return { r, lidas };
  });
}

/**
 * Uma mesa do mapa da loja sem pedido aberto na unidade, para o teste abrir a comanda dele (`abrirPedido` com `tipo: "mesa"`).
 * O banco de teste é um só e a ordem dos arquivos é sorteada: as mesas do mapa (MESAS_DA_LOJA, fixas no código) podem estar
 * todas ocupadas por comandas que outros arquivos deixaram abertas (falha do CI do PR 711, seed 1798558601432). Sem mesa
 * livre, libera a última do mapa que não tem pedido aberto deste arquivo (`dosMeus`), fechando as comandas que sobraram nela,
 * como o caixa faria (o mesmo de pedidos-comanda, caixa-conta e mesa-qr). Os arquivos rodam um de cada vez
 * (`fileParallelism: false`): a comanda fechada é sobra de um arquivo que já terminou. Só no banco de teste.
 */
export async function mesaLivreDeTeste(db: Banco, opcoes: { unidadeId?: number; dosMeus?: readonly number[] } = {}): Promise<string> {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  const unidade = opcoes.unidadeId ?? (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
  const abertas = (
    await sql<{ mesa: string; id: number }>`SELECT p.mesa, p.id FROM pedido p WHERE p.unidade_id = ${unidade} AND p.mesa IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db)
  ).rows;
  const ocupadas = new Set(abertas.map((x) => x.mesa));
  const mapa = [...MESAS_DA_LOJA].reverse();
  const livre = mapa.find((m) => !ocupadas.has(m.codigo));
  if (livre) return livre.codigo;
  const meus = new Set(opcoes.dosMeus ?? []);
  const comMeus = new Set(abertas.filter((x) => meus.has(x.id)).map((x) => x.mesa));
  const liberar = mapa.find((m) => !comMeus.has(m.codigo));
  if (!liberar) throw new Error("Todas as mesas do mapa têm pedido aberto deste arquivo: feche um antes de abrir outro.");
  const por = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'gerente'`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${por} FROM pedido p WHERE p.unidade_id = ${unidade} AND p.mesa = ${liberar.codigo}
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  return liberar.codigo;
}
