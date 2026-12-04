"use client";

/**
 * Tempo na produção (E16, RC-10 §7, decisão 0037): a fila de agora por área e por tipo (o que já está à
 * frente ÷ capacidade) e o "Prometido x realizado" do período, com as sugestões para corrigir o tempo
 * de preparo do cadastro quando o real medido difere 20% ou mais. Só leitura; o servidor confere
 * producao.ver em cada chamada. A fila se atualiza sozinha a cada 15 segundos.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Celula, Selo, Tabela } from "@erp/interface";
import type { FilaAgora, RelatorioDosTempos } from "@erp/dominio/estimativa";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";

const ATUALIZAR_A_CADA_MS = 15_000;
const PERIODOS = [1, 7, 30] as const;
const NOME_DA_AREA = { cozinha: "Cozinha", cafeteria: "Cafeteria" } as const;

const minutos = (s: number) => (s <= 0 ? "sem fila" : `${Math.ceil(s / 60)} min`);
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function TemposDaProducao() {
  const [fila, setFila] = useState<FilaAgora | null>(null);
  const [erroFila, setErroFila] = useState("");
  const [dias, setDias] = useState<(typeof PERIODOS)[number]>(7);
  const [rel, setRel] = useState<RelatorioDosTempos | null>(null);
  const [erroRel, setErroRel] = useState("");

  const carregarFila = useCallback(async () => {
    const r = await chamar<FilaAgora>("/api/producao/fila");
    if (r.ok && r.dados) {
      setFila(r.dados);
      setErroFila("");
    } else setErroFila(r.mensagem);
  }, []);

  useEffect(() => {
    void carregarFila();
    const relogio = setInterval(() => void carregarFila(), ATUALIZAR_A_CADA_MS);
    return () => clearInterval(relogio);
  }, [carregarFila]);

  useEffect(() => {
    let vivo = true;
    setRel(null);
    void chamar<RelatorioDosTempos>(`/api/producao/tempos?dias=${dias}`).then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) {
        setRel(r.dados);
        setErroRel("");
      } else setErroRel(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [dias]);

  const tiposComFila = fila?.tipos.filter((t) => t.esperaS > 0) ?? [];
  return (
    <>
      <section className="hor-secao" aria-labelledby="prod-fila" data-testid="fila-por-tipo">
        <h2 id="prod-fila">Fila de agora</h2>
        <p className="hor-secao__intro">Quanto tempo um pedido novo espera para começar, pelo que já está à frente e quantos itens cada tipo faz ao mesmo tempo.</p>
        {erroFila && <Aviso tipo="perigo">{erroFila}</Aviso>}
        {!fila && !erroFila && <p>Carregando...</p>}
        {fila && (
          <>
            <p className="prod-fila__areas">
              {fila.areas.map((a) => (
                <span key={a.area} data-testid={`fila-area-${a.area}`}>
                  {NOME_DA_AREA[a.area]}: <b>{a.esperaS > 0 ? a.texto : "sem fila"}</b>
                </span>
              ))}
            </p>
            {tiposComFila.length === 0 ? (
              <p className="hor-vazio">Nenhum tipo com fila agora.</p>
            ) : (
              <Tabela>
                <thead>
                  <tr>
                    <th scope="col">Tipo</th>
                    <th scope="col">Área</th>
                    <th scope="col">Pedidos à frente</th>
                    <th scope="col">Ao mesmo tempo</th>
                    <th scope="col">Espera</th>
                  </tr>
                </thead>
                <tbody>
                  {tiposComFila.map((t) => (
                    <tr key={t.tipoId}>
                      <Celula rotulo="Tipo">{t.nome}</Celula>
                      <Celula rotulo="Área">{NOME_DA_AREA[t.area]}</Celula>
                      <Celula rotulo="Pedidos à frente">{t.pedidos}</Celula>
                      <Celula rotulo="Ao mesmo tempo">{t.capacidade}</Celula>
                      <Celula rotulo="Espera">{minutos(t.esperaS)}</Celula>
                    </tr>
                  ))}
                </tbody>
              </Tabela>
            )}
          </>
        )}
      </section>

      <section className="hor-secao" aria-labelledby="prod-prometido" data-testid="prometido-x-realizado">
        <h2 id="prod-prometido">Prometido x realizado</h2>
        <p className="hor-secao__intro">Cada envio para a cozinha grava a hora prometida. Aqui você vê quantos ficaram prontos no prazo e o que corrigir.</p>
        <div className="balcao-barra">
          <div className="balcao-chips" role="group" aria-label="Período">
            {PERIODOS.map((d) => (
              <button key={d} type="button" className="balcao-chip" aria-pressed={dias === d} onClick={() => setDias(d)}>
                {d === 1 ? "Últimas 24 horas" : `Últimos ${d} dias`}
              </button>
            ))}
          </div>
        </div>
        {erroRel && <Aviso tipo="perigo">{erroRel}</Aviso>}
        {!rel && !erroRel && <p>Carregando...</p>}
        {rel && rel.total === 0 && <p className="hor-vazio">Nenhum pedido enviado para a produção no período.</p>}
        {rel && rel.total > 0 && (
          <>
            <ul className="prod-numeros" aria-label="Resumo do período">
              <li data-testid="no-prazo">
                <b>{rel.noPrazo}</b> no prazo
              </li>
              <li data-testid="atrasadas">
                <b>{rel.atrasadas}</b> {rel.atrasadas === 1 ? "atrasada" : "atrasadas"}
              </li>
              <li>
                <b>{rel.pendentes}</b> ainda na produção
              </li>
              {rel.atrasadas > 0 && (
                <li>
                  Atraso médio <b>{rel.atrasoMedioMin} min</b>, maior <b>{rel.maiorAtrasoMin} min</b>
                </li>
              )}
            </ul>
            {rel.piores.length > 0 && (
              <Tabela aria-label="Envios mais atrasados">
                <thead>
                  <tr>
                    <th scope="col">Pedido</th>
                    <th scope="col">Enviado</th>
                    <th scope="col">Prometido</th>
                    <th scope="col">Pronto</th>
                    <th scope="col">Atraso</th>
                  </tr>
                </thead>
                <tbody>
                  {rel.piores.map((p) => (
                    <tr key={`${p.pedidoId}-${p.enviadaEm}`}>
                      <Celula rotulo="Pedido">{p.rotulo}</Celula>
                      <Celula rotulo="Enviado">{formatarDataHora(p.enviadaEm)}</Celula>
                      <Celula rotulo="Prometido">{hora(p.prometidoPara)}</Celula>
                      <Celula rotulo="Pronto">{hora(p.prontaEm)}</Celula>
                      <Celula rotulo="Atraso">
                        <Selo variante="perigo">{p.atrasoMin} min</Selo>
                      </Celula>
                    </tr>
                  ))}
                </tbody>
              </Tabela>
            )}
          </>
        )}
        {rel && rel.sugestoes.length > 0 && (
          <div data-testid="sugestoes-de-tempo">
            <h3>Tempo de preparo para conferir no cadastro</h3>
            <p className="hor-secao__intro">O tempo real (o que a cozinha cumpre em 9 de cada 10 vezes) está bem diferente do cadastrado. A previsão já usa o real; corrija o cadastro em Produtos se fizer sentido.</p>
            <Tabela>
              <thead>
                <tr>
                  <th scope="col">Produto</th>
                  <th scope="col">No cadastro</th>
                  <th scope="col">Real</th>
                  <th scope="col">Medidas</th>
                </tr>
              </thead>
              <tbody>
                {rel.sugestoes.map((s) => (
                  <tr key={s.produtoId}>
                    <Celula rotulo="Produto">{s.produto}</Celula>
                    <Celula rotulo="No cadastro">{s.cadastroMin} min</Celula>
                    <Celula rotulo="Real">{Math.ceil(s.medidoS / 60)} min</Celula>
                    <Celula rotulo="Medidas">{s.amostras}</Celula>
                  </tr>
                ))}
              </tbody>
            </Tabela>
          </div>
        )}
      </section>
    </>
  );
}
