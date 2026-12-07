"use client";

/**
 * Tempo na produção (E16, RC-10 §7, decisão 0037): a fila de agora por área e por tipo (o que já está à
 * frente ÷ capacidade) e o "Prometido x realizado" do período, com as sugestões para corrigir o tempo
 * de preparo do cadastro quando o real medido difere 20% ou mais. Só leitura; o servidor confere
 * producao.ver em cada chamada. A fila se atualiza sozinha a cada 15 segundos.
 * Modelo PAINEL (decisão 0042, parte 12b): blocos com os números em cartões, o período em pílulas, carregando e erro
 * com "Tentar de novo" (a fila que falha numa releitura fica na tela, com o aviso).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Celula, SeloDeSituacao, Tabela } from "@erp/interface";
import type { FilaAgora, RelatorioDosTempos } from "@erp/dominio/estimativa";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import { EstadoDaLista } from "../lista-padrao";
import { BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../painel/Painel";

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

  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let vivo = true;
    setRel(null);
    setErroRel("");
    void chamar<RelatorioDosTempos>(`/api/producao/tempos?dias=${dias}`).then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) setRel(r.dados);
      else setErroRel(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [dias, tentativa]);

  const tiposComFila = fila?.tipos.filter((t) => t.esperaS > 0) ?? [];
  return (
    <>
      <BlocoDoPainel id="fila" titulo="Fila de agora" testid="fila-por-tipo" className="prod-bloco">
        <p className="hor-secao__intro">Quanto tempo um pedido novo espera para começar, pelo que já está à frente e quantos itens cada tipo faz ao mesmo tempo.</p>
        {fila && erroFila && (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erroFila}</Aviso>
            <Botao variante="secundario" onClick={() => void carregarFila()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        <EstadoDaLista carregando={!fila && !erroFila} erro={fila ? "" : erroFila} textoCarregando="Carregando a fila…" aoTentarDeNovo={() => void carregarFila()} vazio={null}>
          {fila && (
            <>
              <NumerosDoPainel rotulo="Fila de cada área">
                {fila.areas.map((a) => (
                  <NumeroDoPainel
                    key={a.area}
                    id={`fila-area-${a.area}`}
                    rotulo={NOME_DA_AREA[a.area]}
                    icone={a.area === "cozinha" ? "chama" : "relogio"}
                    valor={a.esperaS > 0 ? a.texto : "sem fila"}
                    apoio="Espera de um pedido novo para começar"
                  />
                ))}
              </NumerosDoPainel>
              {tiposComFila.length === 0 ? (
                <p className="hor-vazio">Nenhum tipo com fila agora.</p>
              ) : (
                <Tabela aria-label="Fila de cada tipo">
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
        </EstadoDaLista>
      </BlocoDoPainel>

      <BlocoDoPainel id="prometido" titulo="Prometido x realizado" testid="prometido-x-realizado" className="prod-bloco">
        <p className="hor-secao__intro">Cada envio para a cozinha grava a hora prometida. Aqui você vê quantos ficaram prontos no prazo e o que corrigir.</p>
        <PeriodosDoPainel
          rotulo="Período"
          atual={String(dias)}
          opcoes={PERIODOS.map((d) => ({ id: String(d), texto: d === 1 ? "Últimas 24 horas" : `Últimos ${d} dias`, aoEscolher: () => setDias(d) }))}
        />
        <EstadoDaLista
          carregando={!rel && !erroRel}
          erro={erroRel}
          textoCarregando="Carregando o prometido x realizado…"
          aoTentarDeNovo={() => setTentativa((n) => n + 1)}
          vazio={rel && rel.total === 0 ? "Nenhum pedido enviado para a produção no período." : null}
        >
          {rel && (
            <>
              <NumerosDoPainel rotulo="Resumo do período">
                <NumeroDoPainel id="no-prazo" rotulo="No prazo" icone="relogio" valor={String(rel.noPrazo)} apoio={`de ${rel.total} ${rel.total === 1 ? "envio" : "envios"} no período`} />
                <NumeroDoPainel id="atrasadas" rotulo={rel.atrasadas === 1 ? "Atrasada" : "Atrasadas"} icone="relogio" valor={String(rel.atrasadas)} apoio={rel.atrasadas > 0 ? `Atraso médio ${rel.atrasoMedioMin} min, maior ${rel.maiorAtrasoMin} min` : "Nenhum atraso"} />
                <NumeroDoPainel id="pendentes" rotulo="Ainda na produção" icone="chama" valor={String(rel.pendentes)} apoio="Envios sem tudo pronto, ainda na produção" />
              </NumerosDoPainel>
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
                          <SeloDeSituacao situacao="urgente">Atrasou {p.atrasoMin} min</SeloDeSituacao>
                        </Celula>
                      </tr>
                    ))}
                  </tbody>
                </Tabela>
              )}
              {rel.sugestoes.length > 0 && (
                <div className="prod-sugestoes" data-testid="sugestoes-de-tempo">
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
            </>
          )}
        </EstadoDaLista>
      </BlocoDoPainel>
    </>
  );
}
