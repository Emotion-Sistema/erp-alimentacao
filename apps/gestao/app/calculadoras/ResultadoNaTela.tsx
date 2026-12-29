"use client";

/**
 * O resultado de qualquer calculadora no formato comum (decisão 0083): o valor, a frase, as tabelas (quando houver), a conta
 * passo a passo, de onde vieram os números, os avisos, a hora da conta e a marca "Simulação" quando um número foi trocado.
 */
import { Aviso, SeloDeSituacao } from "@erp/interface";
import type { ResultadoDaCalculadora } from "@erp/dominio/calculadoras";
import { formatarDataHora } from "../formatar";
import { LinhaDoDetalhe } from "../painel/Painel";

/** O resultado no formato comum (decisão 0083): o valor, a conta, de onde vieram os números, quando e se é simulação. */
export function ResultadoNaTela({ r }: { r: ResultadoDaCalculadora }) {
  return (
    <section className="pn-detalhe__parte calc-conta" aria-live="polite" data-testid="resultado-da-calculadora" data-simulacao={r.simulacao ? "sim" : "nao"}>
      <h3>Resultado</h3>
      <div className="calc-resultado__selos">
        {r.simulacao ? (
          <SeloDeSituacao situacao="atencao">Simulação</SeloDeSituacao>
        ) : r.entradaDigitada ? (
          <SeloDeSituacao situacao="info">{r.entradaDigitada}</SeloDeSituacao>
        ) : (
          <SeloDeSituacao situacao="ok">Números do sistema</SeloDeSituacao>
        )}
      </div>
      <p className="pn-detalhe__valor" data-testid="resultado-valor">
        {r.valor}
      </p>
      <p>{r.frase}</p>
      {(r.grupos ?? []).map((g) => (
        <div key={g.titulo} data-testid={`grupo-do-resultado-${g.titulo}`}>
          <h3>{g.titulo}</h3>
          {g.linhas.map((l, i) => (
            <LinhaDoDetalhe key={i} nome={l.detalhe ? <>{l.nome} <span className="calc-detalhe">({l.detalhe})</span></> : l.nome} valor={l.valor} />
          ))}
        </div>
      ))}
      <div>
        <h3>A conta</h3>
        {r.conta.map((p, i) => (
          <LinhaDoDetalhe key={i} nome={p.simulado ? `${p.texto} (simulação)` : p.texto} valor={p.valor} />
        ))}
      </div>
      <div>
        <h3>De onde vieram os números</h3>
        <ul className="calc-fontes">
          {r.fontes.map((f, i) => (
            <li key={i}>
              {f.nome}: {f.origem}
              {f.quando ? `, gravado em ${formatarDataHora(f.quando)}` : ""}
            </li>
          ))}
          {r.simulacao && r.numerosTrocados.map((t, i) => <li key={`t${i}`}>Trocado à mão: {t}</li>)}
        </ul>
      </div>
      {r.avisos.map((a, i) => (
        <Aviso key={i} tipo="atencao">
          {a}
        </Aviso>
      ))}
      <p>Calculado em {formatarDataHora(r.calculadoEm)}.</p>
    </section>
  );
}
