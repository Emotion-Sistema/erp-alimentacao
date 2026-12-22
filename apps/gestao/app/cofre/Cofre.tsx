"use client";

/**
 * Cofre (E18 parte 2; decisão 0039): os envelopes das sangrias e dos fechamentos. O gerente abre um,
 * conta cédula por cédula sem saber quanto deveria ter e grava; só então o sistema mostra o valor do
 * envelope e a diferença. Diferença ou envelope sumido pedem observação e alertam gerente e dono.
 *
 * Layout novo (decisão 0042, parte 7): LISTA PADRÃO com as visões "Para recontar" (a inicial, mais antigos primeiro,
 * como o servidor manda) e "Todos", e a GAVETA com a recontagem cega de sempre (POST /api/caixa/envelopes/recontar).
 * Às cegas de verdade: antes da recontagem o servidor nem manda o valor do envelope (GET /api/caixa/envelopes).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import type { EnvelopeDoCofre } from "@erp/dominio/caixa";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { ContagemDeDinheiro, contagemParaEnviar, type Quantidades } from "../caixa/ContagemDeDinheiro";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto, Marcador } from "../Campo";
import { diaDe, horaDe, quandoDe, reaisOu, Selo, seloDaRecontagem, textoDaDiferenca } from "../fechamentos-do-caixa/comum";
import {
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartoesDaLista,
  EstadoDaLista,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../lista-padrao";

type Visao = "para_recontar" | "todos";
const ID_DA_LISTA = "lista-do-cofre";

/** Colunas e ordem neste aparelho, por pessoa. A visão não: a tela sempre abre em "Para recontar". */
type Preferencias = { escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { escondidas: ["recontou"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { escondidas, ordem };
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const origemDe = (e: EnvelopeDoCofre) => (e.origem === "sangria" ? "Sangria" : "Fechamento");

export function Cofre({ podeRecontar, usuarioId }: { podeRecontar: boolean; usuarioId: number }) {
  const [visao, setVisao] = useState<Visao>("para_recontar");
  const [pendentes, setPendentes] = useState<EnvelopeDoCofre[] | null>(null);
  const [todos, setTodos] = useState<EnvelopeDoCofre[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<EnvelopeDoCofre | null>(null);
  const [ok, setOk] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`cofre.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const [a, b] = await Promise.all([chamar<EnvelopeDoCofre[]>("/api/caixa/envelopes?situacao=para_recontar"), chamar<EnvelopeDoCofre[]>("/api/caixa/envelopes?situacao=todos")]);
    if (!vivo()) return;
    if (a.ok && a.dados && b.ok && b.dados) {
      setPendentes(a.dados);
      setTodos(b.dados);
      setErro("");
    } else setErro(!a.ok ? a.mensagem : b.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const termo = semAcento(busca.trim());
  const filtrar = (l: EnvelopeDoCofre[]) => (termo ? l.filter((e) => semAcento(`${e.numero} ${e.terminal} ${e.operador}`).includes(termo)) : l);
  const linhas = filtrar((visao === "para_recontar" ? pendentes : todos) ?? []);
  const vaiRecontar = (e: EnvelopeDoCofre) => !e.recontagem && podeRecontar;
  const rotuloDe = (e: EnvelopeDoCofre) => (vaiRecontar(e) ? `Recontar o envelope ${e.numero}` : `Ver o envelope ${e.numero}`);
  const abrir = (e: EnvelopeDoCofre) => (setOk(""), setAberto(e));

  const todasAsColunas: ColunaDaLista<EnvelopeDoCofre>[] = [
    {
      id: "envelope",
      titulo: "Envelope",
      fixa: true,
      celula: (e) => (
        <button type="button" className="fc-abrir" aria-label={rotuloDe(e)} onClick={() => abrir(e)}>
          {e.numero}
        </button>
      ),
      ordenar: (e) => e.numero,
    },
    { id: "origem", titulo: "Origem", celula: origemDe, ordenar: origemDe },
    { id: "terminal", titulo: "Terminal", celula: (e) => e.terminal, ordenar: (e) => e.terminal },
    { id: "operador", titulo: "Operador", celula: (e) => e.operador, ordenar: (e) => e.operador },
    {
      id: "data",
      titulo: "Data",
      celula: (e) => (
        <span className="fc-data">
          {diaDe(e.em)}
          <span className="fc-suave">{horaDe(e.em)}</span>
        </span>
      ),
      ordenar: (e) => e.em,
    },
    { id: "recontagem", titulo: "Recontagem", fixa: true, celula: (e) => <Selo s={seloDaRecontagem(e.recontagem)} />, ordenar: (e) => (e.recontagem ? (e.recontagem.encontrado ? e.recontagem.diferencaCentavos : -Infinity) : null) },
    { id: "recontou", titulo: "Recontado por", escondidaPorPadrao: true, celula: (e) => <span className="fc-suave">{e.recontagem ? `${e.recontagem.por}, ${quandoDe(e.recontagem.em)}` : "—"}</span>, ordenar: (e) => e.recontagem?.por ?? null },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(linhas, todasAsColunas, prefs.ordem);
  const carregando = pendentes === null || todos === null;
  const vazio = carregando
    ? null
    : ordenadas.length > 0
      ? null
      : termo
        ? "Nenhum envelope com esse número, terminal ou operador."
        : visao === "para_recontar"
          ? "Nenhum envelope esperando recontagem."
          : "Nenhum envelope ainda.";

  return (
    <div className="lp-tela fc-tela">
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      <AbasDeVisoes
        rotulo="Mostrar"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => (setOk(""), setVisao(v as Visao))}
        visoes={[
          { id: "para_recontar", nome: "Para recontar", contagem: pendentes ? filtrar(pendentes).length : undefined },
          { id: "todos", nome: "Todos" },
        ]}
      />
      <BarraDaLista
        direita={
          !celular && (
            <BotaoColunas
              colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
              aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
            />
          )
        }
      >
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar envelope" exemplo="Buscar (ex.: Caixa 1)" />
      </BarraDaLista>
      <EstadoDaLista
        carregando={carregando}
        erro={erro}
        textoCarregando="Carregando os envelopes…"
        aoTentarDeNovo={() => void carregar()}
        vazio={vazio}
        acao={
          termo && (
            <Botao variante="secundario" onClick={() => setBusca("")}>
              Limpar a busca
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Envelopes"
            id={ID_DA_LISTA}
            linhas={ordenadas}
            chave={(e) => e.id}
            propsDaLinha={(e) => ({ "data-testid": `envelope-${e.numero}` })}
            cartao={(e) => (
              <button type="button" className="fc-cartao" aria-label={rotuloDe(e)} onClick={() => abrir(e)}>
                <span className="fc-cartao__cabeca">
                  <strong>Envelope {e.numero}</strong>
                  <Selo s={seloDaRecontagem(e.recontagem)} />
                </span>
                <span className="fc-suave">
                  {origemDe(e)} do {e.terminal}, {e.operador}
                </span>
                <span className="fc-suave">{quandoDe(e.em)}</span>
              </button>
            )}
          />
        ) : (
          <div className="lp-lista" data-testid="envelopes">
            <TabelaPadrao
              rotulo="Envelopes"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={ordenadas}
              chave={(e) => e.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto?.id ?? null}
              propsDaLinha={(e) => ({ "data-testid": `envelope-${e.numero}` })}
            />
          </div>
        )}
      </EstadoDaLista>
      {aberto &&
        (vaiRecontar(aberto) ? (
          <GavetaDeRecontar
            envelope={aberto}
            aoFechar={() => setAberto(null)}
            aoGravar={(r) => {
              setAberto(null);
              const x = r.recontagem!;
              setOk(
                x.diferencaCentavos === null
                  ? `Envelope ${r.numero} recontado. O resultado aparece quando todos os envelopes deste caixa forem recontados.`
                  : x.diferencaCentavos === 0
                  ? `Envelope ${r.numero} conferido: ${reaisOu(x.contadoCentavos)}, igual ao declarado.`
                  : `Envelope ${r.numero}: declarado ${reaisOu(x.declaradoCentavos)}, contado ${reaisOu(x.contadoCentavos)} (${textoDaDiferenca(x.diferencaCentavos).toLowerCase()}). O dono foi alertado.`,
              );
              void carregar();
            }}
          />
        ) : (
          <GavetaDoEnvelope envelope={aberto} aoFechar={() => setAberto(null)} />
        ))}
    </div>
  );
}

/** O alto da gaveta: número, origem e quando. Nunca o valor (antes da recontagem o servidor nem o manda). */
function TopoDoEnvelope({ envelope: e, olho }: { envelope: EnvelopeDoCofre; olho: string }) {
  return (
    <>
      <span className="fc-gaveta__olho">{olho}</span>
      <span className="fc-gaveta__heroi">
        <span className="fc-gaveta__titulo">Envelope {e.numero}</span>
        <Selo s={seloDaRecontagem(e.recontagem)} />
      </span>
      <span className="fc-suave">
        {origemDe(e)} do {e.terminal}, {e.operador}, em {quandoDe(e.em)}
      </span>
    </>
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

/** Só leitura: o envelope já recontado (com o resultado) ou esperando quem pode recontar. */
function GavetaDoEnvelope({ envelope: e, aoFechar }: { envelope: EnvelopeDoCofre; aoFechar: () => void }) {
  const r = e.recontagem;
  return (
    <JanelaModal
      titulo={`Envelope ${e.numero}`}
      className="lp-gaveta fc-gaveta"
      tituloVisivel={<TopoDoEnvelope envelope={e} olho="Envelope do cofre" />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-envelope"
    >
      {!r ? (
        <p className="fc-nota">Espera a recontagem de um sócio, do administrador ou do gerente (nunca de quem fez a sangria ou fechou o caixa). O valor só aparece depois.</p>
      ) : (
        <section className="fc-bloco">
          <header className="fc-bloco__cabeca">
            <h3>Recontagem</h3>
          </header>
          <ul className="fc-linhas">
            <li className="fc-linha">
              <span className="fc-linha__texto">
                <span>{r.encontrado ? "Contado pelo gerente" : "Envelope não encontrado no cofre"}</span>
                <span className="fc-suave">
                  Por {r.por}, em {quandoDe(r.em)}
                </span>
              </span>
              {r.encontrado && <span className="fc-numero">{reaisOu(r.contadoCentavos)}</span>}
            </li>
            <li className="fc-linha">
              <span className="fc-linha__texto">Declarado pelo caixa</span>
              <span className="fc-numero">{reaisOu(r.declaradoCentavos)}</span>
            </li>
          </ul>
          {r.observacao && <p className="fc-nota">Observação: {r.observacao}</p>}
        </section>
      )}
    </JanelaModal>
  );
}

function GavetaDeRecontar({ envelope, aoFechar, aoGravar }: { envelope: EnvelopeDoCofre; aoFechar: () => void; aoGravar: (e: EnvelopeDoCofre) => void }) {
  const [sujo, setSujo] = useState(false);
  const [contado, setContado] = useState<Quantidades>({});
  const [sumiu, setSumiu] = useState(false);
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const idDoForm = useId();

  async function gravar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const c = sumiu ? {} : contagemParaEnviar(contado);
    if (!c) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamar<EnvelopeDoCofre>("/api/caixa/envelopes/recontar", "POST", {
      envelopeId: envelope.id,
      encontrado: !sumiu,
      contado: c,
      ...(observacao.trim() ? { observacao } : {}),
    });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoGravar(r.dados);
  }

  return (
    <JanelaModal
      titulo={`Recontar o envelope ${envelope.numero}`}
      className="lp-gaveta fc-gaveta"
      tituloVisivel={<TopoDoEnvelope envelope={envelope} olho="Recontagem cega" />}
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} variante="primario" disabled={gravando} data-testid="gravar-recontagem">
            <Icone nome="ok" />
            {gravando ? "Gravando..." : "Gravar a recontagem"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-recontar"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void gravar(e)}>
          {envelope.declaradoCentavos !== undefined ? (
            // Decisão 0069: os sócios veem tudo sobre dinheiro; a recontagem deles não é às cegas.
            <p className="fc-nota" data-testid="declarado-para-socio">
              O caixa declarou {reaisOu(envelope.declaradoCentavos)} (os sócios veem o valor). Conte cédula por cédula mesmo assim.
            </p>
          ) : (
            <p className="fc-nota">Abra o envelope e conte cédula por cédula. O valor que o caixa declarou só aparece depois de gravar.</p>
          )}
          <Marcador
            rotulo="O envelope não está no cofre"
            explicacao="Marque só se procurou e não achou. O dono é alertado na hora."
            exemplo="Envelope da sangria das 15h não estava no cofre."
            checked={sumiu}
            onChange={(e) => setSumiu(e.target.checked)}
            data-testid="sumiu"
          />
          {!sumiu && <ContagemDeDinheiro legenda="Contagem do envelope" colunas={[{ titulo: "Contei", valores: contado, aoMudar: setContado, testid: "recontado" }]} />}
          <AreaDeTexto
            rotulo="Observação"
            explicacao="Obrigatória se a contagem não bater ou se o envelope sumiu: diga o que viu e o que foi feito."
            exemplo="Contado duas vezes com o supervisor; faltam R$ 10,00."
            maxLength={500}
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            data-testid="observacao"
          />
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
