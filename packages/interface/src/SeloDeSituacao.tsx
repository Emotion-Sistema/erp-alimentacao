import type { HTMLAttributes } from "react";

/**
 * Situações com uma regra única de cor (decisão 0042): verde = ok, âmbar = atenção, vermelho = urgente,
 * azul = informação, cinza = inativo. Sempre com a palavra junto, nunca só a cor (o ponto só enfeita).
 */
export type Situacao = "ok" | "atencao" | "urgente" | "info" | "inativo";

/** Palavra padrão de cada situação (a tela pode trocar por uma mais exata, ex.: "Aberto", "Desativado"). */
export const PALAVRA_DA_SITUACAO: Readonly<Record<Situacao, string>> = {
  ok: "Em dia",
  atencao: "Atenção",
  urgente: "Urgente",
  info: "Informação",
  inativo: "Inativo",
};

/** Selo de situação: pílula pequena com ponto e palavra, nas cores das variáveis --situacao-*. */
export function SeloDeSituacao({
  situacao,
  className,
  children,
  ...resto
}: HTMLAttributes<HTMLSpanElement> & { situacao: Situacao }) {
  return (
    <span
      className={["erp-selo", "erp-situacao", `erp-situacao--${situacao}`, className].filter(Boolean).join(" ")}
      data-situacao={situacao}
      {...resto}
    >
      <span className="erp-situacao__ponto" aria-hidden="true" />
      {children ?? PALAVRA_DA_SITUACAO[situacao]}
    </span>
  );
}
