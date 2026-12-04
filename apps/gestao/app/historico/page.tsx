import Link from "next/link";
import { banco } from "@erp/banco";
import { Aviso, Selo } from "@erp/interface";
import { buscarPedidos, ErroDeRegra, opcoesDaBusca, pode, type FiltrosDaBusca } from "@erp/dominio";
import {
  CANAIS_DO_HISTORICO,
  NOME_DA_SITUACAO_DO_HISTORICO,
  NOME_DO_CANAL_DO_HISTORICO,
  SITUACOES_DO_HISTORICO,
  type OpcoesDaBusca,
  type ResultadoDaBusca,
  type SituacaoDoHistorico,
} from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { formatarDataHora } from "../formatar";
import { FiltrosDoHistorico } from "./FiltrosDoHistorico";

export const dynamic = "force-dynamic";

type Busca = Record<string, string | string[] | undefined>;
const um = (b: Busca, k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");

/** Os filtros da barra de endereço viram os do domínio (o domínio valida tudo de novo). */
function filtrosDaBusca(b: Busca): FiltrosDaBusca {
  const f: Record<string, unknown> = {};
  const inteiro = (k: string) => {
    const v = um(b, k);
    if (v) f[k] = /^\d{1,10}$/.test(v) ? Number(v) : v;
  };
  const centavos = (k: string) => {
    const v = um(b, k).replace(/\s|R\$/g, "").replace(/\./g, "").replace(",", ".");
    if (v) f[k] = /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : v;
  };
  for (const k of ["numero", "mesa", "atendente", "cozinha"]) inteiro(k);
  for (const k of ["de", "ate", "horaDe", "horaAte", "cliente", "produto", "canal", "situacao"]) if (um(b, k)) f[k] = um(b, k);
  centavos("valorDe");
  centavos("valorAte");
  const pagina = um(b, "pagina");
  if (/^\d{1,4}$/.test(pagina) && Number(pagina) > 0) f.pagina = Number(pagina);
  return f as FiltrosDaBusca;
}

const FILTROS = ["numero", "mesa", "atendente", "cozinha", "de", "ate", "horaDe", "horaAte", "cliente", "produto", "canal", "situacao", "valorDe", "valorAte"];

const VARIANTE: Record<SituacaoDoHistorico, "info" | "sucesso" | "neutro" | "perigo"> = { aberto: "info", entregue: "sucesso", fechado: "neutro", cancelado: "perigo" };

/**
 * Histórico de pedidos (E15 parte 2; RC-17; decisão 0036): busca por número, mesa, data e hora,
 * atendente, cozinha, cliente, produto, canal, situação e valor; cada pedido abre a linha do tempo.
 * Quem vê todos (supervisor, caixa, gerente, dono) vê a unidade; o atendente, só os dele. O domínio
 * confere a permissão e a unidade; a página só monta.
 */
export default async function Pagina({ searchParams }: { searchParams: Promise<Busca> }) {
  const ator = await carregarAtor();
  // Supervisor, gerente e dono abrem pela Gestão; o caixa, pelo Caixa; o atendente, pelo Atendimento.
  // Em todos os casos o domínio confere ver_todos ou ver_proprios.
  const [app, exige] = pode(ator.cargoAtivo, "pedidos.cancelar")
    ? (["gestao", "pedidos.cancelar"] as const)
    : pode(ator.cargoAtivo, "caixa.operar")
      ? (["caixa", "caixa.operar"] as const)
      : (["atendimento", "pedidos.ver_proprios"] as const);
  const todos = pode(ator.cargoAtivo, "pedidos.ver_todos");
  const b = await searchParams;
  // Sem filtro, o domínio mostra os de hoje (no fuso da unidade); sem data, o período vai até hoje.
  const semFiltro = !FILTROS.some((k) => um(b, k));
  const filtros = filtrosDaBusca(b);
  let resultado: ResultadoDaBusca | null = null;
  let opcoes: OpcoesDaBusca = { verTodos: false, atendentes: [], cozinha: [] };
  let erro = "";
  if (pode(ator.cargoAtivo, exige)) {
    try {
      [resultado, opcoes] = await Promise.all([buscarPedidos(banco(), ator, filtros), opcoesDaBusca(banco(), ator)]);
    } catch (e) {
      if (!(e instanceof ErroDeRegra)) throw e;
      erro = e.message;
    }
  }
  const valores: Record<string, string> = Object.fromEntries([...FILTROS, "pagina"].filter((k) => um(b, k)).map((k) => [k, um(b, k)]));
  if (resultado?.periodo) Object.assign(valores, resultado.periodo);
  const proxima = new URLSearchParams({ ...valores, pagina: String((Number(valores.pagina) || 0) + 1) });

  return (
    <Casca ator={ator} app={app} exige={exige}>
      <div className="hor-tela historico">
        <h1>Histórico de pedidos</h1>
        <p className="hor-tela__intro">
          {todos ? "Procure qualquer pedido da loja e veja o caminho dele, do atendimento à entrega." : "Os pedidos que você atendeu. Toque num pedido para ver o caminho dele."}
        </p>
        <FiltrosDoHistorico
          valores={valores}
          atendentes={opcoes.atendentes}
          cozinha={opcoes.cozinha}
          canais={CANAIS_DO_HISTORICO.map((c) => ({ valor: c, texto: NOME_DO_CANAL_DO_HISTORICO[c] }))}
          situacoes={SITUACOES_DO_HISTORICO.map((s) => ({ valor: s, texto: NOME_DA_SITUACAO_DO_HISTORICO[s] }))}
        />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {resultado &&
          (resultado.pedidos.length === 0 ? (
            <p className="hor-vazio">{semFiltro ? "Nenhum pedido hoje ainda. Mude a data para ver os de outros dias." : "Nenhum pedido com esses filtros. Tire um filtro ou mude a data."}</p>
          ) : (
            <div className="balcao-lista" data-testid="historico-lista">
              <div className="balcao-lista__cab historico__cab" aria-hidden="true">
                <span>Pedido</span>
                <span>Situação e valor</span>
              </div>
              <ul className="hor-cats">
                {resultado.pedidos.map((p) => (
                  <li key={p.id} className="hor-cats__item">
                    <article className="hor-cat historico__linha" data-testid={`historico-${p.id}`}>
                      <header className="hor-cat__cabeca">
                        <h3 className="hor-cat__nome">
                          <Link href={`/historico/${p.id}`} className="historico__link">
                            {p.rotulo} (pedido {p.id})
                          </Link>
                        </h3>
                        <Selo variante={VARIANTE[p.situacao]}>{NOME_DA_SITUACAO_DO_HISTORICO[p.situacao]}</Selo>
                        <span className="historico__valor">{textoDosCentavos(p.totalCentavos)}</span>
                      </header>
                      <p className="hor-cat__descricao">
                        {NOME_DO_CANAL_DO_HISTORICO[p.canal]}. Aberto por {p.abertoPor} em {formatarDataHora(p.abertoEm, resultado.fuso)}. {p.itens === 1 ? "1 item enviado" : `${p.itens} itens enviados`}.
                      </p>
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        {resultado?.temMais && (
          <p>
            <Link href={`/historico?${proxima.toString()}`} className="casca__link">
              Ver mais pedidos
            </Link>
          </p>
        )}
      </div>
    </Casca>
  );
}
