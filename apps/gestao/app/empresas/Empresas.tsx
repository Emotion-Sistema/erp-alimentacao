"use client";

/**
 * Empresas (E25.3, RC-07 §3.3; migração 0053): os pedidos de orçamento do site, com filtro por situação e,
 * na gaveta, o pedido inteiro, os contatos, "Chamar no WhatsApp" e "Responder por e-mail" (só links: quem
 * envia é a pessoa), o histórico da situação com autor e hora e a troca de situação. Nada se apaga: cada
 * troca é uma linha nova. O servidor confere empresas.ver e empresas.gerenciar de novo.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import {
  NOME_DA_SITUACAO_DO_ORCAMENTO,
  NOME_DO_LUGAR,
  NOME_DO_SERVICO,
  SITUACOES_DO_ORCAMENTO,
  linkDoEmail,
  linkDoWhatsApp,
  type SituacaoDoOrcamento,
} from "@erp/dominio/empresas";
import type { DetalheDoOrcamento, OrcamentoNaLista } from "@erp/dominio";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { Campo, Selecao } from "../Campo";
import { formatarDataHora } from "../formatar";

type Filtro = "todos" | SituacaoDoOrcamento;
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "todos", texto: "Todos" },
  ...SITUACOES_DO_ORCAMENTO.map((s) => ({ valor: s, texto: NOME_DA_SITUACAO_DO_ORCAMENTO[s] })),
];
const VARIANTE: Record<SituacaoDoOrcamento, "info" | "alerta" | "neutro" | "sucesso" | "perigo"> = {
  novo: "alerta",
  em_conversa: "info",
  proposta_enviada: "info",
  fechado: "sucesso",
  perdido: "neutro",
};

/** "2026-12-20" vira "20/12/2026". */
const data = (d: string) => d.split("-").reverse().join("/");

const servicoEPacote = (o: OrcamentoNaLista) => `${NOME_DO_SERVICO[o.servico]}${o.pacote ? ` (${o.pacote})` : ""}`;

export function Empresas() {
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [lista, setLista] = useState<OrcamentoNaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [aberto, setAberto] = useState<number | null>(null);

  const carregar = useCallback(async (f: Filtro) => {
    const r = await chamar<OrcamentoNaLista[]>(`/api/empresas/orcamentos?situacao=${f}`);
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
      {!lista && !erro && <p className="hor-vazio">Carregando os pedidos…</p>}
      {lista &&
        (lista.length === 0 ? (
          <p className="hor-vazio">
            {filtro === "todos"
              ? "Nenhum pedido de orçamento ainda. Quando uma empresa pedir pelo site (página Para empresas), ele aparece aqui e chega no sino."
              : `Nenhum pedido com a situação "${NOME_DA_SITUACAO_DO_ORCAMENTO[filtro]}". Toque em Todos para ver os outros.`}
          </p>
        ) : (
          <div className="balcao-lista" data-testid="orcamentos">
            <div className="balcao-lista__cab" aria-hidden="true">
              <span>Pedido</span>
              <span>Situação</span>
            </div>
            <ul className="hor-cats">
              {lista.map((o) => (
                <li key={o.id} className="hor-cats__item">
                  <article className="hor-cat" data-testid={`orcamento-${o.id}`}>
                    <header className="hor-cat__cabeca">
                      <h3 className="hor-cat__nome">
                        {o.empresa}: {servicoEPacote(o)}
                      </h3>
                      <Selo variante={VARIANTE[o.situacao]}>{NOME_DA_SITUACAO_DO_ORCAMENTO[o.situacao]}</Selo>
                      {o.prazoCurto && <Selo variante="perigo">Prazo curto</Selo>}
                    </header>
                    <p className="hor-cat__descricao">
                      {o.pessoas} pessoas, para {data(o.dataEvento)}. Chegou em {formatarDataHora(o.recebidoEm)}.
                    </p>
                    <span className="hor-cat__acoes">
                      <Botao variante="secundario" onClick={() => (setOk(""), setAberto(o.id))} aria-label={`Ver o pedido de ${o.empresa}`}>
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
        <JanelaDoPedido
          id={aberto}
          aoFechar={() => setAberto(null)}
          aoMudar={(d) => {
            setOk(`Situação de ${d.empresa}: ${NOME_DA_SITUACAO_DO_ORCAMENTO[d.situacao]}. Ficou no histórico.`);
            void carregar(filtro);
          }}
        />
      )}
    </>
  );
}

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

function JanelaDoPedido({ id, aoFechar, aoMudar }: { id: number; aoFechar: () => void; aoMudar: (d: DetalheDoOrcamento) => void }) {
  const [d, setD] = useState<DetalheDoOrcamento | null>(null);
  const [erro, setErro] = useState("");
  const [sujo, setSujo] = useState(false);
  const [situacao, setSituacao] = useState<SituacaoDoOrcamento>("novo");
  const [motivo, setMotivo] = useState("");
  const [gravando, setGravando] = useState(false);

  useEffect(() => {
    void chamar<DetalheDoOrcamento>(`/api/empresas/orcamento?id=${id}`).then((x) => {
      if (x.ok && x.dados) {
        setD(x.dados);
        setSituacao(x.dados.situacao);
      } else setErro(x.mensagem);
    });
  }, [id]);

  async function mudar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const x = await chamar<DetalheDoOrcamento>("/api/empresas/orcamento/situacao", "POST", { id, situacao, motivo: situacao === "perdido" ? motivo : null });
    setGravando(false);
    if (!x.ok || !x.dados) return setErro(x.mensagem);
    setD(x.dados);
    setSujo(false);
    setMotivo("");
    aoMudar(x.dados);
  }

  const assunto = d ? `Orçamento E-MOTION: ${NOME_DO_SERVICO[d.servico]} para ${data(d.dataEvento)}` : "";
  const mensagem = d ? `Olá, ${d.nome}! Aqui é da E-MOTION, sobre o pedido de orçamento de ${NOME_DO_SERVICO[d.servico].toLowerCase()} para ${data(d.dataEvento)}.` : "";

  return (
    <JanelaModal titulo="Pedido de orçamento" sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-orcamento">
      {!d && !erro && <p className="hor-vazio">Carregando o pedido…</p>}
      {d && (
        <div data-testid="detalhe-orcamento">
          <p>
            <strong>{d.empresa}</strong>: {servicoEPacote(d)}. <Selo variante={VARIANTE[d.situacao]}>{NOME_DA_SITUACAO_DO_ORCAMENTO[d.situacao]}</Selo>
          </p>
          {d.prazoCurto && (
            <Aviso tipo="atencao">
              Prazo curto: pedido com {d.antecedenciaDias} {d.antecedenciaDias === 1 ? "dia" : "dias"} de antecedência (o site pede {d.prazoMinimoDias}).
            </Aviso>
          )}
          <section className="hor-secao">
            <h3>O pedido</h3>
            <dl className="emp-dados">
              <div>
                <dt>Data</dt>
                <dd>
                  {data(d.dataEvento)}
                  {d.horario ? `, ${d.horario}` : ""}
                </dd>
              </div>
              <div>
                <dt>Pessoas</dt>
                <dd>{d.pessoas}</dd>
              </div>
              <div>
                <dt>Onde</dt>
                <dd>{NOME_DO_LUGAR[d.onde]}</dd>
              </div>
              <div>
                <dt>Chegou em</dt>
                <dd>{formatarDataHora(d.recebidoEm)}</dd>
              </div>
            </dl>
            {d.detalhes && (
              <>
                <h4>Detalhes</h4>
                <p className="emp-detalhes">{d.detalhes}</p>
              </>
            )}
          </section>
          <section className="hor-secao">
            <h3>Contato</h3>
            <dl className="emp-dados">
              <div>
                <dt>Nome</dt>
                <dd>{d.nome}</dd>
              </div>
              <div>
                <dt>Empresa</dt>
                <dd>{d.empresa}</dd>
              </div>
              {d.cnpj && (
                <div>
                  <dt>CNPJ</dt>
                  <dd>{d.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")}</dd>
                </div>
              )}
              {d.whatsapp && (
                <div>
                  <dt>WhatsApp</dt>
                  <dd>{d.whatsapp}</dd>
                </div>
              )}
              {d.email && (
                <div>
                  <dt>E-mail</dt>
                  <dd>{d.email}</dd>
                </div>
              )}
            </dl>
            <p className="emp-links" style={{ marginTop: "var(--espaco-3)" }}>
              {d.whatsapp && (
                <a className="erp-botao erp-botao--secundario" href={linkDoWhatsApp(d.whatsapp, mensagem)} target="_blank" rel="noopener noreferrer">
                  Chamar no WhatsApp
                </a>
              )}
              {d.email && (
                <a className="erp-botao erp-botao--secundario" href={linkDoEmail(d.email, assunto)}>
                  Responder por e-mail
                </a>
              )}
            </p>
            <p className="hor-cat__descricao">
              Aceitou ser contatado em {formatarDataHora(d.consentimento.em)}: “{d.consentimento.texto}”. Dados guardados até {data(d.guardarDadosAte)}.
            </p>
          </section>
          <section className="hor-secao">
            <h3>Histórico</h3>
            <ol className="emp-historico" data-testid="historico-orcamento">
              {d.historico.map((h, i) => (
                <li key={i}>
                  {NOME_DA_SITUACAO_DO_ORCAMENTO[h.situacao]}
                  {h.motivo ? `: ${h.motivo}` : ""} <small>({h.por === "site" ? "pelo site" : h.por}, {formatarDataHora(h.em)})</small>
                </li>
              ))}
            </ol>
          </section>
          {d.podeMudar ? (
            <form className="hor-form" onSubmit={(e) => void mudar(e)}>
              <Selecao
                rotulo="Situação"
                explicacao="Em que pé está a conversa com a empresa. Cada troca fica no histórico com o seu nome."
                exemplo="Mandou a proposta pelo WhatsApp: Proposta enviada."
                value={situacao}
                onChange={(e) => setSituacao(e.target.value as SituacaoDoOrcamento)}
                opcoes={SITUACOES_DO_ORCAMENTO.map((s) => ({ valor: s, texto: NOME_DA_SITUACAO_DO_ORCAMENTO[s] }))}
                data-testid="situacao"
              />
              {situacao === "perdido" && (
                <Campo
                  rotulo="Motivo da perda"
                  explicacao="Por que a empresa não fechou. Ajuda a melhorar as próximas propostas."
                  exemplo="Fechou com outro fornecedor pelo preço."
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={300}
                  required
                  data-testid="motivo"
                />
              )}
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
              <div className="cadastros__botoes">
                <Fechar />
                <Botao type="submit" variante="primario" disabled={gravando} data-testid="mudar-situacao">
                  {gravando ? "Gravando..." : "Mudar a situação"}
                </Botao>
              </div>
            </form>
          ) : (
            <div className="cadastros__botoes">
              <Fechar />
            </div>
          )}
        </div>
      )}
      {erro && !d && <Aviso tipo="perigo">{erro}</Aviso>}
    </JanelaModal>
  );
}
