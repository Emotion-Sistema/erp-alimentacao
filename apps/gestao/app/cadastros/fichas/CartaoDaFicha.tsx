"use client";

/**
 * Peças da ficha aberta: selo Completa ou Incompleta (com quantas pendências), o custo por porção e
 * quanto ele é do preço na loja e no delivery (só para quem vê custo; o servidor manda nulo para os
 * outros). Passou do limite: selo de alerta com ícone e texto (nunca só a cor). A lista de fichas é a
 * lista padrão (`ListaDeFichas.tsx`, decisão 0042, parte 5).
 */
import { Selo, SeloDeSituacao } from "@erp/interface";
import type { ResumoDaFicha } from "@erp/dominio";
import { textoDoCusto, textoDoPb } from "./contas";
import { TF } from "./textos";

const C = TF.cartao;

/** Selo de situação (decisão 0042): Completa (ok) / Incompleta, n pendências (atenção), sempre com a palavra. */
export function SeloDaSituacao({ resumo }: { resumo: ResumoDaFicha }) {
  return resumo.completa ? (
    <SeloDeSituacao situacao="ok" data-testid="situacao-da-ficha">
      {C.completa}
    </SeloDeSituacao>
  ) : (
    <SeloDeSituacao situacao="atencao" data-testid="situacao-da-ficha">
      {C.incompleta(resumo.pendencias)}
    </SeloDeSituacao>
  );
}

/** "16,4% do preço" com alerta quando passa do limite. */
export function PercentualDoPreco({ rotulo, pb, limite, testid }: { rotulo: string; pb: number | null; limite: number; testid: string }) {
  if (pb === null) return null;
  const acima = pb > limite;
  return (
    <Selo variante={acima ? "perigo" : "neutro"} icone={acima ? "alerta" : undefined} data-testid={testid} data-acima={acima ? "sim" : "nao"}>
      {rotulo}: {C.doPreco(textoDoPb(pb))}
      {acima && <span>, {C.acimaDoLimite(textoDoPb(limite))}</span>}
    </Selo>
  );
}

/** Custo de uma porção (ou de 1 un do preparo); preparo em g ou ml não mostra (o centavo por grama não diz nada). */
export function CustoDaFicha({ resumo }: { resumo: ResumoDaFicha }) {
  if (resumo.custoCentavos === null) return null;
  if (resumo.tipo === "preparo" && resumo.unidadeRendimento !== "un") return null;
  return (
    <p className="fichas-custo" data-testid="custo-da-ficha">
      <span className="fichas-custo__rotulo">{resumo.tipo === "preparo" ? C.custoUnidade("unidade") : C.custoPorcao}</span>{" "}
      <span className="fichas-custo__valor">{textoDoCusto(resumo.custoCentavos)}</span>
      {resumo.custoParcial && (
        <Selo variante="alerta" className="fichas-custo__parcial" title={C.parcialExplicacao}>
          {C.parcial}
        </Selo>
      )}
    </p>
  );
}
