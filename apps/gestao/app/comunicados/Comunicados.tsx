"use client";

/**
 * Comunicados na LISTA PADRÃO com gaveta (decisão 0042, parte 11b).
 * - Visões: Todos, Esperando leitura (alguém ainda não confirmou) e Todos leram, com a contagem já com a busca e os filtros.
 * - Chips Prioridade e Para (cargo); busca sem acento no recado e em quem mandou. Colunas guardadas neste aparelho.
 * - A linha abre a gaveta do comunicado: o recado inteiro e quem leu (cada pessoa com a situação e a hora). Só leitura:
 *   um comunicado enviado não muda nem se apaga.
 * - "Novo comunicado" (o botão forte) abre a gaveta com o formulário de antes; "Enviar comunicado" grava pela rota de
 *   sempre (`POST /api/comunicados`, `comunicados.enviar`), que confere tudo de novo.
 * A rota de leitura traz os 30 comunicados mais recentes (como antes).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Grupo, OpcaoDoGrupo, Selecao } from "../Campo";
import { AvisoComDesfazer, type AvisoRapido } from "../cadastros/embalagens/AvisoComDesfazer";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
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

type Situacao = "nao_recebeu" | "novo" | "visto" | "resolvido";
type Pessoa = { usuarioId: number; nome: string; situacao: Situacao; quando: string | null };
type Prioridade = "normal" | "urgente" | "informativo";
type Enviado = {
  id: string;
  criadoEm: string;
  texto: string;
  prioridade: Prioridade;
  cargos: { codigo: string; nome: string }[];
  validade: "turno" | "ate_ler";
  expiraEm: string | null;
  autorNome: string | null;
  confirmaram: number;
  total: number;
  pessoas: Pessoa[];
};

let numeroDoAviso = 0;
const ID_DA_LISTA = "lista-de-comunicados";
const VISOES = ["todos", "esperando", "lidos"] as const;
type VisaoDeComunicados = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDeComunicados, string> = { todos: "Todos", esperando: "Esperando leitura", lidos: "Todos leram" };
const PADRAO: PreferenciasDaLista<VisaoDeComunicados> = { visao: "todos", escondidas: ["validade"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
/** Todos leram: todo mundo que devia ler confirmou (sem ninguém para ler também conta, "0 de 0"). */
const todosLeram = (c: Enviado) => c.confirmaram >= c.total;
const naVisao = (c: Enviado, v: VisaoDeComunicados) => v === "todos" || (v === "lidos" ? todosLeram(c) : !todosLeram(c));

const NOME_DA_PRIORIDADE: Record<Prioridade, string> = { urgente: "Urgente", normal: "Normal", informativo: "Informativo" };
// Urgente em vermelho; normal em azul; informativo é discreto (cinza). Sempre com a palavra.
const SITUACAO_DA_PRIORIDADE = { urgente: "urgente", normal: "info", informativo: "inativo" } as const;
const NOME_DA_VALIDADE = { ate_ler: "Até cada um confirmar", turno: "Só neste turno" } as const;
const SITUACAO_DA_PESSOA: Record<Situacao, { texto: string; situacao: "ok" | "atencao" | "info" | "inativo" }> = {
  resolvido: { texto: "Confirmou", situacao: "ok" },
  visto: { texto: "Viu, não confirmou", situacao: "atencao" },
  novo: { texto: "Recebeu, não abriu", situacao: "info" },
  nao_recebeu: { texto: "Ainda não recebeu (não entrou com esse cargo)", situacao: "inativo" },
};
const curto = (t: string, n = 70) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

function SeloDaPrioridade({ c }: { c: Enviado }) {
  return <SeloDeSituacao situacao={SITUACAO_DA_PRIORIDADE[c.prioridade] ?? "info"}>{NOME_DA_PRIORIDADE[c.prioridade] ?? c.prioridade}</SeloDeSituacao>;
}
function Leitura({ c }: { c: Enviado }) {
  return (
    <span className="com-leitura">
      <strong className="lp-numero">
        {c.confirmaram} de {c.total} confirmaram
      </strong>
      <SeloDeSituacao situacao={todosLeram(c) ? "ok" : "atencao"}>{todosLeram(c) ? "Todos leram" : "Esperando leitura"}</SeloDeSituacao>
    </span>
  );
}
function ParaQuem({ c }: { c: Enviado }) {
  return <span className="cad-selos">{c.cargos.map((x) => x.nome).join(", ")}</span>;
}

export function Comunicados({ cargos, usuarioId }: { cargos: { valor: string; texto: string }[]; usuarioId: number }) {
  const [lista, setLista] = useState<Enviado[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [prioridade, setPrioridade] = useState("");
  const [cargo, setCargo] = useState("");
  const [aberto, setAberto] = useState<Enviado | null>(null);
  const [novo, setNovo] = useState(false);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`comunicados.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<Enviado[]>("/api/comunicados");
    if (!vivo()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const todos = lista ?? [];
  const filtrados = todos.filter(
    (c) => (!prioridade || c.prioridade === prioridade) && (!cargo || c.cargos.some((x) => x.codigo === cargo)) && achaNaBusca(busca, c.texto, c.autorNome, ...c.cargos.map((x) => x.nome)),
  );
  const visao = prefs.visao;
  const naAba = filtrados.filter((c) => naVisao(c, visao));
  const rotuloDe = (c: Enviado) => `Ver o comunicado de ${formatarDataHora(c.criadoEm)}`;

  const todasAsColunas: ColunaDaLista<Enviado>[] = [
    {
      id: "recado",
      titulo: "Recado",
      fixa: true,
      celula: (c) => <NomeQueAbre nome={curto(c.texto)} rotulo={rotuloDe(c)} aoAbrir={() => setAberto(c)} detalhe={c.autorNome ? `De ${c.autorNome}` : undefined} />,
      ordenar: (c) => c.texto,
    },
    { id: "para", titulo: "Para", celula: (c) => <ParaQuem c={c} />, ordenar: (c) => c.cargos.map((x) => x.nome).join(", ") },
    { id: "prioridade", titulo: "Prioridade", celula: (c) => <SeloDaPrioridade c={c} />, ordenar: (c) => ["urgente", "normal", "informativo"].indexOf(c.prioridade) },
    { id: "validade", titulo: "Vale", celula: (c) => NOME_DA_VALIDADE[c.validade], ordenar: (c) => c.validade },
    { id: "quando", titulo: "Quando", celula: (c) => <span className="lp-numero">{formatarDataHora(c.criadoEm)}</span>, ordenar: (c) => c.criadoEm },
    { id: "leitura", titulo: "Leitura", celula: (c) => <Leitura c={c} />, ordenar: (c) => (c.total ? c.confirmaram / c.total : 1) },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = () => ({ "data-testid": "comunicado-enviado" });

  const filtrando = !!(busca.trim() || prioridade || cargo);
  const vazio = !lista
    ? null
    : todos.length === 0
      ? "Nenhum comunicado enviado ainda. Toque em Novo comunicado para mandar um recado para um ou mais cargos."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : filtrando
            ? "Nenhum comunicado com esses filtros."
            : "Nenhum comunicado nesta visão."
        : null;
  const abrirNovo = () => {
    setAberto(null);
    setNovo(true);
  };
  const gavetaAberta = novo || !!aberto;

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo="Comunicados"
        intro="Recados da gerência para os cargos que você escolher, com quem já leu e confirmou."
        acoes={
          <Botao variante={gavetaAberta ? "secundario" : "primario"} onClick={abrirNovo}>
            <Icone nome="mais" />
            Novo comunicado
          </Botao>
        }
      />
      {todos.length > 0 && (
        <>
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar comunicado" exemplo="Buscar, ex.: gás" />
            <ChipDeFiltro
              rotulo="Prioridade"
              todosTexto="Todas as prioridades"
              opcoes={(["urgente", "normal", "informativo"] as const).map((p) => ({ valor: p, texto: NOME_DA_PRIORIDADE[p] }))}
              valor={prioridade}
              aoMudar={setPrioridade}
            />
            <ChipDeFiltro rotulo="Para" todosTexto="Todos os cargos" opcoes={cargos} valor={cargo} aoMudar={setCargo} />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões dos comunicados"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeComunicados })}
            visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((c) => naVisao(c, v)).length }))}
          />
        </>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={lista ? "" : erro}
        textoCarregando="Carregando os comunicados…"
        aoTentarDeNovo={() => void carregar()}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setPrioridade("");
                setCargo("");
              }}
            >
              Limpar a busca e os filtros
            </Botao>
          )
        }
      >
        {/* Releitura que falhou com a lista já na tela: a lista fica, com o aviso e o "Tentar de novo". */}
        {lista && erro && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void carregar()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo="Comunicados enviados"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(c) => c.id}
            propsDaLinha={propsDaLinha}
            cartao={(c) => (
              <CartaoQueAbre titulo={curto(c.texto, 90)} rotulo={rotuloDe(c)} aoAbrir={() => setAberto(c)} lado={<SeloDaPrioridade c={c} />}>
                <span className="lp-suave">
                  {formatarDataHora(c.criadoEm)}
                  {c.autorNome ? `, de ${c.autorNome}` : ""}. Para: {c.cargos.map((x) => x.nome).join(", ")}
                </span>
                <Leitura c={c} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Comunicados enviados"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(c) => c.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(c) => setAberto(c)}
              linhaAberta={aberto?.id ?? null}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
      {celular && !gavetaAberta && <BotaoFlutuante rotulo="Novo comunicado" aoClicar={abrirNovo} />}
      {aberto && <GavetaDoComunicado c={aberto} aoFechar={() => setAberto(null)} />}
      {novo && (
        <GavetaDoNovo
          cargos={cargos}
          aoFechar={() => setNovo(false)}
          aoEnviar={() => {
            setNovo(false);
            setBusca("");
            setPrioridade("");
            setCargo("");
            setAviso({ id: ++numeroDoAviso, texto: "Comunicado enviado." });
            void carregar();
          }}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}

function BotaoFechar({ texto }: { texto: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      {texto}
    </Botao>
  );
}

/** O comunicado enviado e quem leu. Só para ler. */
function GavetaDoComunicado({ c, aoFechar }: { c: Enviado; aoFechar: () => void }) {
  return (
    <JanelaModal
      titulo={`Comunicado de ${formatarDataHora(c.criadoEm)}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-do-comunicado"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Comunicado enviado</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{formatarDataHora(c.criadoEm)}</span>
            <span className="cad-gaveta__sub">{c.autorNome ? `De ${c.autorNome}` : "Sem autor"}</span>
          </span>
        </>
      }
      rodape={<BotaoFechar texto="Fechar" />}
    >
      <p className="comunicado__texto com-texto">{c.texto}</p>
      <dl className="cad-gaveta__dados">
        <dt>Para</dt>
        <dd>
          <ParaQuem c={c} />
        </dd>
        <dt>Prioridade</dt>
        <dd>
          <SeloDaPrioridade c={c} />
        </dd>
        <dt>Vale</dt>
        <dd>
          {NOME_DA_VALIDADE[c.validade]}
          {c.expiraEm ? ` (até ${formatarDataHora(c.expiraEm)})` : ""}
        </dd>
        <dt>Leitura</dt>
        <dd>
          <Leitura c={c} />
        </dd>
      </dl>
      <div className="cad-gaveta__bloco">
        <h3 className="com-subtitulo">Quem leu</h3>
        {c.pessoas.length === 0 ? (
          <p className="lp-suave">Ninguém tinha esse cargo quando o comunicado saiu.</p>
        ) : (
          <ul className="com-pessoas" data-testid="quem-leu">
            {c.pessoas.map((p) => (
              <li key={p.usuarioId} className="com-pessoa">
                <span className="com-pessoa__nome">{p.nome}</span>
                <SeloDeSituacao situacao={SITUACAO_DA_PESSOA[p.situacao].situacao}>{SITUACAO_DA_PESSOA[p.situacao].texto}</SeloDeSituacao>
                {p.quando && <span className="lp-suave lp-numero">{formatarDataHora(p.quando)}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </JanelaModal>
  );
}

/** O formulário de antes, na gaveta. O servidor confere o texto, os cargos, a prioridade e a validade. */
function GavetaDoNovo({ cargos, aoFechar, aoEnviar }: { cargos: { valor: string; texto: string }[]; aoFechar: () => void; aoEnviar: () => void }) {
  const [texto, setTexto] = useState("");
  const [marcados, setMarcados] = useState<string[]>([]);
  const [prioridade, setPrioridade] = useState("normal");
  const [validade, setValidade] = useState("ate_ler");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  const todos = marcados.length === cargos.length;
  const alternar = (c: string) => setMarcados((l) => (l.includes(c) ? l.filter((x) => x !== c) : [...l, c]));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setEnviando(true);
    const r = await chamar("/api/comunicados", "POST", { texto, cargos: marcados, prioridade, validade });
    setEnviando(false);
    if (!r.ok) return setErro(r.mensagem);
    aoEnviar();
  }

  return (
    <JanelaModal
      titulo="Novo comunicado"
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="gaveta-novo-comunicado"
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoFechar texto="Cancelar" />
          <Botao type="submit" form={idDoForm} disabled={enviando}>
            <Icone nome="enviar" />
            Enviar comunicado
          </Botao>
        </>
      }
    >
      <BotaoExemplos />
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void enviar(e)} noValidate>
          <AreaDeTexto
            id="comunicado-texto"
            rotulo="Recado"
            explicacao="Escreva o aviso curto e direto, até 500 letras. Quem for do cargo escolhido vai ver na tela."
            exemplo="Hoje faltou gás de cozinha. Usem só a chapa elétrica até as 14h."
            rows={4}
            maxLength={500}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
          />
          <small>{texto.length} de 500 letras</small>
          <Grupo
            className="comunicados__grupo"
            legenda="Para quais cargos"
            explicacao="Marque quem precisa receber. Só os cargos marcados veem o recado."
            exemplo="Marque Cozinheira e Auxiliar de cozinha para um aviso da cozinha. Marcar todos envia para a casa inteira."
          >
            <OpcaoDoGrupo className="comunicados__opcao" rotulo="Marcar todos" checked={todos} onChange={() => setMarcados(todos ? [] : cargos.map((c) => c.valor))} />
            {cargos.map((c) => (
              <OpcaoDoGrupo key={c.valor} className="comunicados__opcao" rotulo={c.texto} checked={marcados.includes(c.valor)} onChange={() => alternar(c.valor)} />
            ))}
          </Grupo>
          <Selecao
            id="comunicado-prioridade"
            rotulo="Prioridade"
            explicacao="Quanto o aviso deve chamar a atenção. Urgente toca e vibra; informativo é discreto."
            exemplo="Urgente: falta de gás. Normal: troca de turno. Informativo: aniversário do mês."
            value={prioridade}
            onChange={(e) => setPrioridade(e.target.value)}
            opcoes={[
              { valor: "normal", texto: "Normal" },
              { valor: "urgente", texto: "Urgente" },
              { valor: "informativo", texto: "Informativo" },
            ]}
          />
          <Grupo
            className="comunicados__grupo"
            legenda="Por quanto tempo vale"
            explicacao="Escolha até quando o aviso fica aparecendo para cada pessoa."
            exemplo="Até cada um confirmar: regra nova que todos precisam ler. Só neste turno: aviso que perde a validade quando o turno acaba."
          >
            <OpcaoDoGrupo className="comunicados__opcao" tipo="radio" name="validade" rotulo="Até cada um confirmar a leitura" checked={validade === "ate_ler"} onChange={() => setValidade("ate_ler")} />
            <OpcaoDoGrupo className="comunicados__opcao" tipo="radio" name="validade" rotulo="Só neste turno" checked={validade === "turno"} onChange={() => setValidade("turno")} />
          </Grupo>
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
