// SÓ PARA O ENSAIO DE RESTAURAÇÃO (E22, decisão 0049): movimento FICTÍCIO pelo caminho de verdade do sistema, como o
// aplicativo faz (papel erp_app, sem DDL, sem apagar): pedido aberto, itens lançados, rodada enviada à produção (baixa
// de estoque pela ficha técnica e evento na outbox, na mesma transação, RC-01) e uma foto de produto (arquivo que fica
// no banco, decisão 0022). Recusa banco que tenha gente de fora da semente (nunca roda na homologação nem na produção).
// Uso (dentro da imagem do sistema): tsx infra/backup/ensaio/movimento.ts preparar
//                                     tsx infra/backup/ensaio/movimento.ts pedidos <quantos> <intervalo_ms>
// Cada pedido confirmado sai numa linha "pedido <id> <horário do banco>": o ensaio usa para medir o que se perdeu.
import { createRequire } from "node:module";
import { criarBanco, sql, type Banco } from "../../../packages/banco/src/index";
import {
  abrirPedido,
  enviarRodada,
  lancarItem,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarFotoDoProduto,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "../../../packages/dominio/src/index";
import { exigirBancoDeExemplo } from "../../../packages/dominio/src/semente-movimento";

const PREFIXO = "Ensaio E22";
const db: Banco = criarBanco(undefined, 2);

async function ator(cargo: string): Promise<Ator> {
  const u = (
    await sql<{ id: number; nome: string; login: string; unidade_id: number }>`
      SELECT u.id, u.nome, u.login, p.unidade_id FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id AND p.removido_em IS NULL
      WHERE p.perfil_codigo = ${cargo} ORDER BY u.id LIMIT 1`.execute(db)
  ).rows[0];
  if (!u) throw new Error(`semente sem usuário do cargo ${cargo}`);
  return {
    usuarioId: u.id,
    nome: u.nome,
    login: u.login,
    cargos: [cargo],
    cargoAtivo: cargo,
    unidadeId: u.unidade_id,
    sessaoId: null,
    estacaoId: null,
    segundoFator: "nao_exige",
    segundoFatorConfigurado: false,
    codigoConfirmado: false,
    ip: null,
  };
}

async function preparar() {
  // Loja aberta o dia todo (o ensaio roda a qualquer hora), como os testes fazem.
  await sql`UPDATE horario_unidade SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  await sql`UPDATE horario_unidade_data SET ativo = false WHERE ativo`.execute(db);
  const ja = await sql`SELECT 1 FROM produto WHERE nome LIKE ${PREFIXO + "%"} LIMIT 1`.execute(db);
  if (ja.rows.length) return console.log("movimento: já preparado");
  const gerente = await ator("gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `${PREFIXO} lanches` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `${PREFIXO} chapa`, area: "cozinha" })).id;
  const ing = async (nome: string) => (await salvarIngrediente(db, gerente, { nome: `${PREFIXO} ${nome}`, unidadeBase: "g", area: "cozinha" })).id;
  const carne = await ing("carne");
  const pao = await ing("pão");
  const queijo = await ing("queijo");
  // Estoque de sobra: o ensaio nunca para por falta. Metade em uso, metade guardado (a baixa usa os dois).
  for (const i of [carne, pao, queijo]) {
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: i, quantidade: "500000", local: "em_uso", valorCentavos: 250000 }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: i, quantidade: "500000", local: "guardado", valorCentavos: 250000 }] });
  }
  const produtos: [string, number, { ingredienteId: number; quantidade: string }[]][] = [
    ["X-burguer", 2890, [{ ingredienteId: carne, quantidade: "150" }, { ingredienteId: pao, quantidade: "80" }, { ingredienteId: queijo, quantidade: "30" }]],
    ["Misto quente", 1450, [{ ingredienteId: pao, quantidade: "60" }, { ingredienteId: queijo, quantidade: "40" }]],
    ["Porção de carne", 4790, [{ ingredienteId: carne, quantidade: "400" }]],
  ];
  let primeiro = 0;
  for (const [nome, preco, itens] of produtos) {
    const p = await salvarProduto(db, gerente, { nome: `${PREFIXO} ${nome}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens } });
    primeiro ||= p.id;
  }
  // Uma foto (arquivo enviado pelo usuário): fica no banco (bytea) e tem de voltar igual, byte a byte.
  const sharp = createRequire(new URL("../../../packages/dominio/package.json", import.meta.url))("sharp");
  const ruido = Buffer.alloc(640 * 480 * 3);
  for (let i = 0; i < ruido.length; i++) ruido[i] = (i * 2654435761) % 251;
  const jpeg: Buffer = await sharp(ruido, { raw: { width: 640, height: 480, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
  await salvarFotoDoProduto(db, gerente, { produtoId: primeiro, arquivo: jpeg.toString("base64") });
  console.log("movimento: preparado (3 produtos com ficha, estoque e uma foto)");
}

async function pedidos(quantos: number, intervaloMs: number) {
  const atendente = await ator("atendente");
  const produtos = (await sql<{ id: number }>`SELECT id FROM produto WHERE nome LIKE ${PREFIXO + "%"} ORDER BY id`.execute(db)).rows.map((r) => r.id);
  if (!produtos.length) throw new Error("rode 'preparar' antes");
  for (let n = 0; n < quantos; n++) {
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    let rodadaId = 0;
    for (let k = 0; k <= n % 2; k++) {
      rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId: produtos[(n + k) % produtos.length]!, quantidade: 1 + (n % 3) })).rodadaId;
    }
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const em = (await sql<{ em: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS em`.execute(db)).rows[0]!.em;
    console.log(`pedido ${pedidoId} ${em}`);
    if (intervaloMs > 0) await new Promise((ok) => setTimeout(ok, intervaloMs));
  }
}

try {
  await exigirBancoDeExemplo(db, "Movimento de exemplo");
  const [acao, a, b] = process.argv.slice(2);
  if (acao === "preparar") await preparar();
  else if (acao === "pedidos") await pedidos(Number(a ?? 10), Number(b ?? 0));
  else throw new Error("uso: movimento.ts preparar | pedidos <quantos> <intervalo_ms>");
} finally {
  await db.destroy();
}
