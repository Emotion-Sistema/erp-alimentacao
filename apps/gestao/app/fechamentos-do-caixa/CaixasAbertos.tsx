"use client";

/**
 * Caixas abertos e a conferência surpresa (E18 parte 4; RC-13, sugestão 5; decisão 0039): o gerente conta a
 * gaveta de um caixa aberto e o sistema compara com o esperado naquele instante. O operador não vê o resultado.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais, type CaixaAberto, type ResultadoDaSurpresa } from "@erp/dominio/caixa";
import { JanelaModal } from "../cadastros/JanelaModal";
import { ContagemDeDinheiro, contagemParaEnviar, type Quantidades } from "../caixa/ContagemDeDinheiro";
import { chamar } from "../chamar";
import { novaChave } from "../atendimento/acoes-do-pedido";
import { formatarDataHora } from "../formatar";

const diferenca = (c: number) => (c === 0 ? "sem diferença" : `${c > 0 ? "sobra" : "falta"} de ${reais(Math.abs(c))}`);

export function CaixasAbertos({ podeContar }: { podeContar: boolean }) {
  const [lista, setLista] = useState<CaixaAberto[]>([]);
  const [aberto, setAberto] = useState<CaixaAberto | null>(null);
  const [ok, setOk] = useState("");
  const carregar = useCallback(async () => {
    const r = await chamar<CaixaAberto[]>("/api/caixa/abertos");
    if (r.ok && r.dados) setLista(r.dados);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  if (lista.length === 0) return null;
  return (
    <section className="hor-secao" aria-labelledby="cx-abertos" data-testid="caixas-abertos">
      <h2 id="cx-abertos">Caixas abertos agora</h2>
      {ok && (
        <Aviso tipo="info">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      <ul className="hor-cats">
        {lista.map((c) => (
          <li key={c.sessaoId} className="hor-cats__item">
            <div className="hor-cat">
              <span className="hor-cat__nome">
                {c.terminal}, {c.operador}
              </span>
              <span className="hor-cat__descricao">
                Aberto em {formatarDataHora(c.abertaEm)}
                {c.surpresas ? `; ${c.surpresas} contagem(ns) surpresa` : ""}.
              </span>
              {podeContar && (
                <span className="hor-cat__acoes">
                  <Botao variante="secundario" onClick={() => (setOk(""), setAberto(c))} aria-label={`Contagem surpresa no ${c.terminal}`}>
                    Contagem surpresa
                  </Botao>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {aberto && (
        <JanelaDaSurpresa
          caixa={aberto}
          aoFechar={() => setAberto(null)}
          aoContar={(r) => {
            setAberto(null);
            setOk(`${aberto.terminal}: contou ${reais(r.contadoCentavos)}, esperado ${reais(r.esperadoCentavos)} (${diferenca(r.diferencaCentavos)}).${Math.abs(r.diferencaCentavos) > r.toleranciaCentavos ? " Acima da tolerância: o dono foi alertado." : ""}`);
            void carregar();
          }}
        />
      )}
    </section>
  );
}

function JanelaDaSurpresa({ caixa, aoFechar, aoContar }: { caixa: CaixaAberto; aoFechar: () => void; aoContar: (r: ResultadoDaSurpresa) => void }) {
  const [sujo, setSujo] = useState(false);
  const [contado, setContado] = useState<Quantidades>({});
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  // A hora do servidor quando a contagem começa: o esperado é o deste instante.
  const [inicio, setInicio] = useState<string | null>(null);
  const [chave] = useState(() => novaChave("caixa-surpresa"));
  useEffect(() => {
    void chamar<CaixaAberto[]>("/api/caixa/abertos").then((r) => setInicio(r.dados?.find((c) => c.sessaoId === caixa.sessaoId)?.consultadoEm ?? caixa.consultadoEm));
  }, [caixa]);
  async function contar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const c = contagemParaEnviar(contado);
    if (!c) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamar<ResultadoDaSurpresa>("/api/caixa/fechamentos/surpresa", "POST", { sessaoId: caixa.sessaoId, contado: c, inicio: inicio ?? caixa.consultadoEm, chave });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoContar(r.dados);
  }
  return (
    <JanelaModal titulo={`Contagem surpresa: ${caixa.terminal}`} sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-surpresa">
      <form className="hor-form" onSubmit={(e) => void contar(e)}>
        <p>Conte o dinheiro da gaveta agora, cédula por cédula. O esperado só aparece depois de gravar.</p>
        <ContagemDeDinheiro legenda="Contagem da gaveta" colunas={[{ titulo: "Contei", valores: contado, aoMudar: setContado, testid: "surpresa" }]} />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cadastros__botoes">
          <Botao type="button" variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
          <Botao type="submit" disabled={gravando} data-testid="gravar-surpresa">
            {gravando ? "Gravando..." : "Gravar a contagem"}
          </Botao>
        </div>
      </form>
    </JanelaModal>
  );
}
