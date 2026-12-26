/**
 * Dados FICTÍCIOS do ambiente de treino (E24, decisão 0050). Roda só depois da trava (`exigirBancoDoTreino`): banco
 * de treino, ERP_AMBIENTE=treino, nunca produção. Nada de dado real: pessoas "<Cargo> Treino", o cardápio inventado da
 * semente, fornecedores e clientes de exemplo.
 *
 * O que o treino tem quando nasce (o bastante para cada roteiro ter o que fazer):
 *   - uma pessoa por cargo (login da semente) e mais caixa2, caixa3, atendente2, atendente3 e cozinheira2; senha
 *     SENHA_DO_TREINO; código da cozinha CODIGO_DO_TREINO;
 *   - loja aberta o dia todo e turnos cobrindo as 24 horas (treina-se a qualquer hora);
 *   - cardápio da semente com ficha técnica em cada produto e estoque (em uso e guardado), com o queijo abaixo do
 *     mínimo (aparece na reposição);
 *   - caixas "Caixa 1" e "Caixa 2" e um fechamento com R$ 20,00 a menos, para o gerente conferir, num terminal só do
 *     treino ("Caixa do treino", desativado: nenhum aluno abre nele);
 *   - pedidos em andamento, lançados e enviados pelas regras de verdade (baixa pela ficha, tickets da cozinha): alguns
 *     esperando na cozinha, alguns prontos para buscar e algumas mesas já entregues, com a conta para o caixa receber;
 *   - dois pedidos de ENTREGA da loja online, pagos pelo Pix de simulação, já no caixa ("Para sair"), para o roteiro do
 *     motoboy e do caixa (E29 parte 4, decisão 0073; H7 da 0050): Joana Treino e Pedro Treino, em bairros de exemplo.
 * Os pedidos são lançados por atendente2 e atendente3: o login `atendente` começa sem nada, para o roteiro.
 */
import { randomBytes } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  configDaLojaOnline,
  salvarConfigDaLojaOnline,
  abrirPedido,
  abrirRetiradas,
  cadastrarEstacao,
  ativarTerminal,
  criarTerminal,
  definirLinhas,
  enviarRodada,
  entrar,
  fecharCaixa,
  hashSenha,
  lancarItem,
  entregarRetirada,
  pegarRetirada,
  registrarEntrada,
  revogarEstacao,
  salvarFicha,
  salvarIngrediente,
  semear,
  situacaoDoCaixa,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  revisarPedidoOnline,
  simularPagamentoOnline,
  conferirPagamentoPedido,
  type Ator,
} from "./index";
import { gravarCpf } from "./funcionario-cpf";
import { cpfFicticio } from "./matricula-comum";
import { CARGOS_DA_ESTACAO } from "./permissoes";
import { CODIGO_DO_TREINO, exigirBancoDoTreino, marcarBancoDeTreino, PESSOAS_DO_TREINO, SENHA_DO_TREINO, TERMINAL_DO_FECHAMENTO_DO_TREINO, type AmbienteDoTreino } from "./treino";

export type ResumoDoTreino = { pessoas: number; produtosComFicha: number; pedidos: number; entregas: number };

export async function semearTreino(db: Banco, env: AmbienteDoTreino = process.env as AmbienteDoTreino): Promise<ResumoDoTreino> {
  await exigirBancoDoTreino(db, "zerar", env);
  await marcarBancoDeTreino(db);
  const { unidadeId } = await semear(db);
  await pessoasDoTreino(db, unidadeId);
  await lojaSempreAberta(db, unidadeId);
  const gerente = await atorDoTreino(db, "gerente");
  const produtosComFicha = await cardapioComFichaEEstoque(db, gerente);
  await caixasDoTreino(db, gerente);
  const pedidos = await pedidosEmAndamento(db, gerente);
  // A loja online do treino já aceita o pagamento online (E27, decisão 0057): o Pix é o de simulação, o único que liga no
  // treino, e "Simular pagamento (teste)" faz o papel do banco. Todo o resto como a loja vem de fábrica.
  const { config } = await configDaLojaOnline(db, unidadeId);
  await salvarConfigDaLojaOnline(db, gerente, {
    aceitaEntrega: config.aceitaEntrega,
    aceitaRetirada: config.aceitaRetirada,
    pedidoMinimoCentavos: config.pedidoMinimoCentavos,
    freteGratisAcimaCentavos: config.freteGratisAcimaCentavos,
    limitePorFaixa: config.limitePorFaixa,
    faixaMinutos: config.faixaMinutos,
    prazoExtraMin: config.prazoExtraMin,
    pagamentoOnline: true,
  });
  const entregas = await pedidosDeEntregaDoTreino(db);
  return { pessoas: PESSOAS_DO_TREINO.length, produtosComFicha, pedidos, entregas };
}

/** As pessoas da semente ganham o nome do treino e a senha do treino; as extras nascem com o cargo. */
async function pessoasDoTreino(db: Banco, unidadeId: number): Promise<void> {
  const senha = await hashSenha(SENHA_DO_TREINO);
  const codigo = await hashSenha(CODIGO_DO_TREINO);
  for (const [i, p] of PESSOAS_DO_TREINO.entries()) {
    const daCozinha = (CARGOS_DA_ESTACAO as readonly string[]).includes(p.cargo);
    const existe = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = ${p.login}`.execute(db)).rows[0];
    let id = existe?.id;
    if (existe) await sql`UPDATE usuario SET nome = ${p.nome}, senha_hash = ${senha}, senha_provisoria = false, codigo_hash = ${daCozinha ? codigo : null} WHERE id = ${existe.id}`.execute(db);
    else {
      id = (
        await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, codigo_hash) VALUES (${p.nome}, ${p.login}, ${senha}, ${daCozinha ? codigo : null}) RETURNING id`.execute(db)
      ).rows[0]!.id;
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${id}, ${p.cargo}, ${unidadeId})`.execute(db);
    }
    // CPF FICTÍCIO (decisão 0063), só para quem ainda não tem: a tela de Funcionários do treino sem "CPF pendente".
    const temCpf = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM usuario_cpf WHERE usuario_id = ${id!} AND ate IS NULL`.execute(db)).rows[0]!.n > 0;
    if (!temCpf) await db.transaction().execute((trx) => gravarCpf(trx, id!, cpfFicticio(500 + i), id!));
  }
}

/**
 * Treina-se a qualquer hora (hipótese H6 da decisão 0050): a loja do treino vende o dia todo, sem data especial nem
 * pausa, e os turnos cobrem as 24 horas (quem entra está sempre "no turno" e recebe os avisos).
 */
async function lojaSempreAberta(db: Banco, unidadeId: number): Promise<void> {
  await sql`UPDATE horario_unidade SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  await sql`UPDATE horario_unidade_data SET ativo = false WHERE ativo`.execute(db);
  await sql`UPDATE horario_venda SET modo = 'segue', inicio = NULL, fim = NULL WHERE modo <> 'segue'`.execute(db);
  // Os dois turnos da semente viram manhã (00-12) e tarde (12-24). Só UPDATE (no servidor, o papel do aplicativo não
  // apaga nada) e um de cada vez, sem sobrepor no meio do caminho: a tarde vai para o fim, a manhã ocupa 00-12, a tarde 12-24.
  const turnos = (await sql<{ id: number }>`SELECT id FROM turno WHERE unidade_id = ${unidadeId} ORDER BY inicio, id`.execute(db)).rows;
  if (turnos.length !== 2) throw new Error("Semente do treino: esperava os 2 turnos da semente.");
  const [manha, tarde] = [turnos[0]!.id, turnos[1]!.id];
  await sql`UPDATE turno SET nome = 'Treino tarde', inicio = '23:59', fim = '24:00' WHERE id = ${tarde}`.execute(db);
  await sql`UPDATE turno SET nome = 'Treino manhã', inicio = '00:00', fim = '12:00' WHERE id = ${manha}`.execute(db);
  await sql`UPDATE turno SET inicio = '12:00', fim = '24:00' WHERE id = ${tarde}`.execute(db);
}

/** Quem "fez" o que a semente faz: a pessoa fictícia entrando como qualquer um entraria. */
async function atorDoTreino(db: Banco, login: string): Promise<Ator> {
  return (await entrar(db, { login, senha: SENHA_DO_TREINO }, { ip: null, agente: "semente do treino" })).ator;
}

type Ingrediente = { nome: string; base: "g" | "ml" | "un"; area: "cozinha" | "bebidas_salao" | "cafeteria"; emUso: string; guardado: string; valor: number };

/** Ingredientes que faltam na semente para as fichas (inventados). Valor = centavos pagos pelo total da entrada. */
const INGREDIENTES_DO_TREINO: readonly Ingrediente[] = [
  { nome: "Carne de hambúrguer", base: "un", area: "cozinha", emUso: "40", guardado: "80", valor: 48000 },
  { nome: "Filé de frango", base: "g", area: "cozinha", emUso: "6000", guardado: "10000", valor: 41600 },
  { nome: "Batata congelada", base: "g", area: "cozinha", emUso: "8000", guardado: "16000", valor: 26400 },
  { nome: "Bacon", base: "g", area: "cozinha", emUso: "2000", guardado: "3000", valor: 22500 },
  { nome: "Arroz", base: "g", area: "cozinha", emUso: "10000", guardado: "25000", valor: 21000 },
  { nome: "Feijão", base: "g", area: "cozinha", emUso: "5000", guardado: "10000", valor: 13500 },
  { nome: "Alface", base: "g", area: "cozinha", emUso: "1500", guardado: "0", valor: 1800 },
  { nome: "Tomate", base: "g", area: "cozinha", emUso: "3000", guardado: "0", valor: 2700 },
  { nome: "Coxinha congelada", base: "un", area: "cafeteria", emUso: "40", guardado: "100", valor: 28000 },
  { nome: "Pão de queijo congelado", base: "un", area: "cafeteria", emUso: "60", guardado: "200", valor: 26000 },
  { nome: "Água mineral 500 ml", base: "un", area: "bebidas_salao", emUso: "24", guardado: "48", valor: 10800 },
];

/** Estoque dos ingredientes que já vêm da semente (em uso, guardado e o valor pago). */
const ESTOQUE_DA_SEMENTE: Readonly<Record<string, { emUso: string; guardado: string; valor: number }>> = {
  Ovo: { emUso: "60", guardado: "120", valor: 13500 },
  "Leite integral": { emUso: "12000", guardado: "24000", valor: 18000 },
  "Farinha de trigo": { emUso: "5000", guardado: "25000", valor: 12000 },
  // Queijo de propósito abaixo do mínimo: aparece na reposição de quem compra.
  "Queijo mussarela": { emUso: "300", guardado: "0", valor: 1500 },
  "Pão de hambúrguer": { emUso: "48", guardado: "96", valor: 21600 },
  "Café em grãos": { emUso: "2000", guardado: "5000", valor: 42000 },
  "Refrigerante lata": { emUso: "48", guardado: "96", valor: 50400 },
  Açúcar: { emUso: "5000", guardado: "10000", valor: 6000 },
};

/** Ficha de cada produto do cardápio da semente (por unidade vendida). */
const FICHAS: Readonly<Record<string, readonly [string, string][]>> = {
  "Café expresso": [["Café em grãos", "8"], ["Açúcar", "5"]],
  "Pão de queijo": [["Pão de queijo congelado", "1"]],
  "Prato executivo de frango": [["Arroz", "150"], ["Feijão", "100"], ["Filé de frango", "180"], ["Alface", "20"], ["Tomate", "30"]],
  "Porção de batata frita": [["Batata congelada", "400"]],
  "X-Salada": [["Pão de hambúrguer", "1"], ["Carne de hambúrguer", "1"], ["Queijo mussarela", "30"], ["Alface", "15"], ["Tomate", "20"]],
  "X-Bacon": [["Pão de hambúrguer", "1"], ["Carne de hambúrguer", "1"], ["Queijo mussarela", "30"], ["Bacon", "40"]],
  "Coxinha de frango": [["Coxinha congelada", "1"]],
  "Refrigerante lata": [["Refrigerante lata", "1"]],
  "Água mineral 500 ml": [["Água mineral 500 ml", "1"]],
};

async function idDoIngrediente(db: Banco, nome: string): Promise<number | undefined> {
  return (await sql<{ id: number }>`SELECT id FROM ingrediente WHERE lower(btrim(nome)) = lower(${nome})`.execute(db)).rows[0]?.id;
}

/** Ingredientes, entradas no estoque (pelas regras de verdade), fichas e o queijo abaixo do mínimo. */
async function cardapioComFichaEEstoque(db: Banco, gerente: Ator): Promise<number> {
  for (const i of INGREDIENTES_DO_TREINO) {
    if (!(await idDoIngrediente(db, i.nome))) await salvarIngrediente(db, gerente, { nome: i.nome, unidadeBase: i.base, area: i.area });
  }
  const estoque: { nome: string; emUso: string; guardado: string; valor: number }[] = [
    ...Object.entries(ESTOQUE_DA_SEMENTE).map(([nome, e]) => ({ nome, ...e })),
    ...INGREDIENTES_DO_TREINO,
  ];
  const fornecedor = (await sql<{ id: number }>`SELECT id FROM fornecedor ORDER BY id LIMIT 1`.execute(db)).rows[0]?.id;
  const itens: { ingredienteId: number; quantidade: string; local: "em_uso" | "guardado"; valorCentavos: number }[] = [];
  for (const e of estoque) {
    const id = await idDoIngrediente(db, e.nome);
    if (!id) continue;
    const total = Number(e.emUso) + Number(e.guardado);
    // O valor pago se divide pelos dois locais, na proporção da quantidade.
    const valorEmUso = Math.round((e.valor * Number(e.emUso)) / total);
    itens.push({ ingredienteId: id, quantidade: e.emUso, local: "em_uso", valorCentavos: valorEmUso });
    if (e.guardado !== "0") itens.push({ ingredienteId: id, quantidade: e.guardado, local: "guardado", valorCentavos: e.valor - valorEmUso });
  }
  await registrarEntrada(db, gerente, { fornecedorId: fornecedor, notaNumero: "TREINO-1", observacao: "Estoque inicial do treino (fictício)", itens });
  const queijo = await idDoIngrediente(db, "Queijo mussarela");
  if (queijo) await definirLinhas(db, gerente, { ingredienteId: queijo, emergencia: "500", saudavel: "3500" });

  let comFicha = 0;
  for (const [produto, receita] of Object.entries(FICHAS)) {
    const p = (await sql<{ id: number }>`SELECT id FROM produto WHERE nome = ${produto}`.execute(db)).rows[0];
    if (!p) continue;
    const itensDaFicha: { ingredienteId: number; quantidade: string }[] = [];
    for (const [nome, quantidade] of receita) {
      const id = await idDoIngrediente(db, nome);
      if (id) itensDaFicha.push({ ingredienteId: id, quantidade });
    }
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: itensDaFicha } });
    comFicha++;
  }
  return comFicha;
}

/**
 * Os dois caixas dos alunos ("Caixa 1" e "Caixa 2") e um fechamento para o gerente conferir, num terminal só do treino
 * ("Caixa do treino"): caixa3 abriu com R$ 100,00 e fechou contando R$ 80,00 (R$ 20,00 a menos, com o envelope). O
 * terminal fica desativado depois: nenhum aluno abre nele, e o fechamento nunca fica cego pelo caixa seguinte do
 * terminal (decisão 0069). Nenhum caixa fica aberto: cada pessoa abre o seu no roteiro.
 */
async function caixasDoTreino(db: Banco, gerente: Ator): Promise<void> {
  const caixa = await atorDoTreino(db, "caixa3");
  // O "Caixa 1" nasce sozinho na primeira vez que a tela do caixa abre.
  await situacaoDoCaixa(db, caixa);
  const terminal = async (nome: string) => (await sql<{ id: number }>`SELECT id FROM caixa_terminal WHERE nome = ${nome}`.execute(db)).rows[0]?.id ?? (await criarTerminal(db, gerente, { nome })).id;
  await terminal("Caixa 2");
  const doTreino = await terminal(TERMINAL_DO_FECHAMENTO_DO_TREINO);
  const chave = () => `treino-${randomBytes(6).toString("hex")}`;
  await abrirCaixa(db, caixa, { terminalId: doTreino, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: chave() });
  await fecharCaixa(db, caixa, { contado: { "5000": 1, "2000": 1, "1000": 1 }, deixado: {}, envelope: `TR${Date.now().toString(36)}`.slice(-20).toUpperCase(), chave: chave() });
  await ativarTerminal(db, gerente, { terminalId: doTreino, ativo: false });
}

type PedidoDoTreino = { onde: { mesa: string } | { retirada: string }; por: "atendente2" | "atendente3"; itens: [string, number][]; ate: "cozinha" | "pronto" | "entregue" };

/**
 * Pedidos em andamento, pelas regras de verdade (abrir, lançar e enviar: baixa pela ficha e ticket da cozinha).
 * "pronto": a cozinha já marcou pronto (o aviso "Pronto para buscar" sai para quem enviou e, depois de 1 minuto, para
 * todos os atendentes). "entregue": já foi à mesa; a conta fica aberta para o caixa receber.
 */
const PEDIDOS: readonly PedidoDoTreino[] = [
  { onde: { mesa: "m2" }, por: "atendente2", itens: [["X-Salada", 2], ["Refrigerante lata", 2]], ate: "cozinha" },
  { onde: { mesa: "m5" }, por: "atendente3", itens: [["Prato executivo de frango", 1], ["Água mineral 500 ml", 1]], ate: "cozinha" },
  { onde: { mesa: "m6" }, por: "atendente2", itens: [["X-Bacon", 1], ["Coxinha de frango", 2]], ate: "pronto" },
  { onde: { retirada: "Cliente Exemplo" }, por: "atendente3", itens: [["Pão de queijo", 4], ["Café expresso", 2]], ate: "pronto" },
  { onde: { mesa: "m7" }, por: "atendente2", itens: [["Café expresso", 2], ["Pão de queijo", 2]], ate: "entregue" },
  { onde: { mesa: "m8" }, por: "atendente3", itens: [["X-Salada", 1], ["Refrigerante lata", 1]], ate: "entregue" },
  { onde: { mesa: "m10" }, por: "atendente2", itens: [["Prato executivo de frango", 2], ["Água mineral 500 ml", 2]], ate: "entregue" },
  { onde: { mesa: "m11" }, por: "atendente3", itens: [["X-Bacon", 2], ["Refrigerante lata", 2]], ate: "entregue" },
  { onde: { mesa: "m1" }, por: "atendente2", itens: [["Coxinha de frango", 3], ["Café expresso", 1]], ate: "entregue" },
  { onde: { mesa: "m3" }, por: "atendente3", itens: [["Pão de queijo", 2], ["Água mineral 500 ml", 1]], ate: "entregue" },
];

async function pedidosEmAndamento(db: Banco, gerente: Ator): Promise<number> {
  const atendentes = { atendente2: await atorDoTreino(db, "atendente2"), atendente3: await atorDoTreino(db, "atendente3") };
  const cozinheira = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'cozinheira2'`.execute(db)).rows[0]!.id;
  // O "pronto" da cozinha de exemplo fica num tablet desligado logo depois (só o registro de quem fez).
  const tablet = await cadastrarEstacao(db, gerente, { nome: "Tablet de exemplo do treino" });
  let n = 0;
  for (const p of PEDIDOS) {
    const ator = atendentes[p.por];
    const { pedidoId } = await abrirPedido(db, ator, "mesa" in p.onde ? { tipo: "mesa", mesa: p.onde.mesa } : { tipo: "retirada", nome: p.onde.retirada });
    let rodadaId = 0;
    for (const [nome, quantidade] of p.itens) {
      const produto = (await sql<{ id: number }>`SELECT id FROM produto WHERE nome = ${nome}`.execute(db)).rows[0];
      if (!produto) continue;
      // Grupo obrigatório (ex.: Ponto da carne): a primeira opção de cada um.
      const obrigatorios = (
        await sql<{ id: number }>`
          SELECT DISTINCT ON (g.id) a.id FROM produto_grupo_adicional pg JOIN grupo_adicional g ON g.id = pg.grupo_id
          JOIN adicional a ON a.grupo_id = g.id WHERE pg.produto_id = ${produto.id} AND g.minimo > 0 ORDER BY g.id, a.ordem, a.id`.execute(db)
      ).rows;
      const escolha = obrigatorios.length ? { adicionais: obrigatorios.map((a) => ({ id: a.id, quantidade: 1 })) } : undefined;
      rodadaId = (await lancarItem(db, ator, { pedidoId, produtoId: produto.id, quantidade, ...(escolha ? { escolha } : {}) })).rodadaId;
    }
    if (!rodadaId) continue;
    await enviarRodada(db, ator, { pedidoId, rodadaId });
    n++;
    if (p.ate === "cozinha") continue;
    await sql`
      INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id)
      SELECT i.id, 'pronto', ${cozinheira}, ${tablet.id} FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      WHERE t.rodada_id = ${rodadaId}`.execute(db);
    await abrirRetiradas(db, { pedidoIds: [pedidoId] });
    if (p.ate !== "entregue") continue;
    // Quem enviou toca Peguei e Entregue, como no aparelho.
    for (const r of (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)).rows) {
      await pegarRetirada(db, ator, { retiradaId: r.id });
      await entregarRetirada(db, ator, { retiradaId: r.id });
    }
  }
  await revogarEstacao(db, gerente, tablet.id);
  return n;
}

/** Os clientes fictícios dos pedidos de entrega do treino (o roteiro do motoboy usa os nomes). */
export const CLIENTES_DE_ENTREGA_DO_TREINO = ["Joana Treino", "Pedro Treino"] as const;

/**
 * Dois pedidos de entrega da loja online (E29 parte 4, decisão 0073; "Treino deve simular tudo"), pelo caminho de verdade:
 * revisar, "Pagar" pelo Pix de SIMULAÇÃO (o único do treino) e a confirmação simulada. Só bebida da geladeira (não passa
 * pela cozinha): os dois já ficam "Para sair" na tela Motoboys do caixa. Endereço e telefone inventados.
 */
async function pedidosDeEntregaDoTreino(db: Banco): Promise<number> {
  const produto = (await sql<{ id: number }>`SELECT id FROM produto WHERE nome = 'Refrigerante lata'`.execute(db)).rows[0];
  const bairros = (
    await sql<{ id: number }>`
      SELECT b.id FROM loja_online_bairro b
      JOIN LATERAL (SELECT ativo FROM loja_online_bairro_versao v WHERE v.bairro_id = b.id ORDER BY v.id DESC LIMIT 1) v ON v.ativo
      ORDER BY b.id LIMIT 2`.execute(db)
  ).rows;
  if (!produto || !bairros.length) return 0;
  const env = { ERP_AMBIENTE: "treino" } as const;
  const pix = new ProvedorPixSimulado(db, { segredo: randomBytes(24).toString("hex"), env });
  let n = 0;
  for (const [i, nome] of CLIENTES_DE_ENTREGA_DO_TREINO.entries()) {
    const corpo = {
      chave: `treino-entrega-${randomBytes(8).toString("hex")}`,
      receber: "entrega" as const,
      bairroId: bairros[i % bairros.length]!.id,
      endereco: { rua: `Rua do Treino ${i + 1}`, numero: String(100 + i), complemento: "Casa", referencia: "Portão de exemplo", cep: "36000000" },
      itens: [{ produtoId: produto.id, quantidade: 2 }],
      cliente: { nome, telefone: `3299999010${i}` },
    };
    const rev = await revisarPedidoOnline(db, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
    if (rev.impedimentos.length) continue;
    const r = await pagarPedidoOnline(db, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null, env }, pix);
    // A confirmação é a do worker (a consulta ao banco simulado; a loja só pede, Portão 3, M2): aqui, feita na hora.
    await simularPagamentoOnline(db, r.acompanhar, pix, null, env, null, { conferencia: (id) => conferirPagamentoPedido(db, id, { pix }) });
    n++;
  }
  return n;
}
