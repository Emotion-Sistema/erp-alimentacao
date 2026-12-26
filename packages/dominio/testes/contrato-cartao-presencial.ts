/**
 * O CONTRATO da porta do cartão presencial (decisão 0066, H80 a H87): os testes que TODO provedor `ProvedorCartaoPresencial`
 * precisa passar, o simulador de hoje e cada adaptador de adquirente que vier (H87). Quem chama dá o provedor e os
 * "controles do terminal": no simulador, os métodos de teste dele; num adaptador real, o ambiente de teste (sandbox) da
 * adquirente, com os cartões e os avisos de teste dela (pergunta 14 de perguntas-para-adquirentes.md). Nenhum teste daqui
 * supõe formato de aviso, nome de campo ou regra de adquirente: só o que a porta promete.
 *
 * Cobre: idempotência pela referência (de novo, ao mesmo tempo, com outro valor), aviso repetido, aviso com assinatura
 * inválida recusado, aviso fora de ordem e velho, cancelar × aprovar (antes, depois e ao mesmo tempo), o prazo (vencido,
 * com e sem consulta antes da aprovação, e "o tempo acabou" na maquininha), a recusa e a devolução inteira. Desde a T5-2a
 * (Mercado Pago Point, H240 a H244): uma cobrança esperando por terminal, o cancelamento que não vale com o cliente já
 * pagando e o "conferir" do resultado que ficou na tela do aparelho. O motor decide sempre pela CONSULTA (da cobrança e da
 * devolução), nunca pelo corpo do aviso: por isso a consulta tem de dizer o mesmo que o aviso autêntico (H240).
 */
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  CobrancaPresencialJaTerminada,
  TerminalOcupado,
  combinarSituacaoPresencial,
  situacaoPresencialValida,
  type AvisoPresencialConferido,
  type AvisoRecebido,
  type ProvedorCartaoPresencial,
  type SituacaoPresencial,
} from "../src/index";

/** O que o cliente faz na maquininha e o que a adquirente manda, controlado pelo teste. */
export interface ControlesDoTerminal {
  /** Um terminal de teste em que o provedor aceita cobranças. */
  terminal: string;
  /** A menor validade (segundos) que o provedor aceita, para o teste do prazo esperar pouco. */
  validadeCurtaSegundos: number;
  /**
   * O cliente paga e a adquirente aprova. Devolve o aviso que ela mandaria. Cobrança já terminada: devolve a situação final
   * que existia, ou dá o erro `CobrancaPresencialJaTerminada` (nenhum outro erro é aceito).
   */
  aprovar(referencia: string): Promise<{ situacao: SituacaoPresencial; aviso: AvisoRecebido }>;
  recusar(referencia: string): Promise<{ situacao: SituacaoPresencial; aviso: AvisoRecebido }>;
  /** O tempo do cliente na maquininha acaba agora. */
  esgotarTempo(referencia: string): Promise<{ situacao: SituacaoPresencial; aviso: AvisoRecebido }>;
  /** A adquirente reenvia o aviso de uma cobrança já terminada; `momento` (segundos) faz um aviso velho. */
  avisoDe(referencia: string, momento?: number): Promise<AvisoRecebido>;
  /** Antes de cada teste: deixa o terminal sem cobrança esperando (o terminal aceita uma por vez, H243). Opcional. */
  liberarTerminal?(): Promise<void>;
  /** O prazo da cobrança passa agora (o relógio do simulador). Sem ele, o teste espera `validadeCurtaSegundos` de verdade. */
  passarDoPrazo?(referencia: string): Promise<void>;
  /** O valor chega à tela da maquininha e o cliente começa a pagar (`at_terminal`): o cancelamento pode não valer. Opcional. */
  chegarAoTerminal?(referencia: string): Promise<SituacaoPresencial>;
  /** O resultado fica só na tela da maquininha (`action_required`): "conferir". Opcional. */
  deixarParaConferir?(referencia: string): Promise<{ situacao: SituacaoPresencial; aviso: AvisoRecebido }>;
}

/** O teste do prazo espera de verdade quando o provedor não tem relógio de teste (o mínimo do Mercado Pago Point é 30 s). */
const PRAZO_DO_TESTE_MS = 60_000;

const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
/** Uma referência nova (a nossa chave de idempotência), do formato que o sistema usa. */
export const novaReferencia = () => `TOT${[...randomBytes(20)].map((b) => LETRAS[b % 36]).join("")}`;

const autentico = (a: AvisoPresencialConferido) => {
  if (!a.autentico) throw new Error(`aviso recusado: ${a.motivo}`);
  return a;
};
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tenta aprovar: nula só se o controle recusou por a cobrança já ter terminado; qualquer outro erro reprova o teste. */
async function tentarAprovar(controles: ControlesDoTerminal, referencia: string) {
  try {
    return await controles.aprovar(referencia);
  } catch (e) {
    if (e instanceof CobrancaPresencialJaTerminada) return null;
    throw e;
  }
}

export function contratoDoProvedorCartaoPresencial(nome: string, montar: () => { provedor: ProvedorCartaoPresencial; controles: ControlesDoTerminal }) {
  describe(`contrato da porta do cartão presencial: ${nome}`, () => {
    beforeEach(async () => {
      await montar().controles.liberarTerminal?.();
    });
    const vencer = async (controles: ControlesDoTerminal, referencia: string) => {
      if (controles.passarDoPrazo) await controles.passarDoPrazo(referencia);
      else await esperar(controles.validadeCurtaSegundos * 1_000 + 600);
    };
    const iniciar = (referencia: string, valorCentavos = 3_450, validadeSegundos = 120) => {
      const { provedor, controles } = montar();
      return provedor.iniciarCobranca({ terminal: controles.terminal, referencia, valorCentavos, validadeSegundos, descricao: "Pedido do totem (teste)" });
    };

    it("iniciar: a cobrança fica aguardando no terminal, com prazo; a situação devolvida passa na defesa", async () => {
      const { provedor } = montar();
      const ref = novaReferencia();
      const s = await iniciar(ref);
      expect(s.situacao).toBe("aguardando");
      expect(situacaoPresencialValida(s, ref)).toBe(true);
      if (s.situacao === "aguardando") expect(s.expiraEm.getTime()).toBeGreaterThan(Date.now() - 5_000);
      expect(await provedor.consultarCobranca(ref)).toMatchObject({ situacao: "aguardando" });
      expect(await provedor.consultarCobranca(novaReferencia())).toBeNull();
    });

    it("idempotência: a mesma referência de novo é a MESMA cobrança (também depois de aprovada); com outro valor ou terminal, erro", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      const [a, b] = await Promise.all([iniciar(ref), iniciar(ref)]);
      expect(a).toEqual(b);
      expect(await iniciar(ref)).toEqual(a);
      await expect(iniciar(ref, 3_451)).rejects.toThrow();
      await expect(
        provedor.iniciarCobranca({ terminal: `${controles.terminal}X`, referencia: ref, valorCentavos: 3_450, validadeSegundos: 120, descricao: "outro" }),
      ).rejects.toThrow();
      const aprovada = await controles.aprovar(ref);
      expect(aprovada.situacao.situacao).toBe("aprovado");
      // Iniciar de novo (queda de rede no totem) não cobra outra vez: devolve o MESMO pagamento.
      expect(await iniciar(ref)).toEqual(aprovada.situacao);
      expect(await provedor.consultarCobranca(ref)).toEqual(aprovada.situacao);
      // Aprovar de novo (o cliente aproxima outra vez) também não: o mesmo pagamento.
      expect((await controles.aprovar(ref)).situacao).toEqual(aprovada.situacao);
    });

    it("aprovação: o pagamento é da referência e do valor pedidos; o aviso autêntico diz o mesmo que a consulta", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref, 12_990);
      const { situacao, aviso } = await controles.aprovar(ref);
      expect(situacao).toMatchObject({ situacao: "aprovado", pagamento: { txid: ref, valorCentavos: 12_990 } });
      expect(situacaoPresencialValida(situacao, ref)).toBe(true);
      expect(situacaoPresencialValida(situacao, novaReferencia())).toBe(false);
      const conferido = autentico(await provedor.conferirAviso(aviso));
      expect(conferido.cobrancas).toHaveLength(1);
      expect(conferido.cobrancas[0]).toMatchObject({ referencia: ref, ...situacao });
      expect(await provedor.consultarCobranca(ref)).toEqual(situacao);
    });

    it("aviso repetido: autêntico de novo, com o MESMO pagamento (quem grava vê 'igual' e não paga duas vezes)", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const { situacao, aviso } = await controles.aprovar(ref);
      const primeiro = autentico(await provedor.conferirAviso(aviso));
      const mesmo = autentico(await provedor.conferirAviso(aviso));
      const reenviado = autentico(await provedor.conferirAviso(await controles.avisoDe(ref)));
      expect(mesmo.cobrancas).toEqual(primeiro.cobrancas);
      expect(reenviado.cobrancas.map((c) => c.situacao === "aprovado" && c.pagamento.idPagamento)).toEqual(primeiro.cobrancas.map((c) => c.situacao === "aprovado" && c.pagamento.idPagamento));
      for (const c of [...mesmo.cobrancas, ...reenviado.cobrancas]) expect(combinarSituacaoPresencial(situacao, c)).toBe("igual");
    });

    it("assinatura inválida: corpo mexido, assinatura de outro aviso ou sem cabeçalhos, o aviso é RECUSADO", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const { aviso } = await controles.aprovar(ref);
      const outroRef = novaReferencia();
      await iniciar(outroRef);
      const { aviso: outro } = await controles.recusar(outroRef);
      const recusados: AvisoRecebido[] = [
        // Um número a mais no corpo (ex.: alguém tentando mudar o valor ou a situação).
        { corpo: aviso.corpo.replace(/[0-9]/, (d) => String((Number(d) + 1) % 10)), cabecalhos: aviso.cabecalhos },
        { corpo: `${aviso.corpo} `, cabecalhos: aviso.cabecalhos },
        // O corpo de um aviso com os cabeçalhos (a assinatura) do outro.
        { corpo: aviso.corpo, cabecalhos: outro.cabecalhos },
        { corpo: aviso.corpo, cabecalhos: {} },
        { corpo: "", cabecalhos: aviso.cabecalhos },
      ];
      // Recusado; ou, num provedor cuja assinatura não cobre o corpo (Mercado Pago Point, H240), autêntico e IGUAL ao que a
      // consulta diz (o corpo mexido não muda nada: o motor decide pela consulta).
      for (const a of recusados) {
        const c = await provedor.conferirAviso(a);
        if (c.autentico)
          for (const m of c.cobrancas) {
            expect({ ...m, referencia: undefined, em: undefined }).toEqual({ ...(await provedor.consultarCobranca(m.referencia)), referencia: undefined, em: undefined });
          }
      }
      expect((await provedor.conferirAviso({ corpo: aviso.corpo, cabecalhos: {} })).autentico).toBe(false);
      // E a cobrança continua como estava: o aviso falso não muda nada no provedor.
      expect((await provedor.consultarCobranca(ref))?.situacao).toBe("aprovado");
      expect((await provedor.consultarCobranca(outroRef))?.situacao).toBe("recusado");
    });

    it("aviso fora de ordem e velho: o velho demais é recusado; a ordem de chegada não muda a consulta", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const { situacao } = await controles.aprovar(ref);
      // Assinado há uma hora: reenvio de um aviso antigo é recusado.
      const velho = await controles.avisoDe(ref, Math.floor(Date.now() / 1000) - 3_600);
      expect(await provedor.conferirAviso(velho)).toMatchObject({ autentico: false });
      // Dois avisos da mesma aprovação chegam trocados: os dois valem e dizem o mesmo.
      const depois = await controles.avisoDe(ref, Math.floor(Date.now() / 1000));
      const antes = await controles.avisoDe(ref, Math.floor(Date.now() / 1000) - 60);
      for (const a of [depois, antes]) expect(autentico(await provedor.conferirAviso(a)).cobrancas[0]).toMatchObject({ situacao: "aprovado" });
      // "aguardando" que chega depois da aprovação (consulta lenta) é ignorado; final diferente é conflito, nunca troca.
      expect(combinarSituacaoPresencial(situacao, { situacao: "aguardando", expiraEm: new Date() })).toBe("ignorar");
      expect(combinarSituacaoPresencial(situacao, { situacao: "cancelado" })).toBe("conflito");
      expect(await provedor.consultarCobranca(ref)).toEqual(situacao);
    });

    it("cancelar antes de aprovar: fica cancelada, e a aprovação depois é recusada", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      expect(await provedor.cancelarCobranca(ref)).toEqual({ situacao: "cancelado" });
      expect(await provedor.cancelarCobranca(ref)).toEqual({ situacao: "cancelado" });
      const tentativa = await tentarAprovar(controles, ref);
      if (tentativa) expect(tentativa.situacao).toEqual({ situacao: "cancelado" });
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "cancelado" });
      // Iniciar de novo com a MESMA referência não reabre: é a mesma cobrança, cancelada.
      expect(await iniciar(ref)).toEqual({ situacao: "cancelado" });
      expect(await provedor.cancelarCobranca(novaReferencia())).toBeNull();
    });

    it("cancelar depois de aprovado: NADA é cancelado; devolve 'aprovado' (o dinheiro só volta pela devolução)", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const { situacao } = await controles.aprovar(ref);
      expect(await provedor.cancelarCobranca(ref)).toEqual(situacao);
      expect(await provedor.consultarCobranca(ref)).toEqual(situacao);
    });

    it("cancelar e aprovar AO MESMO TEMPO (20 vezes): um só vence, e o provedor, a consulta e o aviso concordam", async () => {
      const { provedor, controles } = montar();
      for (let i = 0; i < 20; i++) {
        const ref = novaReferencia();
        await iniciar(ref);
        const [cancelada, aprovada] = await Promise.all([provedor.cancelarCobranca(ref), tentarAprovar(controles, ref)]);
        const final = await provedor.consultarCobranca(ref);
        expect(["aprovado", "cancelado"]).toContain(final?.situacao);
        expect(cancelada).toEqual(final);
        if (aprovada) expect(aprovada.situacao).toEqual(final);
        const aviso = autentico(await provedor.conferirAviso(await controles.avisoDe(ref)));
        expect(aviso.cobrancas[0]).toMatchObject({ referencia: ref, situacao: final!.situacao });
      }
    });

    it("recusa: nada cobrado, a situação não muda mais e o aviso diz 'recusado'", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const { situacao, aviso } = await controles.recusar(ref);
      expect(situacao).toEqual({ situacao: "recusado" });
      expect(autentico(await provedor.conferirAviso(aviso)).cobrancas[0]).toMatchObject({ referencia: ref, situacao: "recusado" });
      const tentativa = await tentarAprovar(controles, ref);
      if (tentativa) expect(tentativa.situacao).toEqual({ situacao: "recusado" });
      expect(await provedor.cancelarCobranca(ref)).toEqual({ situacao: "recusado" });
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "recusado" });
    });

    it("prazo: vencida, a cobrança é 'expirado' e nunca mais é aprovada nem cancelada", { timeout: PRAZO_DO_TESTE_MS }, async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref, 2_000, controles.validadeCurtaSegundos);
      await vencer(controles, ref);
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "expirado" });
      const tentativa = await tentarAprovar(controles, ref);
      if (tentativa) expect(tentativa.situacao).toEqual({ situacao: "expirado" });
      expect(await provedor.cancelarCobranca(ref)).toEqual({ situacao: "expirado" });
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "expirado" });
    });

    it("prazo: vencida e SEM consulta antes, a aprovação atrasada dá 'expirado' e nada é aprovado", { timeout: PRAZO_DO_TESTE_MS }, async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref, 2_000, controles.validadeCurtaSegundos);
      await vencer(controles, ref);
      // Ninguém consultou: é a própria aprovação que precisa ver o prazo vencido.
      const tentativa = await tentarAprovar(controles, ref);
      if (tentativa) {
        expect(tentativa.situacao).toEqual({ situacao: "expirado" });
        expect(autentico(await provedor.conferirAviso(tentativa.aviso)).cobrancas[0]).toMatchObject({ referencia: ref, situacao: "expirado" });
      }
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "expirado" });
      expect(await provedor.cancelarCobranca(ref)).toEqual({ situacao: "expirado" });
    });

    it("o tempo acaba na maquininha: 'expirado' na hora, com aviso, e a aprovação atrasada não passa", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const { situacao, aviso } = await controles.esgotarTempo(ref);
      expect(situacao).toEqual({ situacao: "expirado" });
      expect(autentico(await provedor.conferirAviso(aviso)).cobrancas[0]).toMatchObject({ referencia: ref, situacao: "expirado" });
      const tentativa = await tentarAprovar(controles, ref);
      if (tentativa) expect(tentativa.situacao).toEqual({ situacao: "expirado" });
      expect(await provedor.consultarCobranca(ref)).toEqual({ situacao: "expirado" });
    });

    it("um terminal, uma cobrança esperando: outra referência no mesmo terminal é recusada (nada cobrado) até a primeira terminar", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref);
      const outra = novaReferencia();
      await expect(iniciar(outra)).rejects.toBeInstanceOf(TerminalOcupado);
      expect(await provedor.consultarCobranca(outra)).toBeNull();
      // A mesma referência de novo continua valendo (idempotência), e depois do fim o terminal aceita outra.
      expect((await iniciar(ref)).situacao).toBe("aguardando");
      await controles.recusar(ref);
      expect((await iniciar(outra)).situacao).toBe("aguardando");
    });

    it("cancelar com o cliente já pagando na maquininha: pode não valer; o cancelamento só vale confirmado pela consulta", async () => {
      const { provedor, controles } = montar();
      if (!controles.chegarAoTerminal) return;
      const ref = novaReferencia();
      await iniciar(ref);
      await controles.chegarAoTerminal(ref);
      const pedido = await provedor.cancelarCobranca(ref);
      const consulta = await provedor.consultarCobranca(ref);
      expect(["aguardando", "cancelado"]).toContain(pedido?.situacao);
      if (pedido?.situacao === "aguardando") {
        expect(consulta?.situacao).toBe("aguardando");
        // O pagamento em andamento termina: aprovado, com o dinheiro (o motor devolve se já tinha desistido).
        const { situacao } = await controles.aprovar(ref);
        expect(situacao.situacao).toBe("aprovado");
        expect(await provedor.consultarCobranca(ref)).toEqual(situacao);
      } else expect(consulta).toEqual({ situacao: "cancelado" });
    });

    it("conferir na maquininha (action_required): nunca é aprovado; o aviso diz 'conferir'; a consulta também", async () => {
      const { provedor, controles } = montar();
      if (!controles.deixarParaConferir) return;
      const ref = novaReferencia();
      await iniciar(ref);
      const { situacao, aviso } = await controles.deixarParaConferir(ref);
      expect(situacao).toEqual({ situacao: "conferir", motivo: "acao_no_terminal" });
      expect(situacaoPresencialValida(situacao, ref)).toBe(true);
      expect(autentico(await provedor.conferirAviso(aviso)).cobrancas[0]).toMatchObject({ referencia: ref, situacao: "conferir" });
      expect(await provedor.consultarCobranca(ref)).toEqual(situacao);
      // Nem o cancelamento pela API muda: a equipe confere no aparelho.
      expect((await provedor.cancelarCobranca(ref))?.situacao).not.toBe("cancelado");
      expect(combinarSituacaoPresencial({ situacao: "aguardando", expiraEm: new Date() }, situacao)).toBe("mudar");
    });

    it("devolução: só o valor inteiro; a mesma chave devolve a MESMA devolução; não devolve duas vezes nem o que não foi pago", async () => {
      const { provedor, controles } = montar();
      const ref = novaReferencia();
      await iniciar(ref, 5_000);
      const { situacao } = await controles.aprovar(ref);
      if (situacao.situacao !== "aprovado") throw new Error("não aprovou");
      const idPagamento = situacao.pagamento.idPagamento;
      const chave = novaReferencia();
      const parcial = await provedor.devolver({ idPagamento, valorCentavos: 2_000, chave: novaReferencia() });
      expect(parcial.situacao).toBe("recusada");
      const d = await provedor.devolver({ idPagamento, valorCentavos: 5_000, chave });
      expect(d).toMatchObject({ chave, idPagamento, valorCentavos: 5_000, situacao: "devolvida" });
      expect(await provedor.devolver({ idPagamento, valorCentavos: 5_000, chave })).toEqual(d);
      expect(await provedor.consultarDevolucao(chave)).toEqual(d);
      expect((await provedor.devolver({ idPagamento, valorCentavos: 5_000, chave: novaReferencia() })).situacao).toBe("recusada");
      expect((await provedor.devolver({ idPagamento: "PAGAMENTOQUENAOEXISTE", valorCentavos: 5_000, chave: novaReferencia() })).situacao).toBe("recusada");
      expect(await provedor.consultarDevolucao(novaReferencia())).toBeNull();
      // A devolução não muda a cobrança: ela continua "aprovado" (o pedido sabe da devolução pelo registro dela).
      expect(await provedor.consultarCobranca(ref)).toEqual(situacao);
    });
  });
}
