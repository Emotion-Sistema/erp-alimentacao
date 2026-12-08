/**
 * Leituras do Histórico de pedidos, no servidor (decisão 0042, "Telas faltantes"). Só chamam o domínio de sempre
 * (`buscarPedidos`, `linhaDoTempo`), com a mesma permissão e o mesmo alcance de cada cargo; nada aqui tem regra.
 * Fica fora da página para os testes chamarem o caminho de falha sem o Next.
 */
import type { Banco } from "@erp/banco";
import { buscarPedidos, ErroDeRegra, linhaDoTempo, type Ator, type FiltrosDaBusca } from "@erp/dominio";
import { SITUACOES_DO_HISTORICO, type PedidoDoHistorico, type ResultadoDaBusca } from "@erp/dominio/pedidos";
import type { ListaLida, PedidoLido } from "./comum";

type Busca = Record<string, string | string[] | undefined>;
export const um = (b: Busca, k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");

/** Os filtros da barra de endereço viram os do domínio (o domínio valida tudo de novo). */
export function filtrosDaBusca(b: Busca): FiltrosDaBusca {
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
export const PAGINAS_PARA_CONTAR = 4;

/**
 * A lista da aba pedida. A busca é a do domínio, de 50 em 50, como antes. Para as abas terem o número certo, a página lê a
 * busca sem a situação, página por página, até 200 pedidos (até 4 leituras): cabendo, a lista tem todos os pedidos dos
 * filtros e a tela conta e filtra cada aba (50 por página). Passando de 200, como antes: a página pedida sai das que já foram
 * lidas (Todos, até a 4ª página) e só a aba de uma situação, ou uma página depois da 4ª, faz mais uma leitura (a 5ª), que é
 * a lista mostrada. Situação desconhecida vai direto ao domínio, que recusa como antes.
 */
export async function lerLista(db: Banco, ator: Ator, filtros: FiltrosDaBusca): Promise<ListaLida> {
  const { situacao, pagina, ...semSituacao } = filtros;
  const pedida = pagina ?? 0;
  const conhecida = situacao === undefined || (SITUACOES_DO_HISTORICO as readonly unknown[]).includes(situacao);
  if (!conhecida) {
    const r = await buscarPedidos(db, ator, filtros);
    return { ...r, completo: false, pagina: pedida, hoje: hojeNoFuso(r.fuso) };
  }
  // Um pedido novo entre uma página e outra empurra a lista: o último de uma página volta na seguinte (fica um só).
  const lidos = new Map<number, PedidoDoHistorico>();
  const paginas: ResultadoDaBusca[] = [];
  for (let p = 0; p < PAGINAS_PARA_CONTAR; p++) {
    const r = await buscarPedidos(db, ator, p === 0 ? semSituacao : { ...semSituacao, pagina: p });
    paginas.push(r);
    for (const x of r.pedidos) if (!lidos.has(x.id)) lidos.set(x.id, x);
    if (!r.temMais) return { ...r, pedidos: [...lidos.values()], temMais: false, completo: true, pagina: pedida, hoje: hojeNoFuso(r.fuso) };
  }
  const jaLida = situacao === undefined ? paginas[pedida] : undefined;
  const r = jaLida ?? (await buscarPedidos(db, ator, filtros));
  return { ...r, completo: false, pagina: pedida, hoje: hojeNoFuso(r.fuso) };
}

/**
 * A recusa do domínio (filtro inválido, "Data inválida.", sem permissão) vira a mensagem de sempre; qualquer outra falha
 * fica no registro do servidor (sem dado pessoal além do id) e a tela oferece "Tentar de novo".
 */
export function doErro(e: unknown, ator: Pick<Ator, "usuarioId">, onde: string): { erro: string; falhou: boolean } {
  if (e instanceof ErroDeRegra) return { erro: e.message, falhou: false };
  console.error(JSON.stringify({ nivel: "erro", mensagem: onde, usuarioId: ator.usuarioId, detalhe: (e as Error)?.message }));
  return { erro: "", falhou: true };
}

/** O pedido da gaveta (`?pedido=`): a linha do tempo, a recusa do domínio ("Pedido não encontrado.") ou a falha. */
export async function lerPedido(db: Banco, ator: Ator, id: string): Promise<PedidoLido> {
  try {
    return { id, linha: await linhaDoTempo(db, ator, /^\d{1,10}$/.test(id) ? Number(id) : id), erro: "", falhou: false };
  } catch (e) {
    return { id, linha: null, ...doErro(e, ator, "linha do tempo do pedido") };
  }
}
