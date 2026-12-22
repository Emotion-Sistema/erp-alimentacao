"use client";

/**
 * Caixas abertos e a conferência surpresa (E18 parte 4; RC-13, sugestão 5; decisão 0039): o gerente conta a
 * gaveta de um caixa aberto e o sistema compara com o esperado naquele instante. O operador não vê o resultado.
 * Layout novo (decisão 0042, parte 7): um bloco com uma linha por caixa aberto e o botão "Contagem surpresa" em
 * cada uma; a contagem abre na gaveta. Às cegas: o esperado só aparece depois de gravar (o servidor só o manda aí).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais, type CaixaAberto, type ResultadoDaSurpresa } from "@erp/dominio/caixa";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { ContagemDeDinheiro, contagemParaEnviar, type Quantidades } from "../caixa/ContagemDeDinheiro";
import { chamar } from "../chamar";
import { desdeDe, quandoDe } from "./comum";

const diferenca = (c: number) => (c === 0 ? "sem diferença" : `${c > 0 ? "sobra" : "falta"} de ${reais(Math.abs(c))}`);

export function CaixasAbertos({ podeContar }: { podeContar: boolean }) {
  const [lista, setLista] = useState<CaixaAberto[] | null>(null);
  const [erro, setErro] = useState("");
  const [aberto, setAberto] = useState<CaixaAberto | null>(null);
  const [ok, setOk] = useState("");
  const carregar = useCallback(async () => {
    setErro("");
    const r = await chamar<CaixaAberto[]>("/api/caixa/abertos");
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  // A leitura falhou: o bloco fica, com o erro e "Tentar de novo" (antes sumia calado, junto da Contagem surpresa).
  if (!lista && erro)
    return (
      <section className="fc-secao" aria-labelledby="cx-abertos" data-testid="caixas-abertos">
        <header className="fc-secao__cabeca">
          <h2 id="cx-abertos">Caixas abertos agora</h2>
        </header>
        <div className="fc-erro" data-testid="caixas-abertos-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      </section>
    );
  if (!lista) return null;
  return (
    <section className="fc-secao" aria-labelledby="cx-abertos" data-testid="caixas-abertos">
      <header className="fc-secao__cabeca">
        <h2 id="cx-abertos">
          Caixas abertos agora <span className="lp-contagem">{lista.length}</span>
        </h2>
      </header>
      {erro && (
        <div className="fc-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {ok && (
        <Aviso tipo="info">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {lista.length === 0 ? (
        <p className="fc-suave">Nenhum caixa aberto agora.</p>
      ) : (
        <ul className="fc-abertos">
          {lista.map((c) => (
            <li key={c.sessaoId} className="fc-aberto" data-testid={`caixa-aberto-${c.sessaoId}`}>
              <span className="fc-aberto__icone" aria-hidden="true">
                <Icone nome="caixa" />
              </span>
              <span className="fc-aberto__nome">
                <strong>{c.terminal}</strong>
                <span className="fc-suave">{c.operador}</span>
              </span>
              <span className="fc-aberto__desde fc-suave" title={`Aberto em ${quandoDe(c.abertaEm)}`}>
                Desde {desdeDe(c.abertaEm)}
                {c.surpresas ? `. ${c.surpresas === 1 ? "1 contagem surpresa" : `${c.surpresas} contagens surpresa`}` : ""}
              </span>
              <SeloDeSituacao situacao="ok">Aberto</SeloDeSituacao>
              {podeContar && (
                <Botao variante="secundario" onClick={() => (setOk(""), setAberto(c))} aria-label={`Contagem surpresa no ${c.terminal}`}>
                  Contagem surpresa
                </Botao>
              )}
            </li>
          ))}
        </ul>
      )}
      {aberto && (
        <GavetaDaSurpresa
          caixa={aberto}
          aoFechar={() => setAberto(null)}
          aoContar={(r) => {
            setAberto(null);
            setOk(`${aberto.terminal}: contou ${reais(r.contadoCentavos)}, esperado ${reais(r.esperadoCentavos)} (${diferenca(r.diferencaCentavos)}).${Math.abs(r.diferencaCentavos) > r.toleranciaCentavos ? " Acima da tolerância: os sócios foram alertados." : ""}`);
            void carregar();
          }}
        />
      )}
    </section>
  );
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

function GavetaDaSurpresa({ caixa, aoFechar, aoContar }: { caixa: CaixaAberto; aoFechar: () => void; aoContar: (r: ResultadoDaSurpresa) => void }) {
  const [sujo, setSujo] = useState(false);
  const [contado, setContado] = useState<Quantidades>({});
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const idDoForm = useId();
  // A contagem é aberta no servidor (ele grava a hora: o esperado é o daquele instante).
  const [inicioId, setInicioId] = useState<number | null>(null);
  useEffect(() => {
    void chamar<{ inicioId: number }>("/api/caixa/fechamentos/surpresa/iniciar", "POST", { sessaoId: caixa.sessaoId }).then((r) =>
      r.ok && r.dados ? setInicioId(r.dados.inicioId) : setErro(r.mensagem),
    );
  }, [caixa]);
  async function contar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const c = contagemParaEnviar(contado);
    if (!c) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    if (!inicioId) return setErro("A contagem ainda não foi aberta. Feche e abra de novo.");
    setGravando(true);
    const r = await chamar<ResultadoDaSurpresa>("/api/caixa/fechamentos/surpresa", "POST", { inicioId, contado: c });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoContar(r.dados);
  }
  return (
    <JanelaModal
      titulo={`Contagem surpresa: ${caixa.terminal}`}
      className="lp-gaveta fc-gaveta"
      tituloVisivel={
        <>
          <span className="fc-gaveta__olho">Contagem surpresa</span>
          <span className="fc-gaveta__titulo">{caixa.terminal}</span>
          <span className="fc-suave">
            {caixa.operador}, aberto em {quandoDe(caixa.abertaEm)}
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando} data-testid="gravar-surpresa">
            <Icone nome="ok" />
            {gravando ? "Gravando..." : "Gravar a contagem"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-surpresa"
    >
      <form id={idDoForm} className="hor-form" onSubmit={(e) => void contar(e)}>
        <p className="fc-nota">
          Conte o dinheiro da gaveta agora, cédula por cédula. O esperado só aparece depois de gravar. Quem vê o esperado não reconta os
          envelopes das sangrias que este caixa já fez (o esperado já as descontou).
        </p>
        <ContagemDeDinheiro legenda="Contagem da gaveta" colunas={[{ titulo: "Contei", valores: contado, aoMudar: setContado, testid: "surpresa" }]} />
      </form>
    </JanelaModal>
  );
}
