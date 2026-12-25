"use client";

/**
 * Clube: membros, a aba dos sócios (decisão 0072, parte 7; H25 mudada pelo responsável em 22/12/2026; H30), na LISTA PADRÃO
 * (decisão 0042). Só consulta: nenhum botão de contato, campanha ou mudança.
 * - Visões: No Clube, Saíram, Todos e "Comandas do Clube" (ajuste 5c, H153: cada comanda identificada de um dia, com a hora,
 *   quem digitou, o desconto, o valor pago e os pontos; filtros pelo dia e por quem digitou). Colunas: nome, e-mail, telefone, situação, desde quando, compras, carrinhos sem compra
 *   e pontos. Busca pelo nome, e-mail ou telefone.
 * - Gaveta (a ficha): Dados (com os períodos no Clube), Compras, Comandas (na loja), Pontos e Carrinhos sem compra. Cada abertura da ficha (e da
 *   lista) é registrada na auditoria pelo servidor.
 * - O CPF e as alergias nunca aparecem (o servidor nem lê). A página confere a permissão no servidor e cada rota confere de
 *   novo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  COMANDAS_COM_PONTOS_POR_DIA,
  NOME_DA_SITUACAO_DO_MEMBRO,
  NOME_DO_MOTIVO_DA_SAIDA,
  PRAZO_DOS_CARRINHOS_MESES,
  telefoneParaLer,
  TEXTO_DO_QUE_NAO_APARECE,
  type FichaDoMembro,
  type ItemNaFicha,
  type MembroNaLista,
} from "@erp/dominio/clube-membros";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import { ComandasDoClube, quemNaComanda, SeloDosPontos, textoDoDescontoDaComanda, textoDoValorPago } from "./ComandasDoClube";
import {
  AbasDaGaveta,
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
  PainelDaAba,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";

const ID_DA_LISTA = "lista-de-membros-do-clube";
const POR_PAGINA = 50;
const VISOES = ["no_clube", "saiu", "todos", "comandas"] as const;
type Visao = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<Visao, string> = { no_clube: "No Clube", saiu: "Saíram", todos: "Todos", comandas: "Comandas do Clube" };
const PADRAO: PreferenciasDaLista<Visao> = { visao: "no_clube", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (m: MembroNaLista, v: Visao) => v === "todos" || m.situacao === v;
const dia = (iso: string) => formatarDataHora(iso).slice(0, 10);
const pontos = (n: number) => `${n.toLocaleString("pt-BR")} ${Math.abs(n) === 1 ? "ponto" : "pontos"}`;

function Selo({ m }: { m: Pick<MembroNaLista, "situacao" | "motivoDaSaida"> }) {
  return (
    <SeloDeSituacao situacao={m.situacao === "no_clube" ? "ok" : "inativo"}>
      {m.situacao === "saiu" && m.motivoDaSaida === "gerente" ? "Saiu (tirada pelo gerente)" : NOME_DA_SITUACAO_DO_MEMBRO[m.situacao]}
    </SeloDeSituacao>
  );
}

export function MembrosDoClube({ usuarioId, abrirComandas = false }: { usuarioId: number; abrirComandas?: boolean }) {
  const [lista, setLista] = useState<MembroNaLista[] | null>(null);
  const [cortada, setCortada] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(1);
  const [aberta, setAberta] = useState<number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`clube-membros.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  // Veio do alerta ("Ver comandas"): começa em "Comandas do Clube" sem mudar a visão guardada da pessoa.
  const [comandasPeloAlerta, setComandasPeloAlerta] = useState(abrirComandas);

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<{ membros: MembroNaLista[]; cortada: boolean }>("/api/clube/membros");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setLista(r.dados.membros);
      setCortada(r.dados.cortada);
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const todos = lista ?? [];
  const filtrados = todos.filter((m) => achaNaBusca(busca, m.nome, m.email, m.telefone, telefoneParaLer(m.telefone)));
  const visao: Visao = comandasPeloAlerta ? "comandas" : prefs.visao;
  const naAba = filtrados.filter((m) => naVisao(m, visao));

  const todasAsColunas: ColunaDaLista<MembroNaLista>[] = [
    {
      id: "nome",
      titulo: "Nome",
      fixa: true,
      celula: (m) => <NomeQueAbre nome={m.nome} rotulo={`Abrir a ficha de ${m.nome}`} aoAbrir={() => setAberta(m.contaId)} />,
      ordenar: (m) => m.nome,
    },
    { id: "email", titulo: "E-mail", celula: (m) => m.email, ordenar: (m) => m.email },
    { id: "telefone", titulo: "Telefone", celula: (m) => telefoneParaLer(m.telefone), ordenar: (m) => m.telefone },
    { id: "situacao", titulo: "Situação", celula: (m) => <Selo m={m} />, ordenar: (m) => m.situacao },
    { id: "desde", titulo: "No Clube desde", celula: (m) => dia(m.entrouEm), ordenar: (m) => m.entrouEm },
    { id: "compras", titulo: "Compras", celula: (m) => m.compras, ordenar: (m) => m.compras },
    { id: "carrinhos", titulo: "Carrinhos sem compra", celula: (m) => m.carrinhosSemCompra, ordenar: (m) => m.carrinhosSemCompra },
    { id: "pontos", titulo: "Pontos", celula: (m) => m.saldoDePontos.toLocaleString("pt-BR"), ordenar: (m) => m.saldoDePontos },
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
  const propsDaLinha = (m: MembroNaLista) => ({ "data-testid": `membro-${m.contaId}` });
  const vazio = !lista
    ? null
    : todos.length === 0
      ? "Ninguém entrou no Clube ainda. Quando alguém entrar pela loja online, aparece aqui."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : "Ninguém nesta visão."
        : null;
  const membroAberto = aberta === null ? null : (todos.find((m) => m.contaId === aberta) ?? null);

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista titulo="Clube: membros" intro="Quem está no Clube E-MOTION e quem saiu, com as compras, os pontos e os carrinhos que não viraram compra. Só para consulta." />
      <p className="lp-suave" data-testid="o-que-nao-aparece">
        {TEXTO_DO_QUE_NAO_APARECE}
      </p>
      {cortada && <Aviso tipo="atencao">A lista mostra só os membros mais recentes. Use a busca para achar os outros.</Aviso>}
      {visao !== "comandas" && (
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
          <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar membro" exemplo="Buscar pelo nome, e-mail ou telefone, ex.: Ana" />
        </BarraDaLista>
      )}
      <AbasDeVisoes
        rotulo="Visões dos membros"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => {
          setComandasPeloAlerta(false);
          setPrefs({ ...prefs, visao: v as Visao });
        }}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], ...(v === "comandas" ? {} : { contagem: filtrados.filter((m) => naVisao(m, v)).length }) }))}
      />
      {visao === "comandas" ? (
        <ComandasDoClube
          aoAbrirMembro={(contaId) => {
            if (!todos.some((m) => m.contaId === contaId)) return false;
            setAberta(contaId);
            return true;
          }}
        />
      ) : (
        <EstadoDaLista
          id={ID_DA_LISTA}
          carregando={!lista && !erro}
          erro={erro}
          textoCarregando="Carregando os membros…"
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
              rotulo="Membros do Clube"
              id={ID_DA_LISTA}
              linhas={linhas}
              chave={(m) => String(m.contaId)}
              propsDaLinha={propsDaLinha}
              cartao={(m) => (
                <CartaoQueAbre titulo={m.nome} rotulo={`Abrir a ficha de ${m.nome}`} aoAbrir={() => setAberta(m.contaId)} lado={<Selo m={m} />}>
                  <span className="lp-suave">
                    {m.email}. {m.compras} {m.compras === 1 ? "compra" : "compras"}, {pontos(m.saldoDePontos)}.
                  </span>
                </CartaoQueAbre>
              )}
            />
          ) : (
            <div className="lp-lista">
              <TabelaPadrao
                rotulo="Membros do Clube"
                id={ID_DA_LISTA}
                colunas={colunas}
                linhas={daPagina}
                chave={(m) => String(m.contaId)}
                ordem={prefs.ordem}
                aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                aoAbrir={(m) => setAberta(m.contaId)}
                linhaAberta={aberta === null ? null : String(aberta)}
                propsDaLinha={propsDaLinha}
              />
              <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["membro", "membros"]} aoMudar={setPagina} />
            </div>
          )}
        </EstadoDaLista>
      )}
      {membroAberto && <GavetaDoMembro membro={membroAberto} aoFechar={() => setAberta(null)} />}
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

const ABAS = [
  { id: "dados", nome: "Dados" },
  { id: "compras", nome: "Compras" },
  { id: "comandas", nome: "Comandas" },
  { id: "pontos", nome: "Pontos" },
  { id: "carrinhos", nome: "Carrinhos sem compra" },
];
const PREFIXO = "ficha-do-membro";
const itensEmTexto = (itens: ItemNaFicha[]) => itens.map((i) => `${i.quantidade}x ${i.nome}`).join(", ");

function GavetaDoMembro({ membro: m, aoFechar }: { membro: MembroNaLista; aoFechar: () => void }) {
  const [ficha, setFicha] = useState<FichaDoMembro | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState("dados");

  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErro("");
      const r = await chamar<FichaDoMembro>("/api/clube/membros/ficha", "POST", { contaId: m.contaId });
      if (!vivo()) return;
      if (r.ok && r.dados) setFicha(r.dados);
      else setErro(r.mensagem);
    },
    [m.contaId],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  return (
    <JanelaModal
      titulo={`Ficha de ${m.nome}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="ficha-do-membro"
      topo={<AbasDaGaveta abas={ABAS} atual={aba} aoEscolher={setAba} prefixo={PREFIXO} />}
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Ficha do membro</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{m.nome}</span>
            <span className="cad-gaveta__sub">
              <Selo m={m} />
            </span>
          </span>
        </>
      }
      rodape={<Fechar />}
    >
      {erro ? (
        <Aviso tipo="perigo">
          <span data-testid="erro-da-ficha">{erro}</span>{" "}
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </Aviso>
      ) : !ficha ? (
        <p className="lp-suave" role="status">
          Carregando a ficha…
        </p>
      ) : (
        <>
          <PainelDaAba id="dados" atual={aba} prefixo={PREFIXO}>
            <section className="cad-gaveta__bloco" aria-label="Contato" data-testid="ficha-dados">
              <h3>Contato</h3>
              <dl className="clube-ficha__dados">
                <dt>E-mail</dt>
                <dd>{ficha.email}</dd>
                <dt>Telefone</dt>
                <dd>{telefoneParaLer(ficha.telefone)}</dd>
                <dt>Endereço de entrega</dt>
                <dd>{ficha.endereco ?? "Nenhum guardado na conta."}</dd>
                <dt>Número da conta</dt>
                <dd data-testid="ficha-conta">{ficha.contaId}</dd>
              </dl>
            </section>
            <section className="cad-gaveta__bloco" aria-label="No Clube" data-testid="ficha-periodos">
              <h3>No Clube</h3>
              <ul>
                {ficha.periodos.map((p) => (
                  <li key={p.entrou}>
                    Entrou em {formatarDataHora(p.entrou)}
                    {p.saiu ? `; saiu em ${formatarDataHora(p.saiu)}${p.motivo ? ` (${NOME_DO_MOTIVO_DA_SAIDA[p.motivo]})` : ""}.` : "; está no Clube."}
                  </li>
                ))}
              </ul>
            </section>
            <p className="lp-suave">{TEXTO_DO_QUE_NAO_APARECE}</p>
          </PainelDaAba>
          <PainelDaAba id="compras" atual={aba} prefixo={PREFIXO}>
            <section className="cad-gaveta__bloco" aria-label="Compras" data-testid="ficha-compras">
              <h3>Compras pela loja online</h3>
              <p className="lp-suave">Os pedidos com o pagamento confirmado feitos enquanto a pessoa estava no Clube.</p>
              {ficha.compras.length === 0 ? (
                <p className="hor-vazio">Nenhuma compra enquanto no Clube.</p>
              ) : (
                <ul className="clube-ficha__lista">
                  {ficha.compras.map((c) => (
                    <li key={c.pedidoId} data-testid={`compra-${c.pedidoId}`}>
                      <strong>
                        Pedido {c.pedidoId}, {formatarDataHora(c.em)}: {reais(c.totalCentavos)}
                      </strong>{" "}
                      ({c.receber === "entrega" ? "entrega" : "retirada"}; {c.situacao})
                      <br />
                      <span className="lp-suave">
                        {itensEmTexto(c.itens)}
                        {c.desconto ? `. Desconto ${c.desconto}: ${reais(c.descontoCentavos)}` : ""}
                        {c.pontosGanhos ? `. Ganhou ${pontos(c.pontosGanhos)}` : ""}
                        {c.pontosUsados ? `. Trocou ${pontos(c.pontosUsados)}` : ""}.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {ficha.comprasCortadas && <p className="lp-suave">Mostrando só as compras mais recentes.</p>}
            </section>
          </PainelDaAba>
          <PainelDaAba id="comandas" atual={aba} prefixo={PREFIXO}>
            <section className="cad-gaveta__bloco" aria-label="Na loja" data-testid="ficha-comandas">
              <h3>Na loja (mesa e balcão)</h3>
              <p className="lp-suave">
                Quem da equipe identificou esta conta nas comandas. Com o atendente, o código vale só para o alerta de alergia e a cortesia (sem pontos); pelo app, na
                mesa, até {COMANDAS_COM_PONTOS_POR_DIA} comandas por dia ganham pontos.
              </p>
              {ficha.comandas.length === 0 ? (
                <p className="hor-vazio">Nenhuma comanda com esta conta.</p>
              ) : (
                <ul className="clube-ficha__lista">
                  {ficha.comandas.map((c) => (
                    <li key={c.porQuem + c.ultima}>
                      <strong>{c.porQuem}</strong>: {c.total} {c.total === 1 ? "comanda" : "comandas"}
                      {c.hoje > 0 ? ` (${c.hoje} hoje)` : ""}; a última em {formatarDataHora(c.ultima)}.
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="cad-gaveta__bloco" aria-label="Cada comanda" data-testid="ficha-registro-de-comandas">
              <h3>Cada comanda</h3>
              {ficha.registroDeComandas.length === 0 ? (
                <p className="hor-vazio">Nenhuma comanda com esta conta.</p>
              ) : (
                <ul className="clube-ficha__lista">
                  {ficha.registroDeComandas.map((c) => (
                    <li key={c.chave} data-testid={`registro-${c.chave}`}>
                      <strong>
                        {formatarDataHora(c.identificadaEm)}: {c.onde} (pedido {c.pedidoId})
                      </strong>{" "}
                      <SeloDosPontos c={c} />
                      <br />
                      <span className="lp-suave">
                        {c.origem === "mesa" ? quemNaComanda(c) : `Digitou ${c.porQuem}`}
                        {c.tiradaEm ? `; tirado por ${c.tiradaPor} em ${formatarDataHora(c.tiradaEm)}` : ""}. Desconto: {textoDoDescontoDaComanda(c)}. Valor pago:{" "}
                        {textoDoValorPago(c)}.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {ficha.registroCortado && <p className="lp-suave">Mostrando só as comandas mais recentes.</p>}
            </section>
          </PainelDaAba>
          <PainelDaAba id="pontos" atual={aba} prefixo={PREFIXO}>
            <section className="cad-gaveta__bloco" aria-label="Pontos" data-testid="ficha-pontos">
              <h3>Saldo: {pontos(ficha.saldoDePontos)}</h3>
              {ficha.movimentos.length === 0 ? (
                <p className="hor-vazio">Nenhum movimento de pontos.</p>
              ) : (
                <ul className="clube-ficha__lista">
                  {ficha.movimentos.map((x, i) => (
                    <li key={`${x.em}-${i}`}>
                      {formatarDataHora(x.em)}: {x.texto}
                      {x.pedidoId ? ` (pedido ${x.pedidoId})` : ""}, {x.pontos > 0 ? "+" : ""}
                      {pontos(x.pontos)}
                    </li>
                  ))}
                </ul>
              )}
              {ficha.movimentosCortados && <p className="lp-suave">Mostrando só os movimentos mais recentes.</p>}
            </section>
          </PainelDaAba>
          <PainelDaAba id="carrinhos" atual={aba} prefixo={PREFIXO}>
            <section className="cad-gaveta__bloco" aria-label="Carrinhos sem compra" data-testid="ficha-carrinhos">
              <h3>Carrinhos que não viraram compra</h3>
              <p className="lp-suave">
                Montados no aplicativo, logado, enquanto a pessoa estava no Clube. Ficam {PRAZO_DOS_CARRINHOS_MESES} meses depois da última mudança e são apagados de vez.
              </p>
              {ficha.carrinhos.length === 0 ? (
                <p className="hor-vazio">Nenhum carrinho sem compra.</p>
              ) : (
                <ul className="clube-ficha__lista">
                  {ficha.carrinhos.map((k) => (
                    <li key={k.id} data-testid={`carrinho-${k.id}`}>
                      <strong>{itensEmTexto(k.itens)}</strong>
                      <br />
                      <span className="lp-suave">
                        Montado em {formatarDataHora(k.comecouEm)}; última mudança em {formatarDataHora(k.mudouEm)}
                        {k.chegouAoPagar ? "; chegou ao Pagar, sem pagamento confirmado" : ""}. Apagado em {dia(k.apagaEm)}.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </PainelDaAba>
        </>
      )}
    </JanelaModal>
  );
}
