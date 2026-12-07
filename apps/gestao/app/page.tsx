import { redirect } from "next/navigation";
import Link from "next/link";
import { Cartao } from "@erp/interface";
import { banco } from "@erp/banco";
import { aplicativosDoCargo, ErroDeRegra, painelDeHoje, pode, usaMenuAgrupado } from "@erp/dominio";
import { Casca } from "./Casca";
import { entradaDoAplicativo } from "./aplicativos-ui";
import { carregarAtor } from "./sessao-servidor";
import { TelaHoje } from "./painel-hoje/TelaHoje";

export const dynamic = "force-dynamic";

/**
 * Página inicial. Quem usa a gestão inteira (decisão 0042) cai na tela Hoje. Os outros cargos veem o
 * lançador dos aplicativos; com um só, vão direto para ele.
 */
export default async function Inicio({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ator = await carregarAtor();
  if (usaMenuAgrupado(ator.cargoAtivo)) {
    const p = (await searchParams).periodo;
    return <Hoje ator={ator} periodo={typeof p === "string" ? p : undefined} />;
  }
  const apps = aplicativosDoCargo(ator.cargoAtivo);
  if (apps.length === 1)
    redirect(entradaDoAplicativo(apps[0]!, ator.cargoAtivo));
  return (
    <Casca ator={ator}>
      <h1>Olá, {ator.nome}</h1>
      {apps.length === 0 ? (
        <Cartao>
          <p>
            Seu cargo ativo ainda não tem aplicativos. Peça ao gerente para
            ajustar seu cargo.
          </p>
        </Cartao>
      ) : (
        <ul className="erp-grade-ladrilhos" aria-label="Aplicativos">
          {apps.map((a) => (
            <li key={a.codigo}>
              {/* Link do Next (sem recarregar a página): a tela cheia continua ligada ao abrir o aplicativo. */}
              <Link
                href={entradaDoAplicativo(a, ator.cargoAtivo)}
                className="erp-ladrilho"
              >
                <span className="erp-ladrilho__titulo">{a.nome}</span>
                <span className="erp-ladrilho__descricao">{a.descricao}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Casca>
  );
}

/**
 * Tela Hoje (decisão 0042, parte 2): os números do dia, "Precisa de você", a cozinha, os caixas e quem
 * está trabalhando. O domínio (`painelDeHoje`) confere no servidor o que cada cargo vê; o período vem
 * do endereço (`?periodo=ontem`). Período que o cargo não pode ver é recusado lá e a tela volta ao Hoje.
 */
async function Hoje({ ator, periodo }: { ator: Awaited<ReturnType<typeof carregarAtor>>; periodo: string | undefined }) {
  const db = banco();
  let erro: string | undefined;
  let painel;
  try {
    painel = await painelDeHoje(db, ator, periodo ? { periodo } : {});
  } catch (e) {
    if (!(e instanceof ErroDeRegra) || !periodo) throw e;
    erro = e.codigo === "sem_permissao" ? "Seu cargo não vê este período. Mostrando o de hoje." : "Período inválido. Mostrando o de hoje.";
    painel = await painelDeHoje(db, ator, {});
  }
  const c = ator.cargoAtivo;
  return (
    <Casca ator={ator}>
      <TelaHoje
        p={painel}
        erro={erro}
        links={{
          historico: pode(c, "pedidos.cancelar"),
          producao: pode(c, "producao.ver"),
          fechamentos: pode(c, "caixa.fechamentos_ver"),
          funcionarios: pode(c, "usuarios.ver"),
        }}
      />
    </Casca>
  );
}
