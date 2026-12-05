"use client";

/** Lista do extrato da conta do funcionário: compras (itens, desconto, valor) e pagamentos. */
import { NOME_DA_FORMA, reais, type ExtratoDoFuncionario, type FormaDePagamento } from "@erp/dominio/caixa";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function ExtratoDaConta({ extrato }: { extrato: ExtratoDoFuncionario }) {
  if (extrato.lancamentos.length === 0) return <p className="hor-vazio">Nada na conta ainda.</p>;
  return (
    <ul className="hor-cats" data-testid="extrato">
      {extrato.lancamentos.map((l, i) => (
        <li key={i} className="hor-cats__item">
          <div className="hor-cat">
            <span className="hor-cat__nome">
              {l.tipo === "compra" ? `Compra: ${l.rotulo}` : `Pagamento em ${NOME_DA_FORMA[l.forma as FormaDePagamento] ?? l.forma}`}
            </span>
            <span className="hor-cat__descricao">
              {quando(l.em)}
              {l.tipo === "compra" && l.itens.length > 0 ? `. ${l.itens.join(", ")}` : ""}
              {l.tipo === "compra" && l.descontoPorcento > 0 ? `. Desconto de ${l.descontoPorcento}%` : ""}
            </span>
            <span className="hor-cat__acoes">{l.tipo === "compra" ? reais(l.valorCentavos) : `− ${reais(l.valorCentavos)}`}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
