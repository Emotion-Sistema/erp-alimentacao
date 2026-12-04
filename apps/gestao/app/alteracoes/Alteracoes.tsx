"use client";

/**
 * Alterações de pedidos (E13 parte 2; decisões 0011 e 0034): cada item tirado depois de enviado para a
 * cozinha, com quem tirou, quando, o motivo, se voltou ao estoque ou virou perda e o valor. Chips pelo
 * motivo (para separar "lançado errado" de "cliente trocou"), período e busca. Só leitura.
 */
import { useEffect, useState } from "react";
import { Aviso, Selo } from "@erp/interface";
import { NOME_DO_MOTIVO, type AlteracaoDePedido, type TipoDeMotivo } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";

type Filtro = "todos" | TipoDeMotivo;
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "todos", texto: "Todas" },
  { valor: "lancado_errado", texto: "Lançado errado" },
  { valor: "cliente_trocou", texto: "Cliente trocou" },
  { valor: "outro", texto: "Outro motivo" },
];
const PERIODOS = [7, 30, 90] as const;
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const doFiltro = (a: AlteracaoDePedido, f: Filtro) => f === "todos" || (a.motivoTipo ?? "outro") === f;

export function Alteracoes() {
  const [dias, setDias] = useState<(typeof PERIODOS)[number]>(7);
  const [lista, setLista] = useState<AlteracaoDePedido[] | null>(null);
  const [cortado, setCortado] = useState(false);
  const [erro, setErro] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [busca, setBusca] = useState("");

  useEffect(() => {
    let vivo = true;
    setLista(null);
    setErro("");
    void chamar<{ alteracoes: AlteracaoDePedido[]; cortado: boolean }>(`/api/pedidos/alteracoes?dias=${dias}`).then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) {
        setLista(r.dados.alteracoes);
        setCortado(r.dados.cortado);
      } else setErro(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [dias]);

  const todos = lista ?? [];
  const termo = semAcento(busca.trim());
  const vistos = todos.filter((a) => doFiltro(a, filtro) && (!termo || semAcento(`${a.produto} ${a.pedido} ${a.por} ${a.motivo}`).includes(termo)));
  const soma = (l: AlteracaoDePedido[]) => l.reduce((s, a) => s + a.valorCentavos, 0);
  const perda = soma(vistos.filter((a) => !a.materialServe));

  return (
    <>
      <div className="balcao-barra">
        <div className="balcao-chips" role="group" aria-label="Mostrar pelo motivo">
          {FILTROS.map((f) => (
            <button key={f.valor} type="button" className="balcao-chip" aria-pressed={filtro === f.valor} onClick={() => setFiltro(f.valor)}>
              {f.texto} <em>{todos.filter((a) => doFiltro(a, f.valor)).length}</em>
            </button>
          ))}
        </div>
        <div className="balcao-acoes">
          <div className="balcao-chips" role="group" aria-label="Período">
            {PERIODOS.map((p) => (
              <button key={p} type="button" className="balcao-chip" aria-pressed={dias === p} onClick={() => setDias(p)}>
                {p} dias
              </button>
            ))}
          </div>
          <label className="balcao-busca">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />
            </svg>
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar, ex.: Mesa 5" aria-label="Buscar alteração" />
          </label>
        </div>
      </div>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {cortado && <Aviso tipo="atencao">Mostrando só as {todos.length} mais recentes: escolha um período menor para ver todas e somar certo.</Aviso>}
      {!lista && !erro && <p className="hor-vazio">Carregando as alterações…</p>}
      {lista &&
        (vistos.length === 0 ? (
          <p className="hor-vazio">
            {todos.length === 0 ? `Nenhum item foi tirado depois de enviado nos últimos ${dias} dias.` : "Nenhuma alteração com esse filtro ou busca."}
          </p>
        ) : (
          <>
            <p className="hor-tela__intro" data-testid="alteracoes-resumo">
              {vistos.length === 1 ? "1 alteração" : `${vistos.length} alterações`}, {textoDosCentavos(soma(vistos))} em itens tirados
              {perda ? `; ${textoDosCentavos(perda)} viraram perda` : "; nada virou perda"}.
            </p>
            <div className="balcao-lista">
              <div className="balcao-lista__cab" aria-hidden="true">
                <span>Item tirado</span>
                <span>Motivo</span>
              </div>
              <ul className="hor-cats">
                {vistos.map((a) => (
                  <li key={a.id} className="hor-cats__item">
                    <article className="hor-cat" data-testid={`alteracao-${a.id}`}>
                      <header className="hor-cat__cabeca">
                        <h3 className="hor-cat__nome">
                          {a.quantidade}x {a.produto}
                        </h3>
                        <Selo variante={a.motivoTipo === "lancado_errado" ? "alerta" : "info"}>{NOME_DO_MOTIVO[a.motivoTipo ?? "outro"]}</Selo>
                        <Selo variante={a.materialServe ? "sucesso" : "perigo"}>{a.materialServe ? "Voltou ao estoque" : "Virou perda"}</Selo>
                      </header>
                      <p className="hor-cat__descricao">
                        {a.pedido} (comanda {a.pedidoId}). {a.por} em {formatarDataHora(a.em)}. {textoDosCentavos(a.valorCentavos)}. Motivo: {a.motivo}
                      </p>
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          </>
        ))}
    </>
  );
}
