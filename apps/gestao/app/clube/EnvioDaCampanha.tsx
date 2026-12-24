"use client";

/**
 * "Enviar agora" de uma campanha agendada (decisão 0072, parte 6b; migração 0108), dentro da gaveta da campanha. Só para quem
 * tem `clube.enviar_campanhas`. Primeiro a PRÉVIA (quantos clientes e aparelhos recebem agora; quantos ficam de fora pelo
 * limite por pessoa); depois a caixa "Confirmo o envio desta mensagem a N clientes" e o botão. O servidor confere de novo o
 * número, a chave geral, o Clube ligado, a casa aberta e o limite da semana; a mensagem dele aparece aqui.
 */
import { useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { CAMPANHAS_DESLIGADAS, confirmarEnvio, type DisparoDaCampanha, type PreviaDaCampanha } from "@erp/dominio/clube-campanhas";
import { chamar } from "../chamar";
import { Marcador } from "../Campo";

export const TEN = {
  titulo: "Enviar agora",
  intro: "Vai só para os membros com o aceite de ofertas que ligaram as ofertas no celular. Nada sai sem o seu toque.",
  verPrevia: "Ver quantos recebem",
  previa: (p: PreviaDaCampanha) =>
    `Agora: ${p.destinatarios} ${p.destinatarios === 1 ? "cliente" : "clientes"} (${p.aparelhos} ${p.aparelhos === 1 ? "aparelho" : "aparelhos"}).` +
    (p.pulados ? ` ${p.pulados} ${p.pulados === 1 ? "fica" : "ficam"} de fora pelo limite por pessoa.` : ""),
  confirmarAjuda: "Marque para confirmar que é para enviar mesmo.",
  confirmarExemplo: "Marque e toque em Enviar agora.",
  enviar: "Enviar agora",
  enviada: (d: DisparoDaCampanha) => `Campanha enviada para ${d.destinatarios} ${d.destinatarios === 1 ? "cliente" : "clientes"}.`,
};

export function EnvioDaCampanha({ campanhaId, aoEnviada }: { campanhaId: number; aoEnviada: (d: DisparoDaCampanha) => void }) {
  const [previa, setPrevia] = useState<(PreviaDaCampanha & { chaveLigada: boolean; resumo: string }) | null>(null);
  const [confirmo, setConfirmo] = useState(false);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  async function verPrevia() {
    setErro("");
    setConfirmo(false);
    setOcupado(true);
    const r = await chamar<PreviaDaCampanha & { chaveLigada: boolean; resumo: string }>("/api/clube/campanhas/previa", "POST", { id: campanhaId });
    setOcupado(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setPrevia(r.dados);
  }

  async function enviar() {
    if (!previa || !confirmo || ocupado) return;
    setErro("");
    setOcupado(true);
    const r = await chamar<DisparoDaCampanha>("/api/clube/campanhas/enviar", "POST", { id: campanhaId, confirmo: previa.destinatarios, resumo: previa.resumo });
    setOcupado(false);
    if (!r.ok || !r.dados) {
      setPrevia(null);
      return setErro(r.mensagem);
    }
    aoEnviada(r.dados);
  }

  return (
    <section className="hor-form" aria-label={TEN.titulo} data-testid="enviar-campanha">
      <h3 className="hor-cat__nome">{TEN.titulo}</h3>
      <p className="lp-suave">{TEN.intro}</p>
      <div className="hor-secao__botoes">
        <Botao variante="secundario" onClick={() => void verPrevia()} disabled={ocupado}>
          {TEN.verPrevia}
        </Botao>
      </div>
      {previa && (
        <>
          <p data-testid="previa-do-envio">{TEN.previa(previa)}</p>
          {!previa.chaveLigada ? (
            <Aviso tipo="atencao">{CAMPANHAS_DESLIGADAS}</Aviso>
          ) : (
            <>
              <Marcador rotulo={confirmarEnvio(previa.destinatarios)} explicacao={TEN.confirmarAjuda} exemplo={TEN.confirmarExemplo} checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} />
              <div className="hor-secao__botoes">
                <Botao variante="secundario" onClick={() => void enviar()} disabled={!confirmo || ocupado}>
                  {TEN.enviar}
                </Botao>
              </div>
            </>
          )}
        </>
      )}
      <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
    </section>
  );
}
