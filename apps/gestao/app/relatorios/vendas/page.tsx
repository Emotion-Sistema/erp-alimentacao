import { banco } from "@erp/banco";
import { ErroDeRegra, pode, relatorioDeVendas, usaMenuAgrupado, ACAO_DO_RELATORIO_DE_VENDAS } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { TelaRelatorioDeVendas } from "./TelaRelatorioDeVendas";

export const dynamic = "force-dynamic";

const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/**
 * Relatório de vendas (decisão 0042, parte 10). Montado no servidor: o domínio confere a ação da tela
 * (`caixa.fechamentos_ver`) e a do período (Mês e Personalizado pedem `faturamento.ver`), com a recusa na
 * auditoria. O período vem do endereço (`?periodo=7dias`, `?periodo=personalizado&de=...&ate=...`); trocar
 * de período é um link, sem recarregar a página. Período que o cargo não vê ou inválido volta ao Hoje com
 * o aviso. O financeiro, que não usa o menu agrupado, acha a tela no aplicativo Financeiro.
 */
export default async function PaginaRelatorioDeVendas({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ator = await carregarAtor();
  const app = usaMenuAgrupado(ator.cargoAtivo) ? undefined : "financeiro";
  const sp = await searchParams;
  const pedido = Object.fromEntries(
    Object.entries({ periodo: texto(sp.periodo), de: texto(sp.de), ate: texto(sp.ate) }).filter(([, v]) => v !== undefined),
  );
  const db = banco();
  let erro: string | undefined;
  let r;
  try {
    r = await relatorioDeVendas(db, ator, pedido);
  } catch (e) {
    if (!(e instanceof ErroDeRegra)) throw e;
    // Sem a ação da tela: a Casca mostra a recusa (a do domínio já ficou na auditoria).
    if (!pode(ator.cargoAtivo, ACAO_DO_RELATORIO_DE_VENDAS) || Object.keys(pedido).length === 0) {
      return (
        <Casca ator={ator} app={app} exige="caixa.fechamentos_ver">
          <Aviso texto={e.message} />
        </Casca>
      );
    }
    erro = e.codigo === "sem_permissao" ? "Seu cargo não vê este período. Mostrando o de hoje." : `${e.message} Mostrando o de hoje.`;
    r = await relatorioDeVendas(db, ator, {});
  }
  return (
    <Casca ator={ator} app={app} exige="caixa.fechamentos_ver">
      <TelaRelatorioDeVendas r={r} erro={erro} />
    </Casca>
  );
}

function Aviso({ texto }: { texto: string }) {
  return <p className="hor-vazio">{texto}</p>;
}
