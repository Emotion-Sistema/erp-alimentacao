/**
 * Prepara o banco PRÓPRIO do teste de carga (erp_carga_teste): apaga e recria o esquema, aplica as migrações, cria os
 * dados fictícios da semente e o que os cenários usam (produtos com ficha técnica, estoque, tablets da cozinha, pessoas,
 * caixa aberto, loja online com Pix simulado, QR das mesas e contas do Clube). Grava o que o teste precisa saber
 * (tokens dos tablets, códigos dos QR, ids) em `$CARGA_SAIDA/estado.json`, fora do repositório.
 *
 * Só dados INVENTADOS. Nunca roda contra `erp`, `erp_teste`, homologação ou produção (urlDoBancoDeCarga recusa).
 * Uso: pnpm exec tsx scripts/carga/preparar.ts   (o rodar.sh chama sozinho)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { criarBanco, recriarBancoDeTeste, sql, type Banco } from "../../packages/banco/src/index";
import { ligarPapelDoSite, type PapelDoSite } from "../../packages/banco/src/papel-do-site";
import {
  abrirCaixa,
  cadastrarEstacao,
  cadastrarTotem,
  cadastrarTv,
  contaDaSessao,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  entrarComCodigo,
  entrarNaEstacao,
  entrarNoClube,
  enviadorSimulado,
  escolherTelaDaEstacao,
  gerarQrDaMesa,
  MESAS_DA_LOJA,
  parearTotem,
  parearTv,
  pedirCodigoDeEntrada,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  semear,
  situacaoDoCaixa,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../../packages/dominio/src/index";
import { hashSenha } from "../../packages/dominio/src/senha";
import { turnosDoDiaTodo } from "../../packages/dominio/src/semente";
import { abrirSempre, atorDoCargo } from "../../packages/dominio/testes/apoio";
import { CODIGO, HIPOTESES, NIVEIS, SAIDA, SENHA, urlDoBancoDeCarga } from "./config";

export type Estado = {
  preparadoEm: string;
  banco: string;
  produtos: { id: number; nome: string; tipo: string; precoCentavos: number }[];
  escasso: { produtoId: number; ingredienteId: number; nome: string };
  /** Ingrediente de cada produto e quanto a ficha gasta por unidade (para conferir a baixa). */
  fichas: Record<number, { ingredienteId: number; quantidade: number }[]>;
  estacoes: { conjunto: number; nome: string; tela: string; token: string }[];
  atendentes: string[];
  caixas: string[];
  gerente: string;
  qr: Record<string, string>;
  clube: string[];
  bairroId: number;
  /** Os totens e as TVs de retirada já pareados (2 totens e 1 TV por nível; o token vai no cookie do aparelho). */
  totens: { id: number; token: string }[];
  tvs: { token: string }[];
};

const url = urlDoBancoDeCarga();
const MAIOR_NIVEL = Math.max(...NIVEIS, 1);
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));

async function pessoa(db: Banco, gerente: Ator, cargo: string, login: string, n: number): Promise<number> {
  const u = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Carga ${cargo} ${n}`, login, senha: SENHA, cargo });
  return u.id;
}

async function principal() {
  console.log(`preparando ${new URL(url).pathname.slice(1)} (apaga e recria o esquema)...`);
  await recriarBancoDeTeste(url);
  // Os papéis restritos (site, orçamento, loja, totem) com as permissões neste banco recém-criado. A senha vem SEMPRE da
  // variável (as mesmas das outras obras na máquina: o papel é do servidor inteiro, e outra senha derrubaria as outras).
  const papeis: [PapelDoSite, string][] = [
    ["erp_site", "ERP_SENHA_SITE"],
    ["erp_site_orcamento", "ERP_SENHA_SITE_ORCAMENTO"],
    ["erp_loja", "ERP_SENHA_LOJA"],
    ["erp_totem", "ERP_SENHA_TOTEM"],
  ];
  for (const [papel, variavel] of papeis) {
    const senha = process.env[variavel];
    if (!senha) throw new Error(`Falta ${variavel} (veja scripts/carga/LEIA-ME.md).`);
    await ligarPapelDoSite(url, senha, papel);
  }
  const db = criarBanco(url, 4);
  try {
    // Só neste banco: o PostgreSQL registra consulta acima de 250 ms e espera de trava acima de 1 s (o relatório lê).
    const nome = new URL(url).pathname.slice(1);
    await sql.raw(`ALTER DATABASE ${nome} SET log_min_duration_statement = 250`).execute(db);
    await sql.raw(`ALTER DATABASE ${nome} SET log_lock_waits = on`).execute(db);
    const { unidadeId } = await semear(db);
    await turnosDoDiaTodo(db, unidadeId);
    await abrirSempre(db);
    const gerente = await atorDoCargo(db, "gerente_geral");

    // Tipos de produção que as migrações já criam (Hambúrgueres, Pratos e grelhados, Cafeteria).
    const tipos = new Map(
      (await sql<{ id: number; nome: string }>`SELECT id, nome FROM tipo_producao WHERE ativo`.execute(db)).rows.map((t) => [t.nome, t.id] as const),
    );
    const tipo = (nome: string) => {
      const id = tipos.get(nome);
      if (!id) throw new Error(`tipo de produção "${nome}" não existe`);
      return id;
    };
    const cat = (await salvarCategoria(db, gerente, { nome: "Carga Portão 3" })).id;

    // Ingredientes e estoque fictícios: muito estoque para os cenários comuns; o escasso começa ZERADO (cenário f).
    const ing = async (nome: string, base: "g" | "ml" | "un", area: "cozinha" | "cafeteria" | "bebidas_salao", estoque: string | null) => {
      const id = (await salvarIngrediente(db, gerente, { nome: `${nome} (carga)`, unidadeBase: base, area })).id;
      if (estoque) await registrarEntrada(db, gerente, { itens: [{ ingredienteId: id, quantidade: estoque, local: "em_uso", valorCentavos: 100_000 }] });
      return id;
    };
    const muito = "5000000";
    const ids = {
      carne: await ing("Carne moída", "g", "cozinha", muito),
      pao: await ing("Pão de hambúrguer", "un", "cozinha", "100000"),
      queijo: await ing("Queijo", "g", "cozinha", muito),
      arroz: await ing("Arroz", "g", "cozinha", muito),
      batata: await ing("Batata", "g", "cozinha", muito),
      cafe: await ing("Café", "g", "cafeteria", muito),
      leite: await ing("Leite", "ml", "cafeteria", muito),
      // O estoque é por área: o que a cafeteria faz baixa da cafeteria (o queijo da cozinha não serve lá).
      paoFrances: await ing("Pão francês", "un", "cafeteria", "100000"),
      manteiga: await ing("Manteiga", "g", "cafeteria", muito),
      lata: await ing("Refrigerante", "un", "bebidas_salao", "100000"),
      molho: await ing("Molho especial", "un", "cozinha", null),
    };
    const fichas: Estado["fichas"] = {};
    const produtos: Estado["produtos"] = [];
    const produto = async (nome: string, tipoNome: string | null, preco: number, receita: [number, number][]) => {
      const p = await salvarProduto(db, gerente, {
        nome,
        categoriaId: cat,
        precoCentavos: preco,
        precoDeliveryCentavos: preco + 300,
        tipoProducaoId: tipoNome ? tipo(tipoNome) : null,
        tempoPreparoMin: tipoNome ? 10 : null,
      });
      await salvarFicha(db, gerente, {
        tipo: "produto",
        produtoId: p.id,
        receita: { rende: "1", itens: receita.map(([ingredienteId, q]) => ({ ingredienteId, quantidade: String(q) })) },
      });
      fichas[p.id] = receita.map(([ingredienteId, quantidade]) => ({ ingredienteId, quantidade }));
      return { id: p.id, nome, tipo: tipoNome ?? "sem produção", precoCentavos: preco };
    };
    produtos.push(await produto("Hambúrguer da casa (carga)", "Hambúrgueres", 3290, [[ids.pao, 1], [ids.carne, 150], [ids.queijo, 30]]));
    produtos.push(await produto("Prato do dia (carga)", "Pratos e grelhados", 3590, [[ids.arroz, 200], [ids.carne, 120]]));
    produtos.push(await produto("Porção de fritas (carga)", "Pratos e grelhados", 2990, [[ids.batata, 400]]));
    produtos.push(await produto("Café com leite (carga)", "Cafeteria", 890, [[ids.cafe, 15], [ids.leite, 150]]));
    produtos.push(await produto("Pão na chapa (carga)", "Cafeteria", 690, [[ids.paoFrances, 1], [ids.manteiga, 10]]));
    produtos.push(await produto("Refrigerante (carga)", null, 700, [[ids.lata, 1]]));
    const escasso = await produto("Lanche do molho especial (carga)", "Hambúrgueres", 3890, [[ids.pao, 1], [ids.molho, 1]]);

    // Tablets da cozinha (um conjunto de 5 por nível de carga: no 5x, 5 conjuntos), cada um com a sua cozinheira.
    const estacoes: Estado["estacoes"] = [];
    const telas: { nome: string; tela: "geral" | "tipos" | "elevador"; tipos: number[] }[] = [
      { nome: "Geral", tela: "geral", tipos: [] },
      { nome: "Hambúrgueres", tela: "tipos", tipos: [tipo("Hambúrgueres")] },
      { nome: "Pratos e grelhados", tela: "tipos", tipos: [tipo("Pratos e grelhados")] },
      { nome: "Elevador", tela: "elevador", tipos: [] },
      { nome: "Cafeteria", tela: "tipos", tipos: [tipo("Cafeteria")] },
    ];
    const codigoHash = await hashSenha(CODIGO);
    let n = 0;
    for (let conjunto = 1; conjunto <= MAIOR_NIVEL; conjunto++) {
      for (const t of telas) {
        const e = await cadastrarEstacao(db, gerente, { nome: `${t.nome} ${conjunto} (carga)` });
        await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: t.tela, tipos: t.tipos });
        const login = `carga.cozinha.${++n}`;
        const uid = await pessoa(db, gerente, "cozinheira", login, n);
        await sql`UPDATE usuario SET codigo_hash = ${codigoHash} WHERE id = ${uid}`.execute(db);
        await entrarNaEstacao(db, e.token, { usuarioId: uid, codigo: CODIGO });
        estacoes.push({ conjunto, nome: t.nome, tela: t.tela, token: e.token });
      }
    }

    // Atendentes (3 por nível), caixas (1 por nível, cada um no seu terminal, com o caixa aberto) e um gerente.
    const atendentes: string[] = [];
    for (let i = 1; i <= HIPOTESES.equipe.atendentes * MAIOR_NIVEL; i++) {
      const login = `carga.atendente.${i}`;
      await pessoa(db, gerente, "atendente", login, i);
      atendentes.push(login);
    }
    const caixas: string[] = [];
    for (let i = 1; i <= HIPOTESES.equipe.caixas * MAIOR_NIVEL; i++) {
      const login = `carga.caixa.${i}`;
      await pessoa(db, gerente, "caixa", login, i);
      const caixa = await atorDoCargo(db, "caixa", login);
      const t = (await criarTerminal(db, gerente, { nome: `Caixa carga ${i}` })).id;
      await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: `carga-abrir-${i}-${Date.now()}` });
      caixas.push(login);
    }

    // Loja online: entrega e retirada, pagamento online (Pix simulado do ambiente), sem limite por faixa de horário.
    await salvarConfigDaLojaOnline(db, gerente, {
      aceitaEntrega: true,
      aceitaRetirada: true,
      pedidoMinimoCentavos: 0,
      freteGratisAcimaCentavos: null,
      limitePorFaixa: null,
      faixaMinutos: 30,
      prazoExtraMin: 0,
      pagamentoOnline: true,
    });
    const bairroId = (await sql<{ id: number }>`SELECT b.id FROM loja_online_bairro b WHERE b.unidade_id = ${unidadeId} ORDER BY b.id LIMIT 1`.execute(db)).rows[0]!.id;

    // QR de cada mesa do mapa (o supervisor gera e imprime).
    const supervisor = await atorDoCargo(db, "supervisor");
    const qr: Record<string, string> = {};
    for (const m of MESAS_DA_LOJA) qr[m.codigo] = (await gerarQrDaMesa(db, supervisor, { mesa: m.codigo })).codigo;

    // Clube ligado (10% de desconto, 1 ponto por real) e contas fictícias do Clube, pela loja (papel erp_loja).
    await salvarRegrasDoClube(db, gerente, {
      ligado: true,
      descontoPb: 1000,
      todasAsCategorias: true,
      categorias: [],
      tetoDescontoCentavos: null,
      pontosPorReal: 1,
      pontosValidadeMeses: 12,
      horarios: TODO_DIA,
    });
    const urlDaLoja = new URL(url);
    urlDaLoja.username = "erp_loja";
    urlDaLoja.password = process.env.ERP_SENHA_LOJA ?? "";
    const lojaDb = criarBanco(urlDaLoja.href, 2);
    const clube: string[] = [];
    try {
      const quantos = Math.ceil(HIPOTESES.mesaQr.celulares * MAIOR_NIVEL * 0.3);
      for (let i = 1; i <= quantos; i++) {
        const email = `carga.clube.${i}@exemplo.com`;
        const { codigoDeTeste } = await pedirCodigoDeEntrada(lojaDb, { email }, enviadorSimulado);
        const r = await entrarComCodigo(lojaDb, {
          email,
          codigo: codigoDeTeste,
          cadastro: { nome: `Cliente Carga ${i}`, telefone: `3298${String(i).padStart(7, "0")}`, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE },
        });
        if (!r.entrou) throw new Error("conta do Clube não entrou");
        await entrarNoClube(
          lojaDb,
          r.segredo,
          {
            cpf: cpfFicticio(),
            nascimento: "1990-01-01",
            cep: "36010-010",
            endereco: { rua: "Rua Fictícia", numero: String(i), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG", complemento: `Carga ${i}` },
            aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE },
          },
          // Um IP fictício por conta (a entrada no Clube tem limite por IP).
          { ip: `198.18.${200 + Math.floor(i / 250)}.${(i % 250) + 1}` },
        );
        if (!(await contaDaSessao(lojaDb, r.segredo))) throw new Error("sessão do Clube não ficou");
        clube.push(r.segredo);
      }
    } finally {
      await lojaDb.destroy();
    }

    // Totens e TVs de retirada (decisões 0066 e 0077): o gerente cadastra e cada aparelho troca o código pelo token, como na
    // instalação. Cada um de um IP fictício (o pareamento tem limite por IP); na carga todos saem pelo mesmo IP da loja.
    const totens: Estado["totens"] = [];
    for (let i = 1; i <= HIPOTESES.totem.totens * MAIOR_NIVEL; i++) {
      const c = await cadastrarTotem(db, gerente, { nome: `Totem carga ${i}` });
      const r = await parearTotem(db, { codigo: c.codigo }, { ip: `198.18.230.${i}` });
      totens.push({ id: r.totem.id, token: r.token });
    }
    const tvs: Estado["tvs"] = [];
    for (let i = 1; i <= HIPOTESES.totem.tvs * MAIOR_NIVEL; i++) {
      const c = await cadastrarTv(db, gerente, { nome: `TV carga ${i}` });
      tvs.push({ token: (await parearTv(db, { codigo: c.codigo }, { ip: `198.18.231.${i}` })).token });
    }

    const estado: Estado = {
      preparadoEm: new Date().toISOString(),
      banco: new URL(url).pathname.slice(1),
      produtos,
      escasso: { produtoId: escasso.id, ingredienteId: ids.molho, nome: escasso.nome },
      fichas,
      estacoes,
      atendentes,
      caixas,
      gerente: "gerente",
      qr,
      clube,
      bairroId,
      totens,
      tvs,
    };
    mkdirSync(SAIDA, { recursive: true });
    writeFileSync(join(SAIDA, "estado.json"), JSON.stringify(estado, null, 2), { mode: 0o600 });
    console.log(`pronto: ${produtos.length + 1} produtos, ${estacoes.length} tablets, ${atendentes.length} atendentes, ${caixas.length} caixas, ${clube.length} contas do Clube, ${totens.length} totens, ${tvs.length} TVs.`);
  } finally {
    await db.destroy();
  }
}

await principal();
