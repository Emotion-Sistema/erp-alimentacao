import { banco } from "@erp/banco";
import { ErroDeRegra, paineisDeEstoque, paineisDoSalao, paineisDeTempos, paineisDeVendaPerdida, paineisDeVendas, pedidoDoEndereco, pode, usaMenuAgrupado, ACAO_DOS_PAINEIS } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { TelaDosPaineis } from "./TelaDosPaineis";
import { TelaDaVendaPerdida } from "./TelaDaVendaPerdida";
import { TelaDoEstoque } from "./TelaDoEstoque";
import { TelaDoSalao } from "./TelaDoSalao";
import { TelaDosTempos } from "./TelaDosTempos";

export const dynamic = "force-dynamic";

const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/**
 * Painéis (E33, decisão 0081). Montado no servidor: o domínio confere `paineis.ver`, o período (Mês e Personalizado pedem
 * `faturamento.ver`) e o canal (o supervisor só vê o salão), com a recusa na auditoria; o que o cargo não vê (R$, pedidos)
 * não é somado (zero no lugar) nem enviado. O filtro vem do endereço (`?periodo=7dias&canal=mesa`); trocar é um link. Filtro que o cargo não pode
 * ou inválido volta ao Hoje com o aviso. Cada número abre a lista que o forma (gaveta, pela rota `/api/paineis/origem`).
 * O financeiro, que não usa o menu agrupado, acha a tela no aplicativo Financeiro. `?painel=tempos` abre a aba Tempos (PR 3),
 * só com o período e o canal.
 */
export default async function PaginaDosPaineis({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ator = await carregarAtor();
  const app = usaMenuAgrupado(ator.cargoAtivo) ? undefined : "financeiro";
  const sp = await searchParams;
  const pedido = pedidoDoEndereco(
    new URLSearchParams(Object.entries({ periodo: texto(sp.periodo), de: texto(sp.de), ate: texto(sp.ate), canal: texto(sp.canal), atendente: texto(sp.atendente), categoria: texto(sp.categoria) }).filter((x): x is [string, string] => x[1] !== undefined)),
  );
  const db = banco();
  if (texto(sp.painel) === "tempos") return paginaDeAba("tempos", ator, app, pedido);
  if (texto(sp.painel) === "venda-perdida") return paginaDeAba("venda-perdida", ator, app, pedido);
  if (texto(sp.painel) === "salao") return paginaDeAba("salao", ator, app, pedido);
  if (texto(sp.painel) === "estoque") return paginaDeAba("estoque", ator, app, { ...pedido, ...(texto(sp.area) ? { area: texto(sp.area) } : {}) });
  // Sem a ação da tela, ou quando nem o de hoje pôde ser lido: a Casca mostra a recusa ou o aviso, sem erro 500 (a recusa
  // do domínio já ficou na auditoria).
  const soAviso = (texto: string) => (
    <Casca ator={ator} app={app} exige="paineis.ver">
      <p className="hor-vazio">{texto}</p>
    </Casca>
  );
  let erro: string | undefined;
  let p;
  try {
    p = await paineisDeVendas(db, ator, pedido);
  } catch (e) {
    if (!(e instanceof ErroDeRegra)) throw e;
    if (!pode(ator.cargoAtivo, ACAO_DOS_PAINEIS) || Object.keys(pedido).length === 0) return soAviso(e.message);
    erro =
      e.codigo === "sem_permissao"
        ? `${e.message === "Seu cargo vê só os pedidos do salão." ? e.message : pedido.atendenteId !== undefined ? "Seu cargo não vê o desempenho de cada pessoa." : "Seu cargo não vê este período."} Mostrando o de hoje.`
        : `${e.message} Mostrando o de hoje.`;
    try {
      p = await paineisDeVendas(db, ator, {});
    } catch (e2) {
      if (!(e2 instanceof ErroDeRegra)) throw e2;
      return soAviso(e2.message);
    }
  }
  return (
    <Casca ator={ator} app={app} exige="paineis.ver">
      <TelaDosPaineis p={p} erro={erro} />
    </Casca>
  );
}

/**
 * As abas Tempos e Venda perdida: só o período e o canal (o resto do endereço não vale aqui e cai fora sem aviso). Sem o
 * Personalizado (L2 da revisão do PR 742): cai para 7 dias, com a pílula de 7 dias marcada e o aviso.
 */
async function paginaDeAba(qual: "tempos" | "venda-perdida" | "estoque" | "salao", ator: Awaited<ReturnType<typeof carregarAtor>>, app: "financeiro" | undefined, pedido: Record<string, unknown>) {
  const db = banco();
  const filtro = Object.fromEntries(Object.entries(pedido).filter(([k]) => k === "periodo" || k === "de" || k === "ate" || (qual === "estoque" ? k === "area" : qual === "salao" ? false : k === "canal")));
  const soAviso = (texto: string) => (
    <Casca ator={ator} app={app} exige="paineis.ver">
      <p className="hor-vazio">{texto}</p>
    </Casca>
  );
  const nomeDaAba = qual === "tempos" ? "Tempos" : qual === "estoque" ? "Estoque" : qual === "salao" ? "Salão" : "Venda perdida";
  let erro: string | undefined;
  if (filtro.periodo === "personalizado") {
    delete filtro.de;
    delete filtro.ate;
    filtro.periodo = "7dias";
    erro = `A aba ${nomeDaAba} não tem o período personalizado. Mostrando os últimos 7 dias.`;
  }
  const ler = (f: Record<string, unknown>) => (qual === "tempos" ? paineisDeTempos(db, ator, f) : qual === "estoque" ? paineisDeEstoque(db, ator, f) : qual === "salao" ? paineisDoSalao(db, ator, f) : paineisDeVendaPerdida(db, ator, f));
  let p;
  try {
    p = await ler(filtro);
  } catch (e) {
    if (!(e instanceof ErroDeRegra)) throw e;
    if (!pode(ator.cargoAtivo, ACAO_DOS_PAINEIS) || Object.keys(filtro).length === 0) return soAviso(e.message);
    erro =
      e.codigo === "sem_permissao"
        ? `${e.message === "Seu cargo vê só os pedidos do salão." ? e.message : qual === "estoque" && filtro.area ? "Seu cargo não cuida desta área do estoque." : "Seu cargo não vê este período."} Mostrando o de hoje.`
        : `${e.message} Mostrando o de hoje.`;
    // A segunda leitura também dentro do try (L3 da revisão do PR 742), como na aba Vendas: a recusa vira o aviso, não um erro 500.
    try {
      p = await ler({});
    } catch (e2) {
      if (!(e2 instanceof ErroDeRegra)) throw e2;
      return soAviso(e2.message);
    }
  }
  return (
    <Casca ator={ator} app={app} exige="paineis.ver">
      {qual === "tempos" ? (
        <TelaDosTempos p={p as Awaited<ReturnType<typeof paineisDeTempos>>} erro={erro} />
      ) : qual === "salao" ? (
        <TelaDoSalao p={p as Awaited<ReturnType<typeof paineisDoSalao>>} erro={erro} />
      ) : qual === "estoque" ? (
        <TelaDoEstoque p={p as Awaited<ReturnType<typeof paineisDeEstoque>>} erro={erro} />
      ) : (
        <TelaDaVendaPerdida p={p as Awaited<ReturnType<typeof paineisDeVendaPerdida>>} erro={erro} />
      )}
    </Casca>
  );
}
