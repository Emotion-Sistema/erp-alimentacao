"use client";

/**
 * A ordem sugerida das paradas da saída (E29 parte 4, decisão 0073; ideia nº 23, opção grátis, sem mapa): o bairro mais perto
 * primeiro, as paradas do mesmo bairro juntas, e a previsão de cada parada somando as anteriores (o tempo de cada bairro: o
 * real pelo histórico ou o cadastrado na Loja online). O caixa decide: "Usar a ordem sugerida" só troca a ordem marcada.
 */
import { Botao } from "@erp/interface";
import type { PedidoNaExpedicao } from "@erp/dominio/entregas";
import { ordemSugerida, preverParadas, textoDoTempo } from "@erp/dominio/entregas-rota";

const MIN = 60_000;

export function OrdemSugerida({ marcados, aoUsar }: { marcados: PedidoNaExpedicao[]; aoUsar: (ids: number[]) => void }) {
  if (marcados.length === 0) return null;
  const paradas = marcados.map((p) => ({ id: p.pedidoId, bairroId: p.bairroId, bairro: p.bairro, minutos: p.tempo?.minutos ?? null }));
  const sugerida = ordemSugerida(paradas);
  const naOrdem = sugerida.map((id) => paradas.find((p) => p.id === id)!);
  const conta = preverParadas(naOrdem, 0, 0);
  const igual = sugerida.every((id, i) => id === marcados[i]!.pedidoId);
  const porId = new Map(marcados.map((p) => [p.pedidoId, p]));
  return (
    <div className="mb-ordem" data-testid="ordem-sugerida">
      <p className="mb-ordem__titulo">Ordem sugerida (o bairro mais perto primeiro)</p>
      <ol className="mb-ordem__lista">
        {naOrdem.map((p, i) => {
          const d = conta.paradas[i]!.previstaEm;
          const pedido = porId.get(p.id)!;
          return (
            <li key={p.id}>
              <span>
                <strong>{pedido.rotulo}</strong>, {pedido.bairro} <span className="lp-suave">({pedido.tempo ? textoDoTempo(pedido.tempo) : "sem tempo"})</span>
              </span>
              <span className="lp-numero">{d === null ? "sem previsão" : `+${Math.round(d / MIN)} min`}</span>
            </li>
          );
        })}
      </ol>
      <p className="lp-suave" data-testid="ordem-volta">
        {conta.voltaEm === null ? "Sem previsão da volta: um bairro sem tempo cadastrado." : `Volta à loja em cerca de ${Math.round(conta.voltaEm / MIN)} min depois do Saí.`}
      </p>
      {!igual && (
        <Botao variante="secundario" onClick={() => aoUsar(sugerida)}>
          Usar a ordem sugerida
        </Botao>
      )}
    </div>
  );
}
