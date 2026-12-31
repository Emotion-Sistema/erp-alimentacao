/**
 * Matriz de permissões (RC-12, decisão 0011). A tabela ESPERADA está escrita aqui à parte,
 * de propósito: mudar a matriz exige mudar o código e este teste no mesmo PR (skill
 * `matriz-de-permissoes`). O teste pela API, cargo por cargo, está em apps/gestao/testes.
 */
import { describe, expect, it } from "vitest";
import { ACOES, ACOES_DE_QUEM_FAZ_O_TRABALHO, ACOES_EXCLUSIVAS, ACOES_FINANCEIRAS, CARGOS, CARGOS_DE_SOCIO, PERMISSOES, QUEM_ATRIBUI, exigeSegundoFator, pode, podeAtribuir, type Acao, type Cargo } from "../src/index";

const GESTAO_SEM_FINANCEIRO: Acao[] = [
  "usuarios.ver", "usuarios.gerenciar", "codigos.desbloquear", "estacoes.gerenciar", "estacoes.ver", "auditoria.ver",
  "comunicados.enviar", "horarios.gerenciar", "cadastros.ver", "cadastros.gerenciar", "clube.ver",
  "pedidos.lancar", "mesas.numerar", "pedidos.ver_proprios", "pedidos.ver_todos", "pedidos.alterar", "pedidos.cancelar",
  "producao.ver", "estoque.cozinha", "estoque.salao", "sorveteria.lancar", "compras.gerenciar", "compras.materiais", "custos.ver",
  "estoque.desfazer", "caixa.autorizar", "caixa.configurar", "motoboys.organizar",
  // Liberar o código da entrega (E29 parte 2, decisão 0073, H23): quem organiza os motoboys.
  "entregas.liberar_codigo",
  "caixa.fechamentos_ver", "caixa.conferir", "site.precos", "empresas.ver", "empresas.gerenciar",
  // Painel do site (decisão 0052; RC-07 §4.2, 18/11/2026): a gerência edita; publicar é dos sócios e do administrador.
  "site.editar",
  // "Hoje no almoço" (S2, decisão 0054, hipótese): quem muda os cadastros.
  "almoco.escolher",
  // Loja online (E26, decisão 0051, hipótese): área, taxa e limites, da gerência para cima.
  "delivery.configurar",
  // Pagamento online (E27 parte 2, decisão 0058, hipótese H7): a gerência vê as devoluções, tenta de novo e cancela o
  // pedido online pago.
  "pagamento_online.ver_devolucoes", "pagamento_online.devolver",
  // Notas fiscais (decisão 0048): a gerência vê, emite (reenviar e emitir de novo) e cancela (pedir o cancelamento e
  // descartar). H2 respondida em 18/12/2026: a antiga fiscal.operar virou fiscal.emitir e fiscal.cancelar.
  "fiscal.ver", "fiscal.emitir", "fiscal.cancelar",
  // "Ligar minha conta da loja online" (decisão 0061): todos os cargos (H15 revista, 15/12/2026), menos o contador externo
  // (decisão 0062, H7; responsável, 17/12/2026).
  "loja_online.ligar_minha_conta",
  // Custos do estoque de todas as áreas, só para ler (decisão 0064). A gerência já cuidava de todas as áreas: nada muda.
  "custos.ver_estoque",
  // O Clube na mesa e no balcão (decisão 0072, parte 5b): identificar o membro na comanda e atender (troca, cortesia, "para
  // outra pessoa").
  "clube.identificar_na_comanda", "clube.atender_na_comanda",
  // Painéis (E33, decisão 0081, H1): a gerência para cima abre a área; o que aparece dentro segue as ações de cada dado.
  "paineis.ver",
];
/** Tela da cafeteria (decisão 0064, respostas de 15 e 16/12/2026): cozinha, atendente, supervisor e gerentes (gerente e sócio gerente). */
const CAFE: Acao = "producao.cafeteria";
/**
 * Decisão 0061 (H15 revista pelo responsável, 15/12/2026): todo funcionário gera o próprio código da loja online. Menos o
 * contador externo (decisão 0062, H7; responsável, 17/12/2026): é terceirizado e nunca tem o desconto (migração 0084).
 */
const LOJA: Acao = "loja_online.ligar_minha_conta";
/** Decisão 0048, H2 respondida pelo responsável em 18/12/2026: "Supervisor e caixa podem emitir". Cancelar, não. */
const EMITIR: Acao = "fiscal.emitir";
/**
 * Pacote contábil (decisão 0082, H4 ajustada pela resposta do responsável de 29/12/2026: quem gera e manda é o
 * administrador): gerar, marcar Enviado e Recebido, e anexar a guia do mês. O administrador, os sócios, o financeiro e o
 * programador; o contador só vê.
 */
const CONTABIL: Acao[] = ["contabil.gerar", "contabil.anexar"];
/** Decisão 0083 (E32, H1): as calculadoras que usam o faturamento vão com o financeiro (sócios, administrador e financeiro). */
const FINANCEIRO: Acao[] = ["financeiro.ver", "financeiro.gerenciar", "faturamento.ver", "contabil.ver", ...CONTABIL, "funcionarios.consumo", "calculadoras.negocio"];
/**
 * As contas do financeiro (bancos, cartão e cofre) e o saldo inicial (decisão 0079, D1 decidida pelo responsável em
 * 29/12/2026: "Administrador e sócios"): os sócios, o administrador e o programador. O cargo Financeiro não.
 */
const CONTAS: Acao = "financeiro.contas_gerenciar";
/**
 * Aprovar a conta a pagar (decisão 0079, H3; resposta R3: "Só Sócios"; P1 respondida em 29/12/2026: "Programador aprova"):
 * os dois sócios e o programador (que recebe o catálogo inteiro).
 */
const APROVAR: Acao = "financeiro.contas_pagar_aprovar";
/** O movimento dos sócios (decisão 0079, PR 9; resposta R6: "Somente sócios"): os dois sócios e o programador. */
const SOCIOS: Acao = "financeiro.socios";
/**
 * As despesas fixas e o rateio (decisão 0079, PR 7; H13 ajustada pela resposta R5: "deixe de forma manual para os sócios e ADM
 * colocarem"): os sócios, o administrador e o programador. O cargo Financeiro não.
 */
const DESPESAS: Acao = "financeiro.despesas_fixas";
/** Decisão 0062 (responsável, 15/12/2026): a chave "Desconto de funcionário" só pelos sócios e pelo administrador. */
const CHAVE: Acao = "funcionarios.desconto";
/** Só os sócios (e o programador) mudam o Clube (adendo da 0024; decisão 0072, parte 2): o administrador e o gerente só veem. */
const CLUBE: Acao = "clube.gerenciar";
/**
 * Conferir as entradas no Clube que bateram com outra conta (decisão 0072, H44, hipótese de 23/12/2026): os sócios, o gerente
 * (é com ele que a pessoa fala na loja) e o programador. O administrador não.
 */
const ENTRADAS: Acao = "clube.conferir_entradas";
/**
 * A aba dos sócios (decisão 0072, parte 7, H30; aprovada pela autorização de 24/12/2026): a lista dos membros do Clube e a
 * ficha de cada um. Só os dois sócios e o programador: nem o administrador, nem o gerente (não sócio), nem o caixa.
 */
const MEMBROS: Acao = "clube.ver_membros";
const CAMPANHAS: Acao = "clube.enviar_campanhas";
/** A regra de quanto o motoboy recebe (decisão 0073, E29 parte 3): só os sócios (e o programador); nem o administrador. */
const REGRA_MOTOBOY: Acao = "motoboys.regra_pagamento";
/** Ligar o pagar na entrega (decisão 0073, E29 parte 5, H60): só os sócios (e o programador); nem o administrador nem o gerente. */
const NA_ENTREGA: Acao = "delivery.pagar_na_entrega";
/** Gerenciar os totens de autoatendimento (decisão 0066, H35, hipótese): os sócios, o administrador e o programador. */
const TOTENS: Acao = "totens.gerenciar";
/** Gerenciar as TVs de retirada (decisão 0077, H1, hipótese): os mesmos do totem (sócios, administrador e programador). */
const TVS: Acao = "tvs.gerenciar";
/** Aparelho liberado pelo QR (decisão 0075, H2 aprovada em 26/12/2026): gerar o QR, ver e revogar; os sócios, o administrador e o programador. */
const APARELHOS: Acao[] = ["aparelhos.liberar", "aparelhos.gerenciar"];

/**
 * Só quem faz o trabalho, nem os sócios pelo cargo (marcar Pago, caixa, cozinha, cafeteria, entregas). O programador tem
 * todas desde 19/12/2026 (responsável: "Programador pode fazer tudo!!!").
 */
const SO_DE_QUEM_FAZ: Acao[] = ["pagamento.marcar_pago", "caixa.operar", "producao.operar", "producao.sensivel", "producao.cafeteria", "pedidos.marcar_entregue", "entregas.proprias"];

const ESPERADO: Record<Cargo, Acao[]> = {
  // Decisão 0044 (responsável, 08/12/2026): só os sócios definem o valor do aviso da conta do funcionário.
  // Decisão 0047 (hipótese): o cadastro dos convênios de empresas é dos sócios e do administrador.
  // Decisão 0048 (hipótese): a configuração fiscal e o cadastro fiscal dos produtos, só sócios e administrador.
  // Decisão 0011 (responsável, 19/12/2026): "Definir nova senha" de outra pessoa, só o sócio investidor e o programador.
  dono: [...GESTAO_SEM_FINANCEIRO, "configuracao.gerenciar", "fiscal.configurar", "site.publicar", "equipe.site", ...FINANCEIRO, CONTAS, DESPESAS, APROVAR, SOCIOS, "funcionarios.aviso_conta", "convenios.gerenciar", CHAVE, CLUBE, ENTRADAS, MEMBROS, CAMPANHAS, "usuarios.nova_senha", REGRA_MOTOBOY, NA_ENTREGA, TOTENS, TVS, ...APARELHOS],
  administrador: [...GESTAO_SEM_FINANCEIRO, "configuracao.gerenciar", "fiscal.configurar", "site.publicar", "equipe.site", ...FINANCEIRO, CONTAS, DESPESAS, "convenios.gerenciar", CHAVE, TOTENS, TVS, ...APARELHOS],
  // Decisão 0041: o sócio gerente tem o mesmo que o sócio investidor; o gerente (não sócio), o que o
  // gerente geral tinha antes.
  gerente_geral: [...GESTAO_SEM_FINANCEIRO, "configuracao.gerenciar", "fiscal.configurar", "site.publicar", "equipe.site", ...FINANCEIRO, CONTAS, DESPESAS, APROVAR, SOCIOS, "funcionarios.aviso_conta", "convenios.gerenciar", CAFE, CHAVE, CLUBE, ENTRADAS, MEMBROS, CAMPANHAS, REGRA_MOTOBOY, NA_ENTREGA, TOTENS, TVS, ...APARELHOS],
  // Decisão 0044: a conta do funcionário é dado do financeiro; o gerente (não sócio) não vê.
  gerente: [...GESTAO_SEM_FINANCEIRO, CAFE, ENTRADAS],
  // Decisão 0048 (hipótese): o financeiro e o contador veem as notas fiscais, sem reenviar nem cancelar.
  // Decisão 0058 (hipótese H7): o financeiro vê as devoluções online, sem tentar de novo nem cancelar.
  // Decisão 0064: os Custos do estoque só para ler (custos.ver_estoque), sem nenhuma área do estoque.
  financeiro: [...FINANCEIRO, "caixa.fechamentos_ver", "custos.ver", "custos.ver_estoque", "compras.materiais", "cadastros.ver", "fiscal.ver", "pagamento_online.ver_devolucoes", LOJA, "paineis.ver"],
  supervisor: ["usuarios.ver", "codigos.desbloquear", "estacoes.ver", "cadastros.ver", "pedidos.lancar", "pedidos.ver_todos", "pedidos.alterar", "pedidos.cancelar", "producao.ver", CAFE, "estoque.salao", "sorveteria.lancar", "caixa.autorizar", "mesas.numerar", LOJA, EMITIR, "clube.identificar_na_comanda", "clube.atender_na_comanda", "paineis.ver"],
  atendente: ["pedidos.lancar", "pedidos.ver_proprios", "pedidos.alterar", "pedidos.marcar_entregue", CAFE, LOJA, "clube.identificar_na_comanda", "clube.atender_na_comanda"],
  // O caixa identifica o membro na comanda; a troca e a cortesia são de quem lança (decisão 0072, parte 5b).
  caixa: ["caixa.operar", "pagamento.marcar_pago", "motoboys.organizar", "entregas.liberar_codigo", "pedidos.ver_todos", LOJA, EMITIR, "clube.identificar_na_comanda"],
  cozinheira: ["producao.ver", "producao.operar", CAFE, "producao.sensivel", "estoque.cozinha", "cadastros.ver", LOJA],
  auxiliar_cozinha: ["producao.ver", "producao.operar", CAFE, LOJA],
  motoboy: ["entregas.proprias", "pedidos.marcar_entregue", LOJA],
  // Decisão 0062, H7 (responsável, 17/12/2026): sem "Ligar minha conta da loja online" (LOJA).
  contador: ["contabil.ver", "fiscal.ver"],
  // Programador (responsável, 18/12/2026: "Programador pode fazer tudo no sistema"; 19/12/2026: "Programador pode fazer
  // tudo!!!", inclusive marcar Pago e operar o caixa e a cozinha; decisão 0011): TODA ação do catálogo, sem exceção. Se a
  // lista do código deixar de fora qualquer ação (escrita à mão, montada de TUDO ou com uma exclusão), este teste falha.
  programador: [...ACOES],
};

describe("matriz de permissões", () => {
  it.each(CARGOS)("%s tem exatamente as ações esperadas", (cargo) => {
    expect([...PERMISSOES[cargo]].sort()).toEqual([...ESPERADO[cargo]].sort());
  });

  it("cada cargo x cada ação: pode() segue a matriz (o que não está listado é recusado)", () => {
    for (const c of CARGOS) for (const a of ACOES) expect(pode(c, a), `${c} ${a}`).toBe(ESPERADO[c].includes(a));
  });

  it("caixa e gerente não têm nenhuma ação do financeiro", () => {
    for (const c of ["caixa", "gerente"] as const) for (const a of ACOES_FINANCEIRAS) expect(pode(c, a), `${c} ${a}`).toBe(false);
  });

  it("só o caixa (ou o programador, 19/12/2026) marca Pago; atendente marca Entregue e não marca Pago", () => {
    expect(CARGOS.filter((c) => pode(c, "pagamento.marcar_pago"))).toEqual(["caixa", "programador"]);
    expect(pode("atendente", "pedidos.marcar_entregue")).toBe(true);
    expect(pode("atendente", "pagamento.marcar_pago")).toBe(false);
  });

  it("supervisor vê a cozinha mas não muda a situação da produção", () => {
    expect(pode("supervisor", "producao.ver")).toBe(true);
    expect(pode("supervisor", "producao.operar")).toBe(false);
    expect(pode("supervisor", "producao.sensivel")).toBe(false);
    // Decisão 0064 (resposta do responsável em 16/12/2026): o supervisor atua na cafeteria, mas não na cozinha.
    expect(pode("supervisor", "producao.cafeteria")).toBe(true);
  });

  it("tela da cafeteria: cozinha, atendente, supervisor e gerentes; a cozinha continua com tudo o que tinha (decisão 0064)", () => {
    // O programador também opera a cozinha e a cafeteria (responsável, 19/12/2026: "Programador pode fazer tudo!!!").
    expect(CARGOS.filter((c) => pode(c, "producao.cafeteria"))).toEqual(["gerente_geral", "gerente", "supervisor", "atendente", "cozinheira", "auxiliar_cozinha", "programador"]);
    expect(CARGOS.filter((c) => pode(c, "producao.operar"))).toEqual(["cozinheira", "auxiliar_cozinha", "programador"]);
    expect(CARGOS.filter((c) => pode(c, "producao.sensivel"))).toEqual(["cozinheira", "programador"]);
  });

  it("Custos do estoque só para ler: o financeiro vê sem nenhuma área do estoque (decisão 0064)", () => {
    expect(CARGOS.filter((c) => pode(c, "custos.ver_estoque"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "financeiro", "programador"]);
    for (const a of ["estoque.cozinha", "estoque.salao", "estoque.desfazer", "compras.gerenciar", "cadastros.gerenciar"] as const) expect(pode("financeiro", a), a).toBe(false);
  });

  it("calculadoras de negócio (CMV %, preço, margem, equilíbrio, mão de obra, entrega): sócios, administrador, financeiro e programador (decisão 0083, H1)", () => {
    expect(CARGOS.filter((c) => pode(c, "calculadoras.negocio"))).toEqual(["dono", "administrador", "gerente_geral", "financeiro", "programador"]);
    expect(ACOES_FINANCEIRAS).toContain("calculadoras.negocio");
  });

  it("ações exclusivas ficam só com quem faz o trabalho (nem o dono as tem pelo cargo)", () => {
    for (const [acao, donos] of Object.entries(ACOES_EXCLUSIVAS)) {
      expect(CARGOS.filter((c) => pode(c, acao as Acao)).sort(), acao).toEqual([...donos!].sort());
    }
  });

  it("todo cargo gera o próprio código da loja online (decisão 0061), menos o contador externo (decisão 0062, H7)", () => {
    expect(CARGOS.filter((c) => !pode(c, LOJA))).toEqual(["contador"]);
  });

  it("nota fiscal: emitem a gerência, o supervisor e o caixa; cancelar e descartar só a gerência; ver a lista inteira, sem o supervisor e o caixa (decisão 0048, H2)", () => {
    expect(CARGOS.filter((c) => pode(c, "fiscal.emitir"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "supervisor", "caixa", "programador"]);
    expect(CARGOS.filter((c) => pode(c, "fiscal.cancelar"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "programador"]);
    expect(CARGOS.filter((c) => pode(c, "fiscal.ver"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "financeiro", "contador", "programador"]);
    for (const a of ["fiscal.emitir", "fiscal.cancelar", "fiscal.ver"] as const) expect(ACOES_FINANCEIRAS, a).not.toContain(a);
  });

  it("pacote contábil: gera, marca o envio e anexa a guia o administrador, os sócios, o financeiro e o programador; o contador só vê (decisão 0082, H4)", () => {
    for (const a of CONTABIL) {
      expect(CARGOS.filter((c) => pode(c, a)), a).toEqual(["dono", "administrador", "gerente_geral", "financeiro", "programador"]);
      expect(ACOES_FINANCEIRAS, a).toContain(a);
    }
    expect(CARGOS.filter((c) => pode(c, "contabil.ver"))).toEqual(["dono", "administrador", "gerente_geral", "financeiro", "contador", "programador"]);
  });

  it("motoboy e contador só têm o que é deles", () => {
    expect(ESPERADO.motoboy).not.toContain("pedidos.ver_todos");
    expect(PERMISSOES.contador).toEqual(["contabil.ver", "fiscal.ver"]);
  });

  it("quem dá um cargo já tem todo o poder dele (fora as ações exclusivas de quem faz o trabalho)", () => {
    for (const quem of CARGOS) {
      for (const alvo of QUEM_ATRIBUI[quem]) {
        const aMais = PERMISSOES[alvo].filter((a) => !pode(quem, a) && !(a in ACOES_EXCLUSIVAS));
        expect(aMais, `${quem} dá ${alvo}`).toEqual([]);
      }
    }
  });

  it("sócio gerente tem exatamente o mesmo que o sócio investidor (decisão 0041), mais a tela da cafeteria (decisão 0064), menos definir senha nova de outra pessoa (decisão 0011)", () => {
    expect(PERMISSOES.gerente_geral.filter((a) => a !== "producao.cafeteria").sort()).toEqual(PERMISSOES.dono.filter((a) => a !== "usuarios.nova_senha").sort());
    expect(pode("gerente_geral", "usuarios.nova_senha")).toBe(false);
    expect(pode("dono", "producao.cafeteria")).toBe(false);
    // Dar cargos: o sócio gerente dá o mesmo que o administrador, nenhum cargo de sócio (responsável, 18/12/2026).
    expect([...QUEM_ATRIBUI.gerente_geral].sort()).toEqual([...QUEM_ATRIBUI.administrador].sort());
  });

  it("quem atribui cada cargo", () => {
    // Cargo de sócio e o de programador: só o sócio investidor e o programador (responsável, 18/12/2026; H11 da decisão
    // 0069 e a resposta seguinte).
    for (const alvo of ["dono", "gerente_geral", "programador"]) expect(CARGOS.filter((c) => podeAtribuir(c, [alvo])), alvo).toEqual(["dono", "programador"]);
    for (const alvo of ["administrador", "financeiro", "contador", "gerente"]) {
      expect(CARGOS.filter((c) => podeAtribuir(c, [alvo])), alvo).toEqual(["dono", "administrador", "gerente_geral", "programador"]);
    }
    for (const alvo of ["supervisor", "atendente", "caixa", "cozinheira", "auxiliar_cozinha", "motoboy"]) {
      expect(CARGOS.filter((c) => podeAtribuir(c, [alvo])), alvo).toEqual(["dono", "administrador", "gerente_geral", "gerente", "programador"]);
    }
  });

  it("só o sócio investidor e o programador dão, tiram ou mexem em quem tem cargo de sócio (18/12/2026), também junto com outro cargo", () => {
    expect([...CARGOS_DE_SOCIO]).toEqual(["dono", "gerente_geral"]);
    for (const quem of CARGOS) {
      const podeSocio = quem === "dono" || quem === "programador";
      for (const alvo of ["dono", "gerente_geral", "programador"] as const) expect(QUEM_ATRIBUI[quem].includes(alvo), `${quem} dá ${alvo}`).toBe(podeSocio);
      expect(podeAtribuir(quem, ["gerente_geral", "caixa"]), `${quem} mexe em sócio gerente que também é caixa`).toBe(podeSocio);
      expect(podeAtribuir(quem, ["programador", "caixa"]), `${quem} mexe em programador que também é caixa`).toBe(podeSocio);
    }
    // O sócio investidor e o programador dão todos os cargos.
    expect([...QUEM_ATRIBUI.dono]).toEqual([...CARGOS]);
    expect([...QUEM_ATRIBUI.programador]).toEqual([...CARGOS]);
  });

  it("programador: toda ação do catálogo, inclusive as de dinheiro dos sócios e as de quem faz o trabalho (18 e 19/12/2026)", () => {
    // Nenhuma ação do catálogo fica fora da lista do programador (responsável, 19/12/2026: "Programador pode fazer
    // tudo!!!", respondendo se ele marca Pago e opera caixa e cozinha). Uma exclusão no código faz este teste falhar.
    expect(ACOES.filter((a) => !PERMISSOES.programador.includes(a))).toEqual([]);
    // E a lista dele só tem ações do catálogo, sem repetição.
    expect(new Set(PERMISSOES.programador).size).toBe(PERMISSOES.programador.length);
    expect(PERMISSOES.programador.length).toBe(ACOES.length);
    for (const a of ACOES) expect(pode("programador", a), a).toBe(true);
    // As de quem faz o trabalho, escritas à mão AQUI, são exatamente as exclusivas que nem o sócio investidor tem: uma ação
    // exclusiva nova que nem o sócio investidor tem faz este teste falhar até alguém decidir se é de quem faz o trabalho.
    expect([...ACOES_DE_QUEM_FAZ_O_TRABALHO].sort()).toEqual([...SO_DE_QUEM_FAZ].sort());
    expect(Object.keys(ACOES_EXCLUSIVAS).filter((a) => !pode("dono", a as Acao)).sort()).toEqual([...SO_DE_QUEM_FAZ].sort());
    // Toda ação exclusiva tem o programador na lista (a lista de ACOES_EXCLUSIVAS diz a verdade sobre quem pode).
    for (const [acao, quem] of Object.entries(ACOES_EXCLUSIVAS)) expect(quem, acao).toContain("programador");
    for (const a of ACOES_FINANCEIRAS) expect(pode("programador", a), a).toBe(true);
    expect(pode("programador", "funcionarios.aviso_conta")).toBe(true);
    // A regra inegociável mudou com a resposta do responsável: só o caixa OU o programador marca Pago (nem os sócios).
    expect(pode("programador", "pagamento.marcar_pago")).toBe(true);
    for (const c of ["dono", "gerente_geral", "administrador"] as const) for (const a of SO_DE_QUEM_FAZ) if (a !== "producao.cafeteria" || c !== "gerente_geral") expect(pode(c, a), `${c} ${a}`).toBe(false);
    expect(CARGOS_DE_SOCIO).not.toContain("programador");
  });

  it("definir nova senha de outra pessoa: só o sócio investidor e o programador (decisão 0011, 19/12/2026)", () => {
    expect(CARGOS.filter((c) => pode(c, "usuarios.nova_senha"))).toEqual(["dono", "programador"]);
    expect(ACOES_EXCLUSIVAS["usuarios.nova_senha"]).toEqual(["dono", "programador"]);
    expect(ACOES_FINANCEIRAS).not.toContain("usuarios.nova_senha");
  });

  it("segundo fator: obrigatório para os sócios, o administrador, o programador, o financeiro e o contador, mesmo agindo com outro cargo; o gerente não", () => {
    expect(exigeSegundoFator(["dono"])).toBe(true);
    expect(exigeSegundoFator(["caixa", "administrador"])).toBe(true);
    expect(exigeSegundoFator(["gerente_geral", "caixa"])).toBe(true);
    expect(exigeSegundoFator(["gerente", "caixa"])).toBe(false);
    // O programador também (18/12/2026): tem o poder do administrador e dá cargo de sócio.
    expect(exigeSegundoFator(["caixa", "programador"])).toBe(true);
    // O financeiro e o contador também (26/12/2026, decisão 0041, item 9): veem o dinheiro e as notas da empresa.
    expect(exigeSegundoFator(["financeiro"])).toBe(true);
    expect(exigeSegundoFator(["contador"])).toBe(true);
    expect(exigeSegundoFator(["caixa", "financeiro"])).toBe(true);
    for (const c of ["supervisor", "atendente", "caixa", "cozinheira", "auxiliar_cozinha", "motoboy", "gerente"]) expect(exigeSegundoFator([c]), c).toBe(false);
  });
});
