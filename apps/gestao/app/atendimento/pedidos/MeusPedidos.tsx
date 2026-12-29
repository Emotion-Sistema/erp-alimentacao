"use client";

/**
 * Meus pedidos (E13, decisão 0034) na LISTA PADRÃO (decisão 0042, parte 12b): os pedidos abertos da loja que a pessoa
 * abriu ou em que lançou (quem vê todos, como o supervisor, vê todos). Visões por tipo com a contagem (Todos, Mesas,
 * Balcão, Retirada), busca sem acento, ordem por coluna e uma linha por pedido com o que já foi para a cozinha e o que
 * espera na comanda (situação com a palavra); o nome abre a comanda. No celular, cartões. Atualiza a cada 15 s; se a
 * releitura falhar, a lista fica na tela com o aviso e "Tentar de novo". A visão e a ordem ficam guardadas neste
 * aparelho, por pessoa. Embaixo, para dono e administrador, a taxa de serviço da mesa (a casa hoje não cobra).
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { tempoDesde, tituloDoPedido, type PedidoAbertoDaLista } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";

const ID_DA_LISTA = "lista-meus-pedidos";
const VISOES = ["todos", "mesa", "balcao", "retirada"] as const;
type VisaoDosPedidos = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDosPedidos, string> = { todos: "Todos", mesa: "Mesas", balcao: "Balcão", retirada: "Retirada" };
const PADRAO: PreferenciasDaLista<VisaoDosPedidos> = { visao: "todos", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const ATUALIZAR_MS = 15_000;
const itensTexto = (n: number) => (n === 1 ? "1 item" : `${n} itens`);
const naVisao = (p: PedidoAbertoDaLista, v: VisaoDosPedidos) => v === "todos" || p.tipo === v;

/** Em que pé está a comanda, sempre com a palavra: o que espera para ir à cozinha vem primeiro. */
function Situacao({ p }: { p: PedidoAbertoDaLista }) {
  if (p.esperando > 0) return <SeloDeSituacao situacao="atencao">{itensTexto(p.esperando)} sem enviar</SeloDeSituacao>;
  if (p.enviados > 0) return <SeloDeSituacao situacao="ok">Tudo na cozinha</SeloDeSituacao>;
  return <SeloDeSituacao situacao="inativo">Sem itens</SeloDeSituacao>;
}

export function MeusPedidos({ veTodos, usuarioId }: { veTodos: boolean; usuarioId: number }) {
  const [lista, setLista] = useState<PedidoAbertoDaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista(`meus-pedidos.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const vivo = useRef(true);

  const carregar = useCallback(async () => {
    const r = await chamar<PedidoAbertoDaLista[]>("/api/pedidos");
    if (!vivo.current) return;
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    vivo.current = true;
    void carregar();
    const relogio = setInterval(() => void carregar(), ATUALIZAR_MS);
    return () => {
      vivo.current = false;
      clearInterval(relogio);
    };
  }, [carregar]);

  const todos = lista ?? [];
  const achados = todos.filter((p) => achaNaBusca(busca, tituloDoPedido(p), String(p.id), p.abertoPor, p.senha ?? ""));
  const visao = prefs.visao;
  const naAba = achados.filter((p) => naVisao(p, visao));

  const titulo = (p: PedidoAbertoDaLista) => tituloDoPedido(p);
  const rotulo = (p: PedidoAbertoDaLista) => `Abrir a comanda ${p.id}, ${tituloDoPedido(p)}`;
  const href = (p: PedidoAbertoDaLista) => `/atendimento/novo-pedido?pedido=${p.id}`;
  const naCozinha = (p: PedidoAbertoDaLista) => (
    <span className="lp-numero">
      {itensTexto(p.enviados)} <span className="lp-suave">({textoDosCentavos(p.enviadoCentavos)})</span>
    </span>
  );

  const todasAsColunas: ColunaDaLista<PedidoAbertoDaLista>[] = [
    {
      id: "pedido",
      titulo: "Pedido",
      fixa: true,
      celula: (p) => (
        <span className="lp-nome">
          <span className="lp-nome__texto">
            <Link className="lp-nome__botao mp-abrir" href={href(p)} aria-label={rotulo(p)}>
              {titulo(p)}
            </Link>
            <span className="lp-nome__detalhe">Comanda {p.id}</span>
          </span>
        </span>
      ),
      ordenar: (p) => titulo(p),
    },
    // A senha do dia (plano da senha, PR 2), como no Histórico: vem na mesma leitura da lista; a mesa não tem.
    { id: "senha", titulo: "Senha", celula: (p) => (p.senha ? <span className="lp-numero">{p.senha}</span> : "—"), ordenar: (p) => p.senha ?? "" },
    { id: "situacao", titulo: "Situação", celula: (p) => <Situacao p={p} />, ordenar: (p) => (p.esperando > 0 ? 0 : p.enviados > 0 ? 1 : 2) },
    { id: "aberta", titulo: "Aberta há", celula: (p) => <span className="lp-numero">{tempoDesde(p.abertoEm)}</span>, ordenar: (p) => p.abertoEm },
    ...(veTodos ? [{ id: "quem", titulo: "Quem abriu", celula: (p: PedidoAbertoDaLista) => p.abertoPor, ordenar: (p: PedidoAbertoDaLista) => p.abertoPor }] : []),
    { id: "cozinha", titulo: "Na cozinha", alinhar: "fim", celula: naCozinha, ordenar: (p) => p.enviadoCentavos },
    {
      id: "abrir",
      titulo: "Abrir",
      tituloOculto: true,
      alinhar: "fim",
      celula: (p) => (
        <Link className="erp-botao erp-botao--secundario" href={href(p)} tabIndex={-1} aria-hidden="true">
          Abrir
        </Link>
      ),
    },
  ];
  // Padrão: a ordem do servidor (os mais antigos primeiro).
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (p: PedidoAbertoDaLista) => ({ "data-testid": `pedido-${p.id}` });

  const vazio = !lista
    ? null
    : todos.length === 0
      ? veTodos
        ? "Nenhum pedido aberto na loja agora."
        : "Você não tem pedido aberto. Abra uma mesa em Mesas ou faça um pedido no balcão."
      : linhas.length === 0
        ? busca.trim()
          ? `Nenhum pedido com "${busca.trim()}".`
          : "Nenhum pedido aberto deste tipo agora."
        : null;

  return (
    <>
      <TopoDaLista
        titulo="Meus pedidos"
        intro="Os pedidos abertos. Toque no pedido para ver a comanda, lançar mais ou enviar."
        acoes={
          <Link className="erp-botao erp-botao--primario" href="/atendimento/novo-pedido">
            <Icone nome="mais" />
            Pedido no balcão
          </Link>
        }
      />
      <BarraDaLista>
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar pedido" exemplo="Buscar, ex.: Mesa 5 ou a senha" />
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Tipos de pedido"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDosPedidos })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: achados.filter((p) => naVisao(p, v)).length }))}
      />
      {lista && erro && (
        <div className="lp-estado" data-testid="releitura-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={lista ? "" : erro}
        textoCarregando="Carregando os pedidos…"
        aoTentarDeNovo={() => {
          setErro("");
          void carregar();
        }}
        vazio={vazio}
        acao={
          busca.trim() ? (
            <Botao variante="secundario" onClick={() => setBusca("")}>
              Limpar a busca
            </Botao>
          ) : (
            todos.length === 0 && (
              <Link className="erp-botao erp-botao--secundario" href="/atendimento">
                Ver as mesas
              </Link>
            )
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Pedidos abertos"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(p) => p.id}
            propsDaLinha={propsDaLinha}
            cartao={(p) => (
              <CartaoQueAbre
                titulo={titulo(p)}
                rotulo={rotulo(p)}
                lado={<Situacao p={p} />}
                depois={
                  <Link className="erp-botao erp-botao--secundario mp-abrir-cartao" href={href(p)} aria-label={rotulo(p)}>
                    Abrir
                  </Link>
                }
              >
                <span className="lp-suave">
                  Comanda {p.id}
                  {p.senha ? `, senha ${p.senha}` : ""}. Aberta há {tempoDesde(p.abertoEm)}
                  {veTodos ? ` por ${p.abertoPor}` : ""}.
                </span>
                <span>Na cozinha: {naCozinha(p)}</span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Pedidos abertos"
              id={ID_DA_LISTA}
              colunas={todasAsColunas}
              linhas={linhas}
              chave={(p) => p.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
    </>
  );
}

/** Taxa de serviço da mesa (dono e administrador). Vale para as mesas abertas depois de gravar. */
export function TaxaDeServico() {
  const [porcento, setPorcento] = useState<string | null>(null);
  const [gravado, setGravado] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ tipo: "perigo" | "sucesso"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    void chamar<{ porcento: number }>("/api/pedidos/servico").then((r) => {
      if (r.ok && r.dados) {
        setGravado(r.dados.porcento);
        setPorcento(String(r.dados.porcento));
      } else setMsg({ tipo: "perigo", texto: r.mensagem });
    });
  }, []);

  if (porcento === null) return msg ? <Aviso tipo="perigo">{msg.texto}</Aviso> : null;
  return (
    <section className="hor-secao np-servico" aria-labelledby="titulo-servico">
      <h2 id="titulo-servico">Taxa de serviço da mesa</h2>
      <form
        className="np-servico__form"
        onSubmit={(e) => {
          e.preventDefault();
          setOcupado(true);
          setMsg(null);
          void chamar<{ porcento: number }>("/api/pedidos/servico", "POST", { porcento: Number(porcento) }).then((r) => {
            setOcupado(false);
            if (r.ok && r.dados) {
              setGravado(r.dados.porcento);
              setMsg({ tipo: "sucesso", texto: r.dados.porcento ? `Taxa de ${r.dados.porcento}% gravada. Vale para as mesas abertas daqui em diante.` : "Taxa desligada. As mesas abertas daqui em diante não cobram serviço." });
            } else setMsg({ tipo: "perigo", texto: r.mensagem });
          });
        }}
      >
        <Campo
          rotulo="Porcentagem (0 = não cobra)"
          explicacao={`Hoje: ${gravado ? `${gravado}%` : "a casa não cobra"}. Só mesa; balcão e retirada nunca cobram. Pedido já aberto não muda.`}
          exemplo="10"
          inputMode="numeric"
          value={porcento}
          maxLength={2}
          onChange={(e) => setPorcento(e.target.value.replace(/\D/g, ""))}
        />
        <Botao type="submit" variante="secundario" disabled={ocupado || porcento === "" || Number(porcento) === gravado}>
          Gravar a taxa
        </Botao>
      </form>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
    </section>
  );
}
