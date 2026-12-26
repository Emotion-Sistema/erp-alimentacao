import { describe, expect, it } from "vitest";
import { COMBINA_FICTICIO, PRODUTOS_FICTICIOS } from "../fonte/dados-ficticios";
import { criarFonteFicticia, opcoesDoEndereco, turnoDoRelogio } from "../fonte/ficticia";
import type { PedidoDoTotem } from "../fonte/tipos";

/**
 * A fonte FICTÍCIA do totem (decisão 0066): só imita o servidor para as telas. Estes testes garantem que ela continua
 * coerente com a interface (a tela confia no que ela devolve) e que nada nela finge ser real.
 */
const pedido = (itens: PedidoDoTotem["itens"], mesa: PedidoDoTotem["mesa"] = 4): PedidoDoTotem => ({ modo: "aqui", nome: "", talheres: false, itens, mesa });
const item = (produtoId: number, quantidade = 1, opcoes: string[] = []) => ({ produtoId, quantidade, opcoes, sem: [], observacao: "" });

describe("turno pelo relógio (como o protótipo)", () => {
  it.each([
    ["10:59", "manha"],
    ["11:00", "almoco"],
    ["14:29", "almoco"],
    ["14:30", "tarde"],
    ["17:59", "tarde"],
    ["18:00", "noite"],
  ])("%s é %s", (hora, turno) => {
    const [h, m] = hora.split(":").map(Number);
    expect(turnoDoRelogio(new Date(2026, 11, 21, h, m))).toBe(turno);
  });
});

describe("opções de revisão pelo endereço (só a fonte fictícia)", () => {
  it("lê horário e simulações; ignora valor estranho", () => {
    expect(opcoesDoEndereco("?horario=almoco&simular=cheia,pixvence")).toMatchObject({ turno: "almoco", cozinhaCheia: true, pixVence: true, semRede: false });
    expect(opcoesDoEndereco("?horario=madrugada").turno).toBeNull();
  });
});

describe("cardápio por horário (H30)", () => {
  it("ordem das categorias por turno e almoço fora do horário", async () => {
    const f = criarFonteFicticia();
    const manha = await f.cardapio("manha");
    expect(manha.categorias[0]!.id).toBe("cafe");
    expect(manha.categorias.find((c) => c.id === "almoco")!.avisoDeHorario).toBe("Começa às 11h");
    expect(manha.produtos.find((p) => p.id === 10)!.situacao).toBe("fora_do_horario");
    const noite = await f.cardapio("noite");
    expect(noite.categorias[0]!.id).toBe("burger");
    expect(noite.categorias.find((c) => c.id === "almoco")!.avisoDeHorario).toBe("Volta amanhã às 11h");
    const almoco = await f.cardapio("almoco");
    expect(almoco.atalhos.map((a) => a.produtoId)).toEqual([10, 11]);
    expect(almoco.produtos.find((p) => p.id === 10)!.situacao).toBe("a_venda");
  });

  it("cozinha cheia marca só os pratos de preparo longo", async () => {
    const c = await criarFonteFicticia({ cozinhaCheia: true }).cardapio("noite");
    expect(c.produtos.find((p) => p.id === 2)!.demoraMais).toBe(true);
    expect(c.produtos.find((p) => p.id === 4)!.demoraMais).toBe(false);
    expect((await criarFonteFicticia().cardapio("noite")).produtos.some((p) => p.demoraMais)).toBe(false);
  });

  it("descanso mostra só produtos do turno, com o texto do turno do site", async () => {
    const d = await criarFonteFicticia().descanso("tarde");
    expect(d.titulo).toBe("Tarde – Conheça nossos cafés e doces");
    expect(d.fotos.length).toBeGreaterThan(1);
    expect(d.fotos.every((x) => x.foto.startsWith("/fotos/"))).toBe(true);
  });
});

describe("Combina com (H31)", () => {
  it("até 3 sugestões, nunca o próprio produto, sempre com a opção leve", async () => {
    const f = criarFonteFicticia();
    for (const id of [1, 50, 40, 53]) {
      const ids = await f.combinaCom(id, "noite");
      expect(ids.length).toBeLessThanOrEqual(3);
      expect(ids).not.toContain(id);
      if (id !== 53) expect(ids).toContain(53);
    }
  });

  it("nunca sugere sobremesa, nem a mais pedida junto (adendo de 26/12/2026 da 0066)", async () => {
    const f = criarFonteFicticia();
    const sobremesas = new Set(PRODUTOS_FICTICIOS.filter((p) => p.cat === "doces").map((p) => p.id));
    // A torta (40) está entre os mais pedidos juntos: sem a regra, ela seria a 2ª sugestão.
    expect(COMBINA_FICTICIO.some((id) => sobremesas.has(id))).toBe(true);
    expect(await f.combinaCom(1, "noite")).toEqual([50, 21, 53]);
    for (const turno of ["manha", "almoco", "tarde", "noite"] as const)
      for (const p of PRODUTOS_FICTICIOS) for (const id of await f.combinaCom(p.id, turno)) expect(sobremesas.has(id), `${p.nome} (${turno}) sugeriu ${id}`).toBe(false);
  });
});

describe("revisão do pedido (centavos inteiros)", () => {
  it("soma opções, preço que vem da proteína e quantidade", async () => {
    const f = criarFonteFicticia({ turno: "almoco" });
    const r = await f.revisar(pedido([item(11, 2, ["arroz-1", "acomp-1", "salada-1", "proteina-3", "extra-1"]), item(50)]));
    expect(r.linhas.map((l) => l.totalCentavos)).toEqual([(4990 + 400) * 2, 1390]);
    expect(r.totalCentavos).toBe(10780 + 1390);
    expect(r.quantidadeDeItens).toBe(3);
    expect(r.podePagar).toBe(true);
    expect(r.linhas[0]!.detalhe).toContain("Contrafilé (Especial)");
  });

  it("não deixa pagar pedido vazio nem com item fora do horário", async () => {
    const f = criarFonteFicticia({ turno: "noite" });
    expect((await f.revisar(pedido([]))).podePagar).toBe(false);
    expect((await f.revisar(pedido([item(10)]))).podePagar).toBe(false);
  });
});

describe("Pix de exemplo (nenhum provedor real)", () => {
  it("só fica pago depois do tempo, com uma senha por pagamento", async () => {
    let agora = Date.parse("2026-12-21T19:30:00-03:00");
    const f = criarFonteFicticia({ turno: "noite", agora: () => agora });
    const p = pedido([item(1)]);
    const c = await f.pagarComPix(p, 3490);
    expect(c.valorCentavos).toBe(3490);
    expect(c.qrImagem).toBeNull();
    expect(Date.parse(c.venceEm) - agora).toBe(15 * 60 * 1000);
    expect((await f.situacaoDoPagamento(c.id)).estado).toBe("aguardando");
    agora += 9_000;
    const s1 = await f.situacaoDoPagamento(c.id);
    const s2 = await f.situacaoDoPagamento(c.id);
    expect(s1).toEqual(s2);
    expect(s1).toMatchObject({ estado: "pago", senha: "047", mesa: 4 });
  });

  it("H90/H97: mesas de exemplo (1 a 11, a 9 é o Mesão) e a bancada; Comer aqui exige lugar da unidade; Levar não leva", async () => {
    let agora = Date.parse("2026-12-21T19:30:00-03:00");
    const f = criarFonteFicticia({ turno: "noite", agora: () => agora });
    const { mesas, bancada } = await f.mesasDaUnidade();
    expect(mesas.map((m) => m.numero)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(mesas.find((m) => m.numero === 9)?.apelido).toBe("Mesão");
    expect(bancada).toBe(true);
    const naBancada = await f.pagarComPix(pedido([item(1)], "bancada"), 3490);
    await expect(f.pagarComPix(pedido([item(1)], null), 3490)).rejects.toThrow("Escolha a sua mesa de novo.");
    await expect(f.pagarComPix(pedido([item(1)], 42), 3490)).rejects.toThrow("Escolha a sua mesa de novo.");
    const levar = await f.pagarComPix({ ...pedido([item(1)], 7), modo: "levar" }, 3490);
    agora += 9_000;
    expect(await f.situacaoDoPagamento(levar.id)).toMatchObject({ estado: "pago", mesa: null });
    expect(await f.situacaoDoPagamento(naBancada.id)).toMatchObject({ estado: "pago", mesa: "bancada" });
    // Sem mesas nem bancada, o Comer aqui segue sem lugar (e a bancada não vale).
    const sem = criarFonteFicticia({ turno: "noite", semMesas: true });
    expect(await sem.mesasDaUnidade()).toEqual({ mesas: [], bancada: false });
    await expect(sem.pagarComPix(pedido([item(1)], null), 3490)).resolves.toBeTruthy();
    expect(opcoesDoEndereco("?simular=semmesas").semMesas).toBe(true);
  });

  it("recusa total diferente do que a tela mostrou e pedido que não pode pagar", async () => {
    const f = criarFonteFicticia({ turno: "noite" });
    await expect(f.pagarComPix(pedido([item(1)]), 3000)).rejects.toThrow("O total mudou");
    await expect(f.pagarComPix(pedido([]), 0)).rejects.toThrow();
  });

  it("cancelado não fica pago; Pix que vence e devolução simulados", async () => {
    let agora = 0;
    const f = criarFonteFicticia({ turno: "noite", agora: () => agora });
    const c = await f.pagarComPix(pedido([item(1)]), 3490);
    await f.cancelar(c.id);
    agora += 60_000;
    expect((await f.situacaoDoPagamento(c.id)).estado).toBe("vencido");

    const vence = criarFonteFicticia({ turno: "noite", pixVence: true, agora: () => agora });
    const c2 = await vence.pagarComPix(pedido([item(1)]), 3490);
    agora += 14 * 60_000;
    expect((await vence.situacaoDoPagamento(c2.id)).estado).toBe("aguardando");
    agora += 60_000;
    expect((await vence.situacaoDoPagamento(c2.id)).estado).toBe("vencido");

    const dev = criarFonteFicticia({ turno: "noite", devolucao: true, agora: () => agora });
    const c3 = await dev.pagarComPix(pedido([item(1)]), 3490);
    agora += 10_000;
    expect(await dev.situacaoDoPagamento(c3.id)).toEqual({ estado: "devolvido", numero: "D-1042" });
  });

  it("sem internet simulado: o totem fica fora do ar", async () => {
    expect((await criarFonteFicticia({ semRede: true }).situacao()).noAr).toBe(false);
    expect(await criarFonteFicticia().situacao()).toMatchObject({ noAr: true, formasDePagar: ["pix"] });
  });
});

describe("conta do app de exemplo (PR T3b)", () => {
  it("o QR conecta sozinho em 6 s como Ana, espera o Sou eu (só primeiro nome e pontos), vale uma vez e vence em 2 min", async () => {
    let agora = Date.UTC(2026, 11, 21, 22, 0);
    const f = criarFonteFicticia({ agora: () => agora });
    const qr = await f.qrDaConta();
    expect(new Date(qr.venceEm).getTime() - agora).toBe(120_000);
    expect(qr.qrImagem).toBeNull();
    expect(await f.situacaoDaConta(qr.codigoId)).toEqual({ estado: "aguardando", venceEm: qr.venceEm });
    agora += 6_000;
    // H78: chegou, mas só vale depois do "Sou eu".
    expect(await f.situacaoDaConta(qr.codigoId)).toEqual({ estado: "confirmar", primeiroNome: "Ana" });
    const s = await f.confirmarConta();
    expect(s).toEqual({ estado: "conectado", conta: { primeiroNome: "Ana", pontos: 320 } });
    if (s.estado === "conectado") expect(Object.keys(s.conta).sort()).toEqual(["pontos", "primeiroNome"]);
    await expect(f.qrDaConta()).rejects.toThrow(/Sair antes/);
    await f.desconectarConta("sair");
    expect(await f.situacaoDaConta(null)).toEqual({ estado: "livre", fim: null });
    expect(globalThis.__totemFicticio?.desconexoes).toEqual([{ motivo: "sair", havia: "conta" }]);

    const vence = criarFonteFicticia({ appVence: true, agora: () => agora });
    const q2 = await vence.qrDaConta();
    agora += 119_000;
    expect((await vence.situacaoDaConta(q2.codigoId)).estado).toBe("aguardando");
    agora += 1_000;
    expect(await vence.situacaoDaConta(q2.codigoId)).toEqual({ estado: "livre", fim: "vencido" });
    expect(opcoesDoEndereco("?simular=appvence,semclube,celularsai")).toMatchObject({ appVence: true, semClube: true, celularSai: true });
  });
});
