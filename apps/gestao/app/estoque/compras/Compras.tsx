"use client";

/**
 * Compras do estoque (decisão 0042, parte 6): a Reposição (o que está abaixo do mínimo, com o pedido por fornecedor),
 * dar entrada, a lista das entradas (lista padrão, com a gaveta de cada entrada) e o saldo inicial por planilha.
 */
import { useState } from "react";
import { TopoDaLista } from "../../lista-padrao";
import { Abas } from "../../pecas/Abas";
import type { ContextoDoEstoque } from "../contexto";
import { TE } from "../textos";
import { EntradaDeMercadoria } from "./EntradaDeMercadoria";
import { ListaDeEntradas } from "./ListaDeEntradas";
import { Reposicao } from "./Reposicao";
import { SaldoInicial } from "./SaldoInicial";

type Aba = "repor" | "entrada" | "lista" | "saldo";

export function Compras({ contexto, usuarioId }: { contexto: ContextoDoEstoque; usuarioId: number }) {
  const [aba, setAba] = useState<Aba>("repor");
  const [versao, setVersao] = useState(0);
  const mudou = () => setVersao((v) => v + 1);
  return (
    <div className="hor-tela lp-tela est-tela">
      <TopoDaLista titulo={TE.compras.titulo} intro={TE.compras.intro} />
      <Abas
        rotulo={TE.compras.abas}
        abas={[
          { valor: "repor", texto: TE.compras.abaRepor },
          { valor: "lista", texto: TE.compras.abaLista },
          { valor: "entrada", texto: TE.compras.abaEntrada },
          { valor: "saldo", texto: TE.compras.abaSaldo },
        ]}
        atual={aba}
        aoTrocar={setAba}
      >
        {aba === "repor" && <Reposicao contexto={contexto} usuarioId={usuarioId} versao={versao} />}
        {aba === "entrada" && <EntradaDeMercadoria contexto={contexto} aoGravar={mudou} />}
        {aba === "lista" && <ListaDeEntradas contexto={contexto} usuarioId={usuarioId} versao={versao} />}
        {aba === "saldo" && <SaldoInicial contexto={contexto} aoGravar={mudou} />}
      </Abas>
    </div>
  );
}
