"use client";

/**
 * Aba POTES DE SORVETE da 60 Sabores (E21 parte 2, RC-11, decisão 0045), na LISTA PADRÃO (decisão 0042).
 * - Sabores: por sabor, guardado, em uso e a situação (selo com palavra); "Trocar pote" em um toque (o pote antigo sai
 *   vazio) e "Com sobra" para registrar o que sobrou. A linha abre a gaveta do sabor (potes, perda, linhas, histórico).
 * - Pedido à franquia (só compras.gerenciar): a lista sugerida, sem gravar pedido. Consumo: por dia e por semana.
 * Toda conta vem do servidor (GET /api/estoque/sorvete); a tela só mostra e manda. Cada envio leva uma chave contra
 * toque duplo; a troca leva o pote que a tela via em uso (se outra pessoa trocou antes, o servidor recusa).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { ordemDoSabor, seloDaValidade, seloDoSabor, type PainelDosPotes, type SaborNoPainel } from "@erp/dominio/potes";
import { chamar } from "../../chamar";
import {
  AbasDeVisoes,
  BarraDaLista,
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
  achaNaBusca,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";
import { Abas } from "../../pecas/Abas";
import { novaChave, podeTentarDeNovo } from "../comum";
import { Consumo } from "./Consumo";
import { GavetaDeContar, GavetaDeReceber, GavetaDoSabor, GavetaNovoSabor } from "./Gavetas";
import { PedidoAFranquia } from "./PedidoAFranquia";
import { TP } from "./textos";

type Aba = "sabores" | "pedido" | "consumo";
type Visao = "ativos" | "atencao" | "exposicao" | "inativos";
const ID_DA_LISTA = "lista-dos-potes";

type Preferencias = { visao: Visao; ordem: Ordem };
const PADRAO: Preferencias = { visao: "ativos", ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const visao = (["ativos", "atencao", "exposicao", "inativos"] as const).find((a) => a === x.visao) ?? "ativos";
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { visao, ordem };
}

const precisaAtencao = (s: SaborNoPainel) => s.ativo && (s.situacao !== "saudavel" || s.semReposicao || s.vencidos > 0 || s.pertoDoVencimento > 0);
const daVisao = (s: SaborNoPainel, v: Visao) =>
  v === "inativos" ? !s.ativo : v === "atencao" ? precisaAtencao(s) : v === "exposicao" ? s.ativo && s.emUso !== null : s.ativo;

type Janela = { tipo: "sabor"; id: number; trocaComSobra?: boolean } | { tipo: "receber" } | { tipo: "contar" } | { tipo: "novo" } | null;

export function PotesDeSorvete({ usuarioId, podePedido, abaInicial }: { usuarioId: number; podePedido: boolean; abaInicial: Aba }) {
  const [aba, setAba] = useState<Aba>(abaInicial);
  const [dados, setDados] = useState<PainelDosPotes | null>(null);
  const [erro, setErro] = useState("");
  const [podeRepetir, setPodeRepetir] = useState(true);
  const [busca, setBusca] = useState("");
  const [janela, setJanela] = useState<Janela>(null);
  const [mensagem, setMensagem] = useState("");
  const [erroDaTroca, setErroDaTroca] = useState("");
  const [trocando, setTrocando] = useState<number | null>(null);
  const travado = useRef(false);
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`potes.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<PainelDosPotes>("/api/estoque/sorvete");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else {
      setErro(r.mensagem);
      setPodeRepetir(podeTentarDeNovo(r.status));
    }
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const sabores = useMemo(() => dados?.sabores ?? [], [dados]);
  const termo = busca.trim();
  const achados = sabores.filter((s) => !termo || achaNaBusca(termo, s.nome));
  const naVisao = achados.filter((s) => daVisao(s, prefs.visao)).sort((a, b) => ordemDoSabor(a) - ordemDoSabor(b) || a.nome.localeCompare(b.nome, "pt-BR"));
  const aberto = janela?.tipo === "sabor" ? (sabores.find((s) => s.id === janela.id) ?? null) : null;

  function depoisDeGravar(texto: string) {
    setMensagem(texto);
    setErroDaTroca("");
    void carregar();
  }

  /** Um toque: troca (ou abre) com o pote antigo vazio. A chave nasce por toque; a trava segura o toque duplo. */
  async function trocar(s: SaborNoPainel) {
    if (travado.current) return;
    travado.current = true;
    setTrocando(s.id);
    setMensagem("");
    setErroDaTroca("");
    const r = await chamar<{ aberto: { validade: string | null; lote: string | null } | null }>("/api/estoque/sorvete/trocar", "POST", {
      chave: novaChave(),
      saborId: s.id,
      poteEmUsoId: s.emUso?.id ?? null,
      sobraQuartos: 0,
    });
    travado.current = false;
    setTrocando(null);
    if (r.ok && r.dados) depoisDeGravar(TP.trocou(s.nome, r.dados.aberto?.validade ?? null, r.dados.aberto?.lote ?? null));
    else {
      setErroDaTroca(r.mensagem);
      void carregar();
    }
  }

  // ---------------------------------------------------------------- colunas
  const selos = (s: SaborNoPainel) => {
    const a = seloDoSabor(s);
    const v = seloDaValidade(s);
    return (
      <span className="pts-selos">
        <SeloDeSituacao situacao={a.situacao} data-testid="situacao-do-sabor">
          {a.texto}
        </SeloDeSituacao>
        {v && s.ativo && (
          <SeloDeSituacao situacao={v.situacao} data-testid="validade-do-sabor">
            {v.texto}
          </SeloDeSituacao>
        )}
      </span>
    );
  };
  const guardado = (s: SaborNoPainel) => (
    <span className="pts-numero">
      <strong data-testid="guardado">{TP.guardados(s.guardado)}</strong>
      {s.vencidos > 0 && <span className="pts-suave">{TP.vencidosAParte(s.vencidos)}</span>}
    </span>
  );
  const emUso = (s: SaborNoPainel) => (
    <span className={s.emUso ? "" : "pts-suave"} data-testid="em-uso">
      {s.emUso ? TP.poteAberto(s.emUso.validade) : TP.semPoteAberto}
    </span>
  );
  const botoesDaTroca = (s: SaborNoPainel) =>
    s.ativo && (
      <span className="pts-troca">
        <Botao
          variante="secundario"
          className="pts-troca__botao"
          aria-label={s.emUso ? TP.trocarDe(s.nome) : TP.abrirDe(s.nome)}
          disabled={trocando !== null}
          aria-busy={trocando === s.id}
          onClick={() => void trocar(s)}
          data-testid="trocar-pote"
        >
          <Icone nome="desfazer" />
          {s.emUso ? TP.trocar : TP.abrir}
        </Botao>
        {s.emUso && (
          <button type="button" className="pts-troca__sobra" aria-label={TP.comSobraDe(s.nome)} onClick={() => setJanela({ tipo: "sabor", id: s.id, trocaComSobra: true })}>
            {TP.comSobra}
          </button>
        )}
      </span>
    );

  const colunas: ColunaDaLista<SaborNoPainel>[] = [
    {
      id: "sabor",
      titulo: TP.colSabor,
      fixa: true,
      celula: (s) => <NomeQueAbre nome={s.nome} rotulo={TP.abrirSabor(s.nome)} aoAbrir={() => setJanela({ tipo: "sabor", id: s.id })} />,
      ordenar: (s) => s.nome,
    },
    { id: "guardado", titulo: TP.colGuardado, alinhar: "fim", celula: guardado, ordenar: (s) => s.guardado },
    { id: "emUso", titulo: TP.colEmUso, celula: emUso, ordenar: (s) => s.emUso?.validade ?? null },
    { id: "situacao", titulo: TP.colSituacao, celula: selos, ordenar: (s) => ordemDoSabor(s) },
    { id: "linhas", titulo: TP.colLinhas, celula: (s) => <span className="pts-suave">{TP.linhas(s.saudavel, s.emergencia)}</span> },
    { id: "acao", titulo: TP.colAcao, tituloOculto: true, alinhar: "fim", fixa: true, celula: botoesDaTroca },
  ];
  const ordenadas = ordenarLinhas(naVisao, colunas, prefs.ordem);
  const contagem = (v: Visao) => achados.filter((s) => daVisao(s, v)).length;
  const vazio = !dados ? null : sabores.length === 0 ? TP.vazio : ordenadas.length === 0 ? (termo ? TP.nadaNaBusca : TP.nadaNaVisao) : null;

  const botoesDoTopo = (
    <>
      <Botao variante="secundario" onClick={() => setJanela({ tipo: "novo" })} data-testid="novo-sabor">
        <Icone nome="mais" />
        {TP.novoSabor}
      </Botao>
      <Botao variante="secundario" onClick={() => setJanela({ tipo: "contar" })} disabled={!sabores.some((s) => s.ativo)} data-testid="contar-potes">
        <Icone nome="balanca" />
        {TP.contar}
      </Botao>
      <Botao variante={janela ? "secundario" : "primario"} onClick={() => setJanela({ tipo: "receber" })} disabled={!sabores.some((s) => s.ativo)} data-testid="receber-potes">
        <Icone nome="caminhao" />
        {TP.receber}
      </Botao>
    </>
  );

  const abas: { valor: Aba; texto: string }[] = [{ valor: "sabores", texto: TP.abaSabores }, ...(podePedido ? [{ valor: "pedido" as const, texto: TP.abaPedido }] : []), { valor: "consumo", texto: TP.abaConsumo }];

  return (
    <div className="hor-tela lp-tela est-tela pts-tela" data-testid="potes-de-sorvete">
      <TopoDaLista titulo={TP.titulo} intro={TP.intro} acoes={aba === "sabores" ? botoesDoTopo : undefined} />
      <Abas rotulo={TP.abas} abas={abas} atual={aba} aoTrocar={setAba}>
        {aba === "sabores" && (
          <div className="pts-sabores">
            {/* No celular os botões do topo somem: a barra própria fica à vista (decisão 0042, parte 12a), com o Receber como o
                único forte (sem o "+" flutuante, que seria um segundo laranja e cobriria o botão de troca do cartão). */}
            {celular && dados && <div className="pts-acoes">{botoesDoTopo}</div>}
            <div aria-live="polite" className="pts-vivo">
              {mensagem && (
                <Aviso tipo="sucesso" data-testid="mensagem-dos-potes">
                  {mensagem}
                </Aviso>
              )}
              {erroDaTroca && (
                <Aviso tipo="perigo" data-testid="erro-da-troca">
                  {erroDaTroca}
                </Aviso>
              )}
            </div>
            {dados && sabores.length > 0 && (
              <>
                <AbasDeVisoes
                  rotulo={TP.visoes}
                  controla={ID_DA_LISTA}
                  atual={prefs.visao}
                  aoEscolher={(v) => setPrefs({ ...prefs, visao: v as Visao })}
                  visoes={[
                    { id: "ativos", nome: TP.visaoTodos, contagem: contagem("ativos") },
                    { id: "atencao", nome: TP.visaoAtencao, contagem: contagem("atencao") },
                    { id: "exposicao", nome: TP.visaoExposicao, contagem: contagem("exposicao") },
                    { id: "inativos", nome: TP.visaoInativos, contagem: contagem("inativos") },
                  ]}
                />
                <BarraDaLista>
                  <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={TP.buscar} exemplo={TP.buscarExemplo} />
                </BarraDaLista>
              </>
            )}
            <EstadoDaLista
              id={ID_DA_LISTA}
              carregando={!dados}
              erro={erro}
              textoCarregando={TP.carregando}
              aoTentarDeNovo={podeRepetir ? () => void carregar() : undefined}
              vazio={vazio}
              acao={
                termo ? (
                  <Botao variante="secundario" onClick={() => setBusca("")}>
                    {TP.limpar}
                  </Botao>
                ) : sabores.length === 0 ? (
                  <Botao onClick={() => setJanela({ tipo: "novo" })}>
                    <Icone nome="mais" />
                    {TP.novoSabor}
                  </Botao>
                ) : null
              }
            >
              {celular ? (
                <CartoesDaLista
                  rotulo={TP.rotuloCartoes}
                  id={ID_DA_LISTA}
                  linhas={ordenadas}
                  chave={(s) => s.id}
                  propsDaLinha={(s) => ({ "data-testid": `sabor-${s.nome}` })}
                  cartao={(s) => (
                    <CartaoQueAbre titulo={s.nome} rotulo={TP.abrirSabor(s.nome)} aoAbrir={() => setJanela({ tipo: "sabor", id: s.id })} lado={selos(s)} depois={botoesDaTroca(s)}>
                      <span className="pts-cartao__linha">
                        {TP.colGuardado}: {guardado(s)}
                      </span>
                      <span className="pts-cartao__linha">
                        {TP.colEmUso}: {emUso(s)}
                      </span>
                    </CartaoQueAbre>
                  )}
                />
              ) : (
                <div className="lp-lista">
                  <TabelaPadrao
                    rotulo={TP.rotuloTabela}
                    id={ID_DA_LISTA}
                    colunas={colunas}
                    linhas={ordenadas}
                    chave={(s) => s.id}
                    ordem={prefs.ordem}
                    aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                    aoAbrir={(s) => setJanela({ tipo: "sabor", id: s.id })}
                    linhaAberta={aberto?.id ?? null}
                    propsDaLinha={(s) => ({ "data-testid": `sabor-${s.nome}` })}
                  />
                </div>
              )}
            </EstadoDaLista>
          </div>
        )}
        {aba === "pedido" && podePedido && <PedidoAFranquia />}
        {aba === "consumo" && <Consumo />}
      </Abas>
      {aberto && <GavetaDoSabor sabor={aberto} trocaComSobra={janela?.tipo === "sabor" && !!janela.trocaComSobra} aoFechar={() => setJanela(null)} aoGravar={depoisDeGravar} />}
      {janela?.tipo === "receber" && dados && <GavetaDeReceber sabores={sabores.filter((s) => s.ativo)} hoje={dados.hoje} aoFechar={() => setJanela(null)} aoGravar={depoisDeGravar} />}
      {janela?.tipo === "contar" && <GavetaDeContar sabores={sabores.filter((s) => s.ativo)} aoFechar={() => setJanela(null)} aoGravar={depoisDeGravar} />}
      {janela?.tipo === "novo" && <GavetaNovoSabor aoFechar={() => setJanela(null)} aoGravar={depoisDeGravar} />}
    </div>
  );
}
