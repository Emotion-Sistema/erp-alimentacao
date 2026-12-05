"use client";

/**
 * Cofre (E18 parte 2; decisão 0039): os envelopes das sangrias e dos fechamentos. O gerente abre um,
 * conta cédula por cédula sem saber quanto deveria ter e grava; só então o sistema mostra o valor do
 * envelope e a diferença. Diferença ou envelope sumido pedem observação e alertam gerente e dono.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import { reais, type EnvelopeDoCofre } from "@erp/dominio/caixa";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import {
  ContagemDeDinheiro,
  contagemParaEnviar,
  type Quantidades,
} from "../caixa/ContagemDeDinheiro";
import { chamar } from "../chamar";
import { AreaDeTexto, Marcador } from "../Campo";
import { formatarDataHora } from "../formatar";
import { textoDaDiferenca } from "../fechamentos-do-caixa/FechamentosDoCaixa";

type Filtro = "para_recontar" | "todos";
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "para_recontar", texto: "Para recontar" },
  { valor: "todos", texto: "Todos" },
];

export function Cofre({ podeRecontar }: { podeRecontar: boolean }) {
  const [filtro, setFiltro] = useState<Filtro>("para_recontar");
  const [lista, setLista] = useState<EnvelopeDoCofre[] | null>(null);
  const [erro, setErro] = useState("");
  const [aberto, setAberto] = useState<EnvelopeDoCofre | null>(null);
  const [ok, setOk] = useState("");

  const carregar = useCallback(async (f: Filtro) => {
    const r = await chamar<EnvelopeDoCofre[]>(
      `/api/caixa/envelopes?situacao=${f}`,
    );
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
            <button
              key={f.valor}
              type="button"
              className="balcao-chip"
              aria-pressed={filtro === f.valor}
              onClick={() => (setOk(""), setFiltro(f.valor))}
            >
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
      {!lista && !erro && <p className="hor-vazio">Carregando os envelopes…</p>}
      {lista &&
        (lista.length === 0 ? (
          <p className="hor-vazio">
            {filtro === "para_recontar"
              ? "Nenhum envelope esperando recontagem."
              : "Nenhum envelope ainda."}
          </p>
        ) : (
          <div className="balcao-lista" data-testid="envelopes">
            <div className="balcao-lista__cab" aria-hidden="true">
              <span>Envelope</span>
              <span>Recontagem</span>
            </div>
            <ul className="hor-cats">
              {lista.map((e) => (
                <li key={e.id} className="hor-cats__item">
                  <article
                    className="hor-cat"
                    data-testid={`envelope-${e.numero}`}
                  >
                    <header className="hor-cat__cabeca">
                      <h3 className="hor-cat__nome">Envelope {e.numero}</h3>
                      <Selo
                        variante={
                          !e.recontagem
                            ? "alerta"
                            : e.recontagem.diferencaCentavos === 0
                              ? "sucesso"
                              : "perigo"
                        }
                      >
                        {!e.recontagem
                          ? "Para recontar"
                          : !e.recontagem.encontrado
                            ? "Não encontrado"
                            : textoDaDiferenca(e.recontagem.diferencaCentavos)}
                      </Selo>
                    </header>
                    <p className="hor-cat__descricao">
                      {e.origem === "sangria" ? "Sangria" : "Fechamento"} do{" "}
                      {e.terminal}, {e.operador}, em {formatarDataHora(e.em)}.
                      {e.recontagem &&
                        ` Recontado por ${e.recontagem.por}: ${reais(e.recontagem.contadoCentavos)} de ${reais(e.recontagem.declaradoCentavos)}.`}
                    </p>
                    {!e.recontagem && podeRecontar && (
                      <span className="hor-cat__acoes">
                        <Botao
                          variante="secundario"
                          onClick={() => (setOk(""), setAberto(e))}
                          aria-label={`Recontar o envelope ${e.numero}`}
                        >
                          Recontar
                        </Botao>
                      </span>
                    )}
                  </article>
                </li>
              ))}
            </ul>
          </div>
        ))}
      {aberto && (
        <JanelaDeRecontar
          envelope={aberto}
          aoFechar={() => setAberto(null)}
          aoGravar={(r) => {
            setAberto(null);
            const x = r.recontagem!;
            setOk(
              x.diferencaCentavos === 0
                ? `Envelope ${r.numero} conferido: ${reais(x.contadoCentavos)}, igual ao declarado.`
                : `Envelope ${r.numero}: declarado ${reais(x.declaradoCentavos)}, contado ${reais(x.contadoCentavos)} (${textoDaDiferenca(x.diferencaCentavos).toLowerCase()}). O dono foi alertado.`,
            );
            void carregar(filtro);
          }}
        />
      )}
    </>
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

function JanelaDeRecontar({
  envelope,
  aoFechar,
  aoGravar,
}: {
  envelope: EnvelopeDoCofre;
  aoFechar: () => void;
  aoGravar: (e: EnvelopeDoCofre) => void;
}) {
  const [sujo, setSujo] = useState(false);
  const [contado, setContado] = useState<Quantidades>({});
  const [sumiu, setSumiu] = useState(false);
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  async function gravar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const c = sumiu ? {} : contagemParaEnviar(contado);
    if (!c)
      return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamar<EnvelopeDoCofre>(
      "/api/caixa/envelopes/recontar",
      "POST",
      {
        envelopeId: envelope.id,
        encontrado: !sumiu,
        contado: c,
        ...(observacao.trim() ? { observacao } : {}),
      },
    );
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoGravar(r.dados);
  }

  return (
    <JanelaModal
      titulo={`Recontar o envelope ${envelope.numero}`}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-recontar"
    >
      <form className="hor-form" onSubmit={(e) => void gravar(e)}>
        <p>
          Abra o envelope e conte cédula por cédula. O valor que o caixa
          declarou só aparece depois de gravar.
        </p>
        <Marcador
          rotulo="O envelope não está no cofre"
          explicacao="Marque só se procurou e não achou. O dono é alertado na hora."
          exemplo="Envelope da sangria das 15h não estava no cofre."
          checked={sumiu}
          onChange={(e) => setSumiu(e.target.checked)}
          data-testid="sumiu"
        />
        {!sumiu && (
          <ContagemDeDinheiro
            legenda="Contagem do envelope"
            colunas={[
              {
                titulo: "Contei",
                valores: contado,
                aoMudar: setContado,
                testid: "recontado",
              },
            ]}
          />
        )}
        <AreaDeTexto
          rotulo="Observação"
          explicacao="Obrigatória se a contagem não bater ou se o envelope sumiu: diga o que viu e o que foi feito."
          exemplo="Contado duas vezes com o supervisor; faltam R$ 10,00."
          maxLength={500}
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          data-testid="observacao"
        />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cadastros__botoes">
          <Cancelar />
          <Botao
            type="submit"
            variante="primario"
            disabled={gravando}
            data-testid="gravar-recontagem"
          >
            {gravando ? "Gravando..." : "Gravar a recontagem"}
          </Botao>
        </div>
      </form>
    </JanelaModal>
  );
}
