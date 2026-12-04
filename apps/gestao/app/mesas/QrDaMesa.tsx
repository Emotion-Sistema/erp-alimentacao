"use client";

/**
 * QR Code da mesa (E13 parte 3; RC-20). Supervisor e acima (mesas.numerar). O código aparece uma vez
 * só (o banco guarda o resumo): imprima na hora. Gerar de novo troca o código e o QR antigo para de valer.
 */
import { useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { chamar } from "../chamar";

type Qr = { nome: string; link: string; qrSvg: string };

export function QrDaMesa({ mesa }: { mesa: string }) {
  const [qr, setQr] = useState<Qr | null>(null);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  async function gerar() {
    setOcupado(true);
    setErro("");
    const r = await chamar<Qr>("/api/mesas/qr", "POST", { mesa });
    setOcupado(false);
    if (r.ok && r.dados) setQr(r.dados);
    else setErro(r.mensagem);
  }

  return (
    <div className="mesas-qr" data-testid="mesa-qr">
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {qr ? (
        <>
          {/* SVG gerado no nosso servidor pela biblioteca qrcode, só com o link da mesa. */}
          <div className="qr mesas-qr__figura" aria-label={`QR Code da ${qr.nome}`} role="img" dangerouslySetInnerHTML={{ __html: qr.qrSvg }} />
          <p className="mesas-qr__nome">{qr.nome}: aponte a câmera e peça pelo celular</p>
          <p className="mesas-qr__link" data-testid="mesa-qr-link">
            {qr.link}
          </p>
          <Botao variante="secundario" onClick={() => window.print()}>
            Imprimir
          </Botao>
        </>
      ) : (
        <>
          <Botao variante="secundario" onClick={() => void gerar()} disabled={ocupado}>
            Gerar QR Code da mesa
          </Botao>
          <p className="mesas-pop__onde">Gerar de novo troca o código: o QR impresso antes para de valer.</p>
        </>
      )}
    </div>
  );
}
