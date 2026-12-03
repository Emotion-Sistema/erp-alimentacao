"use client";

/**
 * Meus pedidos (E13, decisão 0034): os pedidos abertos da loja que a pessoa abriu ou em que lançou
 * (quem vê todos, como o supervisor, vê todos). Chips por tipo, busca e uma linha por pedido com o
 * que já foi para a cozinha e o que espera na comanda; tocar abre a comanda. Atualiza a cada 15 s.
 * Embaixo, para dono e administrador, a taxa de serviço da mesa (a casa hoje não cobra).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Aviso, Botao, Icone, Selo } from "@erp/interface";
import { tempoDesde, tituloDoPedido, type PedidoAbertoDaLista } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";

type Filtro = "todos" | "mesa" | "balcao" | "retirada";
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "todos", texto: "Todos" },
  { valor: "mesa", texto: "Mesas" },
  { valor: "balcao", texto: "Balcão" },
  { valor: "retirada", texto: "Retirada" },
];
const ATUALIZAR_MS = 15_000;
const itensTexto = (n: number) => (n === 1 ? "1 item" : `${n} itens`);
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

export function MeusPedidos({ veTodos }: { veTodos: boolean }) {
  const [lista, setLista] = useState<PedidoAbertoDaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [busca, setBusca] = useState("");

  useEffect(() => {
    let vivo = true;
    const carregar = () =>
      void chamar<PedidoAbertoDaLista[]>("/api/pedidos").then((r) => {
        if (!vivo) return;
        if (r.ok && r.dados) {
          setLista(r.dados);
          setErro("");
        } else setErro(r.mensagem);
      });
    carregar();
    const relogio = setInterval(carregar, ATUALIZAR_MS);
    return () => {
      vivo = false;
      clearInterval(relogio);
    };
  }, []);

  const todos = lista ?? [];
  const termo = semAcento(busca.trim());
  const vistos = todos.filter((p) => (filtro === "todos" || p.tipo === filtro) && (!termo || semAcento(`${tituloDoPedido(p)} ${p.id} ${p.abertoPor}`).includes(termo)));

  return (
    <>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {!lista && !erro && <p className="np-carregando">Carregando os pedidos…</p>}
      {lista && (
        <>
          <div className="balcao-barra">
            <div className="balcao-chips" role="group" aria-label="Mostrar os pedidos">
              {FILTROS.map((f) => (
                <button key={f.valor} type="button" className="balcao-chip" aria-pressed={filtro === f.valor} onClick={() => setFiltro(f.valor)}>
                  {f.texto} <em>{f.valor === "todos" ? todos.length : todos.filter((p) => p.tipo === f.valor).length}</em>
                </button>
              ))}
            </div>
            <div className="balcao-acoes">
              <label className="balcao-busca">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />
                </svg>
                <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar, ex.: Mesa 5" aria-label="Buscar pedido" />
              </label>
              <Link className="erp-botao erp-botao--primario" href="/atendimento/novo-pedido">
                <Icone nome="mais" />
                Pedido no balcão
              </Link>
            </div>
          </div>
          {vistos.length === 0 ? (
            <p className="hor-vazio">
              {todos.length === 0
                ? veTodos
                  ? "Nenhum pedido aberto na loja agora."
                  : "Você não tem pedido aberto. Abra uma mesa em Mesas ou faça um pedido no balcão."
                : "Nenhum pedido com essa busca."}
            </p>
          ) : (
            <div className="balcao-lista">
              <div className="balcao-lista__cab" aria-hidden="true">
                <span>Pedido</span>
                <span>Na cozinha</span>
              </div>
              <ul className="hor-cats">
                {vistos.map((p) => (
                  <li key={p.id} className="hor-cats__item">
                    <article className="hor-cat" data-testid={`pedido-${p.id}`}>
                      <header className="hor-cat__cabeca">
                        <h3 className="hor-cat__nome">{tituloDoPedido(p)}</h3>
                        {p.esperando > 0 && <Selo variante="alerta">{itensTexto(p.esperando)} sem enviar</Selo>}
                      </header>
                      <p className="hor-cat__descricao">
                        Comanda {p.id}. Aberta há {tempoDesde(p.abertoEm)}
                        {veTodos ? ` por ${p.abertoPor}` : ""}. {itensTexto(p.enviados)} na cozinha ({textoDosCentavos(p.enviadoCentavos)}).
                      </p>
                      <div className="hor-cat__acoes">
                        <Link className="erp-botao erp-botao--secundario" href={`/atendimento/novo-pedido?pedido=${p.id}`} aria-label={`Abrir a comanda ${p.id}, ${tituloDoPedido(p)}`}>
                          Abrir
                        </Link>
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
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
