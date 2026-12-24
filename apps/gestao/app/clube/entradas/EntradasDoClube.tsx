"use client";

/**
 * Clube: para conferir (decisão 0072, H44, respostas do responsável de 23/12/2026 e de 24/12/2026) na LISTA PADRÃO (decisão
 * 0042). Duas coisas esperam aqui, na mesma lista:
 * - a ENTRADA: alguém tentou entrar no Clube com o mesmo CPF de outra conta do Clube, ou com 2 entre nascimento, endereço e
 *   telefone iguais aos de outra conta; na loja a pessoa lê "Fale com o gerente da loja";
 * - a ALTERAÇÃO (migração 0098): um membro trocou o endereço ou o telefone e bateu 2 entre 3 com outra conta do Clube. A
 *   troca já valeu (a pessoa não é bloqueada nem avisada); o gerente marca "Está certo" ou "Tirar do Clube".
 * - Visões: Para conferir, Liberadas, Recusadas, Alterações conferidas, Encerradas sem conferência (o prazo de 30 dias, a
 *   pessoa saiu antes ou a conta apagada) e Todas.
 * - Gaveta da entrada: com quem e o que bateu (só o NOME do critério, nunca o dado), a decisão (quem, quando, motivo) e,
 *   para a que espera, Liberar ou Recusar, com motivo opcional e um passo para confirmar.
 * Só o nome e o e-mail mascarado das contas. A página confere a permissão no servidor e cada rota confere de novo.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  NOME_DA_SITUACAO_DA_ALTERACAO,
  NOME_DA_SITUACAO_DA_ENTRADA,
  NOME_DO_QUE_MUDOU,
  textoDosCriterios,
  type AlteracaoParaConferir,
  type ContaNaConferencia,
  type EntradaParaConferir,
  type SituacaoDaAlteracao,
  type SituacaoDaEntrada,
} from "@erp/dominio/clube-entradas";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { chamar } from "../../chamar";
import { AjudaRecolhida, BotaoExemplos, Campo } from "../../Campo";
import { formatarDataHora } from "../../formatar";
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
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";

const ID_DA_LISTA = "lista-de-entradas-do-clube";
const POR_PAGINA = 50;
const VISOES = ["para_conferir", "liberadas", "recusadas", "alteracoes", "encerradas", "todas"] as const;
type Visao = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<Visao, string> = {
  para_conferir: "Para conferir",
  liberadas: "Liberadas",
  recusadas: "Recusadas",
  alteracoes: "Alterações conferidas",
  encerradas: "Encerradas sem conferência",
  todas: "Todas",
};
const PADRAO: PreferenciasDaLista<Visao> = { visao: "para_conferir", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);

/** Uma linha da lista: uma entrada no Clube ou uma alteração de um membro. */
type Linha = { tipo: "entrada"; chave: string; x: EntradaParaConferir } | { tipo: "alteracao"; chave: string; x: AlteracaoParaConferir };
const comoLinhas = (entradas: EntradaParaConferir[], alteracoes: AlteracaoParaConferir[]): Linha[] => [
  ...entradas.map((x) => ({ tipo: "entrada" as const, chave: `entrada-${x.id}`, x })),
  ...alteracoes.map((x) => ({ tipo: "alteracao" as const, chave: `alteracao-${x.id}`, x })),
];
const esperando = (l: Linha) => l.x.situacao === "para_conferir";
const naVisao = (l: Linha, v: Visao) => {
  if (v === "todas") return true;
  if (v === "para_conferir") return esperando(l);
  if (l.tipo === "entrada") {
    const s = l.x.situacao;
    return v === "liberadas" ? s === "liberada" : v === "recusadas" ? s === "recusada" : v === "encerradas" && (s === "vencida" || s === "conta_apagada");
  }
  const s = l.x.situacao;
  return v === "alteracoes" ? s === "certo" || s === "tirada" : v === "encerradas" && (s === "saiu" || s === "conta_apagada");
};
const SELO: Record<SituacaoDaEntrada, "ok" | "atencao" | "inativo"> = {
  para_conferir: "atencao",
  liberada: "ok",
  recusada: "inativo",
  vencida: "inativo",
  conta_apagada: "inativo",
};
const SELO_DA_ALTERACAO: Record<SituacaoDaAlteracao, "ok" | "atencao" | "inativo"> = {
  para_conferir: "atencao",
  certo: "ok",
  tirada: "inativo",
  saiu: "inativo",
  conta_apagada: "inativo",
};
const Selo = ({ e }: { e: Pick<EntradaParaConferir, "situacao"> }) => <SeloDeSituacao situacao={SELO[e.situacao]}>{NOME_DA_SITUACAO_DA_ENTRADA[e.situacao]}</SeloDeSituacao>;
const SeloDaAlteracao = ({ a }: { a: Pick<AlteracaoParaConferir, "situacao"> }) => (
  <SeloDeSituacao situacao={SELO_DA_ALTERACAO[a.situacao]}>{NOME_DA_SITUACAO_DA_ALTERACAO[a.situacao]}</SeloDeSituacao>
);
const SeloDaLinha = ({ l }: { l: Linha }) => (l.tipo === "entrada" ? <Selo e={l.x} /> : <SeloDaAlteracao a={l.x} />);
const nomeDaSituacao = (l: Linha) => (l.tipo === "entrada" ? NOME_DA_SITUACAO_DA_ENTRADA[l.x.situacao] : NOME_DA_SITUACAO_DA_ALTERACAO[l.x.situacao]);
const nomeDaConta = (c: ContaNaConferencia) => c.nome ?? "Conta apagada";
const comEmail = (c: ContaNaConferencia) => (c.emailMascarado ? `${nomeDaConta(c)} (${c.emailMascarado})` : nomeDaConta(c));
/** "Data de nascimento e telefone" de cada conta com que bateu, juntos. */
const oQueBateu = (e: Pick<EntradaParaConferir, "batidas">) => [...new Set(e.batidas.map((b) => textoDosCriterios(b.criterios)))].join("; ");
/** "Entrada no Clube" / "Mudou o endereço" / "Mudou o telefone". */
const oQueFoi = (l: Linha) => (l.tipo === "entrada" ? "Entrada no Clube" : NOME_DO_QUE_MUDOU[l.x.mudou]);
const quando = (l: Linha) => (l.tipo === "entrada" ? l.x.pedidaEm : l.x.em);

export function EntradasDoClube({ usuarioId }: { usuarioId: number }) {
  const [lista, setLista] = useState<EntradaParaConferir[] | null>(null);
  const [alteracoes, setAlteracoes] = useState<AlteracaoParaConferir[] | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(1);
  const [aberta, setAberta] = useState<string | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`clube-entradas.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const [r, a] = await Promise.all([chamar<EntradaParaConferir[]>("/api/clube/entradas"), chamar<AlteracaoParaConferir[]>("/api/clube/alteracoes")]);
    if (!vivo()) return;
    if (r.ok && r.dados && a.ok && a.dados) {
      setLista(r.dados);
      setAlteracoes(a.dados);
    } else setErro(r.ok ? a.mensagem : r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const todos = comoLinhas(lista ?? [], alteracoes ?? []);
  const filtrados = todos.filter((l) => achaNaBusca(busca, nomeDaConta(l.x.quem), l.x.quem.emailMascarado ?? "", ...l.x.batidas.map((b) => nomeDaConta(b))));
  const visao = prefs.visao;
  const naAba = filtrados.filter((e) => naVisao(e, visao));

  const todasAsColunas: ColunaDaLista<Linha>[] = [
    {
      id: "quem",
      titulo: "Quem",
      fixa: true,
      celula: (l) => (
        <NomeQueAbre
          nome={nomeDaConta(l.x.quem)}
          rotulo={`Abrir ${l.tipo === "entrada" ? "a entrada" : "a alteração"} de ${nomeDaConta(l.x.quem)}`}
          aoAbrir={() => setAberta(l.chave)}
          detalhe={l.x.quem.emailMascarado ?? undefined}
        />
      ),
      ordenar: (l) => nomeDaConta(l.x.quem),
    },
    { id: "tipo", titulo: "O quê", celula: (l) => <span data-testid="o-que-foi">{oQueFoi(l)}</span>, ordenar: oQueFoi },
    { id: "com", titulo: "Bateu com", celula: (l) => l.x.batidas.map((b) => nomeDaConta(b)).join(", "), ordenar: (l) => l.x.batidas.map((b) => nomeDaConta(b)).join(", ") },
    { id: "oque", titulo: "O que bateu", celula: (l) => <span data-testid="o-que-bateu">{oQueBateu(l.x)}</span>, ordenar: (l) => oQueBateu(l.x) },
    { id: "situacao", titulo: "Situação", celula: (l) => <SeloDaLinha l={l} />, ordenar: nomeDaSituacao },
    { id: "pedida", titulo: "Em", celula: (l) => formatarDataHora(quando(l)), ordenar: quando },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const chaveDoFiltro = JSON.stringify([busca, visao, prefs.ordem]);
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }
  const paginaValida = Math.min(pagina, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  const daPagina = linhas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (l: Linha) => ({ "data-testid": l.chave });
  const vazio = !lista || !alteracoes
    ? null
    : todos.length === 0
      ? "Nada para conferir. Quando alguém tentar entrar no Clube, ou um membro mudar o endereço ou o telefone, com dados iguais aos de outra conta do Clube, aparece aqui."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : visao === "para_conferir"
            ? "Nada para conferir agora."
            : "Nada nesta visão."
        : null;
  const linhaAberta = aberta === null ? null : (todos.find((l) => l.chave === aberta) ?? null);

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo="Clube: para conferir"
        intro="Quem tentou entrar no Clube, ou mudou o endereço ou o telefone, com dados iguais aos de outra conta do Clube. A pessoa continua comprando normalmente e não recebe aviso; fale com ela e decida."
      />
      {aviso && (
        <Aviso tipo="sucesso">
          <span role="status" data-testid="aviso-entradas">
            {aviso}
          </span>
        </Aviso>
      )}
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
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar na lista" exemplo="Buscar pelo nome, ex.: Ana" />
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Visões das entradas"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as Visao })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((l) => naVisao(l, v)).length }))}
      />
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={(!lista || !alteracoes) && !erro}
        erro={erro}
        textoCarregando="Carregando a lista…"
        aoTentarDeNovo={() => void carregar()}
        vazio={vazio}
        acao={
          !!busca.trim() && (
            <Botao variante="secundario" onClick={() => setBusca("")}>
              Limpar a busca
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Clube: para conferir"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(l) => l.chave}
            propsDaLinha={propsDaLinha}
            cartao={(l) => (
              <CartaoQueAbre titulo={nomeDaConta(l.x.quem)} rotulo={`Abrir ${l.tipo === "entrada" ? "a entrada" : "a alteração"} de ${nomeDaConta(l.x.quem)}`} aoAbrir={() => setAberta(l.chave)} lado={<SeloDaLinha l={l} />}>
                <span className="lp-suave">
                  {oQueFoi(l)}: {oQueBateu(l.x)}. {formatarDataHora(quando(l))}.
                </span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Clube: para conferir"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(l) => l.chave}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(l) => setAberta(l.chave)}
              linhaAberta={aberta}
              propsDaLinha={propsDaLinha}
            />
            <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["item", "itens"]} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
      {linhaAberta?.tipo === "entrada" && (
        <GavetaDaEntrada
          entrada={linhaAberta.x}
          aoFechar={() => setAberta(null)}
          aoDecidir={(e, texto) => {
            setLista((l) => (l ?? []).map((x) => (x.id === e.id ? e : x)));
            setAviso(texto);
            void carregar();
          }}
        />
      )}
      {linhaAberta?.tipo === "alteracao" && (
        <GavetaDaAlteracao
          alteracao={linhaAberta.x}
          aoFechar={() => setAberta(null)}
          aoDecidir={(a, texto) => {
            setAlteracoes((l) => (l ?? []).map((x) => (x.id === a.id ? a : x)));
            setAviso(texto);
            void carregar();
          }}
        />
      )}
    </div>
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

function GavetaDaEntrada({ entrada: e, aoFechar, aoDecidir }: { entrada: EntradaParaConferir; aoFechar: () => void; aoDecidir: (e: EntradaParaConferir, texto: string) => void }) {
  const [decidindo, setDecidindo] = useState<"liberar" | "recusar" | null>(null);
  const [motivo, setMotivo] = useState("");
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState("");
  const idForm = useId();
  const esperando = e.situacao === "para_conferir";

  async function confirmar(ev: FormEvent) {
    ev.preventDefault();
    if (!decidindo) return;
    setErro("");
    setGravando(true);
    const r = await chamar<EntradaParaConferir>(`/api/clube/entradas/${decidindo}`, "POST", { id: e.id, ...(motivo.trim() ? { motivo: motivo.trim() } : {}) });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    const nome = nomeDaConta(e.quem);
    aoDecidir(
      r.dados,
      decidindo === "liberar"
        ? `Entrada de ${nome} liberada: a pessoa já está no Clube. Ficou registrado com o seu nome.`
        : `Entrada de ${nome} recusada: a conta continua sem o Clube e pode pedir de novo. Ficou registrado com o seu nome.`,
    );
    setDecidindo(null);
    setMotivo("");
  }

  return (
    <JanelaModal
      titulo="Entrada no Clube"
      className="lp-gaveta"
      sujo={decidindo !== null && motivo.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-entrada"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Entrada no Clube</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDaConta(e.quem)}</span>
            <span className="cad-gaveta__sub">{e.quem.emailMascarado ?? "Conta apagada"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Fechar />
          {esperando && !decidindo && (
            <>
              <Botao type="button" variante="secundario" onClick={() => setDecidindo("recusar")} data-testid="recusar-entrada">
                Recusar
              </Botao>
              <Botao type="button" variante="primario" onClick={() => setDecidindo("liberar")} disabled={e.cpfAindaEmOutraConta} data-testid="liberar-entrada">
                Liberar
              </Botao>
            </>
          )}
          {decidindo && (
            <Botao type="submit" form={idForm} variante={decidindo === "liberar" ? "primario" : "perigo"} disabled={gravando} data-testid="confirmar-decisao">
              {gravando ? "Gravando..." : decidindo === "liberar" ? "Confirmar e liberar" : "Confirmar e recusar"}
            </Botao>
          )}
        </>
      }
    >
      <div data-testid="detalhe-entrada">
        <p>
          <Selo e={e} /> Pedida em {formatarDataHora(e.pedidaEm)}.
        </p>
        <section className="cad-gaveta__bloco" aria-label="Com quem bateu">
          <h3>Com quem bateu</h3>
          <ul data-testid="batidas">
            {e.batidas.map((b) => (
              <li key={b.contaId}>
                <strong>{textoDosCriterios(b.criterios)}</strong> igual ao de {comEmail(b)}
                {b.aindaNoClube ? ", que está no Clube." : ", que não está mais no Clube."}
              </li>
            ))}
          </ul>
          <p className="lp-suave">Os dados não aparecem aqui: só o que bateu. Confira com a pessoa antes de decidir.</p>
        </section>
        {esperando && e.cpfAindaEmOutraConta && (
          <Aviso tipo="atencao">
            <span data-testid="cpf-em-outra-conta">O CPF é o mesmo de uma conta que ainda está no Clube (um CPF por conta): para liberar, a outra conta precisa sair do Clube antes. Se a pessoa não reconhece a outra conta, recuse e anote no motivo.</span>
          </Aviso>
        )}
        {e.decisao && (
          <section className="cad-gaveta__bloco" aria-label="Decisão" data-testid="decisao-da-entrada">
            <h3>Decisão</h3>
            <p>
              {NOME_DA_SITUACAO_DA_ENTRADA[e.situacao]} em {formatarDataHora(e.decisao.em)}
              {e.decisao.por ? ` por ${e.decisao.por}` : ""}.
            </p>
            {e.decisao.motivo && <p>Motivo: {e.decisao.motivo}</p>}
          </section>
        )}
        {decidindo && (
          <section className="cad-gaveta__bloco" aria-label={decidindo === "liberar" ? "Liberar a entrada" : "Recusar a entrada"}>
            <h3>{decidindo === "liberar" ? "Liberar a entrada" : "Recusar a entrada"}</h3>
            <p className="lp-suave">
              {decidindo === "liberar"
                ? "A pessoa entra no Clube agora, com o cadastro que mandou, e recebe as boas-vindas normalmente."
                : "A conta continua sem o Clube (e comprando normalmente). O cadastro guardado para a conferência é apagado, e a pessoa pode pedir de novo."}
            </p>
            <BotaoExemplos />
            <AjudaRecolhida>
              <form id={idForm} className="hor-form" onSubmit={(ev) => void confirmar(ev)}>
                <Campo
                  rotulo="Motivo (opcional)"
                  explicacao="Por que você decidiu assim, em poucas palavras. Fica no histórico desta entrada, com o seu nome e a hora. Não escreva dados pessoais (CPF, telefone, endereço)."
                  exemplo={decidindo === "liberar" ? "Mãe e filha na mesma casa, conferido na loja." : "A pessoa já tem outra conta no Clube."}
                  maxLength={120}
                  value={motivo}
                  onChange={(ev) => setMotivo(ev.target.value)}
                  data-testid="motivo-da-decisao"
                />
              </form>
            </AjudaRecolhida>
            <Botao type="button" variante="secundario" onClick={() => (setDecidindo(null), setMotivo(""))}>
              Voltar
            </Botao>
          </section>
        )}
      </div>
    </JanelaModal>
  );
}

function GavetaDaAlteracao({ alteracao: a, aoFechar, aoDecidir }: { alteracao: AlteracaoParaConferir; aoFechar: () => void; aoDecidir: (a: AlteracaoParaConferir, texto: string) => void }) {
  const [decidindo, setDecidindo] = useState<"certo" | "tirar" | null>(null);
  const [motivo, setMotivo] = useState("");
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState("");
  const idForm = useId();
  const espera = a.situacao === "para_conferir";

  async function confirmar(ev: FormEvent) {
    ev.preventDefault();
    if (!decidindo) return;
    setErro("");
    setGravando(true);
    const r = await chamar<AlteracaoParaConferir>(`/api/clube/alteracoes/${decidindo}`, "POST", { id: a.id, ...(motivo.trim() ? { motivo: motivo.trim() } : {}) });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    const nome = nomeDaConta(a.quem);
    aoDecidir(
      r.dados,
      decidindo === "certo"
        ? `Alteração de ${nome} conferida: está certo, a pessoa continua no Clube. Ficou registrado com o seu nome.`
        : `${nome} saiu do Clube: a conta continua e os pontos ficam parados. Ficou registrado com o seu nome.`,
    );
    setDecidindo(null);
    setMotivo("");
  }

  return (
    <JanelaModal
      titulo="Alteração no Clube"
      className="lp-gaveta"
      sujo={decidindo !== null && motivo.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-alteracao"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{NOME_DO_QUE_MUDOU[a.mudou]}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDaConta(a.quem)}</span>
            <span className="cad-gaveta__sub">{a.quem.emailMascarado ?? "Conta apagada"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Fechar />
          {espera && !decidindo && (
            <>
              <Botao type="button" variante="secundario" onClick={() => setDecidindo("tirar")} disabled={!a.noClube} data-testid="tirar-do-clube">
                Tirar do Clube
              </Botao>
              <Botao type="button" variante="primario" onClick={() => setDecidindo("certo")} data-testid="esta-certo">
                Está certo
              </Botao>
            </>
          )}
          {decidindo && (
            <Botao type="submit" form={idForm} variante={decidindo === "certo" ? "primario" : "perigo"} disabled={gravando} data-testid="confirmar-alteracao">
              {gravando ? "Gravando..." : decidindo === "certo" ? "Confirmar: está certo" : "Confirmar e tirar do Clube"}
            </Botao>
          )}
        </>
      }
    >
      <div data-testid="detalhe-alteracao">
        <p>
          <SeloDaAlteracao a={a} /> {NOME_DO_QUE_MUDOU[a.mudou]} em {formatarDataHora(a.em)}. A mudança já valeu.
        </p>
        <section className="cad-gaveta__bloco" aria-label="Com quem bateu">
          <h3>Com quem bateu</h3>
          <ul data-testid="batidas">
            {a.batidas.map((b) => (
              <li key={b.contaId}>
                <strong>{textoDosCriterios(b.criterios)}</strong> igual ao de {comEmail(b)}
                {b.aindaNoClube ? ", que está no Clube." : ", que não está mais no Clube."}
              </li>
            ))}
          </ul>
          <p className="lp-suave">Os dados não aparecem aqui: só o que bateu. A pessoa não recebe aviso. Confira com ela antes de decidir.</p>
        </section>
        {espera && !a.noClube && (
          <Aviso tipo="atencao">
            <span data-testid="ja-saiu">Esta conta já não está no Clube. Marque &quot;Está certo&quot; para fechar a alteração.</span>
          </Aviso>
        )}
        {a.decisao && (
          <section className="cad-gaveta__bloco" aria-label="Decisão" data-testid="decisao-da-alteracao">
            <h3>Decisão</h3>
            <p>
              {NOME_DA_SITUACAO_DA_ALTERACAO[a.situacao]} em {formatarDataHora(a.decisao.em)}
              {a.decisao.por ? ` por ${a.decisao.por}` : ""}.
            </p>
            {a.decisao.motivo && <p>Motivo: {a.decisao.motivo}</p>}
          </section>
        )}
        {decidindo && (
          <section className="cad-gaveta__bloco" aria-label={decidindo === "certo" ? "Está certo" : "Tirar do Clube"}>
            <h3>{decidindo === "certo" ? "Está certo" : "Tirar do Clube"}</h3>
            <p className="lp-suave">
              {decidindo === "certo"
                ? "A pessoa continua no Clube como está."
                : "Como se a pessoa saísse do Clube: o cadastro do Clube é apagado, a conta continua (e comprando normalmente) e os pontos ficam parados. Ela pode pedir para entrar de novo."}
            </p>
            <BotaoExemplos />
            <AjudaRecolhida>
              <form id={idForm} className="hor-form" onSubmit={(ev) => void confirmar(ev)}>
                <Campo
                  rotulo="Motivo (opcional)"
                  explicacao="Por que você decidiu assim, em poucas palavras. Fica no histórico desta alteração, com o seu nome e a hora. Não escreva dados pessoais (CPF, telefone, endereço)."
                  exemplo={decidindo === "certo" ? "Irmãos que moram juntos, conferido na loja." : "Segunda conta da mesma pessoa."}
                  maxLength={120}
                  value={motivo}
                  onChange={(ev) => setMotivo(ev.target.value)}
                  data-testid="motivo-da-alteracao"
                />
              </form>
            </AjudaRecolhida>
            <Botao type="button" variante="secundario" onClick={() => (setDecidindo(null), setMotivo(""))}>
              Voltar
            </Botao>
          </section>
        )}
      </div>
    </JanelaModal>
  );
}
