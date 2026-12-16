"use client";

/**
 * Auditoria na LISTA PADRÃO com gaveta (decisão 0042, parte 11b). Só leitura (RC-17: nada aqui se apaga nem se muda).
 * - Visões pelo resultado (Todos, Permitidos, Recusados, Falharam): é o filtro `resultado` da mesma rota, então a lista
 *   vem do servidor de 50 em 50 ("Carregar mais") e as visões não têm contagem (como as Entradas do estoque).
 * - "Ação e período" abre a gaveta com os filtros de antes (ação pelo nome exato, de e até), que vão na rota.
 * - A busca (sem acento) procura nos registros já carregados: quem, ação, alvo e detalhes.
 * - A linha abre a gaveta com o registro inteiro (todos os detalhes, sem cortar). Colunas guardadas neste aparelho.
 * A página confere `auditoria.ver` no servidor e a rota confere de novo.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { formatarMatricula } from "@erp/dominio/matricula";
import { AjudaRecolhida, BotaoExemplos, Campo } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";

type Resultado = "permitido" | "recusado" | "falhou";
type Registro = {
  id: string | number;
  ocorridoEm: string;
  usuarioId: number | null;
  usuarioNome: string | null;
  /** Decisão 0063: a matrícula de quem fez (o autor técnico não tem). */
  usuarioMatricula?: number | null;
  acao: string;
  resultado: Resultado;
  alvoTipo: string | null;
  alvoId: string | number | null;
  detalhes: unknown;
};
type Filtros = { acao: string; de: string; ate: string };

const POR_PAGINA = 50;
const ID_DA_LISTA = "lista-da-auditoria";
const VISOES = ["todos", "permitido", "recusado", "falhou"] as const;
type VisaoDaAuditoria = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDaAuditoria, string> = { todos: "Todos", permitido: "Permitidos", recusado: "Recusados", falhou: "Falharam" };
/** Lista vazia sem busca nem filtro: o que a visão quer dizer (antes dizia "com esses filtros" mesmo sem filtro). */
const VAZIO_DA_VISAO: Record<VisaoDaAuditoria, string> = {
  todos: "Nenhum registro ainda.",
  permitido: "Nenhuma ação permitida registrada.",
  recusado: "Nenhuma ação recusada: ninguém tentou o que o próprio cargo não permite.",
  falhou: "Nenhuma ação falhou.",
};
const PADRAO: PreferenciasDaLista<VisaoDaAuditoria> = { visao: "todos", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const SEM_FILTROS: Filtros = { acao: "", de: "", ate: "" };

const NOME_DO_RESULTADO: Record<Resultado, string> = { permitido: "Permitido", recusado: "Recusado", falhou: "Falhou" };
const SITUACAO_DO_RESULTADO = { permitido: "ok", recusado: "urgente", falhou: "atencao" } as const;
const quemFez = (r: Registro) => (r.usuarioNome ? (r.usuarioMatricula != null ? `${r.usuarioNome} (${formatarMatricula(r.usuarioMatricula)})` : r.usuarioNome) : "Sistema ou visitante");
const alvoDe = (r: Registro) => [r.alvoTipo, r.alvoId].filter((x) => x !== null && x !== undefined && x !== "").join(" ");
const limitar = (t: string, n = 80) => (t.length > n ? `${t.slice(0, n)}...` : t);
const textoDoValor = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v));
const itensDos = (d: unknown): [string, unknown][] => (d !== null && typeof d === "object" ? Object.entries(d as Record<string, unknown>) : d === null || d === undefined || d === "" ? [] : [["valor", d]]);
/** "2026-11-01" vira "01/11/2026". */
const dataBr = (d: string) => d.split("-").reverse().join("/");

function resultado(r: Registro) {
  return <SeloDeSituacao situacao={SITUACAO_DO_RESULTADO[r.resultado]}>{NOME_DO_RESULTADO[r.resultado]}</SeloDeSituacao>;
}

/** Resumo dos detalhes na linha: até 2 itens "nome: valor", cortados. O registro inteiro fica na gaveta. */
function ResumoDosDetalhes({ d }: { d: unknown }) {
  const itens = itensDos(d);
  if (itens.length === 0) return <span className="lp-suave">Sem detalhes</span>;
  return (
    <span className="cad-texto-curto lp-suave">
      {itens
        .slice(0, 2)
        .map(([k, v]) => `${k}: ${limitar(textoDoValor(v), 40)}`)
        .join("; ")}
      {itens.length > 2 ? `; mais ${itens.length - 2}` : ""}
    </span>
  );
}

export function Auditoria({ usuarioId }: { usuarioId: number }) {
  const [prefs, setPrefs] = usarPreferenciaDaLista(`auditoria.${usuarioId}`, PADRAO, validar);
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTROS);
  const [lidos, setLidos] = useState<{ chave: string; linhas: Registro[] } | null>(null);
  const [temMais, setTemMais] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<Registro | null>(null);
  const [filtrando, setFiltrando] = useState(false);
  const celular = usarCelular();
  const visao = prefs.visao;

  // A lista é a da visão e dos filtros pedidos por último: trocar de visão já mostra "carregando" (sem as linhas da visão
  // anterior), e uma resposta que chega atrasada, de um pedido antigo, é deixada de lado.
  const chave = JSON.stringify([visao, filtros]);
  const pedido = useRef(chave);
  pedido.current = chave;
  const registros = lidos && lidos.chave === chave ? lidos.linhas : null;

  const buscar = useCallback(async (v: VisaoDaAuditoria, f: Filtros, antesDe?: string | number) => {
    const daVez = JSON.stringify([v, f]);
    const p = new URLSearchParams({ limite: String(POR_PAGINA) });
    if (v !== "todos") p.set("resultado", v);
    if (f.acao.trim()) p.set("acao", f.acao.trim());
    // Datas escolhidas no horário de São Paulo (UTC-3, sem horário de verão).
    if (f.de) p.set("de", `${f.de}T00:00:00-03:00`);
    if (f.ate) p.set("ate", `${f.ate}T23:59:59.999-03:00`);
    if (antesDe !== undefined) p.set("antesDe", String(antesDe));
    setCarregando(true);
    setErro("");
    const r = await chamar<Registro[]>(`/api/auditoria?${p}`);
    if (pedido.current !== daVez) return;
    setCarregando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    const novos = r.dados;
    setTemMais(novos.length === POR_PAGINA);
    setLidos((antes) => ({ chave: daVez, linhas: antesDe !== undefined && antes && antes.chave === daVez ? [...antes.linhas, ...novos] : novos }));
  }, []);

  useEffect(() => {
    void buscar(visao, filtros);
  }, [buscar, visao, filtros]);

  const todos = registros ?? [];
  const achados = todos.filter((r) => achaNaBusca(busca, quemFez(r), r.acao, alvoDe(r), NOME_DO_RESULTADO[r.resultado], JSON.stringify(r.detalhes ?? "")));
  const abrir = (r: Registro) => setAberto(r);

  const todasAsColunas: ColunaDaLista<Registro>[] = [
    {
      id: "quando",
      titulo: "Quando",
      fixa: true,
      celula: (r) => <NomeQueAbre nome={formatarDataHora(r.ocorridoEm)} rotulo={`Ver o registro de ${formatarDataHora(r.ocorridoEm)}: ${r.acao}`} aoAbrir={() => abrir(r)} />,
      ordenar: (r) => r.ocorridoEm,
    },
    { id: "quem", titulo: "Quem", celula: quemFez, ordenar: quemFez },
    { id: "acao", titulo: "Ação", celula: (r) => <code className="aud-acao">{r.acao}</code>, ordenar: (r) => r.acao },
    { id: "resultado", titulo: "Resultado", celula: resultado, ordenar: (r) => NOME_DO_RESULTADO[r.resultado] },
    { id: "alvo", titulo: "Alvo", celula: (r) => alvoDe(r) || <span className="lp-suave">Nenhum</span>, ordenar: (r) => alvoDe(r) || null },
    { id: "detalhes", titulo: "Detalhes", celula: (r) => <ResumoDosDetalhes d={r.detalhes} /> },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(achados, todasAsColunas, prefs.ordem);
  const propsDaLinha = (r: Registro) => ({ "data-testid": `registro-${r.id}`, "data-resultado": r.resultado });

  const comFiltro = !!(filtros.acao.trim() || filtros.de || filtros.ate);
  const vazio = !registros
    ? null
    : linhas.length === 0
      ? busca.trim()
        ? `Nada encontrado para "${busca.trim()}" nos registros carregados.`
        : comFiltro
          ? "Nenhum registro com esse filtro de ação e período."
          : VAZIO_DA_VISAO[visao]
      : null;
  const resumoDosFiltros = [
    filtros.acao.trim() && `ação ${filtros.acao.trim()}`,
    filtros.de && `de ${dataBr(filtros.de)}`,
    filtros.ate && `até ${dataBr(filtros.ate)}`,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista titulo="Auditoria" intro="Tudo o que foi feito no sistema, com quem fez e quando. Nada aqui pode ser apagado." />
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
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar nos registros carregados" exemplo="Buscar, ex.: Teste gerente" />
        {/* Na barra (e não no topo), para também estar à mão no celular. */}
        <button type="button" className="lp-chip" data-ativo={comFiltro ? "true" : undefined} onClick={() => setFiltrando(true)} data-testid="filtros-da-auditoria">
          <Icone nome="calendario" className="lp-chip__icone" />
          {comFiltro ? `Filtro: ${resumoDosFiltros}` : "Ação e período"}
        </button>
        {comFiltro && (
          <button type="button" className="lp-chip" onClick={() => setFiltros(SEM_FILTROS)}>
            Tirar o filtro
          </button>
        )}
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Visões da auditoria"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDaAuditoria })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v] }))}
      />
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!registros && !erro}
        erro={registros ? "" : erro}
        textoCarregando="Carregando os registros…"
        aoTentarDeNovo={() => void buscar(visao, filtros)}
        vazio={vazio}
        acao={
          // O próximo passo: limpar a busca, tirar o filtro ou ver todos os registros.
          busca.trim() ? (
            <Botao variante="secundario" onClick={() => setBusca("")}>
              Limpar a busca
            </Botao>
          ) : comFiltro ? (
            <Botao variante="secundario" onClick={() => setFiltros(SEM_FILTROS)}>
              Tirar o filtro
            </Botao>
          ) : (
            visao !== "todos" && (
              <Botao variante="secundario" onClick={() => setPrefs({ ...prefs, visao: "todos" })}>
                Ver todos os registros
              </Botao>
            )
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Registros de auditoria"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(r) => r.id}
            propsDaLinha={propsDaLinha}
            cartao={(r) => (
              <CartaoQueAbre titulo={r.acao} rotulo={`Ver o registro de ${formatarDataHora(r.ocorridoEm)}: ${r.acao}`} aoAbrir={() => abrir(r)} lado={resultado(r)}>
                <span className="lp-suave">
                  {quemFez(r)}, {formatarDataHora(r.ocorridoEm)}
                </span>
                {alvoDe(r) && <span className="lp-suave">Alvo: {alvoDe(r)}</span>}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Registros de auditoria"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(r) => r.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto?.id ?? null}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
        {/* "Carregar mais" que falhou: o que já veio fica, com o aviso. */}
        {registros && erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {temMais && registros && (
          <p className="aud-mais">
            <Botao variante="secundario" disabled={carregando} onClick={() => void buscar(visao, filtros, registros[registros.length - 1]!.id)}>
              Carregar mais
            </Botao>
          </p>
        )}
      </EstadoDaLista>
      {aberto && <GavetaDoRegistro r={aberto} aoFechar={() => setAberto(null)} />}
      {filtrando && (
        <GavetaDosFiltros
          filtros={filtros}
          aoFechar={() => setFiltrando(false)}
          aoFiltrar={(f) => {
            setFiltrando(false);
            setFiltros(f);
          }}
        />
      )}
    </div>
  );
}

function BotaoFechar({ texto = "Fechar" }: { texto?: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      {texto}
    </Botao>
  );
}

/** O registro inteiro, só para ler. */
function GavetaDoRegistro({ r, aoFechar }: { r: Registro; aoFechar: () => void }) {
  const itens = itensDos(r.detalhes);
  return (
    <JanelaModal
      titulo={`Registro de ${formatarDataHora(r.ocorridoEm)}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-do-registro"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Registro da auditoria</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{r.acao}</span>
            <span className="cad-gaveta__sub">{formatarDataHora(r.ocorridoEm)}</span>
          </span>
        </>
      }
      rodape={<BotaoFechar />}
    >
      <p className="cad-gaveta__intro">Só para ler: nada da auditoria pode ser mudado ou apagado.</p>
      <dl className="cad-gaveta__dados">
        <dt>Quando</dt>
        <dd>{formatarDataHora(r.ocorridoEm)}</dd>
        <dt>Quem</dt>
        <dd>{quemFez(r)}</dd>
        <dt>Ação</dt>
        <dd>
          <code className="aud-acao">{r.acao}</code>
        </dd>
        <dt>Resultado</dt>
        <dd>{resultado(r)}</dd>
        <dt>Alvo</dt>
        <dd>{alvoDe(r) || "Nenhum"}</dd>
      </dl>
      <div className="cad-gaveta__bloco">
        <h3 className="aud-subtitulo">Detalhes</h3>
        {itens.length === 0 ? (
          <p className="lp-suave">Sem detalhes.</p>
        ) : (
          <dl className="cad-gaveta__dados" data-testid="detalhes-do-registro">
            {itens.map(([k, v]) => (
              <div key={k} className="aud-detalhe">
                <dt>{k}</dt>
                <dd>{v !== null && typeof v === "object" ? <pre className="aud-json">{JSON.stringify(v, null, 2)}</pre> : String(v)}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </JanelaModal>
  );
}

/** Ação (nome exato) e período: os filtros que vão na rota. */
function GavetaDosFiltros({ filtros, aoFechar, aoFiltrar }: { filtros: Filtros; aoFechar: () => void; aoFiltrar: (f: Filtros) => void }) {
  const [f, setF] = useState(filtros);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  function enviar(e: FormEvent) {
    e.preventDefault();
    aoFiltrar({ acao: f.acao.trim(), de: f.de, ate: f.ate });
  }
  return (
    <JanelaModal
      titulo="Ação e período"
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="gaveta-dos-filtros"
      rodape={
        <>
          <BotaoFechar texto="Cancelar" />
          <Botao type="submit" form={idDoForm}>
            Filtrar
          </Botao>
        </>
      }
    >
      <BotaoExemplos />
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={enviar} noValidate>
          <Campo
            rotulo="Ação (nome exato, ex.: usuarios.gerenciar)"
            explicacao="Opcional. O nome técnico da ação, escrito igualzinho. Deixe vazio para ver todas."
            exemplo="usuarios.gerenciar mostra só o que foi feito na tela de funcionários."
            value={f.acao}
            autoComplete="off"
            onChange={(e) => setF({ ...f, acao: e.target.value })}
          />
          <Campo
            rotulo="De (data)"
            explicacao="Opcional. Mostra registros a partir deste dia."
            exemplo="01/11/2026 mostra de 1º de novembro em diante."
            type="date"
            value={f.de}
            onChange={(e) => setF({ ...f, de: e.target.value })}
          />
          <Campo
            rotulo="Até (data)"
            explicacao="Opcional. Mostra registros até este dia."
            exemplo="15/11/2026 mostra até o dia 15 de novembro."
            type="date"
            value={f.ate}
            onChange={(e) => setF({ ...f, ate: e.target.value })}
          />
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
