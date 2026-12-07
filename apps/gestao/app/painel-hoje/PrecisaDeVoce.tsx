"use client";

import Link from "next/link";
import { useState } from "react";
import { SeloDeSituacao } from "@erp/interface";
import type { PendenciaDoPainel } from "@erp/dominio/painel";

/** Quantas aparecem antes do "Ver todas": 5 no computador e 3 no celular (como nas telas aprovadas). */
const NO_COMPUTADOR = 5;
const NO_CELULAR = 3;

/**
 * "Precisa de você" (decisão 0042, parte 2): pendências reais com selo e um botão que leva à tela que
 * faz a ação. Só o primeiro botão é o laranja (um só destaque forte por tela). Quem decide o que entra é
 * o servidor; aqui só a lista e o "Ver todas".
 */
export function PrecisaDeVoce({ itens }: { itens: PendenciaDoPainel[] }) {
  const [todas, setTodas] = useState(false);
  return (
    <section className="hoje-bloco hoje-precisa" aria-labelledby="hoje-precisa" data-testid="precisa-de-voce" data-todas={todas || undefined}>
      <h2 id="hoje-precisa" className="hoje-bloco__titulo">
        Precisa de você
        {itens.length > 0 && (
          <span className="hoje-precisa__conta" aria-label={`${itens.length} pendências`}>
            {itens.length}
          </span>
        )}
      </h2>
      {itens.length === 0 ? (
        <p className="hoje-precisa__vazio" data-testid="tudo-em-dia">
          <SeloDeSituacao situacao="ok">Tudo em dia</SeloDeSituacao> Nada esperando por você agora.
        </p>
      ) : (
        <>
          <ul className="hoje-precisa__lista">
            {itens.map((x, k) => (
              <li
                key={x.chave}
                className="hoje-precisa__item"
                data-chave={x.chave}
                data-extra={k >= NO_COMPUTADOR ? "sempre" : k >= NO_CELULAR ? "celular" : undefined}
              >
                <SeloDeSituacao situacao={x.situacao}>{x.selo}</SeloDeSituacao>
                <span className="hoje-precisa__texto">{x.texto}</span>
                <Link href={x.caminho} className={`erp-botao ${k === 0 ? "erp-botao--primario" : "erp-botao--secundario"} hoje-precisa__botao`}>
                  {x.botao}
                </Link>
              </li>
            ))}
          </ul>
          {itens.length > NO_CELULAR && (
            <button
              type="button"
              className={`hoje-precisa__todas${itens.length > NO_COMPUTADOR ? "" : " hoje-precisa__todas--celular"}`}
              aria-expanded={todas}
              onClick={() => setTodas((t) => !t)}
            >
              {todas ? "Ver menos" : `Ver todas (${itens.length})`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
