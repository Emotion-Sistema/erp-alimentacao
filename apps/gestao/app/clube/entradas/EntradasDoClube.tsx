"use client";

/**
 * Entradas no Clube para conferir (decisão 0072, H44, respostas do responsável de 23/12/2026) na LISTA PADRÃO (decisão
 * 0042). Quando alguém tenta entrar no Clube com o mesmo CPF de outra conta do Clube, ou com 2 entre nascimento, endereço
 * e telefone iguais aos de outra conta, a entrada espera aqui; na loja a pessoa lê "Fale com o gerente da loja".
 * - Visões: Para conferir, Liberadas, Recusadas, Encerradas sem conferência (o prazo de 30 dias ou a conta apagada) e Todas.
 * - Gaveta da entrada: com quem e o que bateu (só o NOME do critério, nunca o dado), a decisão (quem, quando, motivo) e,
 *   para a que espera, Liberar ou Recusar, com motivo opcional e um passo para confirmar.
 * Só o nome e o e-mail mascarado das contas. A página confere a permissão no servidor e cada rota confere de novo.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  NOME_DA_SITUACAO_DA_ENTRADA,
  textoDosCriterios,
  type ContaNaConferencia,
  type EntradaParaConferir,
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
const VISOES = ["para_conferir", "liberadas", "recusadas", "encerradas", "todas"] as const;
type Visao = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<Visao, string> = {
  para_conferir: "Para conferir",
  liberadas: "Liberadas",
  recusadas: "Recusadas",
  encerradas: "Encerradas sem conferência",
  todas: "Todas",
};
const PADRAO: PreferenciasDaLista<Visao> = { visao: "para_conferir", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (e: EntradaParaConferir, v: Visao) =>
  v === "todas" ||
  (v === "para_conferir"
    ? e.situacao === "para_conferir"
    : v === "liberadas"
      ? e.situacao === "liberada"
      : v === "recusadas"
        ? e.situacao === "recusada"
        : e.situacao === "vencida" || e.situacao === "conta_apagada");
const SELO: Record<SituacaoDaEntrada, "ok" | "atencao" | "inativo"> = {
  para_conferir: "atencao",
  liberada: "ok",
  recusada: "inativo",
  vencida: "inativo",
  conta_apagada: "inativo",
};
const Selo = ({ e }: { e: Pick<EntradaParaConferir, "situacao"> }) => <SeloDeSituacao situacao={SELO[e.situacao]}>{NOME_DA_SITUACAO_DA_ENTRADA[e.situacao]}</SeloDeSituacao>;
const nomeDaConta = (c: ContaNaConferencia) => c.nome ?? "Conta apagada";
const comEmail = (c: ContaNaConferencia) => (c.emailMascarado ? `${nomeDaConta(c)} (${c.emailMascarado})` : nomeDaConta(c));
/** "Data de nascimento e telefone" de cada conta com que bateu, juntos. */
const oQueBateu = (e: EntradaParaConferir) => [...new Set(e.batidas.map((b) => textoDosCriterios(b.criterios)))].join("; ");

export function EntradasDoClube({ usuarioId }: { usuarioId: number }) {
  const [lista, setLista] = useState<EntradaParaConferir[] | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(1);
  const [aberta, setAberta] = useState<number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`clube-entradas.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<EntradaParaConferir[]>("/api/clube/entradas");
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
  const filtrados = todos.filter((e) => achaNaBusca(busca, nomeDaConta(e.quem), e.quem.emailMascarado ?? "", ...e.batidas.map((b) => nomeDaConta(b))));
  const visao = prefs.visao;
  const naAba = filtrados.filter((e) => naVisao(e, visao));

  const todasAsColunas: ColunaDaLista<EntradaParaConferir>[] = [
    {
      id: "quem",
      titulo: "Quem pediu",
      fixa: true,
      celula: (e) => <NomeQueAbre nome={nomeDaConta(e.quem)} rotulo={`Abrir a entrada de ${nomeDaConta(e.quem)}`} aoAbrir={() => setAberta(e.id)} detalhe={e.quem.emailMascarado ?? undefined} />,
      ordenar: (e) => nomeDaConta(e.quem),
    },
    { id: "com", titulo: "Bateu com", celula: (e) => e.batidas.map((b) => nomeDaConta(b)).join(", "), ordenar: (e) => e.batidas.map((b) => nomeDaConta(b)).join(", ") },
    { id: "oque", titulo: "O que bateu", celula: (e) => <span data-testid="o-que-bateu">{oQueBateu(e)}</span>, ordenar: oQueBateu },
    { id: "situacao", titulo: "Situação", celula: (e) => <Selo e={e} />, ordenar: (e) => NOME_DA_SITUACAO_DA_ENTRADA[e.situacao] },
    { id: "pedida", titulo: "Pedida em", celula: (e) => formatarDataHora(e.pedidaEm), ordenar: (e) => e.pedidaEm },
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
  const propsDaLinha = (e: EntradaParaConferir) => ({ "data-testid": `entrada-${e.id}` });
  const vazio = !lista
    ? null
    : todos.length === 0
      ? "Nenhuma entrada para conferir. Quando alguém tentar entrar no Clube com dados iguais aos de outra conta do Clube, a entrada aparece aqui."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : visao === "para_conferir"
            ? "Nada para conferir agora."
            : "Nenhuma entrada nesta visão."
        : null;
  const entrada = aberta === null ? null : (todos.find((e) => e.id === aberta) ?? null);

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo="Entradas no Clube para conferir"
        intro="Quem tentou entrar no Clube com dados iguais aos de outra conta do Clube. A pessoa continua comprando normalmente; fale com ela e libere ou recuse."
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
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar entrada" exemplo="Buscar pelo nome, ex.: Ana" />
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Visões das entradas"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as Visao })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((e) => naVisao(e, v)).length }))}
      />
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={erro}
        textoCarregando="Carregando as entradas…"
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
            rotulo="Entradas no Clube"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(e) => e.id}
            propsDaLinha={propsDaLinha}
            cartao={(e) => (
              <CartaoQueAbre titulo={nomeDaConta(e.quem)} rotulo={`Abrir a entrada de ${nomeDaConta(e.quem)}`} aoAbrir={() => setAberta(e.id)} lado={<Selo e={e} />}>
                <span className="lp-suave">
                  {oQueBateu(e)}. {formatarDataHora(e.pedidaEm)}.
                </span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Entradas no Clube"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(e) => e.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(e) => setAberta(e.id)}
              linhaAberta={aberta}
              propsDaLinha={propsDaLinha}
            />
            <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["entrada", "entradas"]} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
      {entrada && (
        <GavetaDaEntrada
          entrada={entrada}
          aoFechar={() => setAberta(null)}
          aoDecidir={(e, texto) => {
            setLista((l) => (l ?? []).map((x) => (x.id === e.id ? e : x)));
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
