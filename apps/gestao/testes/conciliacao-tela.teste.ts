/**
 * As contas de TELA da Conciliação do extrato (E30 PR 15; `apps/gestao/app/financeiro/conciliacao/comum.ts`), sem banco e só com
 * dados fictícios: a janela "aguardando o próximo extrato" (L7 da revisão do PR 802), o aviso da taxa que mudou depois da
 * conciliação (L3), o par que a leitura mostra em vigor (a pendência que sai), o corpo do envio só com os campos do tipo e a
 * resposta que apaga ou guarda a pendência (o 409 daqui apaga; a falta de resposta e o 5xx guardam); e os leves da revisão do PR
 * 818: o texto do aviso da taxa (L1), o "confirmar os exatos" pendente (L4), as divergências sem o "aguardando" (L5) e o par que
 * não entrou (L6).
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { ConciliacaoResumida, VisaoDaConciliacao } from "@erp/dominio/conciliacao";
import { pendenciasDasContas as p } from "../app/financeiro/contas-a-pagar/pendencias-das-contas";
import {
  aguardandoExtrato,
  avisoDaTaxaQueMudou,
  corpoDoPar,
  exatosAindaPendentes,
  parEstaConciliado,
  parNaoEntrou,
  responderAqui,
  taxaMudouDepois,
  textoDaJanela,
  totalDeDivergencias,
} from "../app/financeiro/conciliacao/comum";

class Armazenamento {
  dados = new Map<string, string>();
  get length() {
    return this.dados.size;
  }
  key(i: number) {
    return [...this.dados.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.dados.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.dados.set(k, v);
  }
  removeItem(k: string) {
    this.dados.delete(k);
  }
}
beforeEach(() => {
  (globalThis as { sessionStorage?: unknown }).sessionStorage = new Armazenamento();
});

const conciliacao = (c: Partial<ConciliacaoResumida>): ConciliacaoResumida => ({
  id: 1,
  tipo: "recebivel",
  origem: "uma",
  valorExtratoCentavos: 980,
  valorSistemaCentavos: 980,
  diferencaCentavos: 0,
  observacao: null,
  linhas: [{ id: 10, contaId: 1, conta: "Banco fictício", dia: "2026-12-07", valorCentavos: 980, descricao: "CREDITO", papel: "extrato" }],
  itens: [{ baixaId: null, recebivelId: 5, socioMovimentoId: null, previstoVersao: 1, valorCentavos: 980 }],
  por: "Pessoa fictícia",
  em: "2026-12-08T12:00:00Z",
  desfeita: null,
  ...c,
});
const visao = (v: Partial<VisaoDaConciliacao>): VisaoDaConciliacao =>
  ({ conta: { id: 1, nome: "Banco fictício", instituicao: null, ativa: true }, linhas: [], pagamentos: [], recebiveis: [], aportes: [], outrasLinhas: [], sugestoes: [], conciliacoes: [], ...v }) as VisaoDaConciliacao;
const recebivel = (versao: number, liquido: number | null) => ({
  recebivelId: 5,
  previstoVersao: versao,
  maquininha: "online" as const,
  forma: "credito",
  bandeira: null,
  diaDaVenda: "2026-12-06",
  dataPrevista: "2026-12-07",
  brutoCentavos: 1000,
  liquidoCentavos: liquido,
  conciliacaoId: 1,
});

describe("sem extrato para conferir: importe ou aguardando (L7 da revisão do PR 802)", () => {
  it("a janela que começa depois de hoje é 'aguardando'; a de hoje para trás, 'importe'", () => {
    expect(aguardandoExtrato({ de: "2027-01-01" }, "2026-12-31")).toBe(true);
    expect(aguardandoExtrato({ de: "2026-12-31" }, "2026-12-31")).toBe(false);
    expect(aguardandoExtrato({ de: null }, "2026-12-31")).toBe(false);
    expect(textoDaJanela({ de: "2027-01-01", ate: null }, "2026-12-31")).toBe("Aguardando o próximo extrato (a partir de 01/01/2027).");
    expect(textoDaJanela({ de: "2026-12-18", ate: null }, "2026-12-31")).toBe("Sem extrato importado a partir de 18/12/2026: importe o extrato desses dias.");
    expect(textoDaJanela({ de: "2026-12-01", ate: "2026-12-05" }, "2026-12-31")).toMatch(/de 01\/12\/2026 a 05\/12\/2026: importe/);
    expect(textoDaJanela({ de: null, ate: "2026-12-05" }, "2026-12-31")).toMatch(/até 05\/12\/2026: importe/);
    expect(textoDaJanela({ de: null, ate: null }, "2026-12-31")).toMatch(/Nenhum extrato importado/);
  });
});

describe("a taxa que mudou depois da conciliação (L3 da revisão do PR 802)", () => {
  it("só com a versão nova do previsto e o valor de agora diferente do que a conciliação usou", () => {
    const c = conciliacao({});
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(1, 980)] }), c)).toBeNull();
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(2, 980)] }), c)).toBeNull();
    // A mesma versão do previsto: nada mudou depois (a diferença, se houver, já foi explicada na conciliação).
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(1, 970)] }), c)).toBeNull();
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(2, 970)] }), c)).toBe(970);
    // Sem taxa agora: o bruto.
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(2, null)] }), c)).toBe(1000);
    // Desfeita, de outro tipo, ou sem o valor a receber na leitura: nada a sugerir.
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(2, 970)] }), conciliacao({ desfeita: { motivo: "x", por: "y", em: "2026-12-09T00:00:00Z" } }))).toBeNull();
    expect(taxaMudouDepois(visao({ recebiveis: [recebivel(2, 970)] }), conciliacao({ tipo: "baixa" }))).toBeNull();
    expect(taxaMudouDepois(visao({ recebiveis: [] }), c)).toBeNull();
  });
});

describe("o par que a leitura mostra em vigor e o corpo do envio", () => {
  it("o mesmo tipo, a mesma linha e os mesmos itens (em qualquer ordem); a desfeita não conta", () => {
    const c = conciliacao({ tipo: "baixa", itens: [{ baixaId: 7, recebivelId: null, socioMovimentoId: null, previstoVersao: null, valorCentavos: -1 }, { baixaId: 3, recebivelId: null, socioMovimentoId: null, previstoVersao: null, valorCentavos: -1 }] });
    const par = { linhaId: 10, tipo: "baixa" as const, baixaIds: [3, 7], recebivelIds: [], aporteIds: [], parLinhaId: null };
    expect(parEstaConciliado(visao({ conciliacoes: [c] }), par)).toBe(true);
    expect(parEstaConciliado(visao({ conciliacoes: [c] }), { ...par, baixaIds: [3] })).toBe(false);
    expect(parEstaConciliado(visao({ conciliacoes: [c] }), { ...par, linhaId: 11 })).toBe(false);
    expect(parEstaConciliado(visao({ conciliacoes: [{ ...c, desfeita: { motivo: "x", por: "y", em: "2026-12-09T00:00:00Z" } }] }), par)).toBe(false);
  });
  it("o corpo leva só o que é do tipo (o servidor recusa o resto)", () => {
    const base = { linhaId: 1, baixaIds: [2], recebivelIds: [3], aporteIds: [4], parLinhaId: 5 };
    expect(corpoDoPar({ ...base, tipo: "baixa" })).toEqual({ linhaId: 1, tipo: "baixa", baixaIds: [2] });
    expect(corpoDoPar({ ...base, tipo: "recebivel" })).toEqual({ linhaId: 1, tipo: "recebivel", recebivelIds: [3] });
    expect(corpoDoPar({ ...base, tipo: "aporte_socio" })).toEqual({ linhaId: 1, tipo: "aporte_socio", aporteIds: [4] });
    expect(corpoDoPar({ ...base, tipo: "transferencia" })).toEqual({ linhaId: 1, tipo: "transferencia", parLinhaId: 5 });
    expect(corpoDoPar({ ...base, tipo: "deposito_cofre" })).toEqual({ linhaId: 1, tipo: "deposito_cofre" });
  });
});

describe("a resposta e a pendência (responderAqui)", () => {
  const alvo = "conciliacao:par:1";
  it("2xx e 409 apagam; a falta de resposta, o 401 e o 5xx guardam; a resposta de uma chave velha não apaga a nova", () => {
    for (const status of [200, 201, 409]) {
      p.guardar(1, alvo, "a", { x: 1 });
      p.guardar(1, alvo, "a", { x: 1 });
      responderAqui(1, alvo, "a", { status, dados: null });
      expect(p.ler(1, alvo), String(status)).toBeNull();
    }
    for (const status of [0, 401, 500, 503]) {
      p.guardar(1, alvo, "a", { x: 1 });
      responderAqui(1, alvo, "a", { status, dados: null });
      expect(p.ler(1, alvo)?.chave, String(status)).toBe("a");
      p.descartar(1, alvo);
    }
    // A recusa clara (400) só apaga com um envio só (a regra comum).
    p.guardar(1, alvo, "b", { x: 1 });
    responderAqui(1, alvo, "b", { status: 400, dados: null });
    expect(p.ler(1, alvo)).toBeNull();
    p.guardar(1, alvo, "b", { x: 1 });
    p.guardar(1, alvo, "b", { x: 1 });
    responderAqui(1, alvo, "b", { status: 400, dados: null });
    expect(p.ler(1, alvo)?.chave).toBe("b");
    // A resposta atrasada de outra chave (mesmo um 409) não apaga a pendência nova.
    p.guardar(1, alvo, "nova", { x: 2 });
    responderAqui(1, alvo, "velha", { status: 409, dados: null });
    responderAqui(1, alvo, "velha", { status: 200, dados: null });
    expect(p.ler(1, alvo)?.chave).toBe("nova");
    // De outra pessoa: não vê.
    expect(p.ler(2, alvo)).toBeNull();
  });
});

describe("leves da revisão do PR 818", () => {
  it("L1: 'desfaça e concilie de novo' só quando o valor novo bate com o extrato; senão, confira a taxa", () => {
    // O extrato trouxe 970; a conciliação usou 980 (com a diferença explicada); a taxa nova dá 970: bate.
    const c = conciliacao({ valorExtratoCentavos: 970, diferencaCentavos: -10 });
    const bate = avisoDaTaxaQueMudou(visao({ recebiveis: [recebivel(2, 970)] }), c);
    expect(bate?.refazer).toBe(true);
    expect(bate?.texto).toMatch(/bate com o extrato.*Desfaça e concilie de novo\.$/);
    // A taxa nova dá 960: não bate com o extrato; conciliar de novo não resolve.
    const naoBate = avisoDaTaxaQueMudou(visao({ recebiveis: [recebivel(2, 960)] }), c);
    expect(naoBate).toEqual({ refazer: false, texto: "O valor previsto mudou depois da conciliação; confira a taxa cadastrada." });
    expect(avisoDaTaxaQueMudou(visao({ recebiveis: [recebivel(1, 960)] }), c)).toBeNull();
  });

  it("L5: os itens que só aguardam o próximo extrato ficam fora do número de divergências", () => {
    const item = (id: number) => ({ tipo: "baixa" as const, id, dia: "2026-12-30", valorCentavos: -100 });
    const v = visao({
      hoje: "2026-12-31",
      divergencias: {
        semParNoSistema: [{ linhaId: 1, dia: "2026-12-01", valorCentavos: -1, diasUteis: 9 }],
        semParNoExtrato: [],
        valorDiferente: [],
        semExtratoParaConferir: [
          { de: "2027-01-01", ate: null, itens: [item(1), item(2)] },
          { de: "2026-12-18", ate: null, itens: [item(3)] },
        ],
      },
    });
    expect(totalDeDivergencias(v)).toBe(2);
  });

  it("L4: o 'confirmar os exatos' pendente sai quando nenhum par dele continua livre e exato", () => {
    const sug = { linhaId: 10, tipo: "baixa" as const, baixaIds: [3], recebivelIds: [], aporteIds: [], parLinhaId: null, valorSistemaCentavos: -1, distanciaDiasUteis: 0, exata: true, confirmavel: true };
    const linhaLivre = { id: 10, importacaoId: 1, linhaNoArquivo: 1, dia: "2026-12-07", valorCentavos: -1, descricao: "X", identificador: null, conciliacaoId: null };
    const pares = [{ linhaId: 10, tipo: "baixa", baixaIds: [3] }];
    expect(exatosAindaPendentes(visao({ sugestoes: [sug], linhas: [linhaLivre] }), pares)).toBe(true);
    // Entrou: o par em vigor.
    const c = conciliacao({ tipo: "baixa", itens: [{ baixaId: 3, recebivelId: null, socioMovimentoId: null, previstoVersao: null, valorCentavos: -1 }] });
    expect(exatosAindaPendentes(visao({ conciliacoes: [c], linhas: [{ ...linhaLivre, conciliacaoId: 1 }] }), pares)).toBe(false);
    // Pulado pelo servidor (ficou ambíguo): não é mais confirmável.
    expect(exatosAindaPendentes(visao({ sugestoes: [{ ...sug, confirmavel: false }], linhas: [linhaLivre] }), pares)).toBe(false);
  });

  it("L6: o par não entrou só quando a tela foi lida depois do envio e ele não está em vigor", () => {
    const par = { linhaId: 10, tipo: "baixa" as const, baixaIds: [3], recebivelIds: [], aporteIds: [], parLinhaId: null };
    const c = conciliacao({ tipo: "baixa", itens: [{ baixaId: 3, recebivelId: null, socioMovimentoId: null, previstoVersao: null, valorCentavos: -1 }] });
    expect(parNaoEntrou(visao({}), par, 2000, 1000)).toBe(true);
    expect(parNaoEntrou(visao({}), par, 500, 1000)).toBe(false);
    expect(parNaoEntrou(visao({ conciliacoes: [c] }), par, 2000, 1000)).toBe(false);
  });
});
