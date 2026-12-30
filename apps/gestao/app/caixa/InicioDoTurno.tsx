"use client";

/**
 * Início do turno do caixa (E17 parte 1; RC-13 §1 e §4; decisão 0038): abrir o caixa (terminal, lista de
 * conferência e fundo de troco contado por cédula), sangria e suprimento com autorização e fechar às
 * cegas. A tela nunca mostra quanto deveria haver na gaveta: só avisa quando passou do limite da casa.
 *
 * Layout novo (decisão 0042, parte 12a), com o menu simples do aplicativo de função (decisão 0012):
 * - caixa fechado: os 3 passos à esquerda e o resumo fixo à direita, com o "Abrir o caixa" (o forte); no tablet
 *   estreito e no celular o resumo desce para depois dos passos;
 * - caixa aberto: o selo "Aberto" (e "Gaveta cheia"), os números do turno (sem valor nenhum), os botões no alto
 *   (Suprimento, Sangria e o forte, Fechar o caixa) e a lista das sangrias e suprimentos (tabela; cartões no celular);
 * - sangria, suprimento e fechamento abrem na gaveta (no celular, folha de baixo), com o botão forte no rodapé.
 * Só layout: as mesmas rotas, os mesmos corpos e as mesmas conferências de antes (o servidor confere tudo de novo).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais, type RespostaDoMovimento, type SituacaoDoCaixa } from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Marcador } from "../Campo";
import { horaNaLoja } from "../formatar";
import { JanelaModal, usarPedirFechar } from "../pecas/JanelaModal";
import { chamarComRepeticao, novaChave } from "../atendimento/acoes-do-pedido";
import { CartoesDaLista, EstadoDaLista, TabelaPadrao, usarCelular, type ColunaDaLista } from "../lista-padrao";
import { NumeroDoPainel, NumerosDoPainel } from "../painel/Painel";
import { Autorizacao } from "./Autorizacao";
import { ContagemDeDinheiro, contagemParaEnviar, somaDaTela, type Quantidades } from "./ContagemDeDinheiro";
import { PedirAoGerente } from "./PedirAoGerente";


/**
 * Um lançamento de sangria ou de suprimento que pode ter entrado (revisões do PR 732): guardado ANTES de enviar e mantido
 * enquanto o servidor não disser o que houve com a chave (sem resposta, resposta presa, janela fechada durante o envio).
 * Um por tipo (sangria e suprimento separados), com o turno, no `sessionStorage` da aba: sair pelo menu e voltar, ou
 * recarregar a página (F5), não o perdem. Só o conteúdo do lançamento (valor, motivo, envelope) e a chave; nunca a senha.
 * A janela do mesmo tipo, aberta de novo, volta com o MESMO conteúdo e a MESMA chave e avisa: com o mesmo conteúdo, o
 * servidor devolve o já gravado; com outro, recusa (409, o anterior já entrou) e a janela leva a fechar e conferir. Some
 * quando o servidor responde sobre a chave (2xx ou 409; outra recusa, que não seja 401, só se a chave foi enviada uma vez
 * só). Uma por turno: outro operador na mesma aba tem as dele; a do turno que fechou é descartada quando o operador dele
 * volta e o turno aparece fechado. Limite conhecido: outra aba ou outro aparelho não a veem.
 */
type Pendencia = {
  chave: string;
  conteudo: string;
  valor: string;
  motivo: string;
  envelope: string;
  centavos: number;
  /** Quando foi enviado (para o aviso "às HH:MM"). */
  em: number;
  /** Quantas vezes esta chave foi enviada (uma recusa que não é 409 só apaga a pendência com um envio só). */
  envios: number;
};
type TipoDeMovimento = "sangria" | "suprimento";
/** As pendências de um turno, na aba, com o operador dele (para descartar o turno dele quando aparecer fechado). */
type PendenciasDoTurno = { operador: number | null; sangria: Pendencia | null; suprimento: Pendencia | null };

/**
 * As pendências da aba, uma chave do `sessionStorage` por turno (`erp-caixa-pendencias:<turno>`; revisão do PR 732): cada
 * operador lê só a do próprio turno, e trocar de operador na mesma aba não apaga a do outro. Toda leitura e gravação vai ao
 * `sessionStorage` NA HORA e muda só o tipo em questão (ler, mudar, gravar): uma tela antiga (desmontada, com uma resposta
 * atrasada) nunca grava por cima com uma cópia velha. A memória (`reserva`) é só para quando o navegador não deixa guardar.
 */
const PREFIXO_DAS_PENDENCIAS = "erp-caixa-pendencias:";
const reserva = new Map<string, PendenciasDoTurno>();
const vazio = (): PendenciasDoTurno => ({ operador: null, sangria: null, suprimento: null });
function lerDoTurno(sessaoId: number): PendenciasDoTurno {
  const chave = PREFIXO_DAS_PENDENCIAS + sessaoId;
  try {
    const p = JSON.parse(sessionStorage.getItem(chave) ?? "null") as PendenciasDoTurno | null;
    return p && typeof p === "object" ? { operador: p.operador ?? null, sangria: p.sangria ?? null, suprimento: p.suprimento ?? null } : vazio();
  } catch {
    return reserva.get(chave) ?? vazio();
  }
}
function gravarDoTurno(sessaoId: number, p: PendenciasDoTurno) {
  const chave = PREFIXO_DAS_PENDENCIAS + sessaoId;
  const nada = !p.sangria && !p.suprimento;
  try {
    if (nada) sessionStorage.removeItem(chave);
    else sessionStorage.setItem(chave, JSON.stringify(p));
  } catch {
    if (nada) reserva.delete(chave);
    else reserva.set(chave, p);
  }
}
const pendencias = {
  ler: (tipo: TipoDeMovimento, sessaoId: number | null): Pendencia | null => (sessaoId === null ? null : lerDoTurno(sessaoId)[tipo]),
  gravar: (tipo: TipoDeMovimento, p: Pendencia | null, sessaoId: number | null, operador: number | null) => {
    if (sessaoId === null) return;
    const atual = lerDoTurno(sessaoId);
    gravarDoTurno(sessaoId, { ...atual, operador: operador ?? atual.operador, [tipo]: p });
  },
  /** O turno aberto do operador (lido do servidor): os outros turnos DELE já fecharam (um caixa aberto por operador). */
  descartarFechados: (operador: number, sessaoId: number | null) => {
    const fechados = (chaves: string[], lerUm: (k: string) => PendenciasDoTurno | null) =>
      chaves.filter((k) => k.startsWith(PREFIXO_DAS_PENDENCIAS) && k !== PREFIXO_DAS_PENDENCIAS + sessaoId && lerUm(k)?.operador === operador);
    try {
      const chaves = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i) ?? "");
      for (const k of fechados(chaves, (c) => JSON.parse(sessionStorage.getItem(c) ?? "null") as PendenciasDoTurno | null)) sessionStorage.removeItem(k);
    } catch {
      /* sem armazenamento: só a reserva */
    }
    for (const k of fechados([...reserva.keys()], (c) => reserva.get(c) ?? null)) reserva.delete(k);
  },
};

type Movimento = NonNullable<SituacaoDoCaixa["sessao"]>["movimentos"][number];

export function InicioDoTurno({ usuarioId = null }: { usuarioId?: number | null } = {}) {
  const [dados, setDados] = useState<SituacaoDoCaixa | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [janela, setJanela] = useState<null | "sangria" | "suprimento" | "fechar">(null);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<SituacaoDoCaixa>("/api/caixa");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  // Fechou a janela com algo sem resposta: relê o caixa, para a tela mostrar o que o servidor gravou (o lançamento, o caixa
  // já fechado).
  const fecharJanela = (perdeuResposta: boolean) => {
    setJanela(null);
    if (perdeuResposta) void recarregar();
  };

  const s = dados?.sessao ?? null;
  // Outro turno (abriu ou fechou o caixa, com ou sem resposta): o que ficou sem resposta era do anterior. Só depois de o
  // servidor dizer qual é o turno (ao montar a tela ele ainda não chegou: isso não apaga nada).
  const sessaoId = s?.id ?? null;
  const carregado = dados !== null;
  useEffect(() => {
    if (carregado && usuarioId !== null) pendencias.descartarFechados(usuarioId, sessaoId);
  }, [carregado, sessaoId, usuarioId]);
  const abrirJanela = (j: "sangria" | "suprimento" | "fechar") => (setOk(""), setJanela(j));
  return (
    <div className="cx-tela cx-turno">
      <header className="lp-topo cx-topo">
        <div className="lp-topo__texto">
          <h1>Início do turno</h1>
          <p className="hor-tela__intro">
            {s ? "Seu caixa está aberto. Sangria e suprimento pedem a senha do supervisor ou do gerente." : "Confira a lista, conte o troco da gaveta e abra o caixa."}
          </p>
        </div>
        {dados && s && (
          <div className="cx-acoes" role="group" aria-label="Ações do caixa">
            <Botao variante="secundario" onClick={() => abrirJanela("suprimento")}>
              <Icone nome="mais" />
              Suprimento
            </Botao>
            <Botao variante="secundario" onClick={() => abrirJanela("sangria")}>
              <Icone nome="menos" />
              Sangria
            </Botao>
            {/* O forte da tela; com uma gaveta aberta, o forte é o dela (um laranja só). */}
            <Botao variante={janela ? "secundario" : "primario"} onClick={() => abrirJanela("fechar")}>
              Fechar o caixa
            </Botao>
          </div>
        )}
      </header>
      {/* A releitura que falha com o caixa já na tela: o aviso com "Tentar de novo", sem tirar o que está à vista. */}
      {erro && dados && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void recarregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      <EstadoDaLista carregando={!dados && !erro} erro={dados ? "" : erro} vazio={null} textoCarregando="Carregando o seu caixa..." aoTentarDeNovo={() => void recarregar()}>
        {dados && !s && (
          <AbrirCaixa
            dados={dados}
            aoAbrir={(d) => {
              setDados(d);
              setOk("Caixa aberto. Bom turno!");
            }}
          />
        )}
        {dados && s && (
          <>
            {s.gavetaCheia && (
              <Aviso tipo="atencao">
                <span data-testid="gaveta-cheia">A gaveta passou do limite da casa ({reais(dados.limiteGavetaCentavos)}). Faça uma sangria.</span>
              </Aviso>
            )}
            <section className="cx-aberto" aria-labelledby="cx-aberto" data-testid="caixa-aberto">
              <div className="cx-aberto__cabeca">
                <h2 id="cx-aberto">Caixa aberto</h2>
                <SeloDeSituacao situacao="ok">Aberto</SeloDeSituacao>
                {s.gavetaCheia && <SeloDeSituacao situacao="atencao">Gaveta cheia</SeloDeSituacao>}
              </div>
              {/* Só o que não é dinheiro: o operador não vê o fundo nem o valor das sangrias (E18). */}
              <NumerosDoPainel rotulo="Este turno">
                <NumeroDoPainel id="terminal" rotulo="Terminal" icone="caixa" valor={s.terminal.nome} />
                <NumeroDoPainel id="aberto" rotulo="Aberto às" icone="relogio" valor={horaNaLoja(s.abertaEm)} />
                <NumeroDoPainel id="sangrias" rotulo="Sangrias" icone="cofre" valor={String(s.movimentos.filter((m) => m.tipo === "sangria").length)} />
                <NumeroDoPainel id="suprimentos" rotulo="Suprimentos" icone="moeda" valor={String(s.movimentos.filter((m) => m.tipo !== "sangria").length)} />
              </NumerosDoPainel>
            </section>
            <Movimentos movimentos={s.movimentos} />
          </>
        )}
      </EstadoDaLista>
      {janela && janela !== "fechar" && (
        <JanelaDoMovimento
          tipo={janela}
          sessaoId={sessaoId}
          usuarioId={usuarioId}
          aoFechar={fecharJanela}
          aoSalvo={(d, texto) => {
            setJanela(null);
            setDados(d);
            setOk(texto);
          }}
          // A resposta de uma janela que já fechou: só relê a lista (nunca fecha nem mexe na janela que estiver aberta).
          aoRespostaAtrasada={() => void recarregar()}
        />
      )}
      {janela === "fechar" && (
        <JanelaDeFechar
          pixAguardando={s?.pixAguardando ?? 0}
          aoFechar={fecharJanela}
          aoFechado={(r) => {
            setJanela(null);
            const pix = [
              r.pixPagos > 0 ? `${r.pixPagos} Pix ${r.pixPagos === 1 ? "pago entrou" : "pagos entraram"} na conta` : "",
              r.pixCancelados > 0 ? `${r.pixCancelados} Pix sem pagamento ${r.pixCancelados === 1 ? "foi cancelado" : "foram cancelados"}` : "",
            ].filter(Boolean);
            setOk(`Caixa fechado. A contagem ficou registrada; a conferência é do gerente.${pix.length ? ` ${pix.join("; ")}.` : ""}${r.pixAviso ? ` ${r.pixAviso}` : ""}`);
            void recarregar();
          }}
        />
      )}
    </div>
  );
}

/** Sangrias e suprimentos do caixa aberto: tabela no computador e no tablet, cartões no celular. Sem valor. */
function Movimentos({ movimentos }: { movimentos: Movimento[] }) {
  const celular = usarCelular();
  const nome = (m: Movimento) => (m.tipo === "sangria" ? "Sangria" : "Suprimento");
  const colunas: ColunaDaLista<Movimento>[] = [
    { id: "tipo", titulo: "O quê", celula: (m) => <strong>{nome(m)}</strong> },
    { id: "motivo", titulo: "Motivo", celula: (m) => m.motivo },
    { id: "autorizou", titulo: "Autorizada por", celula: (m) => m.autorizadoPor },
    { id: "hora", titulo: "Quando", alinhar: "fim", celula: (m) => <span className="lp-numero">Às {horaNaLoja(m.em)}</span> },
  ];
  return (
    <section className="cx-secao" aria-labelledby="cx-mov">
      <h2 id="cx-mov" className="cx-secao__titulo">
        Sangrias e suprimentos <span className="lp-contagem">{movimentos.length}</span>
      </h2>
      <EstadoDaLista carregando={false} erro="" vazio={movimentos.length === 0 ? "Nada lançado neste caixa. Gaveta cheia? Toque em Sangria." : null} textoCarregando="">
        <div className="lp-lista" data-testid="movimentos">
          {celular ? (
            <CartoesDaLista
              rotulo="Sangrias e suprimentos"
              linhas={movimentos}
              chave={(m) => m.id}
              cartao={(m) => (
                <div className="lp-cartao-item">
                  <div className="cx-cartao__linha">
                    <strong>
                      {nome(m)}: {m.motivo}
                    </strong>
                    <span className="lp-numero lp-suave">Às {horaNaLoja(m.em)}</span>
                  </div>
                  <span className="lp-suave">Autorizada por {m.autorizadoPor}</span>
                </div>
              )}
            />
          ) : (
            <TabelaPadrao rotulo="Sangrias e suprimentos" colunas={colunas} linhas={movimentos} chave={(m) => m.id} ordem={null} aoOrdenar={() => undefined} />
          )}
        </div>
      </EstadoDaLista>
    </section>
  );
}

/**
 * Chave nova só quando o servidor respondeu (gravou ou recusou pela regra), como em Receber (FormularioDeReceber.tsx). Sem resposta
 * ou com erro do servidor, a próxima tentativa usa a mesma chave: se ele tinha gravado, o suprimento não entra duas vezes.
 */
const servidorRespondeu = (r: { ok: boolean; status: number }) => r.ok || (r.status >= 400 && r.status < 500);

function AbrirCaixa({ dados, aoAbrir }: { dados: SituacaoDoCaixa; aoAbrir: (d: SituacaoDoCaixa) => void }) {
  const livres = dados.terminais.filter((t) => !t.ocupadoPor);
  const [terminal, setTerminal] = useState<number | null>(livres.length === 1 ? livres[0]!.id : null);
  const [marcados, setMarcados] = useState<boolean[]>(() => dados.checklist.map(() => false));
  const [fundo, setFundo] = useState<Quantidades>({});
  const [motivo, setMotivo] = useState("");
  const [pedeMotivo, setPedeMotivo] = useState(false);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave("caixa-abrir"));

  async function abrir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (terminal === null) return setErro("Escolha o terminal.");
    if (marcados.some((m) => !m)) return setErro("Confira todos os itens da lista antes de abrir.");
    const contagem = contagemParaEnviar(fundo);
    if (!contagem) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamarComRepeticao<SituacaoDoCaixa>("/api/caixa/abrir", {
      terminalId: terminal,
      fundo: contagem,
      checklist: dados.checklist,
      ...(pedeMotivo && motivo.trim() ? { justificativa: motivo } : {}),
      chave,
    });
    setGravando(false);
    if (servidorRespondeu(r)) setChave(novaChave("caixa-abrir"));
    if (!r.ok || !r.dados) {
      if (/Escreva o motivo/.test(r.mensagem)) setPedeMotivo(true);
      return setErro(r.mensagem);
    }
    aoAbrir(r.dados);
  }

  const escolhido = dados.terminais.find((t) => t.id === terminal);
  const conferidos = marcados.filter(Boolean).length;
  const listaOk = conferidos === dados.checklist.length;
  return (
    <form className="cx-abrir" onSubmit={(e) => void abrir(e)} data-testid="abrir-caixa">
      <div className="cx-abrir__passos">
        <BotaoExemplos />
        <section className="hor-secao cx-passo" aria-labelledby="cx-terminal">
          <h2 id="cx-terminal" className="cx-passo__titulo">
            <span className="cx-passo__numero" aria-hidden="true">
              1
            </span>
            Terminal
          </h2>
          <div className="balcao-chips cx-escolhas" role="group" aria-label="Terminal">
            {dados.terminais.map((t) => (
              <button
                key={t.id}
                type="button"
                className="balcao-chip"
                aria-pressed={terminal === t.id}
                disabled={!!t.ocupadoPor}
                onClick={() => setTerminal(t.id)}
              >
                {t.nome}
                {t.ocupadoPor ? ` (aberto por ${t.ocupadoPor})` : ""}
              </button>
            ))}
          </div>
        </section>
        <section className="hor-secao cx-passo" aria-labelledby="cx-lista">
          <h2 id="cx-lista" className="cx-passo__titulo">
            <span className="cx-passo__numero" aria-hidden="true">
              2
            </span>
            Lista do início do turno
          </h2>
          {dados.checklist.length === 0 ? (
            <p className="hor-vazio">A casa não tem lista de conferência. Pode seguir.</p>
          ) : (
            <ul className="cx-lista cx-lista--conferir" data-testid="checklist">
              {dados.checklist.map((item, i) => (
                <li key={i}>
                  <label>
                    <input type="checkbox" checked={marcados[i]} onChange={(e) => setMarcados(marcados.map((m, j) => (j === i ? e.target.checked : m)))} /> {item}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="hor-secao cx-passo" aria-labelledby="cx-fundo">
          <h2 id="cx-fundo" className="cx-passo__titulo">
            <span className="cx-passo__numero" aria-hidden="true">
              3
            </span>
            Fundo de troco
          </h2>
          <p className="hor-secao__intro">Conte o dinheiro da gaveta e digite quantas tem de cada cédula e moeda. O sistema soma.</p>
          <ContagemDeDinheiro legenda="Contagem do fundo de troco" colunas={[{ titulo: "Quantidade", valores: fundo, aoMudar: setFundo, testid: "fundo" }]} />
          {pedeMotivo && (
            <Campo
              rotulo="Motivo da diferença"
              explicacao="O troco contado é diferente do que ficou no último fechamento deste terminal. Diga o porquê."
              exemplo="Gerente levou R$ 20,00 de troco para o balcão da sorveteria."
              value={motivo}
              maxLength={300}
              required
              onChange={(e) => setMotivo(e.target.value)}
              data-testid="motivo-fundo"
            />
          )}
        </section>
      </div>
      {/* Resumo fixo com o botão forte (como a importação e a ficha): o que falta para abrir. */}
      <aside className="cx-lado" aria-labelledby="cx-resumo-abrir">
        <h2 id="cx-resumo-abrir" className="cx-lado__titulo">
          Para abrir o caixa
        </h2>
        <dl className="cx-resumo-abrir">
          <div>
            <dt>Terminal</dt>
            <dd>{escolhido ? escolhido.nome : <SeloDeSituacao situacao="atencao">Falta escolher</SeloDeSituacao>}</dd>
          </div>
          <div>
            <dt>Lista</dt>
            <dd>
              {dados.checklist.length === 0 ? (
                "Sem lista"
              ) : (
                <SeloDeSituacao situacao={listaOk ? "ok" : "atencao"}>
                  {listaOk ? "Conferida" : `${conferidos} de ${dados.checklist.length} conferidos`}
                </SeloDeSituacao>
              )}
            </dd>
          </div>
          <div>
            <dt>Fundo de troco contado</dt>
            <dd className="cx-resumo-abrir__valor" data-testid="resumo-fundo">
              {reais(somaDaTela(fundo))}
            </dd>
          </div>
        </dl>
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <Botao type="submit" variante="primario" disabled={gravando} className="cx-lado__botao" data-testid="abrir">
          {gravando ? "Abrindo..." : "Abrir o caixa"}
        </Botao>
      </aside>
    </form>
  );
}

function JanelaDoMovimento({
  tipo,
  sessaoId,
  usuarioId,
  aoFechar,
  aoSalvo,
  aoRespostaAtrasada,
}: {
  tipo: TipoDeMovimento;
  sessaoId: number | null;
  usuarioId: number | null;
  aoRespostaAtrasada: () => void;
  aoFechar: (perdeuResposta: boolean) => void;
  aoSalvo: (d: SituacaoDoCaixa, texto: string) => void;
}) {
  const [sujo, setSujo] = useState(false);
  // Um envio deste tipo ficou sem resposta: a janela abre com o mesmo conteúdo e a mesma chave (pode ter entrado).
  const [pendente] = useState(() => pendencias.ler(tipo, sessaoId));
  // A resposta que chega depois de a janela fechar não mexe na tela (nem na janela nova que estiver aberta).
  const aberta = useRef(true);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);
  const [avisoPendente, setAvisoPendente] = useState(pendente !== null);
  const [valor, setValor] = useState(pendente?.valor ?? "");
  const [motivo, setMotivo] = useState(pendente?.motivo ?? "");
  const [envelope, setEnvelope] = useState(pendente?.envelope ?? "");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave(`caixa-${tipo}`));
  // A tentativa sem resposta já tinha entrado (409 do servidor): o caminho é fechar e conferir a lista.
  const [conferir, setConferir] = useState(false);
  const idDoForm = useId();
  const nome = tipo === "sangria" ? "Sangria" : "Suprimento";

  async function salvar(e: FormEvent) {
    e.preventDefault();
    await enviar({ login, senha });
  }

  async function enviar(autorizacao: { login: string; senha: string } | { autorizacaoId: number }) {
    setErro("");
    const centavos = centavosDoTexto(valor);
    if (!centavos) return setErro("Digite o valor em reais, como 50,00.");
    const conteudo = JSON.stringify([tipo, centavos, motivo.trim(), tipo === "sangria" ? envelope.trim().toUpperCase() : ""]);
    const chaveUsada = chave;
    // Guarda ANTES de enviar: se a janela fechar com o envio no ar (ou a resposta se perder), a pendência fica. Se esta chave
    // já estava pendente (uma tentativa anterior pode ter entrado), fica a de antes.
    const antes = pendencias.ler(tipo, sessaoId);
    const jaPendente = antes?.chave === chaveUsada;
    pendencias.gravar(
      tipo,
      jaPendente ? { ...antes, envios: antes.envios + 1 } : { chave: chaveUsada, conteudo, valor, motivo, envelope, centavos, em: Date.now(), envios: 1 },
      sessaoId,
      usuarioId,
    );
    setGravando(true);
    const r = await chamarComRepeticao<RespostaDoMovimento>("/api/caixa/movimento", {
      tipo,
      valorCentavos: centavos,
      motivo,
      ...(tipo === "sangria" ? { envelope } : {}),
      autorizacao,
      chave: chaveUsada,
    });
    // A resposta só mexe na pendência se ela ainda é a desta chave.
    const agora = pendencias.ler(tipo, sessaoId);
    const minha = agora?.chave === chaveUsada;
    // 2xx (gravou ou devolveu o já gravado) e 409 (o anterior já entrou) dizem o que houve com a chave: a pendência some. Outra
    // recusa (senha errada, dado inválido) só a apaga se a chave foi enviada uma vez só (contado AGORA, não no envio: uma
    // recusa atrasada não apaga a pendência de um envio mais novo com a mesma chave, que pode ter entrado). O 401 (sessão
    // vencida) não diz nada sobre a chave: não apaga.
    if (minha && (r.ok || r.status === 409 || (servidorRespondeu(r) && r.status !== 401 && agora.envios === 1)))
      pendencias.gravar(tipo, null, sessaoId, usuarioId);
    if (!aberta.current) {
      // A janela fechou durante o envio: só relê a lista, se a resposta resolveu a pendência deste tipo.
      if (minha && servidorRespondeu(r)) aoRespostaAtrasada();
      return;
    }
    setGravando(false);
    if (minha && (r.ok || r.status === 409)) setAvisoPendente(false);
    // A chave troca SÓ quando o servidor grava (2xx). Na recusa (4xx) e sem resposta ela fica: o 409 "O lançamento anterior
    // já tinha entrado..." quer dizer que uma tentativa com ela GRAVOU; com chave nova, o toque seguinte, com o valor
    // corrigido, lançaria outro movimento (mesma regra do estoque, revisão do PR 711).
    if (r.ok) setChave(novaChave(`caixa-${tipo}`));
    if (!r.ok || !r.dados) {
      setSenha("");
      // O 409 de uma chave que podia ter entrado: leva a pessoa a fechar e conferir a lista (fica até a janela fechar).
      if (r.status === 409 && (jaPendente || chaveUsada === pendente?.chave)) setConferir(true);
      return setErro(r.mensagem);
    }
    aoSalvo(
      r.dados,
      chaveUsada === pendente?.chave && r.dados.repetido
        ? `${nome} de ${reais(centavos)}: a tentativa anterior já tinha entrado, e nada foi lançado de novo. Confira a lista; se for outro lançamento, lance mais uma vez.`
        : `${nome} de ${reais(centavos)} lançada.`,
    );
  }

  return (
    <JanelaModal
      titulo={nome}
      className="lp-gaveta cx-gaveta"
      tituloVisivel={
        <>
          <span className="cx-gaveta__olho">Caixa aberto</span>
          <span className="cx-gaveta__titulo">{nome}</span>
          <span className="cx-gaveta__apoio">{tipo === "sangria" ? "Tirar dinheiro da gaveta (vai para o cofre)." : "Pôr troco na gaveta."}</span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          {/* Depois do 409 de "já tinha entrado": o forte é fechar e conferir; lançar de novo vai com a mesma chave (recusado). */}
          {conferir ? (
            <Botao variante="primario" onClick={() => aoFechar(true)} data-testid="fechar-e-conferir">
              Fechar e conferir a lista
            </Botao>
          ) : (
            <Cancelar />
          )}
          <Botao type="submit" form={idDoForm} variante={conferir ? "secundario" : "primario"} disabled={gravando}>
            {gravando ? "Lançando..." : `Lançar ${nome.toLowerCase()}`}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={() => aoFechar(pendencias.ler(tipo, sessaoId) !== null)}
      data-testid="janela-movimento"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void salvar(e)}>
          {avisoPendente && pendente && (
            <Aviso tipo="atencao" data-testid="aviso-pendente">
              O lançamento anterior ({reais(pendente.centavos)} às {horaNaLoja(new Date(pendente.em))}) pode ter entrado. Toque em
              Lançar para conferir: se já entrou, nada é lançado de novo.
            </Aviso>
          )}
          <Campo
            rotulo="Valor (R$)"
            explicacao="Quanto sai da gaveta (sangria) ou entra nela (suprimento)."
            exemplo="200,00"
            inputMode="decimal"
            required
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            data-testid="valor"
          />
          <Campo
            rotulo="Motivo"
            explicacao="Por que o dinheiro sai ou entra."
            exemplo={tipo === "sangria" ? "Gaveta cheia; levado ao cofre." : "Troco miúdo para a noite."}
            required
            maxLength={200}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            data-testid="motivo"
          />
          {tipo === "sangria" && (
            <Campo
              rotulo="Número do envelope"
              explicacao="O dinheiro vai num envelope novo, lacrado, para o cofre. Digite o número impresso nele."
              exemplo="A0153"
              required
              maxLength={20}
              autoComplete="off"
              value={envelope}
              onChange={(e) => setEnvelope(e.target.value)}
              data-testid="envelope"
            />
          )}
          <PedirAoGerente
            contexto={centavosDoTexto(valor) ? { operacao: tipo, valorCentavos: centavosDoTexto(valor) } : null}
            falta={motivo.trim().length < 3 ? "Escreva o motivo antes de pedir." : tipo === "sangria" && !envelope.trim() ? "Digite o número do envelope antes de pedir." : undefined}
            aoAprovar={(id) => void enviar({ autorizacaoId: id })}
          />
          <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
        </form>
      </AjudaRecolhida>
    </JanelaModal>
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

type FechamentoFeito = { sessaoId: number; pixCancelados: number; pixPagos: number; pixAviso?: string };

function JanelaDeFechar({ pixAguardando, aoFechar, aoFechado }: { pixAguardando: number; aoFechar: (perdeuResposta: boolean) => void; aoFechado: (r: FechamentoFeito) => void }) {
  const [sujo, setSujo] = useState(false);
  const [contado, setContado] = useState<Quantidades>({});
  const [deixado, setDeixado] = useState<Quantidades>({});
  const [envelope, setEnvelope] = useState("");
  const [passagem, setPassagem] = useState(false);
  const [pendencia, setPendencia] = useState("");
  const [pedePendencia, setPedePendencia] = useState(false);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave("caixa-fechar"));
  const [mostrarOGravado, setMostrarOGravado] = useState(false);
  const idDoForm = useId();

  async function fechar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const c = contagemParaEnviar(contado);
    // Passagem de caixa: todo o dinheiro contado fica para o próximo operador.
    const d = passagem ? c : contagemParaEnviar(deixado);
    if (!c || !d) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamarComRepeticao<FechamentoFeito>("/api/caixa/fechar", {
      contado: c,
      deixado: d,
      ...(envelope.trim() && !passagem ? { envelope } : {}),
      ...(passagem ? { passagem: true } : {}),
      ...(pendencia.trim() ? { pendencia } : {}),
      chave,
    });
    setGravando(false);
    if (servidorRespondeu(r)) setChave(novaChave("caixa-fechar"));
    // Falhou depois de talvez gravar: ao fechar a janela, a tela relê o caixa (que pode já estar fechado).
    if (!r.ok) setMostrarOGravado(true);
    if (!r.ok) {
      if (/pela metade/.test(r.mensagem)) setPedePendencia(true);
      return setErro(r.mensagem);
    }
    aoFechado(r.dados ?? { sessaoId: 0, pixCancelados: 0, pixPagos: 0 });
  }

  return (
    <JanelaModal
      titulo="Fechar o caixa"
      className="lp-gaveta cx-gaveta cx-gaveta--larga"
      textoDoFechar="Voltar"
      tituloVisivel={
        <>
          <span className="cx-gaveta__olho">Contagem cega</span>
          <span className="cx-gaveta__titulo">Fechar o caixa</span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} variante="primario" disabled={gravando} data-testid="confirmar-fechar">
            {gravando ? "Fechando..." : "Fechar o caixa"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={() => aoFechar(mostrarOGravado)}
      data-testid="janela-fechar"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void fechar(e)}>
          <p className="cx-nota">Conte todo o dinheiro da gaveta e diga quanto fica de troco para o próximo turno. O sistema não mostra quanto deveria haver: a conferência é do gerente.</p>
          {pixAguardando > 0 && (
            <Aviso tipo="atencao">
              <span data-testid="pix-pendente-fechar">
                {pixAguardando === 1 ? "Há 1 Pix gerado neste caixa esperando pagamento" : `Há ${pixAguardando} Pix gerados neste caixa esperando pagamento`}. Ao fechar, o sistema
                pergunta ao banco: o que já foi pago entra na conta; o resto é cancelado (se o cliente pagar depois, o gerente é avisado).
              </span>
            </Aviso>
          )}
          <ContagemDeDinheiro
            legenda="Contagem do fechamento"
            colunas={[
              { titulo: "Contei", valores: contado, aoMudar: setContado, testid: "contado" },
              { titulo: "Fica de troco", valores: deixado, aoMudar: setDeixado, testid: "deixado" },
            ]}
          />
          <Marcador
            rotulo="Passagem de caixa: todo o dinheiro fica para o próximo operador"
            explicacao="Marque quando outro operador vai assumir este terminal agora. Ele abre contando o mesmo dinheiro; nada vai para o cofre."
            exemplo="Troca de turno: a Ana sai e o João assume o Caixa 1."
            checked={passagem}
            onChange={(e) => setPassagem(e.target.checked)}
            data-testid="passagem"
          />
          {pedePendencia && (
            <AreaDeTexto
              rotulo="Pendência das contas pela metade"
              explicacao="Diga por que fecha com essas contas sem receber o resto. O gerente é avisado."
              exemplo="Cliente da mesa 4 volta amanhã para pagar o resto; nome e telefone anotados."
              maxLength={300}
              value={pendencia}
              onChange={(e) => setPendencia(e.target.value)}
              data-testid="pendencia"
            />
          )}
          <Campo
            rotulo="Número do envelope do cofre"
            explicacao="O dinheiro que não fica de troco vai num envelope novo, lacrado, para o cofre. O gerente reconta depois."
            exemplo="A0154"
            maxLength={20}
            autoComplete="off"
            value={envelope}
            onChange={(e) => setEnvelope(e.target.value)}
            data-testid="envelope-fechar"
          />
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
