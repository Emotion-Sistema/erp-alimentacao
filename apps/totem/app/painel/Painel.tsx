"use client";

/**
 * Painel de retirada (T4, decisão 0066): a TV da loja, deitada (1920 x 1080), com duas colunas: "Preparando" e
 * "Pronto". Cada senha pronta diz o que acontece agora, pelo modo (H3): "Comer aqui", o atendente leva até a mesa (H9);
 * "Levar", retire no caixa (pedido do responsável, 26/12/2026). Nenhuma frase manda o cliente ao balcão.
 * O pedido feito pelo app (loja online) leva o símbolo do app no canto do cartão (H96); o feito com a equipe (atendente ou
 * caixa), o símbolo do balcão (ideia 28, PR 5b). O do totem não tem símbolo.
 * Som (ideia 28, PR 5b): um "plim" curto quando senhas passam para "Pronto"; várias juntas na mesma leitura, um som só.
 * O botão discreto "Ligar som" aparece até o primeiro toque (o navegador não deixa tocar antes) e some depois (`som.ts`).
 * Todas as senhas aparecem (pedido do responsável, 26/12/2026): os cartões de cada coluna se ajustam sozinhos à quantidade,
 * entre o tamanho ideal (máximo) e o mínimo de leitura; no mínimo, o cartão fica enxuto; só no caso extremo há páginas
 * (`ajuste.ts`, H98/H99).
 * Só LÊ da fonte (`fonte/painel.ts`): quem decide a etapa, o modo, a origem, quando a senha sai do "Pronto" (tempo ou
 * entrega) e o nome que aparece é a fonte. Nada pisca: a senha que fica pronta entra suave, uma vez.
 * TV ligada ao sistema (PR 5a do plano da senha; decisão 0077): com a fonte real, a TV pergunta no ritmo da fonte (5 s), o
 * relógio do topo é o do servidor (`lidoEm`), e a TV não pareada ou revogada, ou sem resposta do sistema por mais de 2 minutos,
 * mostra "TV desligada do sistema" (nada de senha velha nem dado interno), com o caminho para parear de novo.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { escolherFonteDoPainel } from "../../fonte";
import { RespostaComErro, TvDesligadaDoSistema, type FilaDoPainel, type FonteDoPainel, type LugarNaLoja, type ModoDeComer, type OrigemDaSenha, type SenhaNoPainel } from "../../fonte/painel";
import { useEscala } from "../escala";
import { Icone } from "../icones";
import { ajustarColuna, MOLDES_DO_PREPARO, MOLDES_DO_PRONTO, type Molde, type NivelDoPreparo, type NivelDoPronto } from "./ajuste";
import { horaCurta, nomeDoLugar, primeiroNomeParaMostrar, useLeituraPeriodica } from "../senha-pronta";
import { useSomDaTV } from "./som";

/** De quanto em quanto tempo a TV pergunta à fonte. */
export const LEITURA_DO_PAINEL_MS = 3_000;
/**
 * Com a fonte real (H6 da decisão 0077): sem nenhuma resposta do sistema por este tempo, a TV deixa de mostrar as senhas (que
 * já podem estar velhas) e diz "TV desligada do sistema". Antes disso, só o aviso "Sem conexão" no topo, com as senhas.
 */
export const SEM_SINAL_DESLIGA_MS = 2 * 60_000;
/** A TV não pareada ou revogada pergunta de novo a cada minuto (pode ter sido pareada em outra aba). */
export const DESLIGADA_PERGUNTA_MS = 60_000;
/** H98: no caso extremo (nem o cartão enxuto no mínimo cabe), as páginas se alternam a cada 8 s. */
export const TROCA_DE_PAGINA_MS = 8_000;
/** O espaço das senhas antes da primeira medida (px da TV de 1920 x 1080); depois vale o medido. */
const ESPACO_DO_PREPARO = { largura: 622, altura: 732 };
const ESPACO_DO_PRONTO = { largura: 1012, altura: 738 };

/** O que a senha pronta diz, pelo modo (H3/H9) e, no Comer aqui, com a mesa ou a bancada quando houver (H90/H97). */
export function etiquetaDoPronto(modo: ModoDeComer, mesa: LugarNaLoja | null): string {
  if (modo === "levar") return "Retire no caixa";
  return `O atendente leva até ${nomeDoLugar(mesa) ?? "a mesa"}`;
}

/**
 * A unidade do painel. Na fonte fictícia, `?unidade=` (padrão 1). Na real, a unidade vem do aparelho pareado e o
 * servidor ignora o que o endereço disser.
 */
function unidadeDoEndereco(busca: string): number {
  const n = Number(new URLSearchParams(busca).get("unidade"));
  return Number.isInteger(n) && n > 0 ? n : 1;
}

export function PainelDeRetirada() {
  const [fonte, setFonte] = useState<FonteDoPainel | null>(null);
  const [unidade, setUnidade] = useState(1);
  const [fila, setFila] = useState<FilaDoPainel | null>(null);
  const [novas, setNovas] = useState<ReadonlySet<string>>(new Set());
  const [semConexao, setSemConexao] = useState(false);
  const [desligada, setDesligada] = useState<"nao_pareada" | "sem_sinal" | null>(null);
  const [relogio, setRelogio] = useState<number | null>(null);
  /**
   * Desde quando a TV está sem resposta do sistema (nulo: respondeu na última vez), pelo relógio que só anda para a frente
   * (`performance.now()`): acertar o relógio da TV no meio não encurta nem estica os 2 minutos (revisão do PR 647, L3).
   */
  const semRespostaDesde = useRef<number | null>(null);
  /** O mesmo `desligada`, para a leitura decidir o ritmo sem esperar a tela. */
  const desligadaAgora = useRef<"nao_pareada" | "sem_sinal" | null>(null);
  const escala = useEscala(1920, 1080);
  const anterior = useRef<FilaDoPainel | null>(null);
  const som = useSomDaTV();
  const plim = useRef(som.plim);
  plim.current = som.plim;

  // A fonte só existe no navegador (a fictícia lê o endereço da página).
  useEffect(() => {
    setFonte(escolherFonteDoPainel(window.location.search));
    setUnidade(unidadeDoEndereco(window.location.search));
  }, []);

  const ler = useCallback(async (): Promise<number | null> => {
    if (!fonte) return null;
    const intervalo = fonte.lerACadaMs ?? LEITURA_DO_PAINEL_MS;
    const desligar = (motivo: "nao_pareada" | "sem_sinal" | null) => {
      desligadaAgora.current = motivo;
      setDesligada(motivo);
      // Desligada, nada das senhas fica na tela (nem para a próxima leitura animar).
      if (motivo) {
        anterior.current = null;
        setFila(null);
        setSemConexao(false);
      }
    };
    // A de exemplo usa o relógio deste aparelho; a real, o do servidor (abaixo, com a resposta).
    if (fonte.ficticia) setRelogio(Date.now());
    try {
      const f = await fonte.filaDoPainel(unidade);
      if (!fonte.ficticia) setRelogio(Date.parse(f.lidoEm));
      semRespostaDesde.current = null;
      desligar(null);
      const antes = anterior.current;
      // Só anima o que ficou pronto DEPOIS da primeira leitura (ao ligar a TV, nada entra mexendo).
      const jaProntas = new Set(antes?.prontos.map((s) => s.senha) ?? []);
      const agoraProntas = antes ? f.prontos.map((s) => s.senha).filter((s) => !jaProntas.has(s)) : [];
      setNovas(new Set(agoraProntas));
      // Um "plim" por leitura, por mais senhas que tenham ficado prontas juntas.
      if (agoraProntas.length > 0) plim.current();
      anterior.current = f;
      setFila(f);
      setSemConexao(false);
      return intervalo;
    } catch (e) {
      // Não pareada, revogada ou de outra unidade: o sistema respondeu (zera a conta do "sem resposta").
      if (e instanceof TvDesligadaDoSistema) {
        semRespostaDesde.current = null;
        desligar("nao_pareada");
        return DESLIGADA_PERGUNTA_MS;
      }
      // Muitas perguntas (429): o sistema respondeu; não é "sem resposta" nem "sem conexão". Espera um minuto. Desligada por não
      // estar pareada, qualquer resposta com erro (409, 5xx) também só a mantém como está, no ritmo de um minuto (L4).
      if (e instanceof RespostaComErro && (e.status === 429 || desligadaAgora.current === "nao_pareada")) return DESLIGADA_PERGUNTA_MS;
      // Sem rede, sem resposta ou erro do servidor (409, 5xx): conta o tempo sem receber a fila.
      const agora = performance.now();
      const desde = (semRespostaDesde.current ??= agora);
      if (!fonte.ficticia && agora - desde >= SEM_SINAL_DESLIGA_MS) desligar("sem_sinal");
      else if (!desligadaAgora.current) setSemConexao(true);
      // A TV desligada por não estar pareada continua no ritmo dela (um minuto), seja qual for o erro (revisão do PR 647, L4).
      return desligadaAgora.current === "nao_pareada" ? DESLIGADA_PERGUNTA_MS : intervalo;
    }
  }, [fonte, unidade]);

  useLeituraPeriodica(fonte ? ler : null);

  const preparando = fila?.preparando ?? [];
  const prontos = fila?.prontos ?? [];
  if (desligada) return <TvDesligada motivo={desligada} />;
  return (
    <div className="palco-tv">
      <main className="painel-tv" style={{ ["--escala" as string]: escala }} data-sem-conexao={semConexao ? "" : undefined}>
        <header className="painel-topo">
          <img src="/marca/logo-horizontal.webp" alt="E-MOTION" />
          {semConexao ? (
            // No lugar da chamada: não cobre nenhuma senha.
            <p className="painel-sem-conexao" role="alert">
              <Icone nome="alerta" traco={2.4} />
              <span>
                <b>Sem conexão:</b> se precisar, pergunte no caixa.
              </span>
            </p>
          ) : (
            <p className="painel-chamada">Acompanhe a sua senha</p>
          )}
          {fonte?.ficticia && <span className="painel-exemplo">Dados de exemplo</span>}
          {som.mostrarBotao && (
            <button type="button" className="painel-ligar-som" onClick={som.ligar}>
              <Icone nome="som" traco={2.2} />
              Ligar som
            </button>
          )}
          <p className="painel-hora" aria-label="Hora agora">
            {relogio !== null ? horaCurta(relogio) : ""}
          </p>
        </header>

        {!fila ? (
          <p className="painel-carregando">{semConexao ? "O painel está sem conexão. Se precisar, pergunte no caixa." : "Carregando as senhas…"}</p>
        ) : (
          <div className="painel-colunas">
            <Coluna
              tipo="preparando"
              titulo="Preparando"
              icone={<Icone nome="relogio" traco={2.4} />}
              vazia="Nenhum pedido em preparo agora."
              senhas={preparando}
              moldes={MOLDES_DO_PREPARO}
              espacoInicial={ESPACO_DO_PREPARO}
            />
            <Coluna
              tipo="pronto"
              titulo="Pronto"
              icone={<Icone nome="check" traco={3} />}
              vazia="As senhas prontas aparecem aqui."
              senhas={prontos}
              moldes={MOLDES_DO_PRONTO}
              espacoInicial={ESPACO_DO_PRONTO}
              novas={novas}
            />
          </div>
        )}
      </main>
    </div>
  );
}

/**
 * "TV desligada do sistema" (decisão 0077, PR 5a): a TV não pareada ou revogada, ou sem resposta do sistema por mais de 2
 * minutos. Sem dado interno (nem o nome da TV, nem o motivo técnico). O link leva à tela de parear desta TV.
 */
function TvDesligada({ motivo }: { motivo: "nao_pareada" | "sem_sinal" }) {
  const escala = useEscala(1920, 1080);
  // A montagem de exemplo, nos testes, leva a escolha da fonte junto.
  const [parear, setParear] = useState("/painel/parear");
  useEffect(() => setParear(`/painel/parear${window.location.search}`), []);
  return (
    <div className="palco-tv">
      <main className="painel-tv painel-desligada" style={{ ["--escala" as string]: escala }} data-desligada={motivo}>
        <header className="painel-topo">
          <img src="/marca/logo-horizontal.webp" alt="E-MOTION" />
        </header>
        <section className="painel-desligada__corpo" role="alert" aria-labelledby="painel-desligada-titulo">
          <Icone nome="alerta" traco={2.4} />
          <h1 id="painel-desligada-titulo">TV desligada do sistema</h1>
          {motivo === "sem_sinal" ? (
            <p>A TV está sem resposta do sistema há alguns minutos. Confira a internet da TV. Ela volta sozinha quando a conexão voltar.</p>
          ) : (
            <p>Para ligar esta TV, peça um código a quem cuida das TVs na gestão (Configurações, Totens e TVs) e toque em Parear esta TV.</p>
          )}
          <a className="painel-desligada__parear" href={parear}>
            Parear esta TV
          </a>
          <p className="painel-desligada__nota">Se precisar, pergunte no caixa.</p>
        </section>
      </main>
    </div>
  );
}

type Espaco = { largura: number; altura: number };

/**
 * Uma coluna da TV. Mede o próprio espaço (em px da TV: a escala da tela não entra na conta), calcula o ajuste dos cartões
 * pela quantidade de senhas e, só no caso extremo, alterna as páginas.
 */
function Coluna<N extends NivelDoPreparo | NivelDoPronto>({
  tipo,
  titulo,
  icone,
  vazia,
  senhas,
  moldes,
  espacoInicial,
  novas,
}: {
  tipo: "preparando" | "pronto";
  titulo: string;
  icone: ReactNode;
  vazia: string;
  senhas: SenhaNoPainel[];
  moldes: readonly Molde<N>[];
  espacoInicial: Espaco;
  novas?: ReadonlySet<string>;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [espaco, setEspaco] = useState<Espaco>(espacoInicial);
  // Mede antes de pintar: a primeira imagem já sai no tamanho certo.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const medir = () => setEspaco((e) => (e.largura === el.clientWidth && e.altura === el.clientHeight ? e : { largura: el.clientWidth, altura: el.clientHeight }));
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(el);
    return () => observador.disconnect();
  }, []);

  const ajuste = useMemo(() => ajustarColuna(senhas.length, espaco.largura, espaco.altura, moldes), [senhas.length, espaco, moldes]);
  const [pagina, setPagina] = useState(0);
  useEffect(() => {
    setPagina(0);
    if (ajuste.paginas <= 1) return;
    const t = window.setInterval(() => setPagina((p) => (p + 1) % ajuste.paginas), TROCA_DE_PAGINA_MS);
    return () => window.clearInterval(t);
  }, [ajuste.paginas]);
  const atual = Math.min(pagina, ajuste.paginas - 1);
  const visiveis = ajuste.paginas > 1 ? senhas.slice(atual * ajuste.porPagina, (atual + 1) * ajuste.porPagina) : senhas;
  const estilo = {
    "--s": ajuste.escala,
    "--cw": `${ajuste.largura}px`,
    "--ch": `${ajuste.altura}px`,
    "--vao": `${ajuste.vao}px`,
    gridTemplateColumns: `repeat(${ajuste.colunas}, ${ajuste.largura}px)`,
  } as CSSProperties;

  return (
    <section className={`coluna coluna--${tipo}`} aria-labelledby={`titulo-${tipo}`}>
      <h2>
        {icone}
        {/* Só o título dá nome à coluna (o "1/2" da página não entra). */}
        <span id={`titulo-${tipo}`}>{titulo}</span>
        {ajuste.paginas > 1 && (
          <span className="coluna-pagina" aria-label={`Página ${atual + 1} de ${ajuste.paginas}`}>
            {atual + 1}/{ajuste.paginas}
          </span>
        )}
      </h2>
      <div className="coluna-area" ref={area}>
        {senhas.length === 0 ? (
          <p className="coluna-vazia">{vazia}</p>
        ) : (
          <ol
            key={ajuste.paginas > 1 ? `pagina-${atual}` : "todas"}
            className={`senhas senhas--${tipo}${ajuste.paginas > 1 ? " senhas--pagina" : ""}`}
            data-nivel={ajuste.nivel}
            style={estilo}
            aria-live={tipo === "pronto" ? "polite" : undefined}
          >
            {visiveis.map((s) => (
              <Senha key={s.senha} s={s} nova={novas?.has(s.senha) ?? false} comModo={tipo === "pronto"} nivel={ajuste.nivel} />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

/** H98: a etiqueta curta do cartão enxuto: "M12", "Bancada", "Mesa" (sem número) ou "Caixa". */
export function etiquetaCurta(modo: SenhaNoPainel["modo"], mesa: SenhaNoPainel["mesa"]): string {
  if (modo === "levar") return "Caixa";
  if (mesa === "bancada") return "Bancada";
  return mesa === null ? "Mesa" : `M${mesa}`;
}

/**
 * Uma senha. Na coluna "Pronto" (`comModo`), com a etiqueta do modo: a longa nos cartões completos e a curta ("M12",
 * "Caixa") no enxuto. No Preparando enxuto, só o número. O leitor de tela ouve sempre tudo (nome, origem e modo).
 */
function Senha({ s, nova = false, comModo = false, nivel }: { s: SenhaNoPainel; nova?: boolean; comModo?: boolean; nivel: NivelDoPreparo | NivelDoPronto }) {
  const nome = primeiroNomeParaMostrar(s.primeiroNome);
  const etiqueta = etiquetaDoPronto(s.modo, s.mesa);
  const compacto = nivel === "compacto";
  const icone = <SimboloDaOrigem origem={s.origem} />;
  const iconeDoModo = <Icone nome={s.modo === "aqui" ? "aqui" : "levar"} traco={2.4} />;
  const rotulo = [`Senha ${s.senha}`, nome, ORIGEM_FALADA[s.origem], comModo ? etiqueta : null].filter(Boolean).join(", ");
  const comSimbolo = s.origem !== "totem";
  return (
    <li
      className={`senha-tv${nova ? " senha-tv--nova" : ""}`}
      data-senha={s.senha}
      data-modo={comModo ? s.modo : undefined}
      data-origem={s.origem}
      aria-label={rotulo}
    >
      {/* H96: o símbolo da origem, pequeno: no canto do cartão pronto completo; ao lado do nome no Preparando. */}
      {comModo && !compacto && icone}
      <div className="senha-tv-linha">
        <b>{s.senha}</b>
        {!compacto && (nome || (!comModo && comSimbolo)) && (
          <span>
            {!comModo && icone}
            {nome}
          </span>
        )}
      </div>
      {comModo && !compacto && (
        <small className="senha-tv-modo">
          {iconeDoModo}
          {etiqueta}
        </small>
      )}
      {comModo && compacto && (
        <small className="senha-tv-curta">
          {icone}
          {iconeDoModo}
          {etiquetaCurta(s.modo, s.mesa)}
        </small>
      )}
      {!comModo && compacto && icone}
    </li>
  );
}

/** O que o leitor de tela ouve da origem (o totem não tem símbolo nem fala). */
const ORIGEM_FALADA: Record<OrigemDaSenha, string | null> = {
  totem: null,
  app: "pedido pelo app",
  balcao: "pedido com a equipe",
};

/**
 * O símbolo da origem, pequeno: o ícone do app (H96) ou o do balcão (atendente e caixa, o mesmo). O totem não tem.
 * Os dois levam `senha-tv-origem` (mesmo lugar e tamanho no cartão).
 */
function SimboloDaOrigem({ origem }: { origem: OrigemDaSenha }) {
  if (origem === "app") return <img className="senha-tv-origem senha-tv-app" src="/marca/icone-192.png" alt="Pedido pelo app" />;
  if (origem === "balcao")
    return (
      <span className="senha-tv-origem senha-tv-balcao" role="img" aria-label="Pedido com a equipe">
        <Icone nome="balcao" traco={2.4} />
      </span>
    );
  return null;
}
