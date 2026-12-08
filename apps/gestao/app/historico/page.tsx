import { banco } from "@erp/banco";
import { opcoesDaBusca, pode } from "@erp/dominio";
import type { OpcoesDaBusca } from "@erp/dominio/pedidos";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { FILTROS_DO_HISTORICO, type ListaLida, type PedidoLido } from "./comum";
import { doErro, filtrosDaBusca, lerLista, lerPedido, um } from "./leitura";
import { ListaDoHistorico } from "./ListaDoHistorico";

export const dynamic = "force-dynamic";

type Busca = Record<string, string | string[] | undefined>;

/**
 * Histórico de pedidos (E15 parte 2; RC-17; decisão 0036) na lista padrão (decisão 0042, parte 3; "Telas faltantes"):
 * busca por número, mesa, data e hora, atendente, cozinha, cliente, produto, canal, situação e valor; cada pedido abre a
 * linha do tempo na gaveta (`?pedido=`; o endereço antigo `/historico/N` leva para cá). Quem vê todos (supervisor, caixa,
 * gerente, dono) vê a unidade (o supervisor, só o salão); o atendente, só os dele. O domínio confere a permissão e a
 * unidade; a página só monta. Sem filtro, o domínio mostra os de hoje (no fuso da unidade); sem data, o período vai até hoje.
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
  const b = await searchParams;
  // Os filtros como vieram no endereço: a lista monta os links das abas, dos chips e das páginas a partir deles.
  const parametros: Record<string, string> = Object.fromEntries([...FILTROS_DO_HISTORICO, "pagina"].filter((k) => um(b, k)).map((k) => [k, um(b, k)]));
  const idDoPedido = um(b, "pedido").slice(0, 32);
  let lista: ListaLida | null = null;
  let opcoes: OpcoesDaBusca = { verTodos: false, atendentes: [], cozinha: [] };
  let estado = { erro: "", falhou: false };
  let pedido: PedidoLido | null = null;
  if (pode(ator.cargoAtivo, exige)) {
    const db = banco();
    const [lido, doPedido] = await Promise.all([
      Promise.all([lerLista(db, ator, filtrosDaBusca(b)), opcoesDaBusca(db, ator)]).then(
        ([l, o]) => ({ lista: l, opcoes: o, estado: { erro: "", falhou: false } }),
        (e: unknown) => ({ lista: null, opcoes, estado: doErro(e, ator, "histórico de pedidos") }),
      ),
      idDoPedido ? lerPedido(db, ator, idDoPedido) : Promise.resolve(null),
    ]);
    ({ lista, opcoes, estado } = lido);
    pedido = doPedido;
  }

  return (
    <Casca ator={ator} app={app} exige={exige}>
      <ListaDoHistorico
        usuarioId={ator.usuarioId}
        todos={pode(ator.cargoAtivo, "pedidos.ver_todos")}
        parametros={parametros}
        lista={lista}
        opcoes={opcoes}
        erro={estado.erro}
        falhou={estado.falhou}
        pedido={pedido}
      />
    </Casca>
  );
}
