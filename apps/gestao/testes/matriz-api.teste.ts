/**
 * Critério de aceite do RC-12: para cada cargo, a mesma lista de ações chamada direto no
 * servidor. O que não é do cargo volta 403 e fica registrado na auditoria.
 * Toda rota de app/api precisa estar em ROTAS (o último teste confere), então rota nova
 * sem entrada aqui quebra o CI.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP } from "otpauth";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { CARGOS, CODIGO_DE_TESTE, pode, semear, SENHA_DE_TESTE, type Acao } from "@erp/dominio";
import * as r from "../src/servidor/rotas";
import { bancoDoPapel } from "../../../packages/dominio/testes/apoio";

const BASE = "http://gestao.teste";
const INEXISTENTE = "999999";
let db: Banco;
/** A conexão das rotas: o papel erp_app (veja o beforeAll). */
let app: Banco;

type Chamada = (cookie: string) => Promise<Response>;
interface Rota {
  metodo: "GET" | "POST" | "DELETE";
  caminho: string;
  /** Ação exigida; "publica", "sessao" (qualquer pessoa logada) ou "estacao" (cookie do tablet). */
  acao: Acao | "publica" | "sessao" | "estacao";
  /**
   * Outras ações que também abrem a rota (basta uma). Estoque: quem cuida de qualquer área (cozinha OU
   * salão) passa; quem não cuida de nenhuma é recusado por `acao` (estoque.cozinha), como o domínio.
   */
  ou?: readonly Acao[];
  /** Ações exigidas ALÉM das acima (todas). Ex.: valor do estoque = custos.ver E cuidar de uma área. */
  tambem?: readonly Acao[];
  chamar?: Chamada;
}

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

const AREA = { acao: "estoque.cozinha", ou: ["estoque.salao"] } as const;
/** Custos do estoque (decisão 0064): quem cuida de alguma área ou, só para ler, quem tem custos.ver_estoque (o financeiro). */
const CUSTOS = { acao: "estoque.cozinha", ou: ["estoque.salao", "custos.ver_estoque"] } as const;

// Cada chamada é feita de modo a não mudar nada quando permitida (corpo vazio ou alvo
// inexistente): a permissão é conferida antes de qualquer outra coisa.
const ROTAS: Rota[] = [
  { metodo: "GET", caminho: "/api/saude", acao: "publica" },
  { metodo: "POST", caminho: "/api/sessao", acao: "publica" },
  { metodo: "DELETE", caminho: "/api/sessao", acao: "sessao" },
  { metodo: "POST", caminho: "/api/sessao/segundo-fator", acao: "sessao" },
  { metodo: "POST", caminho: "/api/segundo-fator", acao: "sessao" },
  { metodo: "GET", caminho: "/api/eu", acao: "sessao" },
  { metodo: "POST", caminho: "/api/eu/cargo", acao: "sessao" },
  { metodo: "POST", caminho: "/api/eu/codigo", acao: "sessao" },
  { metodo: "POST", caminho: "/api/eu/preferencias", acao: "sessao" },
  // "Ligar minha conta da loja online" (decisão 0061): todos os cargos, menos o contador externo (decisão 0062, H7); corpo
  // inválido não grava (a permissão vem antes).
  { metodo: "GET", caminho: "/api/eu/loja-online", acao: "loja_online.ligar_minha_conta", chamar: (c) => r.verMeuCodigoDaLoja(req("/api/eu/loja-online", "GET", c)) },
  { metodo: "POST", caminho: "/api/eu/loja-online/codigo", acao: "loja_online.ligar_minha_conta", chamar: (c) => r.gerarCodigoDaLoja(req("/api/eu/loja-online/codigo", "POST", c, { invalido: 1 })) },
  // Menu da pessoa (decisão 0042): qualquer cargo, só as próprias preferências (testes em menu-api.teste.ts).
  { metodo: "GET", caminho: "/api/eu/menu", acao: "sessao" },
  { metodo: "POST", caminho: "/api/eu/menu", acao: "sessao" },
  // Ambiente de treino (E24, decisão 0050): o roteiro de quem entrou; fora do servidor de treino responde 404.
  { metodo: "GET", caminho: "/api/treino", acao: "sessao" },
  { metodo: "POST", caminho: "/api/treino", acao: "sessao" },
  { metodo: "GET", caminho: "/api/avisos", acao: "sessao" },
  { metodo: "POST", caminho: "/api/avisos/vistos", acao: "sessao" },
  { metodo: "POST", caminho: "/api/avisos/[id]/resolver", acao: "sessao" },
  // Central de alertas e busca geral (decisão 0042, parte 3): qualquer cargo; cada alerta e cada grupo de
  // resultado com a permissão dele, no domínio (testes em central-de-alertas.teste.ts e busca-geral.teste.ts).
  { metodo: "GET", caminho: "/api/avisos/central", acao: "sessao" },
  { metodo: "POST", caminho: "/api/avisos/[id]/desfazer", acao: "sessao" },
  // "Dar ciência" num alerta de dinheiro sem ação no sistema: caixa.conferir (decisão do coordenador, 07/12/2026).
  { metodo: "POST", caminho: "/api/avisos/[id]/ciencia", acao: "caixa.conferir", chamar: (c) => r.darCienciaNoAviso(req(`/api/avisos/${INEXISTENTE}/ciencia`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "GET", caminho: "/api/busca", acao: "sessao" },
  { metodo: "GET", caminho: "/api/eu/turno", acao: "sessao" },
  { metodo: "POST", caminho: "/api/eu/turno", acao: "sessao" },
  { metodo: "POST", caminho: "/api/mesas/numeros", acao: "mesas.numerar", chamar: (c) => r.gravarNumerosDasMesas(req("/api/mesas/numeros", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/turnos", acao: "horarios.gerenciar", chamar: (c) => r.verTurnosDaUnidade(req("/api/turnos", "GET", c)) },
  { metodo: "POST", caminho: "/api/turnos", acao: "horarios.gerenciar", chamar: (c) => r.mudarMargem(req("/api/turnos", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/comunicados", acao: "comunicados.enviar", chamar: (c) => r.verComunicados(req("/api/comunicados", "GET", c)) },
  { metodo: "POST", caminho: "/api/comunicados", acao: "comunicados.enviar", chamar: (c) => r.novoComunicado(req("/api/comunicados", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/fornecedores", acao: "cadastros.ver", chamar: (c) => r.verFornecedores(req("/api/cadastros/fornecedores", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/fornecedores", acao: "cadastros.gerenciar", chamar: (c) => r.gravarFornecedor(req("/api/cadastros/fornecedores", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/produtos", acao: "cadastros.ver", chamar: (c) => r.verProdutos(req("/api/cadastros/produtos", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/produtos", acao: "cadastros.gerenciar", chamar: (c) => r.gravarProduto(req("/api/cadastros/produtos", "POST", c, {})) },
  // Lista padrão de Produtos (decisão 0042, parte 4): custo e margem só com custos.ver, no domínio (lista-de-produtos.teste.ts).
  { metodo: "GET", caminho: "/api/cadastros/produtos/lista", acao: "cadastros.ver", chamar: (c) => r.verListaDeProdutos(req("/api/cadastros/produtos/lista", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/produtos/em-massa", acao: "cadastros.gerenciar", chamar: (c) => r.produtosEmMassa(req("/api/cadastros/produtos/em-massa", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/cadastros/produtos/em-massa/desfazer", acao: "cadastros.gerenciar", chamar: (c) => r.desfazerProdutosEmMassa(req("/api/cadastros/produtos/em-massa/desfazer", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/cadastros/produtos/foto", acao: "cadastros.gerenciar", chamar: (c) => r.enviarFotoDoProduto(req("/api/cadastros/produtos/foto", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/cadastros/produtos/foto/tirar", acao: "cadastros.gerenciar", chamar: (c) => r.tirarFotoDoProduto(req("/api/cadastros/produtos/foto/tirar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/produtos/foto/[id]", acao: "cadastros.ver", ou: ["pedidos.lancar"], chamar: (c) => r.verFotoDoProduto(req(`/api/cadastros/produtos/foto/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "GET", caminho: "/api/cardapio", acao: "pedidos.lancar", chamar: (c) => r.verCardapio(req("/api/cardapio", "GET", c)) },
  { metodo: "GET", caminho: "/api/pedidos", acao: "pedidos.ver_proprios", ou: ["pedidos.ver_todos"], chamar: (c) => r.verPedidosAbertos(req("/api/pedidos", "GET", c)) },
  { metodo: "POST", caminho: "/api/pedidos", acao: "pedidos.lancar", chamar: (c) => r.abrirUmPedido(req("/api/pedidos", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/pedidos/comanda", acao: "pedidos.lancar", ou: ["pedidos.ver_todos"], chamar: (c) => r.verComanda(req(`/api/pedidos/comanda?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "GET", caminho: "/api/pedidos/senha", acao: "pedidos.lancar", ou: ["pedidos.ver_todos"], chamar: (c) => r.verSenhaParaImprimir(req(`/api/pedidos/senha?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "GET", caminho: "/api/pedidos/mesa", acao: "pedidos.lancar", ou: ["pedidos.ver_todos"], chamar: (c) => r.verPedidoDaMesa(req("/api/pedidos/mesa?codigo=m1", "GET", c)) },
  { metodo: "GET", caminho: "/api/pedidos/mesas", acao: "pedidos.lancar", ou: ["pedidos.ver_todos"], chamar: (c) => r.verMesasOcupadas(req("/api/pedidos/mesas", "GET", c)) },
  // E15: como receber, aviso ao atendente, Peguei e Entregue.
  { metodo: "POST", caminho: "/api/pedidos/receber", acao: "pedidos.lancar", chamar: (c) => r.comoReceber(req("/api/pedidos/receber", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/entregue", acao: "pedidos.marcar_entregue", chamar: (c) => r.rodadaEntregue(req("/api/pedidos/entregue", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/retiradas", acao: "pedidos.lancar", chamar: (c) => r.verRetiradas(req("/api/retiradas", "GET", c)) },
  { metodo: "POST", caminho: "/api/retiradas/peguei", acao: "pedidos.marcar_entregue", chamar: (c) => r.pegueiRetirada(req("/api/retiradas/peguei", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/retiradas/entregue", acao: "pedidos.marcar_entregue", chamar: (c) => r.entregueRetirada(req("/api/retiradas/entregue", "POST", c, {})) },
  // Entregas (E29 parte 1, decisão 0073): a expedição no caixa (organizar motoboys) e o aplicativo do motoboy (as próprias
  // entregas). Corpo vazio: a permissão vem antes, nada é gravado.
  { metodo: "GET", caminho: "/api/caixa/expedicao", acao: "motoboys.organizar", chamar: (c) => r.verAExpedicao(req("/api/caixa/expedicao", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/expedicao/saida", acao: "motoboys.organizar", chamar: (c) => r.montarSaidaDaExpedicao(req("/api/caixa/expedicao/saida", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/expedicao/tirar", acao: "motoboys.organizar", chamar: (c) => r.tirarDaSaida(req("/api/caixa/expedicao/tirar", "POST", c, {})) },
  // O código da entrega (E29 parte 2): liberar é ação própria (o caixa, a gerência e o programador; nunca o motoboy).
  { metodo: "POST", caminho: "/api/caixa/expedicao/codigo", acao: "entregas.liberar_codigo", chamar: (c) => r.liberarCodigoDaEntrega(req("/api/caixa/expedicao/codigo", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/entregas", acao: "entregas.proprias", chamar: (c) => r.verMinhasEntregas(req("/api/entregas", "GET", c)) },
  { metodo: "POST", caminho: "/api/entregas/aceitar", acao: "entregas.proprias", chamar: (c) => r.aceitarMinhaSaida(req("/api/entregas/aceitar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/entregas/sair", acao: "entregas.proprias", chamar: (c) => r.sairComMinhaSaida(req("/api/entregas/sair", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/entregas/passo", acao: "entregas.proprias", chamar: (c) => r.passoDaEntrega(req("/api/entregas/passo", "POST", c, {})) },
  // E29 parte 4: o problema na entrega, o meu dia e o aviso no celular do motoboy; a retirada do iFood no caixa.
  { metodo: "POST", caminho: "/api/entregas/problema", acao: "entregas.proprias", chamar: (c) => r.problemaDaEntrega(req("/api/entregas/problema", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/entregas/meu-dia", acao: "entregas.proprias", chamar: (c) => r.verMeuDia(req("/api/entregas/meu-dia", "GET", c)) },
  { metodo: "GET", caminho: "/api/entregas/avisos", acao: "entregas.proprias", chamar: (c) => r.verAvisosNoCelular(req("/api/entregas/avisos", "GET", c)) },
  { metodo: "POST", caminho: "/api/entregas/avisos", acao: "entregas.proprias", chamar: (c) => r.ligarAvisosNoCelularDaEquipe(req("/api/entregas/avisos", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/entregas/avisos/conferir", acao: "entregas.proprias", chamar: (c) => r.conferirAvisosNoCelular(req("/api/entregas/avisos/conferir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/entregas/avisos/parar", acao: "entregas.proprias", chamar: (c) => r.pararAvisosNoCelularDaEquipe(req("/api/entregas/avisos/parar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/ifood", acao: "motoboys.organizar", chamar: (c) => r.verRetiradasDoIfood(req("/api/caixa/ifood", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/ifood", acao: "motoboys.organizar", chamar: (c) => r.registrarRetiradaIfood(req("/api/caixa/ifood", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/ifood/anular", acao: "motoboys.organizar", chamar: (c) => r.anularRetiradaIfood(req("/api/caixa/ifood/anular", "POST", c, {})) },
  // Prestação de contas do motoboy (E29 parte 3, decisão 0073): no caixa, com "Organizar motoboys"; a regra de quanto ele recebe,
  // só os sócios e o programador; o que a casa deve aos motoboys e a diferença em dinheiro, só com o financeiro. Corpo vazio: a
  // permissão vem antes.
  { metodo: "GET", caminho: "/api/caixa/prestacao", acao: "motoboys.organizar", chamar: (c) => r.verAPrestacao(req("/api/caixa/prestacao", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/prestacao/previa", acao: "motoboys.organizar", chamar: (c) => r.previaDaPrestacaoDeContas(req("/api/caixa/prestacao/previa", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/prestacao/fechar", acao: "motoboys.organizar", chamar: (c) => r.fecharAPrestacao(req("/api/caixa/prestacao/fechar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/prestacao/dinheiro", acao: "motoboys.organizar", chamar: (c) => r.verDinheiroDosClientes(req("/api/caixa/prestacao/dinheiro", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/prestacao/receber", acao: "pagamento.marcar_pago", chamar: (c) => r.receberDoMotoboyEMarcarPago(req("/api/caixa/prestacao/receber", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/prestacao/falta", acao: "motoboys.organizar", chamar: (c) => r.registrarFaltaNoRecebimento(req("/api/caixa/prestacao/falta", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/motoboys/regra", acao: "motoboys.regra_pagamento", chamar: (c) => r.verARegraDoMotoboy(req("/api/motoboys/regra", "GET", c)) },
  { metodo: "POST", caminho: "/api/motoboys/regra", acao: "motoboys.regra_pagamento", chamar: (c) => r.salvarARegraDoMotoboy(req("/api/motoboys/regra", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/motoboys", acao: "financeiro.ver", chamar: (c) => r.verAPagarAosMotoboys(req("/api/financeiro/motoboys", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/motoboys/ajuste", acao: "financeiro.gerenciar", chamar: (c) => r.ajustarPrestacaoDoMotoboy(req("/api/financeiro/motoboys/ajuste", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/itens", acao: "pedidos.lancar", chamar: (c) => r.lancarItemNoPedido(req("/api/pedidos/itens", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/itens/mudar", acao: "pedidos.lancar", chamar: (c) => r.mudarItemDoPedido(req("/api/pedidos/itens/mudar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/itens/tirar", acao: "pedidos.lancar", chamar: (c) => r.tirarItemDoPedido(req("/api/pedidos/itens/tirar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/enviar", acao: "pedidos.lancar", chamar: (c) => r.enviarParaAProducao(req("/api/pedidos/enviar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/pedidos/servico", acao: "pedidos.lancar", ou: ["configuracao.gerenciar"], chamar: (c) => r.verTaxaDeServicoDaUnidade(req("/api/pedidos/servico", "GET", c)) },
  { metodo: "POST", caminho: "/api/pedidos/servico", acao: "configuracao.gerenciar", chamar: (c) => r.gravarTaxaDeServico(req("/api/pedidos/servico", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/itens/alterar", acao: "pedidos.alterar", chamar: (c) => r.alterarItemEnviado(req("/api/pedidos/itens/alterar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/desistir", acao: "pedidos.lancar", chamar: (c) => r.desistirDaComanda(req("/api/pedidos/desistir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/mesas/qr", acao: "mesas.numerar", chamar: (c) => r.gerarQrCodeDaMesa(req("/api/mesas/qr", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clientes/voltar", acao: "pedidos.lancar", chamar: (c) => r.clienteVoltaAoCardapio(req("/api/pedidos/clientes/voltar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clientes/atendido", acao: "pedidos.lancar", chamar: (c) => r.chamadoAtendido(req("/api/pedidos/clientes/atendido", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clientes/tirar", acao: "pedidos.lancar", chamar: (c) => r.tirarClienteDaMesa(req("/api/pedidos/clientes/tirar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/pedidos/alteracoes", acao: "auditoria.ver", chamar: (c) => r.verAlteracoesDePedidos(req("/api/pedidos/alteracoes", "GET", c)) },
  { metodo: "GET", caminho: "/api/producao/venda", acao: "producao.ver", chamar: (c) => r.verPainelDeVenda(req("/api/producao/venda", "GET", c)) },
  { metodo: "GET", caminho: "/api/producao/painel", acao: "producao.ver", chamar: (c) => r.verPainelDaProducao(req("/api/producao/painel", "GET", c)) },
  { metodo: "GET", caminho: "/api/producao/tempos", acao: "producao.ver", chamar: (c) => r.verRelatorioDosTempos(req("/api/producao/tempos?dias=7", "GET", c)) },
  // Painéis (E33, decisão 0081): a lista que forma um número. O número da hora abre para todos que abrem os painéis (em R$
  // ou em pedidos; o financeiro recebe a soma por dia); os outros números pedem também o dinheiro ou os pedidos (domínio).
  { metodo: "GET", caminho: "/api/paineis/origem", acao: "paineis.ver", chamar: (c) => r.verOrigemDoNumero(req("/api/paineis/origem?alvo=hora&hora=12", "GET", c)) },
  { metodo: "GET", caminho: "/api/producao/fila", acao: "pedidos.lancar", ou: ["producao.ver", "pedidos.ver_todos"], chamar: (c) => r.verFila(req("/api/producao/fila", "GET", c)) },
  { metodo: "GET", caminho: "/api/estacoes/telas", acao: "estacoes.ver", chamar: (c) => r.verTelasDasEstacoes(req("/api/estacoes/telas", "GET", c)) },
  { metodo: "POST", caminho: "/api/estacoes/telas", acao: "estacoes.gerenciar", chamar: (c) => r.escolherTela(req("/api/estacoes/telas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/producao/acabou", acao: "producao.sensivel", chamar: (c) => r.marcarProdutoAcabou(req("/api/producao/acabou", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/producao/voltou", acao: "producao.sensivel", chamar: (c) => r.marcarProdutoVoltou(req("/api/producao/voltou", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/fichas", acao: "cadastros.ver", chamar: (c) => r.verPainelDeFichas(req("/api/fichas", "GET", c)) },
  { metodo: "POST", caminho: "/api/fichas", acao: "cadastros.gerenciar", chamar: (c) => r.gravarFicha(req("/api/fichas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/fichas/previa", acao: "cadastros.gerenciar", chamar: (c) => r.verPreviaDaFicha(req("/api/fichas/previa", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/fichas/[id]", acao: "cadastros.ver", chamar: (c) => r.verUmaFicha(req(`/api/fichas/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "GET", caminho: "/api/fichas/versao/[id]", acao: "cadastros.ver", chamar: (c) => r.verUmaVersaoDaFicha(req(`/api/fichas/versao/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/fichas/importar", acao: "cadastros.gerenciar", chamar: (c) => r.importarFichasDaPlanilha(req("/api/fichas/importar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/fichas/custo", acao: "cadastros.gerenciar", chamar: (c) => r.gravarCustoDeReferencia(req("/api/fichas/custo", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/fichas/limite", acao: "cadastros.gerenciar", chamar: (c) => r.gravarLimiteDeCusto(req("/api/fichas/limite", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/clube", acao: "clube.ver", chamar: (c) => r.verPainelDoClube(req("/api/clube", "GET", c)) },
  { metodo: "POST", caminho: "/api/clube/regras", acao: "clube.gerenciar", chamar: (c) => r.gravarRegrasDoClube(req("/api/clube/regras", "POST", c, { descontoPb: -1 })) },
  { metodo: "POST", caminho: "/api/clube/premios", acao: "clube.gerenciar", chamar: (c) => r.gravarPremioDoClube(req("/api/clube/premios", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/presentes", acao: "clube.gerenciar", chamar: (c) => r.gravarPresenteDoClube(req("/api/clube/presentes", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/campanhas", acao: "clube.gerenciar", chamar: (c) => r.gravarCampanhaDoClube(req("/api/clube/campanhas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/campanhas/cancelar", acao: "clube.gerenciar", chamar: (c) => r.cancelarCampanhaDoClube(req("/api/clube/campanhas/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/regras/cancelar", acao: "clube.gerenciar", chamar: (c) => r.cancelarTrocaDoClube(req("/api/clube/regras/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/referencia", acao: "clube.gerenciar", chamar: (c) => r.gravarReferenciaDoPonto(req("/api/clube/referencia", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/campanhas/chave", acao: "clube.enviar_campanhas", chamar: (c) => r.mudarChaveDasCampanhas(req("/api/clube/campanhas/chave", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/campanhas/previa", acao: "clube.enviar_campanhas", chamar: (c) => r.verPreviaDaCampanha(req("/api/clube/campanhas/previa", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/campanhas/enviar", acao: "clube.enviar_campanhas", chamar: (c) => r.enviarCampanhaDoClube(req("/api/clube/campanhas/enviar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/presentes-desconto", acao: "clube.gerenciar", chamar: (c) => r.criarPresenteDeDescontoDoClube(req("/api/clube/presentes-desconto", "POST", c, {})) },
  {
    metodo: "POST",
    caminho: "/api/clube/presentes-desconto/encerrar",
    acao: "clube.gerenciar",
    chamar: (c) => r.encerrarPresenteDeDescontoDoClube(req("/api/clube/presentes-desconto/encerrar", "POST", c, {})),
  },
  { metodo: "GET", caminho: "/api/clube/entradas", acao: "clube.conferir_entradas", chamar: (c) => r.verEntradasDoClube(req("/api/clube/entradas", "GET", c)) },
  { metodo: "POST", caminho: "/api/clube/entradas/liberar", acao: "clube.conferir_entradas", chamar: (c) => r.liberarEntradaNoClube(req("/api/clube/entradas/liberar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/entradas/recusar", acao: "clube.conferir_entradas", chamar: (c) => r.recusarEntradaNoClube(req("/api/clube/entradas/recusar", "POST", c, {})) },
  // Alterações do Clube para conferir (migração 0098, a reconferência de 24/12/2026): a mesma permissão das entradas.
  { metodo: "GET", caminho: "/api/clube/alteracoes", acao: "clube.conferir_entradas", chamar: (c) => r.verAlteracoesDoClube(req("/api/clube/alteracoes", "GET", c)) },
  { metodo: "POST", caminho: "/api/clube/alteracoes/certo", acao: "clube.conferir_entradas", chamar: (c) => r.marcarAlteracaoDoClubeCerta(req("/api/clube/alteracoes/certo", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/clube/alteracoes/tirar", acao: "clube.conferir_entradas", chamar: (c) => r.tirarDoClubePorAlteracao(req("/api/clube/alteracoes/tirar", "POST", c, {})) },
  // A aba dos sócios (decisão 0072, parte 7, H30): só consulta (a lista e a ficha de uma conta que não existe).
  { metodo: "GET", caminho: "/api/clube/membros", acao: "clube.ver_membros", chamar: (c) => r.verMembrosDoClube(req("/api/clube/membros", "GET", c)) },
  { metodo: "POST", caminho: "/api/clube/membros/ficha", acao: "clube.ver_membros", chamar: (c) => r.verFichaDoMembro(req("/api/clube/membros/ficha", "POST", c, { contaId: Number(INEXISTENTE) })) },
  { metodo: "POST", caminho: "/api/clube/membros/comandas", acao: "clube.ver_membros", chamar: (c) => r.verComandasDoClube(req("/api/clube/membros/comandas", "POST", c, { dia: "2000-01-01" })) },
  { metodo: "GET", caminho: "/api/cadastros/adicionais", acao: "cadastros.ver", chamar: (c) => r.verGruposDeAdicionais(req("/api/cadastros/adicionais", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/adicionais", acao: "cadastros.gerenciar", chamar: (c) => r.gravarGrupoDeAdicionais(req("/api/cadastros/adicionais", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/tipos-producao", acao: "cadastros.ver", chamar: (c) => r.verTiposDeProducao(req("/api/cadastros/tipos-producao", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/tipos-producao", acao: "cadastros.gerenciar", chamar: (c) => r.gravarTipoDeProducao(req("/api/cadastros/tipos-producao", "POST", c, {})) },
  // E17: sessão de caixa.
  { metodo: "GET", caminho: "/api/caixa", acao: "caixa.operar", chamar: (c) => r.verCaixa(req("/api/caixa", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/abrir", acao: "caixa.operar", chamar: (c) => r.abrirOCaixa(req("/api/caixa/abrir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/movimento", acao: "caixa.operar", chamar: (c) => r.lancarNoCaixa(req("/api/caixa/movimento", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/fechar", acao: "caixa.operar", chamar: (c) => r.fecharOCaixa(req("/api/caixa/fechar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/ajustes", acao: "caixa.configurar", chamar: (c) => r.verAjustesDoCaixa(req("/api/caixa/ajustes", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/ajustes", acao: "caixa.configurar", chamar: (c) => r.gravarAjustesDoCaixa(req("/api/caixa/ajustes", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/site/precos", acao: "site.precos", chamar: (c) => r.verPrecosDoSite(req("/api/site/precos", "GET", c)) },
  { metodo: "POST", caminho: "/api/site/precos", acao: "site.precos", chamar: (c) => r.mudarPrecoDoSite(req("/api/site/precos", "POST", c, {})) },
  // Pedidos de vínculo da loja online com os convênios (E26 parte 2, decisão 0053).
  { metodo: "GET", caminho: "/api/convenios/vinculos", acao: "convenios.gerenciar", chamar: (c) => r.verPedidosDeVinculo(req("/api/convenios/vinculos", "GET", c)) },
  { metodo: "POST", caminho: "/api/convenios/vinculos/decidir", acao: "convenios.gerenciar", chamar: (c) => r.decidirVinculoDoConvenio(req("/api/convenios/vinculos/decidir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/convenios/vinculos/desfazer", acao: "convenios.gerenciar", chamar: (c) => r.desfazerVinculoDoConvenio(req("/api/convenios/vinculos/desfazer", "POST", c, {})) },
  // Loja online (E26 parte 1, decisão 0051): regras e bairros com delivery.configurar.
  { metodo: "GET", caminho: "/api/loja-online", acao: "delivery.configurar", chamar: (c) => r.verLojaOnlineNaGestao(req("/api/loja-online", "GET", c)) },
  { metodo: "POST", caminho: "/api/loja-online/regras", acao: "delivery.configurar", chamar: (c) => r.gravarRegrasDaLojaOnline(req("/api/loja-online/regras", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/loja-online/pagar-na-entrega", acao: "delivery.pagar_na_entrega", chamar: (c) => r.gravarPagarNaEntrega(req("/api/loja-online/pagar-na-entrega", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/loja-online/pagar-na-entrega/suspensos", acao: "delivery.pagar_na_entrega", chamar: (c) => r.verSuspensoesDoPagarNaEntrega(req("/api/loja-online/pagar-na-entrega/suspensos", "GET", c)) },
  { metodo: "POST", caminho: "/api/loja-online/pagar-na-entrega/liberar", acao: "delivery.pagar_na_entrega", chamar: (c) => r.liberarOPagarNaEntrega(req("/api/loja-online/pagar-na-entrega/liberar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/loja-online/pagar-na-entrega/para-decidir", acao: "delivery.pagar_na_entrega", chamar: (c) => r.verParaDecidirDoPagarNaEntrega(req("/api/loja-online/pagar-na-entrega/para-decidir", "GET", c)) },
  { metodo: "POST", caminho: "/api/loja-online/pagar-na-entrega/decidir", acao: "delivery.pagar_na_entrega", chamar: (c) => r.decidirOPagarNaEntrega(req("/api/loja-online/pagar-na-entrega/decidir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/loja-online/bairros", acao: "delivery.configurar", chamar: (c) => r.gravarBairroDaLojaOnline(req("/api/loja-online/bairros", "POST", c, {})) },
  // Para empresas (E25.3): lista e detalhe com empresas.ver; troca de situação com empresas.gerenciar.
  { metodo: "GET", caminho: "/api/empresas/orcamentos", acao: "empresas.ver", chamar: (c) => r.verOrcamentosDeEmpresas(req("/api/empresas/orcamentos", "GET", c)) },
  { metodo: "GET", caminho: "/api/empresas/orcamento", acao: "empresas.ver", chamar: (c) => r.verOrcamentoDeEmpresa(req(`/api/empresas/orcamento?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/empresas/orcamento/situacao", acao: "empresas.gerenciar", chamar: (c) => r.mudarSituacaoDeOrcamento(req("/api/empresas/orcamento/situacao", "POST", c, {})) },
  // Painel do site (E25.4, decisão 0052): ler e gravar rascunho com site.editar; publicar e o resto com site.publicar.
  { metodo: "GET", caminho: "/api/site/paginas", acao: "site.editar", chamar: (c) => r.verPaginasDoSite(req("/api/site/paginas", "GET", c)) },
  { metodo: "POST", caminho: "/api/site/paginas", acao: "site.editar", chamar: (c) => r.criarPaginaNoSite(req("/api/site/paginas", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/site/pagina", acao: "site.editar", chamar: (c) => r.verUmaPaginaDoSite(req("/api/site/pagina?chave=nao-existe", "GET", c)) },
  { metodo: "POST", caminho: "/api/site/pagina/rascunho", acao: "site.editar", chamar: (c) => r.salvarRascunhoNoSite(req("/api/site/pagina/rascunho", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/restaurar", acao: "site.editar", chamar: (c) => r.restaurarVersaoNoSite(req("/api/site/pagina/restaurar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/conferir", acao: "site.editar", chamar: (c) => r.conferirVersaoNoSite(req("/api/site/pagina/conferir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/previa", acao: "site.editar", chamar: (c) => r.criarPreviaNoSite(req("/api/site/pagina/previa", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/pedir", acao: "site.editar", chamar: (c) => r.pedirPublicacaoNoSite(req("/api/site/pagina/pedir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/devolver", acao: "site.publicar", chamar: (c) => r.devolverPedidoNoSite(req("/api/site/pagina/devolver", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/publicar", acao: "site.publicar", chamar: (c) => r.publicarVersaoNoSite(req("/api/site/pagina/publicar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/pagina/tirar", acao: "site.publicar", chamar: (c) => r.tirarPaginaDoAr(req("/api/site/pagina/tirar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/agendamento/cancelar", acao: "site.publicar", chamar: (c) => r.cancelarAgendamentoNoSite(req("/api/site/agendamento/cancelar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/site/fotos", acao: "site.editar", chamar: (c) => r.verFotosDoSite(req("/api/site/fotos", "GET", c)) },
  { metodo: "POST", caminho: "/api/site/fotos", acao: "site.editar", chamar: (c) => r.enviarFotoNoSite(req("/api/site/fotos", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/site/foto", acao: "site.editar", chamar: (c) => r.verFotoDoSite(req("/api/site/foto?codigo=0000000000000000000a", "GET", c)) },
  { metodo: "GET", caminho: "/api/site/catalogo", acao: "site.editar", chamar: (c) => r.verCatalogoDoSite(req("/api/site/catalogo", "GET", c)) },
  { metodo: "GET", caminho: "/api/site/almoco", acao: "almoco.escolher", chamar: (c) => r.verAlmocoDoSite(req("/api/site/almoco", "GET", c)) },
  { metodo: "POST", caminho: "/api/site/almoco", acao: "almoco.escolher", chamar: (c) => r.escolherAlmocoNoSite(req("/api/site/almoco", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/site/visitas", acao: "site.editar", chamar: (c) => r.verVisitasDoSite(req("/api/site/visitas?dias=30", "GET", c)) },
  { metodo: "GET", caminho: "/api/site/equipe", acao: "equipe.site", chamar: (c) => r.verEquipeNoSite(req("/api/site/equipe", "GET", c)) },
  { metodo: "POST", caminho: "/api/site/equipe/autorizacao", acao: "equipe.site", chamar: (c) => r.registrarAutorizacaoNoSite(req("/api/site/equipe/autorizacao", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/equipe/retirar", acao: "equipe.site", chamar: (c) => r.retirarAutorizacaoNoSite(req("/api/site/equipe/retirar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/site/equipe/modelo", acao: "equipe.site", chamar: (c) => r.salvarModeloDaAutorizacaoNoSite(req("/api/site/equipe/modelo", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/site/equipe/foto", acao: "equipe.site", chamar: (c) => r.verFotoDaEquipe(req("/api/site/equipe/foto?codigo=0000000000000000000a", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/terminais", acao: "caixa.configurar", chamar: (c) => r.criarTerminalDoCaixa(req("/api/caixa/terminais", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/terminais/ativo", acao: "caixa.configurar", chamar: (c) => r.ativarTerminalDoCaixa(req("/api/caixa/terminais/ativo", "POST", c, {})) },
  // E17: conta e recebimento.
  { metodo: "GET", caminho: "/api/caixa/contas", acao: "caixa.operar", chamar: (c) => r.verContasDoCaixa(req("/api/caixa/contas", "GET", c)) },
  { metodo: "GET", caminho: "/api/caixa/conta", acao: "caixa.operar", chamar: (c) => r.verContaDoPedido(req(`/api/caixa/conta?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/receber", acao: "pagamento.marcar_pago", chamar: (c) => r.receberNoCaixa(req("/api/caixa/receber", "POST", c, {})) },
  // Pix integrado (E19 parte 1, decisão 0043): só o caixa gera, vê, cancela e (no simulador) simula; o aviso do
  // provedor é público (autenticidade pela assinatura; testes em pix-api.teste.ts).
  { metodo: "GET", caminho: "/api/caixa/pix", acao: "caixa.operar", chamar: (c) => r.verPixDoCaixa(req(`/api/caixa/pix?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/pix", acao: "pagamento.marcar_pago", chamar: (c) => r.gerarPixNoCaixa(req("/api/caixa/pix", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/pix/cancelar", acao: "pagamento.marcar_pago", chamar: (c) => r.cancelarPixNoCaixa(req("/api/caixa/pix/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/pix/simular", acao: "pagamento.marcar_pago", chamar: (c) => r.simularPixNoCaixa(req("/api/caixa/pix/simular", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pix/aviso/[provedor]", acao: "publica" },
  // O aviso do cartão presencial do totem (Mercado Pago Point, decisão 0066, H250 a H259): público, autenticidade pela
  // assinatura e decisão pela consulta (testes em cartao-presencial-aviso-api.teste.ts).
  { metodo: "POST", caminho: "/api/cartao-presencial/aviso/[provedor]", acao: "publica" },
  // Devoluções online (E27 parte 2, decisão 0058): ver (gerência e financeiro); tentar de novo e cancelar o pedido online
  // pago (gerência). O caixa nunca devolve pagamento online.
  { metodo: "GET", caminho: "/api/devolucoes-online", acao: "pagamento_online.ver_devolucoes", chamar: (c) => r.verDevolucoesOnline(req("/api/devolucoes-online", "GET", c)) },
  { metodo: "GET", caminho: "/api/devolucoes-online/item", acao: "pagamento_online.ver_devolucoes", chamar: (c) => r.verUmaDevolucaoOnline(req(`/api/devolucoes-online/item?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/devolucoes-online/tentar", acao: "pagamento_online.devolver", chamar: (c) => r.tentarDeNovoDevolucaoOnline(req("/api/devolucoes-online/tentar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/devolucoes-online/resolver", acao: "pagamento_online.devolver", chamar: (c) => r.resolverDevolucaoOnlineAMao(req("/api/devolucoes-online/resolver", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/devolucoes-online/pedido", acao: "pagamento_online.devolver", chamar: (c) => r.verPedidoOnlineDaDevolucao(req(`/api/devolucoes-online/pedido?pedido=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/devolucoes-online/cancelar", acao: "pagamento_online.devolver", chamar: (c) => r.cancelarPedidoOnline(req("/api/devolucoes-online/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/quitar", acao: "pagamento.marcar_pago", chamar: (c) => r.quitarContaZerada(req("/api/caixa/quitar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/estorno", acao: "pagamento.marcar_pago", chamar: (c) => r.estornarNoCaixa(req("/api/caixa/estorno", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/desconto", acao: "caixa.operar", chamar: (c) => r.descontoNoCaixa(req("/api/caixa/desconto", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/dividir", acao: "caixa.operar", chamar: (c) => r.dividirAConta(req("/api/caixa/dividir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/desconto-funcionario", acao: "caixa.operar", chamar: (c) => r.descontoDeFuncionario(req("/api/caixa/desconto-funcionario", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/desconto-funcionario/config", acao: "caixa.configurar", chamar: (c) => r.verPorcentoDoFuncionario(req("/api/caixa/desconto-funcionario/config", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/desconto-funcionario/config", acao: "configuracao.gerenciar", chamar: (c) => r.gravarPorcentoDoFuncionario(req("/api/caixa/desconto-funcionario/config", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/funcionario", acao: "pagamento.marcar_pago", ou: ["funcionarios.consumo"], chamar: (c) => r.verContaDoFuncionario(req("/api/caixa/funcionario?login=ninguem-inexistente", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/funcionario/quitar", acao: "pagamento.marcar_pago", chamar: (c) => r.quitarFuncionario(req("/api/caixa/funcionario/quitar", "POST", c, {})) },
  // Financeiro básico (E21 parte 1, decisão 0044): faturamento com faturamento.ver; contas a receber dos funcionários com
  // financeiro.ver; ver o limite do aviso da conta com caixa.configurar e mudar, só os sócios (funcionarios.aviso_conta).
  { metodo: "GET", caminho: "/api/financeiro/faturamento", acao: "faturamento.ver", chamar: (c) => r.verFaturamento(req("/api/financeiro/faturamento?de=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/faturamento/origem", acao: "faturamento.ver", chamar: (c) => r.verOrigemDoFaturamento(req("/api/financeiro/faturamento/origem?de=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/funcionarios", acao: "financeiro.ver", chamar: (c) => r.verContasAReceber(req("/api/financeiro/funcionarios?mes=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/funcionarios/extrato", acao: "financeiro.ver", chamar: (c) => r.verExtratoParaOFinanceiro(req(`/api/financeiro/funcionarios/extrato?id=${INEXISTENTE}`, "GET", c)) },
  // Convênio de almoço para empresas (E21 parte 4, decisão 0047): cadastro com convenios.gerenciar (sócios e administrador);
  // no caixa, escolher e aplicar com caixa.operar; a fatura com financeiro.ver (ver) e financeiro.gerenciar (fechar e quitar).
  { metodo: "GET", caminho: "/api/convenios", acao: "convenios.gerenciar", chamar: (c) => r.verConvenios(req("/api/convenios", "GET", c)) },
  { metodo: "POST", caminho: "/api/convenios", acao: "convenios.gerenciar", chamar: (c) => r.gravarConvenio(req("/api/convenios", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/convenios/convenio", acao: "convenios.gerenciar", chamar: (c) => r.verUmConvenio(req(`/api/convenios/convenio?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/convenios/pessoa", acao: "convenios.gerenciar", chamar: (c) => r.gravarPessoaDoConvenio(req("/api/convenios/pessoa", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/convenios/pessoas", acao: "convenios.gerenciar", chamar: (c) => r.gravarPessoasDoConvenio(req("/api/convenios/pessoas", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/convenios", acao: "caixa.operar", chamar: (c) => r.verConveniosNoCaixa(req("/api/caixa/convenios", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/convenio", acao: "caixa.operar", chamar: (c) => r.aplicarConvenioNoCaixa(req("/api/caixa/convenio", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/faturas", acao: "financeiro.ver", chamar: (c) => r.verFaturasDasEmpresas(req("/api/financeiro/faturas?mes=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/faturas/extrato", acao: "financeiro.ver", chamar: (c) => r.verExtratoDaFatura(req(`/api/financeiro/faturas/extrato?convenio=${INEXISTENTE}&mes=x`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/faturas/fechar", acao: "financeiro.gerenciar", chamar: (c) => r.fecharFaturaDaEmpresa(req("/api/financeiro/faturas/fechar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/faturas/quitar", acao: "financeiro.gerenciar", chamar: (c) => r.quitarFaturaDaEmpresa(req("/api/financeiro/faturas/quitar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/faturas/estornar", acao: "financeiro.gerenciar", chamar: (c) => r.estornarQuitacaoDaFaturaDaEmpresa(req("/api/financeiro/faturas/estornar", "POST", c, {})) },
  // Base do financeiro completo (E30 PR 1, decisão 0079): contas, saldo inicial e plano de contas. Ver com financeiro.ver;
  // as contas e o saldo inicial com financeiro.contas_gerenciar (D1); o plano de contas com financeiro.gerenciar. Corpo
  // vazio: a permissão vem antes e nada é gravado.
  { metodo: "GET", caminho: "/api/financeiro/contas", acao: "financeiro.ver", chamar: (c) => r.verContasFinanceiras(req("/api/financeiro/contas", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/contas", acao: "financeiro.contas_gerenciar", chamar: (c) => r.gravarContaFinanceira(req("/api/financeiro/contas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/contas/saldo-inicial", acao: "financeiro.contas_gerenciar", chamar: (c) => r.gravarSaldoInicial(req("/api/financeiro/contas/saldo-inicial", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/plano-de-contas", acao: "financeiro.ver", chamar: (c) => r.verOPlanoDeContas(req("/api/financeiro/plano-de-contas", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/plano-de-contas", acao: "financeiro.gerenciar", chamar: (c) => r.gravarCategoriaDoPlano(req("/api/financeiro/plano-de-contas", "POST", c, {})) },
  // Contas a pagar (E30 PR 2, decisão 0079): ver, listar e baixar o anexo com financeiro.ver; lançar, mudar, cancelar, anexar e
  // conferir o boleto com financeiro.gerenciar. Corpo vazio ou alvo inexistente: a permissão vem antes e nada é gravado.
  { metodo: "GET", caminho: "/api/financeiro/contas-a-pagar", acao: "financeiro.ver", chamar: (c) => r.verContasAPagar(req("/api/financeiro/contas-a-pagar", "GET", c)) },
  // As faturas do cartão de crédito da empresa (E30 PR 6b): quem vê o financeiro.
  { metodo: "GET", caminho: "/api/financeiro/faturas-do-cartao", acao: "financeiro.ver", chamar: (c) => r.verFaturasDoCartao(req("/api/financeiro/faturas-do-cartao", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar", acao: "financeiro.gerenciar", chamar: (c) => r.lancarUmaContaAPagar(req("/api/financeiro/contas-a-pagar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/contas-a-pagar/conta", acao: "financeiro.ver", chamar: (c) => r.verUmaContaAPagar(req(`/api/financeiro/contas-a-pagar/conta?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/mudar", acao: "financeiro.gerenciar", chamar: (c) => r.mudarUmaContaAPagar(req("/api/financeiro/contas-a-pagar/mudar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/aprovar", acao: "financeiro.contas_pagar_aprovar", chamar: (c) => r.aprovarUmaContaAPagar(req("/api/financeiro/contas-a-pagar/aprovar", "POST", c, {})) },
  // Pagar (E30 PR 4): registrar e estornar o pagamento com financeiro.gerenciar; baixar o comprovante com financeiro.ver.
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/pagar", acao: "financeiro.gerenciar", chamar: (c) => r.pagarUmaContaAPagar(req("/api/financeiro/contas-a-pagar/pagar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/estornar-pagamento", acao: "financeiro.gerenciar", chamar: (c) => r.estornarPagamentoDeUmaConta(req("/api/financeiro/contas-a-pagar/estornar-pagamento", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/contas-a-pagar/comprovante", acao: "financeiro.ver", chamar: (c) => r.baixarComprovanteDoPagamento(req(`/api/financeiro/contas-a-pagar/comprovante?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/cancelar", acao: "financeiro.gerenciar", chamar: (c) => r.cancelarUmaContaAPagar(req("/api/financeiro/contas-a-pagar/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/boleto", acao: "financeiro.gerenciar", chamar: (c) => r.conferirUmBoleto(req("/api/financeiro/contas-a-pagar/boleto", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/contas-a-pagar/anexo", acao: "financeiro.ver", chamar: (c) => r.baixarAnexoDaContaAPagar(req(`/api/financeiro/contas-a-pagar/anexo?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/contas-a-pagar/anexo", acao: "financeiro.gerenciar", chamar: (c) => r.anexarNaContaAPagarRota(req("/api/financeiro/contas-a-pagar/anexo", "POST", c, {})) },
  // Despesas fixas (E30 PR 7, decisão 0079, H13 com a resposta R5): lançar, mudar e a conta do mês com financeiro.despesas_fixas
  // (sócios, administrador e programador); aprovar com financeiro.contas_pagar_aprovar; ver com financeiro.ver. Corpo vazio.
  { metodo: "GET", caminho: "/api/financeiro/despesas-fixas", acao: "financeiro.ver", chamar: (c) => r.verDespesasFixas(req("/api/financeiro/despesas-fixas", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/despesas-fixas", acao: "financeiro.despesas_fixas", chamar: (c) => r.lancarUmaDespesaFixa(req("/api/financeiro/despesas-fixas", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/despesas-fixas/despesa", acao: "financeiro.ver", chamar: (c) => r.verUmaDespesaFixa(req(`/api/financeiro/despesas-fixas/despesa?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/despesas-fixas/mudar", acao: "financeiro.despesas_fixas", chamar: (c) => r.mudarUmaDespesaFixa(req("/api/financeiro/despesas-fixas/mudar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/despesas-fixas/aprovar", acao: "financeiro.contas_pagar_aprovar", chamar: (c) => r.aprovarUmaDespesaFixa(req("/api/financeiro/despesas-fixas/aprovar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/despesas-fixas/conta-do-mes", acao: "financeiro.despesas_fixas", chamar: (c) => r.lancarContaDoMesDeUmaDespesaFixa(req("/api/financeiro/despesas-fixas/conta-do-mes", "POST", c, {})) },
  // O movimento dos sócios (E30 PR 9, decisão 0079, H19; resposta R6: "Somente sócios"): tudo com financeiro.socios. Corpo vazio.
  { metodo: "GET", caminho: "/api/financeiro/socios", acao: "financeiro.socios", chamar: (c) => r.verMovimentoDosSociosRota(req("/api/financeiro/socios", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/socios", acao: "financeiro.socios", chamar: (c) => r.lancarMovimentoDoSocioRota(req("/api/financeiro/socios", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/socios/estornar", acao: "financeiro.socios", chamar: (c) => r.estornarMovimentoDoSocioRota(req("/api/financeiro/socios/estornar", "POST", c, {})) },
  // O extrato do banco (E30 PR 13, decisão 0079, H7): ver, as linhas e o arquivo com financeiro.ver; importar, estornar e cadastrar o modelo
  // de colunas com financeiro.gerenciar. Corpo vazio ou alvo inexistente (não grava nada).
  { metodo: "GET", caminho: "/api/financeiro/extratos", acao: "financeiro.ver", chamar: (c) => r.verExtratosRota(req("/api/financeiro/extratos", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/extratos", acao: "financeiro.gerenciar", chamar: (c) => r.importarExtratoRota(req("/api/financeiro/extratos", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/financeiro/extratos/linhas", acao: "financeiro.ver", chamar: (c) => r.verLinhasDoExtratoRota(req(`/api/financeiro/extratos/linhas?contaId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/extratos/arquivo", acao: "financeiro.ver", chamar: (c) => r.baixarArquivoDoExtrato(req(`/api/financeiro/extratos/arquivo?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/extratos/modelos", acao: "financeiro.gerenciar", chamar: (c) => r.cadastrarModeloDeExtratoRota(req("/api/financeiro/extratos/modelos", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/extratos/estornar", acao: "financeiro.gerenciar", chamar: (c) => r.estornarImportacaoDoExtratoRota(req("/api/financeiro/extratos/estornar", "POST", c, {})) },
  // A conciliação do extrato (E30 PR 14, decisão 0079, H8): ver com financeiro.ver; conciliar, confirmar os exatos e desfazer com
  // financeiro.gerenciar.
  { metodo: "GET", caminho: "/api/financeiro/conciliacao", acao: "financeiro.ver", chamar: (c) => r.verConciliacaoRota(req(`/api/financeiro/conciliacao?contaId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/conciliacao", acao: "financeiro.gerenciar", chamar: (c) => r.conciliarExtratoRota(req("/api/financeiro/conciliacao", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/conciliacao/exatos", acao: "financeiro.gerenciar", chamar: (c) => r.confirmarExatosDoExtratoRota(req("/api/financeiro/conciliacao/exatos", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/conciliacao/desfazer", acao: "financeiro.gerenciar", chamar: (c) => r.desfazerConciliacaoDoExtratoRota(req("/api/financeiro/conciliacao/desfazer", "POST", c, {})) },
  // As taxas do cartão e os valores a receber (E30 PR 11, H16 com a resposta R4): ver com financeiro.ver; cadastrar e mudar a taxa
  // com financeiro.gerenciar (os sócios, o administrador, o financeiro e o programador). Corpo vazio: nada muda.
  { metodo: "GET", caminho: "/api/financeiro/valores-a-receber", acao: "financeiro.ver", chamar: (c) => r.verValoresAReceberRota(req("/api/financeiro/valores-a-receber", "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/taxas", acao: "financeiro.ver", chamar: (c) => r.verTaxasRota(req("/api/financeiro/taxas", "GET", c)) },
  { metodo: "POST", caminho: "/api/financeiro/taxas", acao: "financeiro.gerenciar", chamar: (c) => r.cadastrarTaxaRota(req("/api/financeiro/taxas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/financeiro/taxas/mudar", acao: "financeiro.gerenciar", chamar: (c) => r.mudarTaxaRota(req("/api/financeiro/taxas/mudar", "POST", c, {})) },
  // O Resultado do mês (E30 PR 18, decisão 0079): só leitura, com financeiro.ver (decisão 0041: nem o caixa nem o gerente que não é
  // sócio). O mês inválido é recusado depois da permissão (nada é lido).
  { metodo: "GET", caminho: "/api/financeiro/resultado", acao: "financeiro.ver", chamar: (c) => r.verResultadoDoMes(req("/api/financeiro/resultado?mes=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/financeiro/resultado/origem", acao: "financeiro.ver", chamar: (c) => r.verOrigemDoResultado(req("/api/financeiro/resultado/origem?mes=x", "GET", c)) },
  // Núcleo fiscal (E20 parte 1, decisão 0048): ver com fiscal.ver (gerência, financeiro e contador) ou, só as notas de hoje
  // e sem valores, com fiscal.emitir (supervisor e caixa); reenviar e emitir de novo com fiscal.emitir (gerência,
  // supervisor e caixa; H2 respondida em 18/12/2026); cancelar e descartar com fiscal.cancelar (sócios, administrador e
  // gerente); a configuração e o cadastro fiscal dos produtos com fiscal.configurar (sócios e administrador). Ver o
  // cadastro fiscal do produto: quem vê os cadastros.
  { metodo: "GET", caminho: "/api/fiscal/notas", acao: "fiscal.ver", ou: ["fiscal.emitir"], chamar: (c) => r.verNotasFiscais(req("/api/fiscal/notas", "GET", c)) },
  { metodo: "GET", caminho: "/api/fiscal/nota", acao: "fiscal.ver", ou: ["fiscal.emitir"], chamar: (c) => r.verNotaFiscal(req(`/api/fiscal/nota?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/fiscal/nota/reenviar", acao: "fiscal.emitir", chamar: (c) => r.reenviarNotaFiscal(req("/api/fiscal/nota/reenviar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/fiscal/nota/cancelar", acao: "fiscal.cancelar", chamar: (c) => r.cancelarNotaFiscal(req("/api/fiscal/nota/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/fiscal/nota/descartar", acao: "fiscal.cancelar", chamar: (c) => r.descartarNotaFiscal(req("/api/fiscal/nota/descartar", "POST", c, {})) },
  // Descartar depois de conferir no portal do emissor (terceira revisão): só sócios e administrador (fiscal.configurar).
  { metodo: "POST", caminho: "/api/fiscal/nota/descartar-conferido", acao: "fiscal.configurar", chamar: (c) => r.descartarNotaConferidaNoPortal(req("/api/fiscal/nota/descartar-conferido", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/fiscal/nota/emitir-de-novo", acao: "fiscal.emitir", chamar: (c) => r.emitirNotaFiscalDeNovo(req("/api/fiscal/nota/emitir-de-novo", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/fiscal/config", acao: "fiscal.ver", chamar: (c) => r.verConfiguracaoFiscal(req("/api/fiscal/config", "GET", c)) },
  { metodo: "POST", caminho: "/api/fiscal/config", acao: "fiscal.configurar", chamar: (c) => r.gravarConfiguracaoFiscal(req("/api/fiscal/config", "POST", c, {})) },
  // Dados da empresa da capa do pacote contábil (E31 PR 2, decisão 0082, H11): quem cuida das configurações. O corpo vazio
  // é recusado pelo domínio sem gravar nada.
  { metodo: "GET", caminho: "/api/empresa/dados", acao: "configuracao.gerenciar", chamar: (c) => r.verDadosDaEmpresaDaLoja(req("/api/empresa/dados", "GET", c)) },
  { metodo: "POST", caminho: "/api/empresa/dados", acao: "configuracao.gerenciar", chamar: (c) => r.gravarDadosDaEmpresaDaLoja(req("/api/empresa/dados", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/produtos/fiscal", acao: "cadastros.ver", chamar: (c) => r.verFiscalDeProduto(req(`/api/cadastros/produtos/fiscal?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/produtos/fiscal", acao: "fiscal.configurar", chamar: (c) => r.gravarFiscalDeProduto(req("/api/cadastros/produtos/fiscal", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/conta-funcionario/aviso", acao: "caixa.configurar", chamar: (c) => r.verAvisoDaContaDoFuncionario(req("/api/caixa/conta-funcionario/aviso", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/conta-funcionario/aviso", acao: "funcionarios.aviso_conta", chamar: (c) => r.gravarAvisoDaContaDoFuncionario(req("/api/caixa/conta-funcionario/aviso", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/funcionarios/consumo", acao: "funcionarios.consumo", chamar: (c) => r.verConsumoDosFuncionarios(req("/api/funcionarios/consumo?mes=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/minha-conta/extrato", acao: "sessao" },
  // E18: fechamentos do caixa para o gerente.
  { metodo: "GET", caminho: "/api/caixa/fechamentos", acao: "caixa.fechamentos_ver", chamar: (c) => r.verFechamentosDoCaixa(req("/api/caixa/fechamentos?situacao=para_conferir", "GET", c)) },
  { metodo: "GET", caminho: "/api/caixa/fechamentos/relatorio", acao: "caixa.fechamentos_ver", chamar: (c) => r.verRelatorioDoFechamento(req("/api/caixa/fechamentos/relatorio?id=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/caixa/envelopes", acao: "caixa.fechamentos_ver", chamar: (c) => r.verEnvelopesDoCofre(req("/api/caixa/envelopes?situacao=para_recontar", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/envelopes/recontar", acao: "caixa.conferir", chamar: (c) => r.recontarOEnvelope(req("/api/caixa/envelopes/recontar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/autorizacoes", acao: "caixa.operar", chamar: (c) => r.pedirAutorizacaoDoCaixa(req("/api/caixa/autorizacoes", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/autorizacoes/situacao", acao: "caixa.operar", chamar: (c) => r.verAutorizacaoDoCaixa(req("/api/caixa/autorizacoes/situacao?id=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/caixa/autorizacoes/pendentes", acao: "caixa.autorizar", chamar: (c) => r.verAutorizacoesPendentes(req("/api/caixa/autorizacoes/pendentes", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/autorizacoes/responder", acao: "caixa.autorizar", chamar: (c) => r.responderAutorizacaoDoCaixa(req("/api/caixa/autorizacoes/responder", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/autorizacoes/ver-valor", acao: "caixa.autorizar", chamar: (c) => r.verValorDaAutorizacaoDoCaixa(req("/api/caixa/autorizacoes/ver-valor", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/desbloquear", acao: "caixa.operar", chamar: (c) => r.desbloquearOCaixa(req("/api/caixa/desbloquear", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/resumo", acao: "caixa.fechamentos_ver", chamar: (c) => r.verResumoDoDia(req("/api/caixa/resumo?dia=x", "GET", c)) },
  { metodo: "GET", caminho: "/api/caixa/abertos", acao: "caixa.fechamentos_ver", chamar: (c) => r.verCaixasAbertos(req("/api/caixa/abertos", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/fechamentos/surpresa/iniciar", acao: "caixa.conferir", chamar: (c) => r.iniciarSurpresa(req("/api/caixa/fechamentos/surpresa/iniciar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/fechamentos/surpresa", acao: "caixa.conferir", chamar: (c) => r.fazerContagemSurpresa(req("/api/caixa/fechamentos/surpresa", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/caixa/funcionario/quitacoes", acao: "pagamento.marcar_pago", chamar: (c) => r.verQuitacoesDoCaixa(req("/api/caixa/funcionario/quitacoes", "GET", c)) },
  { metodo: "POST", caminho: "/api/caixa/funcionario/estornar-quitacao", acao: "pagamento.marcar_pago", chamar: (c) => r.estornarQuitacaoDoFuncionario(req("/api/caixa/funcionario/estornar-quitacao", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/caixa/fechamentos/conferir", acao: "caixa.conferir", chamar: (c) => r.conferirOFechamento(req("/api/caixa/fechamentos/conferir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/pedir-conta", acao: "pedidos.lancar", chamar: (c) => r.pedirAConta(req("/api/pedidos/pedir-conta", "POST", c, {})) },
  // O Clube na comanda (decisão 0072, parte 5b): ver (quem atende ou identifica), identificar e tirar (atendente, caixa e
  // acima), e a troca, a cortesia e o "para outra pessoa" (quem lança).
  { metodo: "GET", caminho: "/api/pedidos/clube", acao: "clube.atender_na_comanda", ou: ["clube.identificar_na_comanda"], chamar: (c) => r.verClubeDaComanda(req(`/api/pedidos/clube?id=${INEXISTENTE}`, "GET", c)) },
  // O Clube pelo QR da mesa (parte 5e da 0072): o membro de cada celular da comanda, para quem atende e para o caixa.
  { metodo: "GET", caminho: "/api/pedidos/clube/mesa", acao: "clube.atender_na_comanda", ou: ["clube.identificar_na_comanda"], chamar: (c) => r.verClubeDosCelularesDaMesa(req(`/api/pedidos/clube/mesa?id=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/pedidos/clube/identificar", acao: "clube.identificar_na_comanda", chamar: (c) => r.identificarClubeNaComanda(req("/api/pedidos/clube/identificar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clube/tirar", acao: "clube.identificar_na_comanda", chamar: (c) => r.tirarClubeDaComanda(req("/api/pedidos/clube/tirar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clube/para-outra", acao: "clube.atender_na_comanda", chamar: (c) => r.marcarItemParaOutraPessoa(req("/api/pedidos/clube/para-outra", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clube/cortesia", acao: "clube.atender_na_comanda", chamar: (c) => r.pedirCortesiaDoClubeNaComanda(req("/api/pedidos/clube/cortesia", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/pedidos/clube/trocar", acao: "clube.atender_na_comanda", chamar: (c) => r.trocarPontosDoClubeNaComanda(req("/api/pedidos/clube/trocar", "POST", c, {})) },
  // E16: estimativa de tempo (capacidade por turno e ajustes).
  { metodo: "GET", caminho: "/api/cadastros/tipos-producao/capacidade", acao: "cadastros.ver", chamar: (c) => r.verCapacidades(req("/api/cadastros/tipos-producao/capacidade", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/tipos-producao/capacidade", acao: "cadastros.gerenciar", chamar: (c) => r.gravarCapacidadeDoTurno(req("/api/cadastros/tipos-producao/capacidade", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/estimativa", acao: "cadastros.ver", chamar: (c) => r.verAjustesDaEstimativa(req("/api/cadastros/estimativa", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/estimativa", acao: "cadastros.gerenciar", chamar: (c) => r.gravarAjustesDaEstimativa(req("/api/cadastros/estimativa", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/categorias", acao: "cadastros.ver", chamar: (c) => r.verCategorias(req("/api/cadastros/categorias", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/categorias", acao: "cadastros.gerenciar", chamar: (c) => r.gravarCategoria(req("/api/cadastros/categorias", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/horarios", acao: "cadastros.ver", chamar: (c) => r.verHorariosDeVenda(req("/api/horarios", "GET", c)) },
  { metodo: "POST", caminho: "/api/horarios/semana", acao: "horarios.gerenciar", chamar: (c) => r.gravarSemanaDaUnidade(req("/api/horarios/semana", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/horarios/venda", acao: "horarios.gerenciar", chamar: (c) => r.gravarSemanaDeVenda(req("/api/horarios/venda", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/horarios/datas/unidade", acao: "horarios.gerenciar", chamar: (c) => r.gravarDataDaUnidade(req("/api/horarios/datas/unidade", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/horarios/datas/venda", acao: "horarios.gerenciar", chamar: (c) => r.gravarDataDeVenda(req("/api/horarios/datas/venda", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/horarios/datas/cancelar", acao: "horarios.gerenciar", chamar: (c) => r.cancelarData(req("/api/horarios/datas/cancelar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/horarios/pausas", acao: "horarios.gerenciar", chamar: (c) => r.pausar(req("/api/horarios/pausas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/horarios/pausas/retomar", acao: "horarios.gerenciar", chamar: (c) => r.retomar(req("/api/horarios/pausas/retomar", "POST", c, {})) },
  // Calculadoras (E32, decisão 0083): a tela e o conversor pedem cadastros.ver (H1); cada calculadora confere de novo a regra
  // dela no domínio (calculadoras.teste.ts, cargo por cargo). O conversor não grava nada: corpo vazio é recusado depois da permissão.
  { metodo: "GET", caminho: "/api/calculadoras", acao: "cadastros.ver", chamar: (c) => r.verCalculadoras(req("/api/calculadoras", "GET", c)) },
  { metodo: "GET", caminho: "/api/calculadoras/conversor", acao: "cadastros.ver", chamar: (c) => r.verOpcoesDoConversor(req("/api/calculadoras/conversor", "GET", c)) },
  { metodo: "POST", caminho: "/api/calculadoras/conversor", acao: "cadastros.ver", chamar: (c) => r.converterUnidades(req("/api/calculadoras/conversor", "POST", c, {})) },
  // Escala de receita e rendimento (E32 PR 2): cadastros.ver (H1); o R$ do rendimento só com custos.ver, no domínio.
  { metodo: "GET", caminho: "/api/calculadoras/escala", acao: "cadastros.ver", chamar: (c) => r.verOpcoesDaEscala(req("/api/calculadoras/escala", "GET", c)) },
  { metodo: "POST", caminho: "/api/calculadoras/escala", acao: "cadastros.ver", chamar: (c) => r.calcularEscala(req("/api/calculadoras/escala", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/calculadoras/rendimento", acao: "cadastros.ver", chamar: (c) => r.calcularOsFatores(req("/api/calculadoras/rendimento", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/embalagens", acao: "cadastros.ver", chamar: (c) => r.verEmbalagens(req("/api/cadastros/embalagens", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/embalagens", acao: "cadastros.gerenciar", chamar: (c) => r.gravarEmbalagem(req("/api/cadastros/embalagens", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/ingredientes", acao: "cadastros.ver", chamar: (c) => r.verIngredientes(req("/api/cadastros/ingredientes", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/ingredientes", acao: "cadastros.gerenciar", chamar: (c) => r.gravarIngrediente(req("/api/cadastros/ingredientes", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/cadastros/ingredientes/[id]/conversoes", acao: "cadastros.gerenciar", chamar: (c) => r.gravarConversao(req(`/api/cadastros/ingredientes/${INEXISTENTE}/conversoes`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/cadastros/ingredientes/[id]/alergenicos", acao: "cadastros.gerenciar", chamar: (c) => r.gravarAlergenicosDoIngrediente(req(`/api/cadastros/ingredientes/${INEXISTENTE}/alergenicos`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "GET", caminho: "/api/cadastros/alergenicos", acao: "cadastros.ver", chamar: (c) => r.verAlergenicos(req("/api/cadastros/alergenicos", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/alergenicos", acao: "cadastros.gerenciar", chamar: (c) => r.gravarAlergenico(req("/api/cadastros/alergenicos", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/catalogo", acao: "cadastros.gerenciar", chamar: (c) => r.verCatalogo(req("/api/cadastros/catalogo", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/ingredientes/lote", acao: "cadastros.gerenciar", chamar: (c) => r.gravarLote(req("/api/cadastros/ingredientes/lote", "POST", c, [])) },
  { metodo: "POST", caminho: "/api/cadastros/lista-colada", acao: "cadastros.gerenciar", chamar: (c) => r.lerLista(req("/api/cadastros/lista-colada", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/cadastros/importar/conferir", acao: "cadastros.gerenciar", chamar: (c) => r.conferirImportacao(req("/api/cadastros/importar/conferir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/cadastros/importar/gravar", acao: "cadastros.gerenciar", chamar: (c) => r.gravarImportacao(req("/api/cadastros/importar/gravar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/cadastros/importar/modelo", acao: "cadastros.gerenciar", chamar: (c) => r.baixarModeloDePlanilha(req("/api/cadastros/importar/modelo", "GET", c)) },
  { metodo: "GET", caminho: "/api/cadastros/cnpj/[cnpj]", acao: "cadastros.gerenciar", chamar: (c) => r.verCnpj(req("/api/cadastros/cnpj/123", "GET", c), { cnpj: "123" }) },
  { metodo: "GET", caminho: "/api/usuarios", acao: "usuarios.ver", chamar: (c) => r.verUsuarios(req("/api/usuarios", "GET", c)) },
  { metodo: "POST", caminho: "/api/usuarios", acao: "usuarios.gerenciar", chamar: (c) => r.novoUsuario(req("/api/usuarios", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/usuarios/[id]/cargos", acao: "usuarios.gerenciar", chamar: (c) => r.darCargoAoUsuario(req(`/api/usuarios/${INEXISTENTE}/cargos`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "DELETE", caminho: "/api/usuarios/[id]/cargos", acao: "usuarios.gerenciar", chamar: (c) => r.tirarCargoDoUsuario(req(`/api/usuarios/${INEXISTENTE}/cargos`, "DELETE", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/usuarios/[id]/desligar", acao: "usuarios.gerenciar", chamar: (c) => r.desligar(req(`/api/usuarios/${INEXISTENTE}/desligar`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/usuarios/[id]/codigo", acao: "usuarios.gerenciar", chamar: (c) => r.codigoDoUsuario(req(`/api/usuarios/${INEXISTENTE}/codigo`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/usuarios/[id]/desbloquear-codigo", acao: "codigos.desbloquear", chamar: (c) => r.desbloquearCodigoDoUsuario(req(`/api/usuarios/${INEXISTENTE}/desbloquear-codigo`, "POST", c, {}), { id: INEXISTENTE }) },
  // CPF da pessoa (decisão 0063): ver inteiro e informar/corrigir, só quem cadastra funcionários.
  { metodo: "POST", caminho: "/api/usuarios/[id]/cpf/ver", acao: "usuarios.gerenciar", chamar: (c) => r.verCpfDoFuncionario(req(`/api/usuarios/${INEXISTENTE}/cpf/ver`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/usuarios/[id]/cpf", acao: "usuarios.gerenciar", chamar: (c) => r.definirCpfDoFuncionario(req(`/api/usuarios/${INEXISTENTE}/cpf`, "POST", c, {}), { id: INEXISTENTE }) },
  // Decisão 0062: a chave "Desconto de funcionário" (alvo inexistente: nada muda).
  { metodo: "POST", caminho: "/api/usuarios/[id]/desconto", acao: "funcionarios.desconto", chamar: (c) => r.descontoDoUsuario(req(`/api/usuarios/${INEXISTENTE}/desconto`, "POST", c, { ligado: true }), { id: INEXISTENTE }) },
  // Definir nova senha de outra pessoa (decisão 0011, 19/12/2026): só o sócio investidor e o programador.
  { metodo: "POST", caminho: "/api/usuarios/[id]/nova-senha", acao: "usuarios.nova_senha", chamar: (c) => r.definirNovaSenhaDoUsuario(req(`/api/usuarios/${INEXISTENTE}/nova-senha`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/usuarios/[id]/reiniciar-segundo-fator", acao: "usuarios.gerenciar", chamar: (c) => r.reiniciarSegundoFatorDoUsuario(req(`/api/usuarios/${INEXISTENTE}/reiniciar-segundo-fator`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "GET", caminho: "/api/auditoria", acao: "auditoria.ver", chamar: (c) => r.verAuditoria(req("/api/auditoria?limite=1", "GET", c)) },
  { metodo: "GET", caminho: "/api/estacoes", acao: "estacoes.ver", chamar: (c) => r.verEstacoes(req("/api/estacoes", "GET", c)) },
  { metodo: "POST", caminho: "/api/estacoes", acao: "estacoes.gerenciar", chamar: (c) => r.cadastrarEsteAparelho(req("/api/estacoes", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estacoes/[id]/revogar", acao: "estacoes.gerenciar", chamar: (c) => r.revogar(req(`/api/estacoes/${INEXISTENTE}/revogar`, "POST", c, {}), { id: INEXISTENTE }) },
  // Totens de autoatendimento (decisão 0066, PR T1a, H35): sócios, administrador e programador. Corpo vazio (cadastrar recusa
  // sem o nome) e alvo inexistente: nada muda.
  { metodo: "GET", caminho: "/api/totens", acao: "totens.gerenciar", chamar: (c) => r.verTotens(req("/api/totens", "GET", c)) },
  { metodo: "POST", caminho: "/api/totens", acao: "totens.gerenciar", chamar: (c) => r.novoTotem(req("/api/totens", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/totens/[id]/codigo", acao: "totens.gerenciar", chamar: (c) => r.novoCodigoDoTotem(req(`/api/totens/${INEXISTENTE}/codigo`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/totens/[id]/revogar", acao: "totens.gerenciar", chamar: (c) => r.revogarOTotem(req(`/api/totens/${INEXISTENTE}/revogar`, "POST", c, {}), { id: INEXISTENTE }) },
  // A maquininha de cada totem (Totem T5-2b, H292): a mesma ação de quem gerencia os totens.
  { metodo: "GET", caminho: "/api/totens/maquininhas", acao: "totens.gerenciar", chamar: (c) => r.verMaquininhas(req("/api/totens/maquininhas", "GET", c)) },
  {
    metodo: "POST",
    caminho: "/api/totens/[id]/maquininha",
    acao: "totens.gerenciar",
    chamar: (c) => r.ligarMaquininha(req(`/api/totens/${INEXISTENTE}/maquininha`, "POST", c, { terminal: "NEWLAND_N950__N950NCB123456789" }), { id: INEXISTENTE }),
  },
  {
    metodo: "POST",
    caminho: "/api/totens/[id]/maquininha/desligar",
    acao: "totens.gerenciar",
    chamar: (c) => r.desligarMaquininha(req(`/api/totens/${INEXISTENTE}/maquininha/desligar`, "POST", c, {}), { id: INEXISTENTE }),
  },
  // "Simular pagamento (teste)" do Pix do totem (decisão 0066, H310): a mesma ação de quem gerencia os totens. Alvo inexistente.
  { metodo: "GET", caminho: "/api/totens/pix", acao: "totens.gerenciar", chamar: (c) => r.verPixDosTotens(req("/api/totens/pix", "GET", c)) },
  {
    metodo: "POST",
    caminho: "/api/totens/pix/[id]/simular",
    acao: "totens.gerenciar",
    chamar: (c) => r.simularPixDoTotem(req(`/api/totens/pix/${INEXISTENTE}/simular`, "POST", c, {}), { id: INEXISTENTE }),
  },
  { metodo: "GET", caminho: "/api/tvs", acao: "tvs.gerenciar", chamar: (c) => r.verTvs(req("/api/tvs", "GET", c)) },
  { metodo: "POST", caminho: "/api/tvs", acao: "tvs.gerenciar", chamar: (c) => r.novaTv(req("/api/tvs", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/tvs/[id]/codigo", acao: "tvs.gerenciar", chamar: (c) => r.novoCodigoDaTv(req(`/api/tvs/${INEXISTENTE}/codigo`, "POST", c, {}), { id: INEXISTENTE }) },
  // O vídeo das TVs de produtos pelo pendrive (E34, decisão 0080): a mesma ação das TVs de senhas.
  { metodo: "GET", caminho: "/api/tvs/pendrive", acao: "tvs.gerenciar", chamar: (c) => r.verProdutosParaOPendrive(req("/api/tvs/pendrive", "GET", c)) },
  { metodo: "GET", caminho: "/api/tvs/pendrive/foto/[id]", acao: "tvs.gerenciar", chamar: (c) => r.verFotoParaOPendrive(req(`/api/tvs/pendrive/foto/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/tvs/[id]/revogar", acao: "tvs.gerenciar", chamar: (c) => r.revogarATv(req(`/api/tvs/${INEXISTENTE}/revogar`, "POST", c, {}), { id: INEXISTENTE }) },
  // Aparelho liberado pelo QR do sócio (decisão 0075): a situação e a leitura do QR são públicas (o aparelho novo ainda não
  // entrou; testes em aparelho-liberado-api.teste.ts); o resto pede a ação. Corpo vazio é recusado depois da permissão.
  { metodo: "GET", caminho: "/api/aparelho", acao: "publica" },
  { metodo: "POST", caminho: "/api/aparelho/liberar", acao: "publica" },
  { metodo: "POST", caminho: "/api/aparelho/este", acao: "aparelhos.liberar", chamar: (c) => r.liberarOEsteAparelho(req("/api/aparelho/este", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/aparelhos", acao: "aparelhos.gerenciar", chamar: (c) => r.verAparelhos(req("/api/aparelhos", "GET", c)) },
  { metodo: "POST", caminho: "/api/aparelhos/qr", acao: "aparelhos.liberar", chamar: (c) => r.novoQrDeAparelho(req("/api/aparelhos/qr", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/aparelhos/qr/[id]", acao: "aparelhos.liberar", chamar: (c) => r.verOQrDeAparelho(req(`/api/aparelhos/qr/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/aparelhos/qr/[id]/cancelar", acao: "aparelhos.liberar", chamar: (c) => r.cancelarOQrDeAparelho(req(`/api/aparelhos/qr/${INEXISTENTE}/cancelar`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/aparelhos/[id]/revogar", acao: "aparelhos.gerenciar", chamar: (c) => r.revogarOAparelho(req(`/api/aparelhos/${INEXISTENTE}/revogar`, "POST", c, {}), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/aparelhos/portao", acao: "aparelhos.gerenciar", chamar: (c) => r.mudarOPortaoDosAparelhos(req("/api/aparelhos/portao", "POST", c, {})) },
  // Estoque (E09, decisão 0027). AREA = cuidar de alguma área (cozinha ou salão).
  { metodo: "GET", caminho: "/api/estoque", ...AREA, chamar: (c) => r.verPainelDoEstoque(req("/api/estoque?area=inventada", "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/item", ...AREA, chamar: (c) => r.verItemDoEstoque(req(`/api/estoque/item?ingredienteId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/item/historico", ...AREA, chamar: (c) => r.verHistoricoDoItem(req(`/api/estoque/item/historico?ingredienteId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/quem-recebe", ...AREA, chamar: (c) => r.verQuemRecebe(req("/api/estoque/quem-recebe?area=inventada", "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/entradas", ...AREA, chamar: (c) => r.verEntradas(req("/api/estoque/entradas?limite=1&desde=2000-01-01&ate=2000-01-01", "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/entradas", ...AREA, chamar: (c) => r.darEntrada(req("/api/estoque/entradas", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/entradas/custo", acao: "custos.ver", chamar: (c) => r.corrigirCusto(req("/api/estoque/entradas/custo", "POST", c, {})) },
  // As escolhas do "já pago" na entrada (E30 PR 6b, H12): quem vê os custos (o gerente informa e não vê a conta).
  { metodo: "GET", caminho: "/api/estoque/entradas/pago", acao: "custos.ver", chamar: (c) => r.verOpcoesDoJaPago(req("/api/estoque/entradas/pago", "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/entradas/foto", ...AREA, chamar: (c) => r.enviarFotoDaNota(req("/api/estoque/entradas/foto", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/entradas/foto/[id]", ...AREA, chamar: (c) => r.verFotoDaNota(req(`/api/estoque/entradas/foto/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/estoque/transferir", ...AREA, chamar: (c) => r.transferirNoEstoque(req("/api/estoque/transferir", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/recebimentos", ...AREA, chamar: (c) => r.verRecebimentos(req("/api/estoque/recebimentos?area=inventada", "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/recebimentos/confirmar", ...AREA, chamar: (c) => r.confirmarUmRecebimento(req("/api/estoque/recebimentos/confirmar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/recebimentos/recusar", ...AREA, chamar: (c) => r.recusarUmRecebimento(req("/api/estoque/recebimentos/recusar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/perda", ...AREA, chamar: (c) => r.lancarPerda(req("/api/estoque/perda", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/bloquear", ...AREA, chamar: (c) => r.bloquearNoEstoque(req("/api/estoque/bloquear", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/desbloquear", ...AREA, chamar: (c) => r.desbloquearNoEstoque(req("/api/estoque/desbloquear", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/produzir", ...AREA, chamar: (c) => r.produzirUmPreparo(req("/api/estoque/produzir", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/desfazer", acao: "estoque.desfazer", chamar: (c) => r.desfazerUmMovimento(req("/api/estoque/desfazer", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/saldo-inicial", ...AREA, chamar: (c) => r.saldoInicialDaPlanilha(req("/api/estoque/saldo-inicial", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/contagens", ...AREA, chamar: (c) => r.verContagens(req("/api/estoque/contagens?situacao=inventada", "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/contagens", ...AREA, chamar: (c) => r.novaContagem(req("/api/estoque/contagens", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/contagens/rapida", ...AREA, chamar: (c) => r.contagemRapida(req("/api/estoque/contagens/rapida", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/contagens/[id]", ...AREA, chamar: (c) => r.verUmaContagem(req(`/api/estoque/contagens/${INEXISTENTE}`, "GET", c), { id: INEXISTENTE }) },
  { metodo: "POST", caminho: "/api/estoque/contagens/contar", ...AREA, chamar: (c) => r.contarItem(req("/api/estoque/contagens/contar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/contagens/fechar", ...AREA, chamar: (c) => r.fecharUmaContagem(req("/api/estoque/contagens/fechar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/contagens/cancelar", ...AREA, chamar: (c) => r.cancelarUmaContagem(req("/api/estoque/contagens/cancelar", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/relatorios/perdas", ...CUSTOS, chamar: (c) => r.verRelatorioDePerdas(req("/api/estoque/relatorios/perdas", "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/relatorios/contagens", ...CUSTOS, chamar: (c) => r.verRelatorioDeContagens(req("/api/estoque/relatorios/contagens", "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/relatorios/valor", ...CUSTOS, tambem: ["custos.ver"], chamar: (c) => r.verValorDoEstoque(req("/api/estoque/relatorios/valor", "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/em-risco", acao: "custos.ver", chamar: (c) => r.verDinheiroEmRisco(req("/api/estoque/em-risco", "GET", c)) },
  // Etiqueta do lote (ideia nº 16).
  { metodo: "GET", caminho: "/api/estoque/etiqueta", ...AREA, chamar: (c) => r.verLotePelaEtiqueta(req("/api/estoque/etiqueta?etiqueta=ZZZ-999", "GET", c)) },
  { metodo: "POST", caminho: "/api/cadastros/etiqueta", acao: "cadastros.gerenciar", chamar: (c) => r.gravarCodigoDaEtiqueta(req("/api/cadastros/etiqueta", "POST", c, { ingredienteId: Number(INEXISTENTE), codigo: "ZZZ" })) },
  // Linhas de reposição (E10 parte 1, decisão 0029).
  { metodo: "GET", caminho: "/api/estoque/linhas", ...AREA, chamar: (c) => r.verLinhasDoItem(req(`/api/estoque/linhas?ingredienteId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/linhas", ...AREA, chamar: (c) => r.gravarLinhas(req("/api/estoque/linhas", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/margem", acao: "compras.gerenciar", chamar: (c) => r.verMargemDoDelivery(req(`/api/estoque/margem?ingredienteId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/margem", acao: "compras.gerenciar", chamar: (c) => r.gravarMargemDoDelivery(req("/api/estoque/margem", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/linhas/sugestao", ...AREA, chamar: (c) => r.verSugestaoDeLinhas(req(`/api/estoque/linhas/sugestao?ingredienteId=${INEXISTENTE}`, "GET", c)) },
  // Tela Reposição (decisão 0042, parte 6): a mesma permissão das compras; o valor sugerido só com custos.ver (reposicao.teste.ts).
  { metodo: "GET", caminho: "/api/estoque/reposicao", acao: "compras.gerenciar", chamar: (c) => r.verReposicao(req("/api/estoque/reposicao?area=inventada", "GET", c)) },
  // Potes de sorvete da 60 Sabores (E21 parte 2, decisão 0045): quem cuida dos potes (estoque.salao) opera; o pedido à
  // franquia é de quem compra (compras.gerenciar). Testes do domínio em potes-de-sorvete.teste.ts.
  { metodo: "GET", caminho: "/api/estoque/sorvete", acao: "estoque.salao", chamar: (c) => r.verPotesDeSorvete(req("/api/estoque/sorvete", "GET", c)) },
  { metodo: "POST", caminho: "/api/estoque/sorvete/sabores", acao: "estoque.salao", chamar: (c) => r.gravarSaborDeSorvete(req("/api/estoque/sorvete/sabores", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/sorvete/receber", acao: "estoque.salao", chamar: (c) => r.receberPotesDeSorvete(req("/api/estoque/sorvete/receber", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/sorvete/trocar", acao: "estoque.salao", chamar: (c) => r.trocarPoteDeSorvete(req("/api/estoque/sorvete/trocar", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/sorvete/acabou", acao: "estoque.salao", chamar: (c) => r.poteDeSorveteAcabou(req("/api/estoque/sorvete/acabou", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/sorvete/perda", acao: "estoque.salao", chamar: (c) => r.perderPotesDeSorvete(req("/api/estoque/sorvete/perda", "POST", c, {})) },
  { metodo: "POST", caminho: "/api/estoque/sorvete/contagem", acao: "estoque.salao", chamar: (c) => r.contarPotesDeSorvete(req("/api/estoque/sorvete/contagem", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estoque/sorvete/consumo", acao: "estoque.salao", chamar: (c) => r.verConsumoDeSorvete(req("/api/estoque/sorvete/consumo?periodo=dia", "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/sorvete/movimentos", acao: "estoque.salao", chamar: (c) => r.verMovimentosDoSabor(req(`/api/estoque/sorvete/movimentos?saborId=${INEXISTENTE}`, "GET", c)) },
  { metodo: "GET", caminho: "/api/estoque/sorvete/pedido", acao: "compras.gerenciar", chamar: (c) => r.verPedidoAFranquia(req("/api/estoque/sorvete/pedido", "GET", c)) },
  // Fechamento do dia da sorveteria (E21 parte 3, decisão 0046): supervisor e gerência lançam; o valor de volta só com o
  // faturamento (testes do domínio em sorveteria-dia.teste.ts).
  { metodo: "GET", caminho: "/api/sorveteria/dia", acao: "sorveteria.lancar", chamar: (c) => r.verDiaDaSorveteria(req("/api/sorveteria/dia", "GET", c)) },
  { metodo: "POST", caminho: "/api/sorveteria/dia", acao: "sorveteria.lancar", chamar: (c) => r.lancarODiaDaSorveteria(req("/api/sorveteria/dia", "POST", c, {})) },
  { metodo: "GET", caminho: "/api/estacao", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/entrar", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/ativar", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/sair", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/estender", acao: "estacao" },
  // Entrega à produção (E11 parte 2): a tela busca a fila e confirma o recebimento pelo token dela.
  { metodo: "POST", caminho: "/api/estacao/tickets/recebidos", acao: "estacao" },
  // Telas da produção (E14): o tablet pelo token; tocar exige producao.operar de quem está ativo.
  { metodo: "GET", caminho: "/api/estacao/producao", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/producao/tocar", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/producao/enviar", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/producao/desfazer", acao: "estacao" },
  { metodo: "POST", caminho: "/api/estacao/producao/prioridade", acao: "estacao" },
];

/** Entra pela API como a pessoa faria, passando o segundo fator quando o cargo exige. */
async function entrarComo(login: string): Promise<string> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return cookie;
  // Em teste a mesma pessoa entra várias vezes em 30 s: zera o segundo fator dela direto no banco.
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const novo = await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}));
  expect(novo.status).toBe(200);
  const { segredo, qrSvg } = (await novo.json()) as { segredo: string; qrSvg: string };
  expect(qrSvg).toMatch(/^<svg/);
  const codigo = TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });
  const ok = await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo }));
  expect(ok.status).toBe(200);
  return cookie;
}

const loginDo = (cargo: string) => cargo.replace("_", ".");

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  await semear(db);
  // As rotas rodam no papel da gestão (`erp_app`), com as MESMAS permissões que a implantação aplica
  // (PERMISSOES_DAS_TABELAS), e não como superusuário (decisão 0014, "Limites conhecidos"). Isso cobre o que a matriz
  // executa de verdade: o login, a sessão e o segundo fator, a gravação na auditoria, as leituras e o que cada rota faz
  // ANTES de validar o corpo. NÃO cobre as gravações: as rotas de escrita são chamadas com corpo vazio ou alvo inexistente
  // e param na validação antes do SQL (o revisor pôs um DELETE sem permissão dentro de uma rota de gravação e a matriz
  // continuou verde). Gravação nova sem permissão ainda só aparece na homologação; pendência aberta na 0014.
  // `db` (o dono) só prepara e confere.
  app = await bancoDoPapel(db, "erp_app");
  r.usarBanco(() => app);
});
afterAll(async () => {
  await app?.destroy();
  await db.destroy();
});

describe("o papel das rotas neste teste", () => {
  it("é o erp_app, sem superusuário: apagar a auditoria (só de inserção) é recusado pelo banco", async () => {
    const quem = (await sql<{ papel: string; super: boolean }>`SELECT current_user AS papel, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super`.execute(app)).rows[0]!;
    expect(quem).toEqual({ papel: "erp_app", super: false });
    const e = await sql`DELETE FROM auditoria WHERE id = 0`.execute(app).then(
      () => "aceito",
      (x: { code?: string }) => x.code,
    );
    expect(e).toBe("42501");
  });
});

describe("matriz pela API: cada cargo x cada rota protegida", () => {
  const protegidas = ROTAS.filter((x): x is Rota & { acao: Acao; chamar: Chamada } => !!x.chamar);

  it.each(CARGOS)("%s: o que não é do cargo volta 403 e fica registrado; o que é do cargo passa", async (cargo) => {
    const cookie = await entrarComo(loginDo(cargo));
    const eu = (await (await r.quemSouEu(req("/api/eu", "GET", cookie))).json()) as { id: number; acoes: string[] };
    for (const rota of protegidas) {
      const acoes = [rota.acao, ...(rota.ou ?? [])];
      const tambem = rota.tambem ?? [];
      const permitido = acoes.some((x) => pode(cargo, x)) && tambem.every((x) => pode(cargo, x));
      expect(acoes.some((x) => eu.acoes.includes(x)) && tambem.every((x) => eu.acoes.includes(x)), `${cargo} menu ${acoes.join(" ou ")}`).toBe(permitido);
      const antes = await db.selectFrom("auditoria").select((eb) => eb.fn.max("id").as("max")).executeTakeFirstOrThrow();
      const resposta = await rota.chamar(cookie);
      const nome = `${cargo} ${rota.metodo} ${rota.caminho}`;
      if (permitido) {
        expect([401, 403, 500], nome).not.toContain(resposta.status);
      } else {
        expect(resposta.status, nome).toBe(403);
        const recusa = await db
          .selectFrom("auditoria")
          .select(["usuario_id", "resultado"])
          .where("id", ">", antes.max ?? "0")
          .where("acao", "in", [...acoes, ...tambem])
          .executeTakeFirst();
        expect(recusa, `${nome}: recusa registrada`).toEqual({ usuario_id: eu.id, resultado: "recusado" });
      }
    }
  });

  it("consulta de avisos vinda de outro site é recusada (ela grava a entrega)", async () => {
    const cookie = await entrarComo("caixa");
    const pedido = req("/api/avisos", "GET", cookie);
    pedido.headers.set("sec-fetch-site", "cross-site");
    expect((await r.verAvisos(pedido)).status).toBe(403);
    expect((await r.verAvisos(req("/api/avisos", "GET", cookie))).status).toBe(200);
    const central = req("/api/avisos/central", "GET", cookie);
    central.headers.set("sec-fetch-site", "cross-site");
    expect((await r.verCentralDeAlertas(central)).status).toBe(403);
    expect((await r.verCentralDeAlertas(req("/api/avisos/central", "GET", cookie))).status).toBe(200);
  });

  it("Dar ciência sem caixa.conferir: 403 e a recusa registrada uma vez só", async () => {
    const cookie = await entrarComo("supervisor");
    const eu = (await (await r.quemSouEu(req("/api/eu", "GET", cookie))).json()) as { id: number };
    const alvo = "424242";
    const resposta = await r.darCienciaNoAviso(req(`/api/avisos/${alvo}/ciencia`, "POST", cookie, { justificativa: "Conferi com o operador." }), { id: alvo });
    expect(resposta.status).toBe(403);
    const n = await db.selectFrom("auditoria").select((eb) => eb.fn.countAll<string>().as("n")).where("usuario_id", "=", eu.id).where("acao", "=", "caixa.conferir").where("alvo_id", "=", alvo).executeTakeFirstOrThrow();
    expect(Number(n.n)).toBe(1);
  });

  it("busca geral: todo cargo busca; vinda de outro site, termo vazio ou longo demais é recusado; o caixa não acha pessoas", async () => {
    const cookie = await entrarComo("caixa");
    expect((await r.buscarGeral(req("/api/busca?q=", "GET", cookie))).status).toBe(400);
    expect((await r.buscarGeral(req(`/api/busca?q=${"a".repeat(61)}`, "GET", cookie))).status).toBe(400);
    const deFora = req("/api/busca?q=teste", "GET", cookie);
    deFora.headers.set("sec-fetch-site", "cross-site");
    expect((await r.buscarGeral(deFora)).status).toBe(403);
    const ok = await r.buscarGeral(req("/api/busca?q=teste", "GET", cookie));
    expect(ok.status).toBe(200);
    const corpo = (await ok.json()) as { grupos: { codigo: string }[] };
    expect(corpo.grupos.map((g) => g.codigo)).not.toContain("pessoas");
  });

  it("Ligar minha conta da loja online: o contador externo recebe 403 (ler e gerar, mesmo com o corpo certo), nada gravado, a recusa na auditoria e sem a ação em /api/eu (decisão 0062, H7)", async () => {
    const cookie = await entrarComo("contador");
    const eu = (await (await r.quemSouEu(req("/api/eu", "GET", cookie))).json()) as { id: number; acoes: string[] };
    expect(eu.acoes).not.toContain("loja_online.ligar_minha_conta");
    const antes = await db.selectFrom("auditoria").select((eb) => eb.fn.max("id").as("max")).executeTakeFirstOrThrow();
    expect((await r.verMeuCodigoDaLoja(req("/api/eu/loja-online", "GET", cookie))).status).toBe(403);
    const gerar = await r.gerarCodigoDaLoja(req("/api/eu/loja-online/codigo", "POST", cookie, {}));
    expect(gerar.status).toBe(403);
    expect(((await gerar.json()) as { mensagem: string }).mensagem).toBe("Seu cargo não permite esta ação.");
    const recusas = await db
      .selectFrom("auditoria")
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("id", ">", antes.max ?? "0")
      .where("usuario_id", "=", eu.id)
      .where("acao", "=", "loja_online.ligar_minha_conta")
      .where("resultado", "=", "recusado")
      .executeTakeFirstOrThrow();
    expect(Number(recusas.n)).toBe(2);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_funcionario WHERE usuario_id = ${eu.id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("Reposição: quem compra recebe a lista com o valor sugerido; quem cuida da cozinha (sem compras) é recusado", async () => {
    const gerente = await entrarComo("gerente");
    const resp = await r.verReposicao(req("/api/estoque/reposicao", "GET", gerente));
    expect(resp.status).toBe(200);
    const corpo = (await resp.json()) as { podeVerCusto: boolean; diasDoRitmo: number; itens: unknown[] };
    expect(corpo.podeVerCusto).toBe(true);
    expect(corpo.diasDoRitmo).toBe(28);
    expect(Array.isArray(corpo.itens)).toBe(true);
    expect((await r.verReposicao(req("/api/estoque/reposicao", "GET", await entrarComo("cozinheira")))).status).toBe(403);
    expect((await r.verReposicao(req("/api/estoque/reposicao?area=inventada", "GET", gerente))).status).toBe(400);
  });

  it("lista de Produtos: custo e margem só para quem tem custos.ver; ação em massa com limite de 100 produtos", async () => {
    const supervisor = await entrarComo("supervisor");
    const semCusto = await r.verListaDeProdutos(req("/api/cadastros/produtos/lista", "GET", supervisor));
    expect(semCusto.status).toBe(200);
    const texto = await semCusto.text();
    expect(texto).toContain('"linhas"');
    expect(texto).not.toMatch(/"custo"|custoCentavos|custoPb|limiteCustoPb/);
    const gerente = await entrarComo("gerente");
    const comCusto = (await (await r.verListaDeProdutos(req("/api/cadastros/produtos/lista", "GET", gerente))).json()) as { podeVerCusto: boolean; linhas: { custo?: unknown }[] };
    expect(comCusto.podeVerCusto).toBe(true);
    expect(comCusto.linhas.every((l) => l.custo !== undefined)).toBe(true);
    // 101 produtos: recusado pelo zod (400); corpo grande demais: recusado antes de ler (413 ou 400).
    const muitos = Array.from({ length: 101 }, (_, i) => i + 1);
    expect((await r.produtosEmMassa(req("/api/cadastros/produtos/em-massa", "POST", gerente, { acao: "tirar_de_venda", ids: muitos }))).status).toBe(400);
    const enorme = await r.produtosEmMassa(req("/api/cadastros/produtos/em-massa", "POST", gerente, { acao: "tirar_de_venda", ids: Array.from({ length: 2000 }, (_, i) => i + 1) }));
    expect([400, 413]).toContain(enorme.status);
    expect((await r.desfazerProdutosEmMassa(req("/api/cadastros/produtos/em-massa/desfazer", "POST", gerente, { lote: "00000000-0000-4000-8000-000000000000" }))).status).toBe(404);
  });

  it("prévia da ficha: corpo limitado (cabe a receita no máximo: 80 itens, 40 etapas; grande demais é recusado)", async () => {
    const gerente = await entrarComo("gerente");
    // A maior receita que o servidor aceita, com acentos (2 bytes) nos textos: passa do limite de leitura e chega à
    // regra (a ficha não existe: 404), sem ser cortada pelo tamanho.
    const texto = (n: number) => "ã".repeat(n);
    const maxima = {
      id: Number(INEXISTENTE),
      receita: {
        rende: "1",
        observacoes: texto(2000),
        motivo: texto(200),
        itens: Array.from({ length: 80 }, (_, i) => ({ ingredienteId: 900000 + i, quantidade: "1234567890.1234", opcional: true, medidaCaseira: texto(60), observacao: texto(120) })),
        etapas: Array.from({ length: 40 }, () => ({ texto: texto(500), minutos: 1440 })),
        equipamentos: Array.from({ length: 20 }, (_, i) => `${texto(58)}${String(i).padStart(2, "0")}`),
        pendencias: Array.from({ length: 30 }, (_, i) => `${texto(196)}${String(i).padStart(4, "0")}`),
      },
    };
    expect(Buffer.byteLength(JSON.stringify(maxima))).toBeLessThan(r.LIMITE_DA_PREVIA_DA_FICHA);
    expect((await r.verPreviaDaFicha(req("/api/fichas/previa", "POST", gerente, maxima))).status).toBe(404);
    // Grande demais: recusado antes de chegar à regra, com a mensagem do limite.
    const enorme = await r.verPreviaDaFicha(
      req("/api/fichas/previa", "POST", gerente, { id: Number(INEXISTENTE), receita: { rende: "1", itens: [], observacoes: "x".repeat(r.LIMITE_DA_PREVIA_DA_FICHA) } }),
    );
    expect(enorme.status).toBe(413);
    expect(((await enorme.json()) as { mensagem: string }).mensagem).toContain("Receita grande demais");
  });

  it("sem sessão: toda rota protegida volta 401", async () => {
    for (const rota of protegidas) expect((await rota.chamar("")).status, rota.caminho).toBe(401);
    expect((await r.quemSouEu(req("/api/eu", "GET"))).status).toBe(401);
    expect((await r.verAvisos(req("/api/avisos", "GET"))).status).toBe(401);
    expect((await r.marcarAvisosVistos(req("/api/avisos/vistos", "POST", undefined, { ids: [1] }))).status).toBe(401);
    expect((await r.resolverUmAviso(req("/api/avisos/1/resolver", "POST", undefined, {}), { id: "1" })).status).toBe(401);
    expect((await r.verCentralDeAlertas(req("/api/avisos/central", "GET"))).status).toBe(401);
    expect((await r.desfazerUmAviso(req("/api/avisos/1/desfazer", "POST", undefined, {}), { id: "1" })).status).toBe(401);
    expect((await r.buscarGeral(req("/api/busca?q=caixa", "GET"))).status).toBe(401);
    expect((await r.verMeuTurno(req("/api/eu/turno", "GET"))).status).toBe(401);
    expect((await r.continuarMeuTurno(req("/api/eu/turno", "POST", undefined, {}))).status).toBe(401);
    expect((await r.verMeuMenu(req("/api/eu/menu", "GET"))).status).toBe(401);
    expect((await r.mudarMeuMenu(req("/api/eu/menu", "POST", undefined, { visitou: "/" }))).status).toBe(401);
  });

  // O financeiro e o contador também (decisão 0041, item 9; revisão do PR 473, B2).
  for (const login of ["administrador", "financeiro", "contador"]) {
    it(`${login} que só digitou a senha (sem o segundo fator) é barrado em tudo`, async () => {
      const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
      const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
      const eu = (await (await r.quemSouEu(req("/api/eu", "GET", cookie))).json()) as { segundoFator: string; acoes: string[] };
      expect(eu.segundoFator).toBe("pendente");
      expect(eu.acoes).toEqual([]);
      for (const rota of protegidas) expect((await rota.chamar(cookie)).status, `${login} ${rota.caminho}`).toBe(401);
    });
  }

  it("toda rota de app/api está na lista acima (rota nova sem teste de cargo quebra o CI)", () => {
    const raiz = join(import.meta.dirname, "..", "app", "api");
    const achadas: string[] = [];
    const andar = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        const caminho = join(dir, nome);
        if (statSync(caminho).isDirectory()) andar(caminho);
        else if (nome === "route.ts") {
          const url = "/api/" + relative(raiz, dir).split("\\").join("/");
          for (const m of readFileSync(caminho, "utf8").matchAll(/(?:export (?:const|async function|function) | as )(GET|POST|DELETE|PUT|PATCH)\b/g)) achadas.push(`${m[1]} ${url}`);
        }
      }
    };
    andar(raiz);
    expect(achadas.sort()).toEqual(ROTAS.map((x) => `${x.metodo} ${x.caminho}`).sort());
  });

  it("os endereços que nenhuma tela chamava não existem mais (faxina, item 52)", () => {
    const raiz = join(import.meta.dirname, "..", "app", "api");
    for (const c of ["estoque/repor", "pedidos/estimativa", "treino/acompanhamento", "site/pagina/versao", "estacao/tickets"]) expect(existsSync(join(raiz, c, "route.ts")), c).toBe(false);
    // O recebimento dos tickets é outro endereço, e o tablet usa.
    expect(existsSync(join(raiz, "estacao/tickets/recebidos/route.ts"))).toBe(true);
  });
});

describe("estação pela API (cookie do tablet)", () => {
  it("gerente cadastra o aparelho; o cookie da estação sai HttpOnly; cozinheira entra com o código; sessão de pessoa não serve como estação", async () => {
    const gerente = await entrarComo("gerente.geral");
    const cad = await r.cadastrarEsteAparelho(req("/api/estacoes", "POST", gerente, { nome: "Chapa API" }));
    expect(cad.status).toBe(201);
    const setCookie = cad.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^erp_estacao=.+HttpOnly/);
    expect(JSON.stringify(await cad.json())).not.toMatch(/token/);
    const tablet = setCookie.split(";")[0]!;
    // A sessão do gestor no tablet foi encerrada na mesma resposta.
    expect(cad.headers.getSetCookie().some((c) => /^erp_sessao=;.*Max-Age=0/.test(c))).toBe(true);
    expect((await r.quemSouEu(req("/api/eu", "GET", gerente))).status).toBe(401);

    const tela = (await (await r.telaEstacao(req("/api/estacao", "GET", tablet))).json()) as { pessoas: { id: number; nome: string; cargo: string }[]; podeOperar: boolean };
    expect(tela.podeOperar).toBe(false);
    // O tablet recebe só o que usa (podeOperar), nunca a lista de permissões do cargo (decisão 0064).
    expect(tela).not.toHaveProperty("acoes");
    const coz = tela.pessoas.find((p) => p.nome === "Teste cozinheira")!;
    expect((await r.entrarEstacao(req("/api/estacao/entrar", "POST", tablet, { usuarioId: coz.id, codigo: CODIGO_DE_TESTE }))).status).toBe(200);
    const depois = (await (await r.telaEstacao(req("/api/estacao", "GET", tablet))).json()) as Record<string, unknown>;
    expect(depois.podeOperar).toBe(true);
    expect(depois).not.toHaveProperty("acoes");
    expect(JSON.stringify(depois)).not.toMatch(/usuarios\.ver|producao\.operar/);

    expect((await r.telaEstacao(req("/api/estacao", "GET", await entrarComo("gerente.geral")))).status).toBe(401);
    // Recebimento dos tickets: só com o cookie do tablet.
    expect((await r.ticketsRecebidosEstacao(req("/api/estacao/tickets/recebidos", "POST", "erp_estacao=inventado", { ticketIds: [1] }))).status).toBe(401);
    expect((await r.ticketsRecebidosEstacao(req("/api/estacao/tickets/recebidos", "POST", tablet, { ticketIds: [] }))).status).toBe(400);
    const nenhum = await r.ticketsRecebidosEstacao(req("/api/estacao/tickets/recebidos", "POST", tablet, { ticketIds: [2147483647] }));
    expect(nenhum.status).toBe(200);
    expect(await nenhum.json()).toEqual({ confirmados: [] });
    expect((await r.entrarEstacao(req("/api/estacao/entrar", "POST", "erp_estacao=inventado", { usuarioId: coz.id, codigo: CODIGO_DE_TESTE }))).status).toBe(401);
    // O cookie do tablet não abre as rotas da gestão.
    expect((await r.verUsuarios(req("/api/usuarios", "GET", tablet))).status).toBe(401);
  });

  it("código errado 3 vezes: 429 na terceira", async () => {
    const gerente = await entrarComo("gerente.geral");
    const tablet = ((await r.cadastrarEsteAparelho(req("/api/estacoes", "POST", gerente, { nome: "Fritura API" }))).headers.get("set-cookie") ?? "").split(";")[0]!;
    const tela = (await (await r.telaEstacao(req("/api/estacao", "GET", tablet))).json()) as { pessoas: { id: number; nome: string; cargo: string }[] };
    const aux = tela.pessoas.find((p) => p.nome === "Teste auxiliar cozinha")!;
    const tentar = () => r.entrarEstacao(req("/api/estacao/entrar", "POST", tablet, { usuarioId: aux.id, codigo: "0000" }));
    expect((await tentar()).status).toBe(401);
    expect((await tentar()).status).toBe(401);
    expect((await tentar()).status).toBe(429);
    const sup = await entrarComo("supervisor");
    const avisos = (await (await r.verAvisos(req("/api/avisos", "GET", sup))).json()) as { tipo: string }[];
    expect(avisos.some((a) => a.tipo === "codigo_bloqueado")).toBe(true);
    expect((await r.desbloquearCodigoDoUsuario(req(`/api/usuarios/${aux.id}/desbloquear-codigo`, "POST", sup, {}), { id: String(aux.id) })).status).toBe(200);
  });
});

describe("cargo ativo pela API", () => {
  it("trocar para um cargo que a pessoa não tem: 403", async () => {
    const cookie = await entrarComo("caixa");
    expect((await r.trocarCargo(req("/api/eu/cargo", "POST", cookie, { cargo: "dono" }))).status).toBe(403);
    expect((await r.trocarCargo(req("/api/eu/cargo", "POST", cookie, { cargo: "caixa" }))).status).toBe(200);
  });
});
