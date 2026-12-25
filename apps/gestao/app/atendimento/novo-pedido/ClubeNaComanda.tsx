"use client";

/**
 * O Clube E-MOTION na comanda (decisão 0072, parte 5b; ajuste 5c). O cliente mostra o código do Clube no app ("Sua conta",
 * 6 números que valem 5 minutos); o atendente (ou o caixa) digita e a comanda fica com o membro: o primeiro nome e o alerta de
 * alergia (só os nomes). Decisão do responsável (25/12/2026): o pedido com o atendente serve SÓ para o alerta e a cortesia
 * de aniversário (quem lança pede a cortesia e marca um item "para outra pessoa"); pontos e troca de pontos por prêmio são
 * do pedido pelo app na mesa (QR Code), que mostra a troca aqui. Nada aqui recebe nem marca pagamento.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { ItemDaComanda } from "@erp/dominio/pedidos";
import { COMANDA_SEM_PONTOS_HOJE } from "@erp/dominio/clube-membros";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { novaChave } from "../acoes-do-pedido";
import "./clube-na-comanda.css";

type ClubeDaComanda = {
  nome: string | null;
  saiu: boolean;
  alerta: string | null;
  itensParaOutra: number[];
  premios: { premioId: number; nome: string; pontos: number; alcanca: boolean }[] | null;
  cortesia: { pontos: number; ate: string } | null;
  premiosNaComanda: number;
  /** H109 (teto 2): no pedido pelo app, da 3ª comanda do dia em diante a comanda não ganha pontos. */
  ganhaPontos: boolean;
  /** "atendente": o código digitado (só o alerta e a cortesia, decisão de 25/12/2026); "app": o pedido pelo app na mesa. */
  origem: "atendente" | "app";
  /** O que dizer ao membro no pedido com o atendente (nulo no pedido pelo app). */
  aviso: string | null;
};

const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function ClubeNaComanda({ pedidoId, itensAbertos, aoMudar }: { pedidoId: number; itensAbertos: ItemDaComanda[]; aoMudar: () => void }) {
  const [clube, setClube] = useState<ClubeDaComanda | null | undefined>(undefined);
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aberto, setAberto] = useState(false);

  const ler = useCallback(async () => {
    const r = await chamar<ClubeDaComanda | null>(`/api/pedidos/clube?id=${pedidoId}`);
    // Sem a permissão (cargo que não usa o Clube na comanda), o bloco não aparece.
    if (r.status === 403) return setClube(undefined);
    if (r.ok) setClube(r.dados);
  }, [pedidoId]);
  useEffect(() => {
    void ler();
  }, [ler]);

  async function agir(caminho: string, corpo: Record<string, unknown>, sucesso: string, recarregarComanda = false) {
    setOcupado(true);
    setErro("");
    setOk("");
    const r = await chamar<ClubeDaComanda | null>(`/api/pedidos/clube/${caminho}`, "POST", { pedidoId, ...corpo });
    setOcupado(false);
    if (!r.ok) return setErro(r.mensagem);
    setOk(sucesso);
    setClube(r.dados);
    if (recarregarComanda) aoMudar();
  }

  if (clube === undefined) return null;
  if (clube === null)
    return (
      <section className="np-clube" aria-label="Clube E-MOTION" data-testid="clube-na-comanda">
        {!aberto ? (
          <button type="button" className="np-item__link" onClick={() => setAberto(true)} data-testid="abrir-clube">
            Cliente do Clube E-MOTION? Digite o código do app
          </button>
        ) : (
          <form
            className="np-clube__form"
            onSubmit={(e) => {
              e.preventDefault();
              void agir("identificar", { codigo }, "Cliente do Clube na comanda.").then(() => setCodigo(""));
            }}
          >
            <Campo
              rotulo="Código do Clube"
              explicacao='O cliente abre "Sua conta" no app do E-MOTION e toca "Mostrar meu código do Clube". O código tem 6 números e vale 5 minutos. Nunca peça CPF.'
              exemplo="482 913"
              inputMode="numeric"
              autoComplete="off"
              maxLength={9}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              data-testid="codigo-do-clube"
            />
            <Botao type="submit" disabled={ocupado || codigo.replace(/\D/g, "").length !== 6}>
              Identificar
            </Botao>
          </form>
        )}
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </section>
    );

  return (
    <section className="np-clube" aria-label="Clube E-MOTION" data-testid="clube-na-comanda">
      <div className="np-clube__cab">
        <SeloDeSituacao situacao="info">Clube E-MOTION</SeloDeSituacao>
        <b data-testid="membro-da-comanda">{clube.saiu ? "Membro saiu do Clube" : clube.nome}</b>
      </div>
      {clube.saiu && (
        <Aviso tipo="atencao">
          <span data-testid="membro-saiu">O membro desta comanda saiu do Clube ou apagou a conta: os pontos não entram. Tire o Clube desta comanda.</span>
        </Aviso>
      )}
      {!clube.saiu && clube.aviso && (
        <p className="np-aviso" role="note" data-testid="clube-com-o-atendente">
          {clube.aviso}
        </p>
      )}
      {!clube.saiu && clube.origem === "app" && !clube.ganhaPontos && (
        <Aviso tipo="atencao">
          <span data-testid="comanda-sem-pontos">{COMANDA_SEM_PONTOS_HOJE}</span>
        </Aviso>
      )}
      {clube.alerta && (
        <p className="np-clube__alerta" role="note" data-testid="alerta-da-comanda">
          {clube.alerta}
        </p>
      )}
      {clube.alerta && itensAbertos.length > 0 && (
        <ul className="np-clube__para" aria-label="Para quem é cada item">
          {itensAbertos.map((i) => (
            <li key={i.id}>
              <span>{i.nome}</span>
              {clube.itensParaOutra.includes(i.id) ? (
                <span className="np-aviso">Para outra pessoa (sem o alerta)</span>
              ) : (
                <button type="button" className="np-item__link" disabled={ocupado} onClick={() => void agir("para-outra", { itemId: i.id }, `${i.nome}: para outra pessoa.`)}>
                  É para outra pessoa
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {clube.cortesia && (
        <div className="np-clube__cortesia">
          <span>
            Semana do aniversário: o cliente pode pedir {clube.cortesia.pontos} pontos de cortesia (até {dataCurta(clube.cortesia.ate)}).
          </span>
          <Botao variante="secundario" disabled={ocupado} onClick={() => void agir("cortesia", {}, "Cortesia de aniversário lançada.")} data-testid="lancar-cortesia">
            Lançar a cortesia
          </Botao>
        </div>
      )}
      {clube.premios && clube.premios.length > 0 && (
        <details className="np-clube__premios">
          <summary>Trocar pontos por prêmio (consumo na loja)</summary>
          <ul>
            {clube.premios.map((p) => (
              <li key={p.premioId}>
                <span>
                  {p.nome} ({p.pontos} pontos)
                </span>
                <Botao
                  variante="secundario"
                  disabled={ocupado || !p.alcanca}
                  onClick={() => void agir("trocar", { premioId: p.premioId, pontosVistos: p.pontos, chave: novaChave("clube") }, `${p.nome} na comanda (troca de pontos).`, true)}
                >
                  {p.alcanca ? "Trocar" : "Pontos não dão"}
                </Botao>
              </li>
            ))}
          </ul>
        </details>
      )}
      {clube.premiosNaComanda === 0 && (
        <button type="button" className="np-item__link" disabled={ocupado} onClick={() => void agir("tirar", {}, "Cliente do Clube tirado desta comanda.")}>
          Tirar o Clube desta comanda
        </button>
      )}
      <div aria-live="polite">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {ok && <p className="np-aviso">{ok}</p>}
      </div>
    </section>
  );
}
