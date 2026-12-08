import { redirect } from "next/navigation";
import Link from "next/link";
import { banco } from "@erp/banco";
import { aplicativosDoCargo, ErroDeRegra, painelDeHoje, pode, usaMenuAgrupado } from "@erp/dominio";
import { Casca } from "./Casca";
import { entradaDoAplicativo } from "./aplicativos-ui";
import { ICONE_DO_APP, ICONE_SETA, ICONES_DO_MENU } from "./icones-do-menu";
import "./inicio.css";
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
  // Lançador no visual novo (conferência final da decisão 0042): o topo diz "Início" (o h1 igual fica só para o leitor
  // de tela) e os aplicativos são linhas de um cartão só, com o ícone, o nome e para que serve.
  return (
    <Casca ator={ator} titulo="Início">
      <div className="hor-tela inicio">
        <header className="inicio__topo">
          <h1>Início</h1>
          <p className="hor-tela__intro">Escolha onde trabalhar agora. Cada aplicativo mostra só o que o seu cargo usa.</p>
        </header>
        {apps.length === 0 ? (
          <p className="hor-vazio">Seu cargo ativo ainda não tem aplicativos. Peça ao gerente para ajustar seu cargo.</p>
        ) : (
          <ul className="inicio-apps" aria-label="Aplicativos">
            {apps.map((a) => (
              <li key={a.codigo}>
                {/* Link do Next (sem recarregar a página): a tela cheia continua ligada ao abrir o aplicativo. */}
                <Link href={entradaDoAplicativo(a, ator.cargoAtivo)} className="inicio-app">
                  <span className="inicio-app__icone" aria-hidden="true">
                    <svg viewBox="0 0 24 24" focusable="false">
                      <path d={ICONES_DO_MENU[ICONE_DO_APP[a.codigo] ?? "painel"]} />
                    </svg>
                  </span>
                  <span className="inicio-app__texto">
                    <span className="inicio-app__nome">{a.nome}</span>
                    <span className="inicio-app__descricao">{a.descricao}</span>
                  </span>
                  <svg className="inicio-app__seta" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path d={ICONE_SETA} />
                  </svg>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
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
