"use client";

/**
 * Entradas (compras e saldo inicial) das áreas da pessoa, na LISTA PADRÃO (decisão 0042, parte 6): visões Todas e
 * Custo estimado (esta pede ao servidor só as sem preço, como o antigo "Só as com custo estimado"), busca, chips Tipo e
 * Fornecedor, colunas e a gaveta de cada entrada (itens, fotos da nota, anexar foto e corrigir o custo). Nada mudou na
 * regra: valores só aparecem quando o servidor manda (`custos.ver` e todas as áreas) e a correção de custo confere
 * `custos.ver` e a área no servidor. Vêm 20 por vez, a mais nova primeiro; "Mostrar mais antigas" traz as anteriores.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { EntradaDaLista } from "@erp/dominio";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { formatarDataHora } from "../../formatar";
import {
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";
import { consulta, dia, novaChave, qtd, reais } from "../comum";
import type { ContextoDoEstoque } from "../contexto";
import { TE } from "../textos";
import { AnexarFoto } from "./AnexarFoto";

const T = TE.lista;
const POR_VEZ = 20;
const ID_DA_LISTA = "lista-de-entradas";

type Visao = "todas" | "estimadas";
type Preferencias = { visao: Visao; escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { visao: "todas", escondidas: ["autor"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const visao = x.visao === "estimadas" ? "estimadas" : "todas";
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { visao, escondidas, ordem };
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const tipoDe = (e: EntradaDaLista) => (e.tipo === "saldo_inicial" ? T.saldoInicial : T.compra);
/** "Tomate, Alface e mais 2" (os nomes dos itens da entrada). */
function resumoDosItens(e: EntradaDaLista): string {
  const nomes = e.itens.map((i) => i.nome);
  const resto = nomes.length - 2 + e.maisItens;
  return resto > 0 ? T.itensResumo(nomes.slice(0, 2).join(", "), resto) : nomes.join(", ");
}
/** Situação do custo da entrada: algum item com custo estimado (sem correção), ou corrigido. */
function custoDe(e: EntradaDaLista): { situacao: "atencao" | "ok"; texto: string } | null {
  if (e.itens.some((i) => i.estimado && !i.corrigido)) return { situacao: "atencao", texto: T.estimado };
  if (e.itens.some((i) => i.corrigido)) return { situacao: "ok", texto: T.corrigido };
  return null;
}

export function ListaDeEntradas({ contexto, usuarioId, versao }: { contexto: ContextoDoEstoque; usuarioId: number; versao: number }) {
  const [entradas, setEntradas] = useState<EntradaDaLista[] | null>(null);
  const [temMais, setTemMais] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");
  const [fornecedor, setFornecedor] = useState("");
  const [aberta, setAberta] = useState<string | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`entradas.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();
  const soEstimadas = prefs.visao === "estimadas";

  const carregar = useCallback(async (so: boolean) => {
    const r = await chamar<EntradaDaLista[]>(`/api/estoque/entradas${consulta({ soEstimadas: so || null, limite: POR_VEZ })}`);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setErro("");
    setEntradas(r.dados);
    setTemMais(r.dados.length === POR_VEZ);
  }, []);

  useEffect(() => {
    void carregar(soEstimadas);
  }, [carregar, soEstimadas, versao]);

  async function mais() {
    const ultima = entradas?.[entradas.length - 1];
    if (!ultima) return;
    const r = await chamar<EntradaDaLista[]>(`/api/estoque/entradas${consulta({ soEstimadas: soEstimadas || null, limite: POR_VEZ, antesDe: ultima.movimentoId })}`);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setEntradas((e) => [...(e ?? []), ...r.dados!]);
    setTemMais(r.dados.length === POR_VEZ);
  }

  const lista = entradas ?? [];
  const termo = semAcento(busca.trim());
  const filtradas = lista.filter(
    (e) =>
      (!tipo || e.tipo === tipo) &&
      (!fornecedor || e.fornecedor === fornecedor) &&
      (!termo || [e.fornecedor ?? "", e.notaNumero ?? "", e.autor, ...e.itens.map((i) => i.nome)].some((t) => semAcento(t).includes(termo))),
  );
  const fornecedores = [...new Set(lista.map((e) => e.fornecedor).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, "pt-BR")).map((f) => ({ valor: f, texto: f }));
  const entradaAberta = aberta ? lista.find((e) => e.movimentoId === aberta) : undefined;

  const abrir = (e: EntradaDaLista) => setAberta(e.movimentoId);
  const quando = (e: EntradaDaLista) => (
    <button type="button" className="rep-abrir" aria-label={T.abrir(tipoDe(e), formatarDataHora(e.quando))} onClick={() => abrir(e)}>
      {formatarDataHora(e.quando)}
    </button>
  );
  const todasAsColunas: ColunaDaLista<EntradaDaLista>[] = [
    { id: "quando", titulo: T.colQuando, fixa: true, celula: quando, ordenar: (e) => e.quando },
    { id: "tipo", titulo: T.colTipo, celula: (e) => <span className="rep-suave">{tipoDe(e)}</span>, ordenar: tipoDe },
    { id: "fornecedor", titulo: T.colFornecedor, celula: (e) => <span className="rep-suave">{e.fornecedor ?? "—"}</span>, ordenar: (e) => e.fornecedor },
    { id: "nota", titulo: T.colNota, celula: (e) => <span className="rep-suave">{e.notaNumero ? [T.nota(e.notaNumero), e.notaData && T.deDia(dia(e.notaData))].filter(Boolean).join(" ") : "—"}</span>, ordenar: (e) => e.notaNumero },
    { id: "itens", titulo: T.colItens, celula: (e) => <span data-testid="itens-da-entrada">{resumoDosItens(e)}</span>, ordenar: resumoDosItens },
    {
      id: "custo",
      titulo: T.colCusto,
      celula: (e) => {
        const c = custoDe(e);
        return c ? <SeloDeSituacao situacao={c.situacao}>{c.texto}</SeloDeSituacao> : <span className="rep-suave">—</span>;
      },
      ordenar: (e) => custoDe(e)?.texto ?? null,
    },
    { id: "fotos", titulo: T.colFotos, alinhar: "fim", celula: (e) => <span className="rep-numero">{e.fotos.length}</span>, ordenar: (e) => e.fotos.length },
    { id: "autor", titulo: T.colAutor, escondidaPorPadrao: true, celula: (e) => <span className="rep-suave">{e.autor}</span>, ordenar: (e) => e.autor },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(filtradas, todasAsColunas, prefs.ordem);
  const filtrando = !!(tipo || fornecedor || termo);
  const vazio = !entradas ? null : lista.length === 0 ? (soEstimadas ? T.nenhumaEstimada : T.nenhuma) : ordenadas.length === 0 ? T.nadaNaBusca : null;
  const propsDaLinha = (e: EntradaDaLista) => ({ "data-testid": `entrada-${e.movimentoId}` });

  return (
    <div className="lp-tela" data-testid="entradas">
      <AbasDeVisoes
        rotulo={T.visoes}
        controla={ID_DA_LISTA}
        atual={prefs.visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as Visao })}
        visoes={[
          { id: "todas", nome: T.todas },
          { id: "estimadas", nome: T.soEstimadas },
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
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={T.buscar} exemplo={T.buscarExemplo} />
        <ChipDeFiltro
          rotulo={T.tipo}
          todosTexto={T.todosTipos}
          opcoes={[
            { valor: "entrada", texto: T.compra },
            { valor: "saldo_inicial", texto: T.saldoInicial },
          ]}
          valor={tipo}
          aoMudar={setTipo}
        />
        <ChipDeFiltro rotulo={T.fornecedor} todosTexto={T.todosFornecedores} opcoes={fornecedores} valor={fornecedor} aoMudar={setFornecedor} />
      </BarraDaLista>
      <EstadoDaLista
        carregando={!entradas}
        erro={erro}
        textoCarregando={TE.carregando}
        aoTentarDeNovo={() => void carregar(soEstimadas)}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setTipo("");
                setFornecedor("");
              }}
            >
              {T.limpar}
            </Botao>
          )
        }
      >
        {celular ? (
          <div data-testid="lista-de-entradas">
            <CartoesDaLista
              rotulo={T.rotulo}
              id={ID_DA_LISTA}
              linhas={ordenadas}
              chave={(e) => e.movimentoId}
              propsDaLinha={propsDaLinha}
              cartao={(e) => {
                const c = custoDe(e);
                return (
                  <button type="button" className="rep-cartao rep-cartao--botao" aria-label={T.abrir(tipoDe(e), formatarDataHora(e.quando))} onClick={() => abrir(e)}>
                    <span className="rep-cartao__corpo">
                      <span className="rep-cartao__cabeca">
                        <strong>{tipoDe(e)}</strong>
                        {c && <SeloDeSituacao situacao={c.situacao}>{c.texto}</SeloDeSituacao>}
                      </span>
                      <span className="rep-suave">{[formatarDataHora(e.quando), e.fornecedor, e.notaNumero && T.nota(e.notaNumero)].filter(Boolean).join(". ")}</span>
                      <span>{resumoDosItens(e)}</span>
                    </span>
                  </button>
                );
              }}
            />
          </div>
        ) : (
          <div className="lp-lista" data-testid="lista-de-entradas">
            <TabelaPadrao
              rotulo={T.rotulo}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={ordenadas}
              chave={(e) => e.movimentoId}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberta}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
      {temMais && (
        <Botao variante="secundario" onClick={() => void mais()}>
          {T.mais}
        </Botao>
      )}
      {entradaAberta && <GavetaDaEntrada entrada={entradaAberta} contexto={contexto} aoFechar={() => setAberta(null)} aoMudar={() => void carregar(soEstimadas)} />}
    </div>
  );
}

function GavetaDaEntrada({ entrada: e, contexto, aoFechar, aoMudar }: { entrada: EntradaDaLista; contexto: ContextoDoEstoque; aoFechar: () => void; aoMudar: () => void }) {
  const [anexando, setAnexando] = useState(false);
  const [corrigindo, setCorrigindo] = useState(false);
  return (
    <JanelaModal
      titulo={T.titulo(tipoDe(e), formatarDataHora(e.quando))}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-da-entrada"
      rodape={
        <Botao variante="secundario" onClick={aoFechar}>
          {TE.reposicao.fechar}
        </Botao>
      }
    >
      <div className="est-detalhe est-linha--gaveta" data-testid={`detalhe-da-entrada-${e.movimentoId}`}>
        <span className="est-linha__cabeca">
          <strong>{tipoDe(e)}</strong>
          {e.notaNumero && <span>{T.nota(e.notaNumero)}</span>}
          {e.notaData && <span>{T.deDia(dia(e.notaData))}</span>}
          {e.fornecedor && <SeloDeSituacao situacao="info">{e.fornecedor}</SeloDeSituacao>}
        </span>
        <span className="est-linha__texto">{T.por(e.autor, formatarDataHora(e.quando))}</span>
        {e.observacao && <span className="est-linha__texto">{e.observacao}</span>}
        <ul className="est-lote__saldos">
          {e.itens.map((i) => (
            <li key={i.itemId}>
              {i.nome}: <strong>{i.quantidade === null ? TE.painel.emContagem : qtd(i.quantidade, i.unidade)}</strong>
              {i.valorCentavos !== null && ` (${reais(i.valorCentavos)})`} {i.estimado && !i.corrigido && <SeloDeSituacao situacao="atencao">{T.estimado}</SeloDeSituacao>}
              {i.corrigido && <SeloDeSituacao situacao="ok">{T.corrigido}</SeloDeSituacao>}
            </li>
          ))}
          {e.maisItens > 0 && <li>{T.maisItens(e.maisItens)}</li>}
        </ul>
        {e.fotos.length > 0 && (
          <span className="est-item__selos">
            <span>{T.fotos(e.fotos.length)}:</span>
            {e.fotos.map((id, k) => (
              <a key={id} href={`/api/estoque/entradas/foto/${id}`} target="_blank" rel="noopener">
                {T.verFoto(k + 1)}
              </a>
            ))}
          </span>
        )}
        <div className="hor-secao__botoes">
          <Botao variante="secundario" aria-expanded={anexando} onClick={() => setAnexando(!anexando)}>
            {T.anexar}
          </Botao>
          {contexto.podeVerCusto && (
            <Botao variante="secundario" aria-expanded={corrigindo} onClick={() => setCorrigindo(!corrigindo)}>
              {T.corrigir}
            </Botao>
          )}
        </div>
        {anexando && <AnexarFoto movimentoId={e.movimentoId} aoAnexar={aoMudar} />}
        {corrigindo && <CorrigirCusto entrada={e} aoGravar={aoMudar} />}
      </div>
    </JanelaModal>
  );
}

function CorrigirCusto({ entrada: e, aoGravar }: { entrada: EntradaDaLista; aoGravar: () => void }) {
  const [valores, setValores] = useState<Record<number, string>>(() =>
    Object.fromEntries(e.itens.map((i) => [i.itemId, i.valorCentavos !== null ? reais(i.valorCentavos).replace("R$ ", "") : ""])),
  );
  const [chave, setChave] = useState(novaChave);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [feito, setFeito] = useState("");

  async function gravar() {
    if (ocupado) return;
    setErro("");
    setFeito("");
    const itens: Record<string, unknown>[] = [];
    for (const i of e.itens) {
      const t = valores[i.itemId]?.trim() ?? "";
      if (!t) continue;
      const c = centavosDoTexto(t);
      if (c === null) return setErro(`${i.nome}: valor em reais, como 142,30.`);
      itens.push({ ...(i.ingredienteId !== null ? { ingredienteId: i.ingredienteId } : { preparoId: i.preparoId }), valorCentavos: c });
    }
    setOcupado(true);
    const r = await chamar<{ aplicadoCentavos: string; repetido: boolean }>("/api/estoque/entradas/custo", "POST", { chave, movimentoId: e.movimentoId, itens });
    setOcupado(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setChave(novaChave());
    setFeito(r.dados.repetido ? TE.form.repetido : T.custoGravado(reais(r.dados.aplicadoCentavos)));
    aoGravar();
  }

  return (
    <form
      className="est-form"
      data-testid={`corrigir-custo-${e.movimentoId}`}
      onSubmit={(ev) => {
        ev.preventDefault();
        void gravar();
      }}
    >
      {e.itens.map((i) => (
        <Campo
          key={i.itemId}
          rotulo={T.valorCerto(i.nome)}
          explicacao={T.valorCertoAjuda}
          exemplo={T.valorCertoExemplo}
          inputMode="decimal"
          maxLength={20}
          value={valores[i.itemId] ?? ""}
          onChange={(ev) => setValores((v) => ({ ...v, [i.itemId]: ev.target.value }))}
        />
      ))}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {feito && <Aviso tipo="sucesso">{feito}</Aviso>}
      <div className="hor-secao__botoes">
        <Botao type="submit" disabled={ocupado} aria-busy={ocupado}>
          {ocupado ? TE.form.gravando : T.gravarCusto}
        </Botao>
      </div>
    </form>
  );
}
