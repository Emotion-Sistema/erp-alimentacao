import { banco, type Banco } from "@erp/banco";
import { buscarPedidos, ErroDeRegra, linhaDoTempo, opcoesDaBusca, pode, type Ator, type FiltrosDaBusca } from "@erp/dominio";
import { SITUACOES_DO_HISTORICO, type OpcoesDaBusca, type PedidoDoHistorico, type ResultadoDaBusca } from "@erp/dominio/pedidos";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { FILTROS_DO_HISTORICO, type ListaLida, type PedidoLido } from "./comum";
import { ListaDoHistorico } from "./ListaDoHistorico";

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

/** Hoje no fuso da loja (AAAA-MM-DD), para o chip do período dizer "hoje". */
const hojeNoFuso = (fuso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Até quantas páginas do domínio (de 50) a página lê para contar as abas: 200 pedidos. */
const PAGINAS_PARA_CONTAR = 4;

/**
 * A lista da aba pedida (decisão 0042, "Telas faltantes"). A busca é a do domínio, de 50 em 50, como antes (a mesma função,
 * com a mesma permissão e o mesmo alcance de cada cargo). Para as abas terem o número certo, a página lê a busca sem a
 * situação, página por página, até 200 pedidos: cabendo, a lista tem todos os pedidos dos filtros e a tela conta e filtra
 * cada aba e mostra 50 por página. Passando de 200, como antes: a aba e a página pedidas vão ao domínio e as abas ficam sem
 * número (nenhum número pela metade). Situação desconhecida vai direto ao domínio, que recusa como antes.
 */
async function lerLista(db: Banco, ator: Ator, filtros: FiltrosDaBusca): Promise<ListaLida> {
  const { situacao, pagina, ...semSituacao } = filtros;
  const pedida = pagina ?? 0;
  const conhecida = situacao === undefined || (SITUACOES_DO_HISTORICO as readonly unknown[]).includes(situacao);
  if (!conhecida) {
    const r = await buscarPedidos(db, ator, filtros);
    return { ...r, completo: false, pagina: pedida, hoje: hojeNoFuso(r.fuso) };
  }
  // Um pedido novo entre uma página e outra empurra a lista: o último de uma página volta na seguinte (fica um só).
  const lidos = new Map<number, PedidoDoHistorico>();
  let primeira: ResultadoDaBusca | null = null;
  for (let p = 0; p < PAGINAS_PARA_CONTAR; p++) {
    const r = await buscarPedidos(db, ator, p === 0 ? semSituacao : { ...semSituacao, pagina: p });
    primeira ??= r;
    for (const x of r.pedidos) if (!lidos.has(x.id)) lidos.set(x.id, x);
    if (!r.temMais) return { ...r, pedidos: [...lidos.values()], temMais: false, completo: true, pagina: pedida, hoje: hojeNoFuso(r.fuso) };
  }
  const r = situacao === undefined && pedida === 0 && primeira ? primeira : await buscarPedidos(db, ator, filtros);
  return { ...r, completo: false, pagina: pedida, hoje: hojeNoFuso(r.fuso) };
}

/**
 * A recusa do domínio (filtro inválido, "Data inválida.", sem permissão) vira a mensagem de sempre; qualquer outra falha
 * fica no registro do servidor (sem dado pessoal além do id) e a tela oferece "Tentar de novo".
 */
function doErro(e: unknown, ator: Ator, onde: string): { erro: string; falhou: boolean } {
  if (e instanceof ErroDeRegra) return { erro: e.message, falhou: false };
  console.error(JSON.stringify({ nivel: "erro", mensagem: onde, usuarioId: ator.usuarioId, detalhe: (e as Error)?.message }));
  return { erro: "", falhou: true };
}

async function lerPedido(db: Banco, ator: Ator, id: string): Promise<PedidoLido> {
  try {
    return { id, linha: await linhaDoTempo(db, ator, /^\d{1,10}$/.test(id) ? Number(id) : id), erro: "", falhou: false };
  } catch (e) {
    return { id, linha: null, ...doErro(e, ator, "linha do tempo do pedido") };
  }
}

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
