"use client";

/**
 * Aba "Consumo" (RC-11): potes que saíram do buffet por sabor, por dia (14 dias) ou por semana (8 semanas), já sem a
 * sobra registrada. Os sabores que mais saem primeiro, com uma barra simples (CSS) e os números por período.
 */
import { useCallback, useEffect, useState } from "react";
import { quartosEmPotes, type HistoricoDeConsumo, type PeriodoDoHistorico } from "@erp/dominio/potes";
import { chamar } from "../../chamar";
import { AbasDeVisoes, CartaoQueAbre, CartoesDaLista, EstadoDaLista, TabelaPadrao, usarCelular, type ColunaDaLista } from "../../lista-padrao";
import { podeTentarDeNovo } from "../comum";
import { TP } from "./textos";

type Linha = HistoricoDeConsumo["sabores"][number];
const ID = "lista-do-consumo";

export function Consumo() {
  const [periodo, setPeriodo] = useState<PeriodoDoHistorico>("dia");
  const [dados, setDados] = useState<HistoricoDeConsumo | null>(null);
  const [erro, setErro] = useState("");
  const [podeRepetir, setPodeRepetir] = useState(true);
  const celular = usarCelular();
  const carregar = useCallback(async (p: PeriodoDoHistorico, vivo: () => boolean = () => true) => {
    const r = await chamar<HistoricoDeConsumo>(`/api/estoque/sorvete/consumo?periodo=${p}`);
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else {
      setErro(r.mensagem);
      setPodeRepetir(podeTentarDeNovo(r.status));
    }
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(periodo, () => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar, periodo]);

  const atual = dados?.periodo === periodo ? dados : null;
  const maior = Math.max(1, ...(atual?.sabores ?? []).map((s) => s.total));
  const rotuloDo = (iso: string) => (periodo === "dia" ? TP.diaDe(iso) : TP.semanaDe(iso));
  const total = (s: Linha) => (
    <span className="pts-barra">
      <span className="pts-barra__trilho" aria-hidden="true">
        <span className="pts-barra__cheio" style={{ width: `${Math.round((s.total / maior) * 100)}%` }} />
      </span>
      <strong className="pts-numero" data-testid="consumo-total">
        {TP.potesTexto(quartosEmPotes(s.total))}
      </strong>
    </span>
  );
  // No computador: os últimos 7 períodos em colunas (os outros entram no total).
  const ultimos = (atual?.periodos ?? []).slice(-7);
  const colunas: ColunaDaLista<Linha>[] = [
    { id: "sabor", titulo: TP.colSabor, fixa: true, celula: (s) => <strong>{s.nome}</strong> },
    { id: "total", titulo: TP.colTotal, fixa: true, celula: total },
    ...ultimos.map((p) => ({
      id: p,
      titulo: rotuloDo(p),
      alinhar: "fim" as const,
      celula: (s: Linha) => {
        const q = s.porPeriodo[(atual?.periodos ?? []).indexOf(p)] ?? 0;
        return <span className={q ? "pts-numero" : "pts-suave"}>{q ? quartosEmPotes(q) : "0"}</span>;
      },
    })),
    { id: "perdas", titulo: TP.colPerdas, alinhar: "fim", celula: (s) => <span className={s.perdas ? "pts-numero" : "pts-suave"}>{s.perdas}</span> },
  ];

  return (
    <div className="pts-sabores" data-testid="consumo-dos-potes">
      <p className="hor-tela__intro">{TP.consumoIntro}</p>
      <AbasDeVisoes
        rotulo={TP.periodos}
        controla={ID}
        atual={periodo}
        aoEscolher={(v) => setPeriodo(v as PeriodoDoHistorico)}
        visoes={[
          { id: "dia", nome: TP.porDia },
          { id: "semana", nome: TP.porSemana },
        ]}
      />
      <EstadoDaLista
        id={ID}
        carregando={!atual && !erro}
        erro={erro}
        textoCarregando={TP.carregandoConsumo}
        aoTentarDeNovo={podeRepetir ? () => void carregar(periodo) : undefined}
        vazio={atual && atual.sabores.length === 0 ? TP.consumoVazio : null}
      >
        {celular ? (
          <CartoesDaLista
            rotulo={TP.rotuloConsumo}
            id={ID}
            linhas={atual?.sabores ?? []}
            chave={(s) => s.saborId}
            cartao={(s) => (
              <CartaoQueAbre titulo={s.nome} rotulo={s.nome}>
                {total(s)}
                {s.perdas > 0 && (
                  <span className="pts-cartao__linha">
                    {TP.colPerdas}: {s.perdas}
                  </span>
                )}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao rotulo={TP.rotuloConsumo} id={ID} colunas={colunas} linhas={atual?.sabores ?? []} chave={(s) => s.saborId} ordem={null} aoOrdenar={() => undefined} propsDaLinha={(s) => ({ "data-testid": `consumo-${s.nome}` })} />
          </div>
        )}
      </EstadoDaLista>
    </div>
  );
}
