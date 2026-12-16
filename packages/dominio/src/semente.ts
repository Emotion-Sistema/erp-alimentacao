/**
 * Dados FICTÍCIOS para desenvolvimento e testes. Nunca roda em produção.
 * Cria a empresa de exemplo, uma unidade, setores e um usuário por cargo.
 */
import { banco, criarBanco, sql, type Banco } from "@erp/banco";
import { CARGOS, CARGOS_DA_ESTACAO } from "./permissoes";
import { gravarCpf } from "./funcionario-cpf";
import { cpfFicticio } from "./matricula-comum";
import { hashSenha } from "./senha";
import { LOGINS_TECNICOS } from "./usuarios-tecnicos";

export const SENHA_DE_TESTE = "senha-de-teste-123";
/** Código pessoal fictício de quem trabalha na cozinha (tablet da estação). */
export const CODIGO_DE_TESTE = "2580";

export async function semear(db: Banco): Promise<{ unidadeId: number }> {
  if (process.env.NODE_ENV === "production") throw new Error("Semente de dados fictícios não roda em produção.");
  const existente = await db.selectFrom("unidade").select("id").orderBy("id").executeTakeFirst();
  if (existente) {
    await semearCadastros(db);
    return { unidadeId: existente.id };
  }

  const r = await db.transaction().execute(async (trx) => {
    const empresa = await trx
      .insertInto("empresa")
      .values({ razao_social: "Empresa Exemplo Ltda (fictícia)", nome_fantasia: "Casa Exemplo", cnpj: null })
      .returning("id")
      .executeTakeFirstOrThrow();
    const unidade = await trx
      .insertInto("unidade")
      .values({ empresa_id: empresa.id, nome: "Loja principal" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("turno")
      .values([
        { unidade_id: unidade.id, nome: "Turno 1", inicio: "08:00", fim: "15:30" },
        { unidade_id: unidade.id, nome: "Turno 2", inicio: "15:30", fim: "23:30" },
      ])
      .execute();
    await trx
      .insertInto("setor")
      .values(["Cozinha", "Cafeteria", "Salão", "Caixa"].map((nome) => ({ unidade_id: unidade.id, nome })))
      .execute();
    const senhaHash = await hashSenha(SENHA_DE_TESTE);
    const codigoHash = await hashSenha(CODIGO_DE_TESTE);
    for (const [i, cargo] of CARGOS.entries()) {
      const daCozinha = (CARGOS_DA_ESTACAO as readonly string[]).includes(cargo);
      const u = await trx
        .insertInto("usuario")
        .values({ nome: `Teste ${cargo.replace("_", " ")}`, login: cargo.replace("_", "."), senha_hash: senhaHash, codigo_hash: daCozinha ? codigoHash : null })
        .returning("id")
        .executeTakeFirstOrThrow();
      await trx.insertInto("usuario_perfil").values({ usuario_id: u.id, perfil_codigo: cargo, unidade_id: unidade.id }).execute();
      // CPF de teste (decisão 0063): gerado, sempre o mesmo por cargo. Não há faixa de CPF reservada para teste: o número
      // pode existir de verdade, por isso só fica em banco de teste, treino ou desenvolvimento, nunca é usado fora daqui.
      await gravarCpf(trx, u.id, cpfFicticio(i + 1), u.id);
    }
    return { unidadeId: unidade.id };
  });
  await semearCadastros(db);
  return r;
}

/** Fornecedores e ingredientes FICTÍCIOS (sem CPF/CNPJ). Pode rodar de novo: o que já existe pelo nome fica como está. */
async function semearCadastros(db: Banco): Promise<void> {
  const fornecedores = [
    { nome: "Atacado Exemplo (fictício)", contato: "Contato de teste", prazo: 2 },
    { nome: "Laticínios Exemplo (fictício)", contato: "Contato de teste", prazo: 1 },
  ];
  for (const f of fornecedores) {
    await db
      .insertInto("fornecedor")
      .values({ nome: f.nome, contato: f.contato, prazo_entrega_dias: f.prazo })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  const idDe = async (nome: string) =>
    (await db.selectFrom("fornecedor").select("id").where(sql`lower(btrim(nome))`, "=", nome.toLowerCase()).executeTakeFirstOrThrow()).id;
  const atacado = await idDe(fornecedores[0]!.nome);
  const laticinios = await idDe(fornecedores[1]!.nome);

  type Area = "cozinha" | "bebidas_salao" | "cafeteria";
  const ingredientes: { nome: string; base: "g" | "ml" | "un"; area: Area; fornecedor: number; conversoes: [string, string][] }[] = [
    { nome: "Ovo", base: "un", area: "cozinha", fornecedor: atacado, conversoes: [["caixa", "30"]] },
    { nome: "Leite integral", base: "ml", area: "cafeteria", fornecedor: laticinios, conversoes: [["caixa 12 L", "12000"]] },
    { nome: "Farinha de trigo", base: "g", area: "cozinha", fornecedor: atacado, conversoes: [["saco 25 kg", "25000"]] },
    { nome: "Queijo mussarela", base: "g", area: "cozinha", fornecedor: laticinios, conversoes: [["peça", "3500"]] },
    { nome: "Pão de hambúrguer", base: "un", area: "cozinha", fornecedor: atacado, conversoes: [["pacote", "8"], ["caixa", "48"]] },
    { nome: "Café em grãos", base: "g", area: "cafeteria", fornecedor: atacado, conversoes: [["pacote 1 kg", "1000"]] },
    { nome: "Refrigerante lata", base: "un", area: "bebidas_salao", fornecedor: atacado, conversoes: [["fardo", "12"]] },
    { nome: "Açúcar", base: "g", area: "cafeteria", fornecedor: atacado, conversoes: [["pacote 5 kg", "5000"]] },
  ];
  for (const i of ingredientes) {
    await db
      .insertInto("ingrediente")
      .values({ nome: i.nome, unidade_base: i.base, area_estoque: i.area, fornecedor_id: i.fornecedor })
      .onConflict((oc) => oc.doNothing())
      .execute();
    const { id } = await db.selectFrom("ingrediente").select("id").where(sql`lower(btrim(nome))`, "=", i.nome.toLowerCase()).executeTakeFirstOrThrow();
    for (const [nome, quantidade] of i.conversoes) {
      await db
        .insertInto("ingrediente_conversao")
        .values({ ingrediente_id: id, nome, quantidade_base: quantidade })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  }
  await semearProdutos(db);
  await semearAdicionaisETamanhos(db);
  await semearLojaOnline(db);
}

/**
 * Exemplos INVENTADOS de adicionais, tamanhos e preço do delivery (decisão 0021). Pode rodar de
 * novo: grupo que já existe pelo nome fica como está; produto que já tem tamanho ou grupo também.
 */
async function semearAdicionaisETamanhos(db: Banco): Promise<void> {
  const grupos: { nome: string; minimo: number; maximo: number; itens: { nome: string; preco: number; vezes: number }[] }[] = [
    { nome: "Ponto da carne", minimo: 1, maximo: 1, itens: [{ nome: "Ao ponto", preco: 0, vezes: 1 }, { nome: "Bem passado", preco: 0, vezes: 1 }, { nome: "Mal passado", preco: 0, vezes: 1 }] },
    { nome: "Turbine seu lanche", minimo: 0, maximo: 5, itens: [{ nome: "Bacon extra", preco: 500, vezes: 3 }, { nome: "Ovo", preco: 250, vezes: 2 }, { nome: "Cheddar", preco: 300, vezes: 2 }] },
  ];
  const ids: number[] = [];
  for (const g of grupos) {
    let grupo = await db.selectFrom("grupo_adicional").select("id").where("nome", "=", g.nome).executeTakeFirst();
    if (!grupo) {
      grupo = await db.insertInto("grupo_adicional").values({ nome: g.nome, minimo: g.minimo, maximo: g.maximo }).returning("id").executeTakeFirstOrThrow();
      await db
        .insertInto("adicional")
        .values(g.itens.map((i, k) => ({ grupo_id: grupo!.id, nome: i.nome, preco_centavos: i.preco, maximo_por_item: i.vezes, ordem: (k + 1) * 10 })))
        .execute();
    }
    ids.push(grupo.id);
  }
  for (const nome of ["X-Salada", "X-Bacon"]) {
    const p = await db.selectFrom("produto").select("id").where("nome", "=", nome).executeTakeFirst();
    if (!p) continue;
    const ja = await db.selectFrom("produto_grupo_adicional").select("grupo_id").where("produto_id", "=", p.id).executeTakeFirst();
    if (!ja)
      await db
        .insertInto("produto_grupo_adicional")
        .values(ids.map((g, k) => ({ produto_id: p.id, grupo_id: g, ordem: (k + 1) * 10 })))
        .execute();
  }
  // Preço próprio no delivery (exemplo).
  await db.updateTable("produto").set({ preco_delivery_centavos: 3290 }).where("nome", "=", "X-Bacon").where("preco_delivery_centavos", "is", null).execute();
  const batata = await db.selectFrom("produto").select("id").where("nome", "=", "Porção de batata frita").executeTakeFirst();
  if (batata && !(await db.selectFrom("produto_tamanho").select("id").where("produto_id", "=", batata.id).executeTakeFirst()))
    await db
      .insertInto("produto_tamanho")
      .values([
        { produto_id: batata.id, nome: "Meia", acrescimo_centavos: 0, ordem: 10 },
        { produto_id: batata.id, nome: "Inteira", acrescimo_centavos: 1500, ordem: 20 },
      ])
      .execute();
}

/**
 * Área de entrega de EXEMPLO da loja online (E26, decisão 0051): bairros com "(exemplo)" no nome e taxas inventadas,
 * para a loja online funcionar no desenvolvimento, nos testes e na homologação até a casa cadastrar os bairros de
 * verdade (pendência do responsável). Só na primeira vez: com qualquer bairro já cadastrado, não faz nada. As regras
 * ficam as de fábrica.
 */
async function semearLojaOnline(db: Banco): Promise<void> {
  const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0];
  const autor = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login <> ALL(${[...LOGINS_TECNICOS]}::text[]) ORDER BY id LIMIT 1`.execute(db)).rows[0];
  if (!unidade || !autor) return;
  if ((await sql`SELECT 1 FROM loja_online_bairro WHERE unidade_id = ${unidade.id} LIMIT 1`.execute(db)).rows.length) return;
  const bairros = [
    { nome: "Centro (exemplo)", taxa: 500, minutos: 15, ativo: true },
    { nome: "Jardim Exemplo", taxa: 700, minutos: 20, ativo: true },
    { nome: "Vila Exemplo", taxa: 900, minutos: 30, ativo: true },
    { nome: "Bairro Distante (exemplo)", taxa: 1500, minutos: 45, ativo: false },
  ];
  await db.transaction().execute(async (trx) => {
    for (const b of bairros) {
      const id = (await sql<{ id: number }>`INSERT INTO loja_online_bairro (unidade_id, criado_por) VALUES (${unidade.id}, ${autor.id}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO loja_online_bairro_versao (bairro_id, nome, taxa_centavos, minutos_entrega, ativo, por)
        VALUES (${id}, ${b.nome}, ${b.taxa}, ${b.minutos}, ${b.ativo}, ${autor.id})`.execute(trx);
    }
  });
}

/**
 * Produtos INVENTADOS (nada do cardápio real), nas categorias e tipos que as migrações 0010 e 0011
 * criam. Pode rodar de novo: produto que já existe pelo nome (ativo ou não) fica como está; se a
 * categoria ou o tipo foi renomeado ou desativado, o produto é pulado.
 */
async function semearProdutos(db: Banco): Promise<void> {
  const produtos: { nome: string; categoria: string; tipo: string | null; preco: number; tempo: number | null; descricao: string | null; ordem: number }[] = [
    { nome: "Café expresso", categoria: "Cafeteria", tipo: "Cafeteria", preco: 600, tempo: 3, descricao: "Café curto e encorpado (exemplo).", ordem: 10 },
    { nome: "Pão de queijo", categoria: "Cafeteria", tipo: "Cafeteria", preco: 550, tempo: 5, descricao: null, ordem: 20 },
    { nome: "Prato executivo de frango", categoria: "Almoço", tipo: "Pratos e grelhados", preco: 3290, tempo: 20, descricao: "Arroz, feijão, frango grelhado e salada (exemplo).", ordem: 10 },
    { nome: "Porção de batata frita", categoria: "Porções", tipo: "Pratos e grelhados", preco: 3490, tempo: 15, descricao: null, ordem: 10 },
    { nome: "X-Salada", categoria: "Hambúrgueres", tipo: "Hambúrgueres", preco: 2590, tempo: 12, descricao: "Pão, carne, queijo, alface e tomate (exemplo).", ordem: 10 },
    { nome: "X-Bacon", categoria: "Hambúrgueres", tipo: "Hambúrgueres", preco: 2990, tempo: 14, descricao: null, ordem: 20 },
    { nome: "Coxinha de frango", categoria: "Salgados", tipo: "Cafeteria", preco: 800, tempo: 4, descricao: null, ordem: 10 },
    { nome: "Refrigerante lata", categoria: "Bebidas", tipo: null, preco: 650, tempo: null, descricao: "Gelado, da geladeira (exemplo).", ordem: 10 },
    { nome: "Água mineral 500 ml", categoria: "Bebidas", tipo: null, preco: 400, tempo: null, descricao: null, ordem: 20 },
  ];
  for (const p of produtos) {
    const existe = await db.selectFrom("produto").select("id").where(sql`lower(btrim(nome))`, "=", p.nome.toLowerCase()).executeTakeFirst();
    if (existe) continue;
    const categoria = await db.selectFrom("categoria").select("id").where("nome", "=", p.categoria).where("ativo", "=", true).executeTakeFirst();
    const tipo = p.tipo === null ? null : await db.selectFrom("tipo_producao").select("id").where("nome", "=", p.tipo).where("ativo", "=", true).executeTakeFirst();
    if (!categoria || tipo === undefined) continue;
    await db
      .insertInto("produto")
      .values({ nome: p.nome, descricao: p.descricao, categoria_id: categoria.id, tipo_producao_id: tipo?.id ?? null, preco_centavos: p.preco, tempo_preparo_min: tipo ? p.tempo : null, ordem: p.ordem })
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
}

/**
 * SÓ PARA BANCOS DE TESTE (confere o nome do banco; não é exportada pelo pacote): turnos cobrindo o dia todo, para os testes que entregam avisos
 * não dependerem da hora em que rodam. As regras de horário são testadas com horas fixas.
 */
export async function turnosDoDiaTodo(db: Banco, unidadeId: number): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Só para testes.");
  const banco = await sql<{ nome: string }>`SELECT current_database() AS nome`.execute(db);
  if (!/_teste$/.test(banco.rows[0]?.nome ?? "")) throw new Error("turnosDoDiaTodo só roda em banco terminado em _teste.");
  // Turno com histórico (capacidade por turno, tempo medido: migração 0043) não se apaga: os dois de
  // teste mudam de horário pelo nome; os outros sem histórico saem.
  await sql`
    DELETE FROM turno t WHERE t.unidade_id = ${unidadeId} AND lower(t.nome) NOT IN ('teste manhã', 'teste tarde')
      AND NOT EXISTS (SELECT 1 FROM tipo_producao_capacidade_turno x WHERE x.turno_id = t.id)
      AND NOT EXISTS (SELECT 1 FROM produto_tempo_medido x WHERE x.turno_id = t.id)`.execute(db);
  // Um de cada vez, sem sobrepor no meio do caminho: a tarde vai para o fim, a manhã ocupa 00-12, a tarde 12-24.
  // (O gatilho de sobreposição roda antes do ON CONFLICT: por isso muda pelo UPDATE e só insere o que falta.)
  const turno = async (nomeDoTurno: string, inicio: string, fim: string) => {
    const r = await sql`UPDATE turno SET inicio = ${inicio}::time, fim = ${fim}::time WHERE unidade_id = ${unidadeId} AND lower(nome) = lower(${nomeDoTurno})`.execute(db);
    if (Number(r.numAffectedRows ?? 0) === 0) await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${unidadeId}, ${nomeDoTurno}, ${inicio}::time, ${fim}::time)`.execute(db);
  };
  await turno("Teste tarde", "23:59", "24:00");
  await turno("Teste manhã", "00:00", "12:00");
  await turno("Teste tarde", "12:00", "24:00");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = process.env.DATABASE_URL ? criarBanco() : banco();
  await semear(db);
  console.log(`dados fictícios prontos. Logins: um por cargo (ex.: administrador, gerente.geral, gerente, caixa). Senha: ${SENHA_DE_TESTE}`);
  console.log(`Cozinha: código pessoal ${CODIGO_DE_TESTE}. Sócios (dono e gerente.geral) e administrador configuram o segundo fator no primeiro acesso.`);
  await db.destroy();
}
