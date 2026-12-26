/**
 * As recusas de dado inválido do estoque (reposição, contagem, recebimento entre áreas) e dos potes de sorvete, por extenso:
 * o que cada função responde a um número, uma área, um local, uma chave, um texto ou uma data errados. As regras são as
 * mesmas em todos (src/estoque-esquemas.ts), mas há diferenças de propósito, que ficam:
 *   - os potes repetem a mensagem quando dois campos têm o mesmo erro; a contagem e o recebimento dizem uma vez;
 *   - na contagem, motivo e observação em branco são recusados; nos potes, em branco vale como "sem observação".
 * Nenhum lançamento chega a ser gravado aqui.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Banco } from "@erp/banco";
import {
  abrirContagem,
  cancelarContagem,
  confirmarRecebimento,
  contagemRapidaDoDia,
  contarPotes,
  definirLinhas,
  fecharContagem,
  historicoDeConsumo,
  linhasDoItem,
  listarContagens,
  movimentosDoSabor,
  perderPotes,
  poteAcabou,
  receberPotes,
  recebimentosPendentes,
  recusarRecebimento,
  registrarContagem,
  salvarSabor,
  sugerirLinhas,
  trocarPote,
  type Ator,
} from "../src/index";
import { ErroDeRegra } from "../src/erros";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
});
afterAll(async () => {
  await db?.destroy();
});

type Funcao = (db: Banco, ator: Ator | null, dados: unknown) => Promise<unknown>;
/** [função, dado enviado, mensagem da recusa] */
const CASOS: [Funcao, unknown, string][] = [
  [definirLinhas, { ingredienteId: 0 }, "Ingrediente não encontrado."],
  [definirLinhas, { ingredienteId: 1.5 }, "Ingrediente não encontrado."],
  [definirLinhas, { ingredienteId: 2_147_483_648 }, "Ingrediente não encontrado."],
  [definirLinhas, { preparoId: "7" }, "Preparo não encontrado."],
  [definirLinhas, {}, "Escolha um ingrediente ou um preparo."],
  [definirLinhas, { ingredienteId: 1, preparoId: 1 }, "Escolha um ingrediente ou um preparo."],
  [definirLinhas, null, "Linhas em formato inválido."],
  [definirLinhas, { ingredienteId: 0, preparoId: 0 }, "Ingrediente não encontrado. Preparo não encontrado. Escolha um ingrediente ou um preparo."],
  [definirLinhas, { ingredienteId: 1, area: "quintal" }, "Área de estoque inválida."],
  [definirLinhas, { ingredienteId: 1, saudavel: "x", emergencia: "-1" }, "Linha saudável: um número de zero para cima, com até 4 casas depois da vírgula. Linha de emergência: um número de zero para cima, com até 4 casas depois da vírgula."],
  [definirLinhas, { ingredienteId: 0, saudavel: "x", unidade: "", observacao: "a\u0007b" }, "Ingrediente não encontrado. Linha saudável: um número de zero para cima, com até 4 casas depois da vírgula. Unidade em formato inválido. Observação com caractere inválido."],
  [definirLinhas, { ingredienteId: 1, observacao: "x".repeat(501) }, "Observação com no máximo 500 letras."],
  [definirLinhas, { ingredienteId: -1.5 }, "Ingrediente não encontrado."],
  [linhasDoItem, { ingredienteId: 0 }, "Ingrediente não encontrado."],
  [linhasDoItem, { ingredienteId: 1.5 }, "Ingrediente não encontrado."],
  [linhasDoItem, { ingredienteId: 2_147_483_648 }, "Ingrediente não encontrado."],
  [linhasDoItem, { preparoId: "7" }, "Preparo não encontrado."],
  [linhasDoItem, {}, "Escolha um ingrediente ou um preparo."],
  [linhasDoItem, { ingredienteId: 1, preparoId: 1 }, "Escolha um ingrediente ou um preparo."],
  [linhasDoItem, null, "Item em formato inválido."],
  [sugerirLinhas, { ingredienteId: 0 }, "Ingrediente não encontrado."],
  [sugerirLinhas, { ingredienteId: 1.5 }, "Ingrediente não encontrado."],
  [sugerirLinhas, { ingredienteId: 2_147_483_648 }, "Ingrediente não encontrado."],
  [sugerirLinhas, { preparoId: "7" }, "Preparo não encontrado."],
  [sugerirLinhas, {}, "Escolha um ingrediente ou um preparo."],
  [sugerirLinhas, { ingredienteId: 1, preparoId: 1 }, "Escolha um ingrediente ou um preparo."],
  [sugerirLinhas, null, "Pedido de sugestão em formato inválido."],
  [sugerirLinhas, { ingredienteId: 1, area: "quintal", dias: 0, ate: "26/12/2026", prazoDias: -1, folgaDias: 91 }, "Área de estoque inválida. Dias: de 1 a 365. Data em formato inválido (use AAAA-MM-DD). Prazo: de 0 a 90 dias. Folga: de 0 a 90 dias."],
  [abrirContagem, null, "Contagem em formato inválido."],
  [abrirContagem, {}, "Tipo de contagem: de itens ou inventário. Área de estoque inválida."],
  [abrirContagem, { tipo: "item", area: "cozinha" }, "Escolha os itens para contar."],
  [abrirContagem, { tipo: "item", area: "quintal", itens: [{ ingredienteId: 0 }, { ingredienteId: 0 }] }, "Área de estoque inválida. Ingrediente não encontrado."],
  [abrirContagem, { tipo: "item", area: "cozinha", itens: [{ ingredienteId: -1, local: "geladeira" }, { preparoId: 1.5, local: "geladeira" }] }, "Ingrediente não encontrado. Local inválido: em uso ou guardado. Preparo não encontrado."],
  [abrirContagem, { tipo: "item", area: "cozinha", itens: [{}, {}] }, "Escolha um ingrediente ou um preparo."],
  [abrirContagem, { tipo: "inventario", area: "cozinha", motivo: "   " }, "Motivo: escreva algo."],
  [abrirContagem, { tipo: "inventario", area: "cozinha", motivo: "a\u0007b" }, "Motivo com caractere inválido."],
  [abrirContagem, { tipo: "inventario", area: "cozinha", motivo: "x".repeat(201) }, "Motivo com no máximo 200 letras."],
  [abrirContagem, { tipo: "inventario", area: "cozinha", motivo: 3 }, "Motivo em formato inválido."],
  [contagemRapidaDoDia, { area: "quintal", quantos: 0 }, "Área de estoque inválida. Pelo menos 1 item."],
  [registrarContagem, {}, "Contagem não encontrada. Item da contagem não encontrado. Quantidade em formato inválido."],
  [registrarContagem, { contagemId: 0, contagemItemId: 2_147_483_648, quantidade: "x" }, "Contagem não encontrada. Item da contagem não encontrado. Quantidade: zero ou mais, com até 4 casas depois da vírgula."],
  [fecharContagem, { contagemId: 1.5 }, "Contagem não encontrada."],
  [fecharContagem, { contagemId: 1, observacao: "" }, "Observação: escreva algo."],
  [fecharContagem, { contagemId: 1, observacao: "a\nb" }, "Observação com caractere inválido."],
  [cancelarContagem, { contagemId: 1 }, "Escreva por que está cancelando."],
  [cancelarContagem, { contagemId: "1", observacao: " " }, "Contagem não encontrada. Observação: escreva algo."],
  [listarContagens, { area: "quintal" }, "Área de estoque inválida."],
  [confirmarRecebimento, null, "Confirmação em formato inválido."],
  [confirmarRecebimento, {}, "Recebimento não encontrado. Escolha onde fica: em uso ou guardado."],
  [confirmarRecebimento, { chave: "curta", recebimentoId: 0, local: "chao" }, "Chave do lançamento em formato inválido. Recebimento não encontrado. Escolha onde fica: em uso ou guardado."],
  [confirmarRecebimento, { chave: "12345\u00078", recebimentoId: 1, local: "em_uso" }, "Chave do lançamento em formato inválido."],
  [confirmarRecebimento, { chave: "x".repeat(201), recebimentoId: 1.5, local: "em_uso" }, "Chave do lançamento em formato inválido. Recebimento não encontrado."],
  [confirmarRecebimento, { chave: 12345678, recebimentoId: 2_147_483_648, local: "em_uso" }, "Chave do lançamento em formato inválido. Recebimento não encontrado."],
  [recusarRecebimento, { chave: "curta", recebimentoId: -1.5, observacao: "a" }, "Chave do lançamento em formato inválido. Recebimento não encontrado. Escreva por que está recusando."],
  [recusarRecebimento, { recebimentoId: 1, observacao: "a\u0007b" }, "Motivo com caractere inválido."],
  [recebimentosPendentes, { area: "quintal" }, "Área de estoque inválida."],
  [salvarSabor, { id: 0, nome: "" }, "Sabor não encontrado. Escreva o nome do sabor."],
  [salvarSabor, { id: 1.5 }, "Sabor não encontrado."],
  [receberPotes, null, "Recebimento em formato inválido."],
  [receberPotes, {}, "Chave do lançamento em formato inválido. Escolha pelo menos um sabor."],
  [receberPotes, { chave: "curta", itens: [{ saborId: 0, quantidade: 1, validade: "x" }, { saborId: 0, quantidade: 1, validade: "x" }] }, "Chave do lançamento em formato inválido. Sabor não encontrado. Data em formato inválido (use AAAA-MM-DD). Sabor não encontrado. Data em formato inválido (use AAAA-MM-DD)."],
  [receberPotes, { chave: "chave-de-teste", recebidoEm: "2026-02-30", itens: [{ saborId: -1.5, quantidade: 1, validade: "2027-01-01", lote: "x".repeat(41) }] }, "Data em formato inválido (use AAAA-MM-DD). Sabor não encontrado. Lote com no máximo 40 letras."],
  [receberPotes, { chave: "chave-de-teste", itens: [{ saborId: 1, quantidade: 1, validade: "2027-01-01", lote: "a\nb" }, { saborId: 1, quantidade: 1, validade: "2027-01-01", lote: 7 }] }, "Lote com caractere inválido. Lote em formato inválido."],
  [trocarPote, { chave: "12345\u00078", saborId: 0 }, "Chave do lançamento em formato inválido. Chave do lançamento em formato inválido. Sabor não encontrado. Pote não encontrado."],
  [poteAcabou, { chave: "x".repeat(201), saborId: 2_147_483_648, poteEmUsoId: "0", sobraQuartos: 4 }, "Chave do lançamento em formato inválido. Sabor não encontrado. Pote não encontrado. Sobra inválida."],
  [perderPotes, { chave: "chave-de-teste", saborId: 1, lugar: "guardado", quantidade: 1, motivo: "outro", observacao: "  " }, "Escreva o motivo na observação."],
  [perderPotes, { chave: "chave-de-teste", saborId: 1, lugar: "guardado", quantidade: 1, motivo: "outro", observacao: "a\u0007b" }, "Observação com caractere inválido."],
  [perderPotes, { chave: "chave-de-teste", saborId: 1, lugar: "guardado", quantidade: 1, motivo: "outro", observacao: "x".repeat(501) }, "Observação com no máximo 500 letras."],
  [contarPotes, { chave: "chave-de-teste", itens: [{ saborId: 1, versao: "1", contado: 1, justificativa: "a\u0007b", validadeDaSobra: "x" }] }, "Justificativa com caractere inválido. Data em formato inválido (use AAAA-MM-DD)."],
  [historicoDeConsumo, { ate: "26/12/2026" }, "Data em formato inválido (use AAAA-MM-DD)."],
  [movimentosDoSabor, { saborId: 0 }, "Sabor não encontrado."],
];

describe("dado inválido no estoque e nos potes: recusado com a mensagem de sempre, sem gravar nada", () => {
  it.each(CASOS.map(([f, dados, mensagem], i) => ({ n: i + 1, f, nome: f.name, dados, mensagem })))("$n) $nome: $mensagem", async ({ f, dados, mensagem }) => {
    const erro = await f(db, socio, dados).then(() => null, (e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroDeRegra);
    expect(erro).toMatchObject({ codigo: "dados_invalidos", message: mensagem });
  });
});
