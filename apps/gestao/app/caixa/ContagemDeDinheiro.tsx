"use client";

/**
 * Contagem do dinheiro por cédula e moeda (RC-13 §1): a pessoa digita quantas tem de cada e a tela
 * soma. Duas colunas no fechamento ("contei" e "fica de troco"). Quem soma de verdade é o servidor.
 */
import { CEDULAS, MOEDAS, nomeDaCedula, reais } from "@erp/dominio/caixa";

export type Quantidades = Record<string, string>;

/** Quantidades válidas da tela para enviar ao servidor (vazio = 0). Inválida: null. */
export function contagemParaEnviar(q: Quantidades): Record<string, number> | null {
  const saida: Record<string, number> = {};
  for (const [k, v] of Object.entries(q)) {
    const t = v.trim();
    if (t === "") continue;
    if (!/^\d{1,4}$/.test(t)) return null;
    if (Number(t) > 0) saida[k] = Number(t);
  }
  return saida;
}

export function somaDaTela(q: Quantidades): number {
  let total = 0;
  for (const [k, v] of Object.entries(q)) if (/^\d{1,4}$/.test(v.trim())) total += Number(k) * Number(v.trim());
  return total;
}

type Coluna = { titulo: string; valores: Quantidades; aoMudar: (q: Quantidades) => void; testid: string };

export function ContagemDeDinheiro({ colunas, legenda }: { colunas: Coluna[]; legenda: string }) {
  const linha = (valor: number) => (
    <tr key={valor}>
      <th scope="row">{nomeDaCedula(valor)}</th>
      {colunas.map((c) => (
        <td key={c.titulo}>
          <input
            className="erp-campo__entrada cx-contagem__campo"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            aria-label={`${c.titulo}: quantas de ${nomeDaCedula(valor)}`}
            value={c.valores[String(valor)] ?? ""}
            onChange={(e) => c.aoMudar({ ...c.valores, [String(valor)]: e.target.value })}
            data-testid={`${c.testid}-${valor}`}
          />
        </td>
      ))}
    </tr>
  );
  return (
    <table className="cx-contagem">
      <caption>{legenda}</caption>
      <thead>
        <tr>
          <th scope="col">Cédula ou moeda</th>
          {colunas.map((c) => (
            <th key={c.titulo} scope="col">
              {c.titulo}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr className="cx-contagem__grupo">
          <th scope="rowgroup" colSpan={colunas.length + 1}>
            Cédulas
          </th>
        </tr>
        {CEDULAS.map(linha)}
        <tr className="cx-contagem__grupo">
          <th scope="rowgroup" colSpan={colunas.length + 1}>
            Moedas
          </th>
        </tr>
        {MOEDAS.map(linha)}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          {colunas.map((c) => (
            <td key={c.titulo} data-testid={`${c.testid}-total`}>
              <strong>{reais(somaDaTela(c.valores))}</strong>
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}
