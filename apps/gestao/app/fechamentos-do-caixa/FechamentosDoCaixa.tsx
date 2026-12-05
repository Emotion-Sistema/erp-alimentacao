"use client";

/**
 * Fechamentos do caixa (E18 parte 1; RC-13 §5; decisão 0039): a lista dos fechamentos da loja com a
 * situação (conferido pelo sistema, pelo gerente ou para conferir) e, na gaveta, o relatório completo:
 * abertura, recebido por forma e bandeira, estornos, descontos, sangrias, esperado, contado e diferença.
 * O gerente confere o que passou da tolerância, com justificativa. O caixa não vê esta tela.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import {
  NOME_DA_FORMA,
  NOME_DA_SITUACAO_DO_FECHAMENTO,
  reais,
  type FechamentoNaLista,
  type RelatorioDoFechamento,
  type SituacaoDoFechamento,
  type TotalPorForma,
} from "@erp/dominio/caixa";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AreaDeTexto } from "../Campo";
import { formatarDataHora } from "../formatar";
import { CaixasAbertos } from "./CaixasAbertos";
import { ResumoDoDia } from "./ResumoDoDia";

type Filtro = "para_conferir" | "todos";
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "para_conferir", texto: "Para conferir" },
  { valor: "todos", texto: "Todos" },
];
const VARIANTE: Record<SituacaoDoFechamento, "sucesso" | "info" | "alerta"> = { conferido: "sucesso", conferido_pelo_gerente: "info", para_conferir: "alerta" };

/** "Sobra de R$ 2,00", "Falta de R$ 20,00" ou "Sem diferença". */
export const textoDaDiferenca = (c: number) => (c === 0 ? "Sem diferença" : `${c > 0 ? "Sobra" : "Falta"} de ${reais(Math.abs(c))}`);

export function FechamentosDoCaixa({ podeConferir = false }: { podeConferir?: boolean }) {
  const [filtro, setFiltro] = useState<Filtro>("para_conferir");
  const [lista, setLista] = useState<FechamentoNaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [aberto, setAberto] = useState<number | null>(null);
  const [ok, setOk] = useState("");

  const carregar = useCallback(async (f: Filtro) => {
    const r = await chamar<FechamentoNaLista[]>(`/api/caixa/fechamentos?situacao=${f}`);
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    setLista(null);
    void carregar(filtro);
  }, [filtro, carregar]);

  return (
    <>
      <div className="balcao-barra">
        <div className="balcao-chips" role="group" aria-label="Mostrar">
          {FILTROS.map((f) => (
            <button key={f.valor} type="button" className="balcao-chip" aria-pressed={filtro === f.valor} onClick={() => (setOk(""), setFiltro(f.valor))}>
              {f.texto}
            </button>
          ))}
        </div>
      </div>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <ResumoDoDia />
      <CaixasAbertos podeContar={podeConferir} />
      {!lista && !erro && <p className="hor-vazio">Carregando os fechamentos…</p>}
      {lista &&
        (lista.length === 0 ? (
          <p className="hor-vazio">
            {filtro === "para_conferir" ? "Nenhum fechamento esperando conferência. Os que passarem da tolerância aparecem aqui e chegam como alerta." : "Nenhum caixa foi fechado ainda."}
          </p>
        ) : (
          <div className="balcao-lista" data-testid="fechamentos">
            <div className="balcao-lista__cab" aria-hidden="true">
              <span>Caixa</span>
              <span>Diferença</span>
            </div>
            <ul className="hor-cats">
              {lista.map((f) => (
                <li key={f.sessaoId} className="hor-cats__item">
                  <article className="hor-cat" data-testid={`fechamento-${f.sessaoId}`}>
                    <header className="hor-cat__cabeca">
                      <h3 className="hor-cat__nome">
                        {f.terminal}, {f.operador}
                      </h3>
                      <Selo variante={VARIANTE[f.situacao]}>{NOME_DA_SITUACAO_DO_FECHAMENTO[f.situacao]}</Selo>
                    </header>
                    <p className="hor-cat__descricao">
                      Fechado em {formatarDataHora(f.fechadaEm)}. {textoDaDiferenca(f.diferencaCentavos)}.
                    </p>
                    <span className="hor-cat__acoes">
                      <Botao variante="secundario" onClick={() => (setOk(""), setAberto(f.sessaoId))} aria-label={`Ver o fechamento do ${f.terminal}, ${f.operador}`}>
                        Ver
                      </Botao>
                    </span>
                  </article>
                </li>
              ))}
            </ul>
          </div>
        ))}
      {aberto !== null && (
        <JanelaDoFechamento
          sessaoId={aberto}
          aoFechar={() => setAberto(null)}
          aoConferir={() => {
            setAberto(null);
            setOk("Fechamento conferido. A justificativa ficou registrada.");
            void carregar(filtro);
          }}
        />
      )}
    </>
  );
}

function Totais({ titulo, linhas }: { titulo: string; linhas: TotalPorForma[] }) {
  if (linhas.length === 0) return null;
  return (
    <section className="hor-secao">
      <h3>{titulo}</h3>
      <dl className="cx-resumo">
        {linhas.map((l) => (
          <div key={`${l.forma}-${l.bandeira ?? ""}`}>
            <dt>
              {NOME_DA_FORMA[l.forma]}
              {l.bandeira ? ` ${l.bandeira}` : ""} ({l.quantidade})
            </dt>
            <dd>{reais(l.centavos)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

function JanelaDoFechamento({ sessaoId, aoFechar, aoConferir }: { sessaoId: number; aoFechar: () => void; aoConferir: () => void }) {
  const [r, setR] = useState<RelatorioDoFechamento | null>(null);
  const [erro, setErro] = useState("");
  const [sujo, setSujo] = useState(false);
  const [justificativa, setJustificativa] = useState("");
  const [gravando, setGravando] = useState(false);

  useEffect(() => {
    void chamar<RelatorioDoFechamento>(`/api/caixa/fechamentos/relatorio?id=${sessaoId}`).then((x) => (x.ok && x.dados ? setR(x.dados) : setErro(x.mensagem)));
  }, [sessaoId]);

  async function conferir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const x = await chamar<RelatorioDoFechamento>("/api/caixa/fechamentos/conferir", "POST", { sessaoId, justificativa });
    setGravando(false);
    if (!x.ok) return setErro(x.mensagem);
    aoConferir();
  }

  return (
    <JanelaModal titulo="Fechamento do caixa" sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-fechamento">
      {!r && !erro && <p className="hor-vazio">Carregando o relatório…</p>}
      {r && (
        <div data-testid="relatorio">
          <p>
            {r.terminal}, {r.operador}. Aberto em {formatarDataHora(r.abertaEm)}, fechado em {formatarDataHora(r.fechadaEm)}.
          </p>
          <section className="hor-secao">
            <h3>Dinheiro na gaveta</h3>
            <dl className="cx-resumo">
              <div>
                <dt>Fundo de troco</dt>
                <dd>{reais(r.fundoCentavos)}</dd>
              </div>
              <div>
                <dt>Esperado</dt>
                <dd data-testid="esperado">{reais(r.esperadoCentavos)}</dd>
              </div>
              <div>
                <dt>Contado</dt>
                <dd data-testid="contado">{reais(r.contadoCentavos)}</dd>
              </div>
              <div>
                <dt>Diferença</dt>
                <dd data-testid="diferenca">{textoDaDiferenca(r.diferencaCentavos)}</dd>
              </div>
              <div>
                <dt>Ficou de troco</dt>
                <dd>{reais(r.deixadoCentavos)}</dd>
              </div>
            </dl>
            {r.anteriorCentavos !== null && r.anteriorCentavos !== r.fundoCentavos && (
              <p>
                O fechamento anterior deixou {reais(r.anteriorCentavos)}. Motivo da diferença na abertura: {r.justificativaDaAbertura}
              </p>
            )}
            <p>Tolerância da loja: {reais(r.toleranciaCentavos)}.</p>
          </section>
          <Totais titulo="Recebido nos pedidos (antes dos estornos)" linhas={r.recebido} />
          <Totais titulo="Contas de funcionário quitadas" linhas={r.quitacoes} />
          {r.movimentos.length > 0 && (
            <section className="hor-secao">
              <h3>Sangrias e suprimentos</h3>
              <ul>
                {r.movimentos.map((m, i) => (
                  <li key={i}>
                    {m.tipo === "sangria" ? "Sangria" : "Suprimento"} de {reais(m.valorCentavos)} às {formatarDataHora(m.em)}: {m.motivo} (autorizada por {m.autorizadoPor})
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.estornos.length > 0 && (
            <section className="hor-secao">
              <h3>Estornos feitos neste caixa</h3>
              <ul>
                {r.estornos.map((x, i) => (
                  <li key={i}>
                    Comanda {x.pedidoId}: {NOME_DA_FORMA[x.forma]} {reais(x.centavos)} às {formatarDataHora(x.em)}. {x.motivo} (autorizado por {x.autorizadoPor})
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.descontos.length > 0 && (
            <section className="hor-secao">
              <h3>Descontos e cortesias</h3>
              <ul>
                {r.descontos.map((x, i) => (
                  <li key={i}>
                    Comanda {x.pedidoId} às {formatarDataHora(x.em)}: {x.motivo} (autorizado por {x.autorizadoPor})
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.surpresas.length > 0 && (
            <section className="hor-secao">
              <h3>Contagens surpresa</h3>
              <ul>
                {r.surpresas.map((x, i) => (
                  <li key={i}>
                    {formatarDataHora(x.em)}, por {x.por}: contou {reais(x.contadoCentavos)}, esperado {reais(x.esperadoCentavos)} ({textoDaDiferenca(x.diferencaCentavos).toLowerCase()}).
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.estornosDeQuitacao.length > 0 && (
            <section className="hor-secao">
              <h3>Quitações de funcionário estornadas</h3>
              <ul>
                {r.estornosDeQuitacao.map((x, i) => (
                  <li key={i}>
                    {x.funcionario}: {x.forma} {reais(x.centavos)} às {formatarDataHora(x.em)}. {x.motivo} (autorizado por {x.autorizadoPor})
                  </li>
                ))}
              </ul>
            </section>
          )}
          {r.pendencia && (
            <section className="hor-secao" data-testid="pendencia">
              <h3>Contas deixadas pendentes</h3>
              <p>
                Comanda {r.pendencia.pedidos.join(", ")}. {r.pendencia.motivo}
              </p>
            </section>
          )}
          {r.conferencia && (
            <section className="hor-secao" data-testid="conferencia">
              <h3>Conferência</h3>
              <p>
                {r.conferencia.automatica
                  ? "Conferido pelo sistema: a diferença ficou dentro da tolerância."
                  : `Conferido por ${r.conferencia.por} em ${formatarDataHora(r.conferencia.em)}. Justificativa: ${r.conferencia.justificativa}`}
              </p>
            </section>
          )}
          {r.podeConferir ? (
            <form className="hor-form" onSubmit={(e) => void conferir(e)}>
              <AreaDeTexto
                rotulo="Justificativa"
                explicacao="Diga o que explica a diferença e o que foi feito. Fica registrado com o seu nome."
                exemplo="Troco dado a mais numa venda das 14h; o operador foi orientado."
                value={justificativa}
                onChange={(e) => setJustificativa(e.target.value)}
                maxLength={500}
                required
                data-testid="justificativa"
              />
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
              <div className="cadastros__botoes">
                <Cancelar />
                <Botao type="submit" variante="primario" disabled={gravando} data-testid="conferir">
                  {gravando ? "Conferindo..." : "Conferir o fechamento"}
                </Botao>
              </div>
            </form>
          ) : (
            r.situacao === "para_conferir" && <p>Este fechamento espera a conferência do gerente geral, do dono ou do administrador (nunca de quem fechou).</p>
          )}
        </div>
      )}
      {erro && !r?.podeConferir && <Aviso tipo="perigo">{erro}</Aviso>}
    </JanelaModal>
  );
}
