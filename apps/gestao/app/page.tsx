import { redirect } from "next/navigation";
import Link from "next/link";
import { Cartao } from "@erp/interface";
import { aplicativosDoCargo, menuAgrupadoDoCargo, usaMenuAgrupado } from "@erp/dominio";
import { Casca } from "./Casca";
import { entradaDoAplicativo } from "./aplicativos-ui";
import { carregarAtor } from "./sessao-servidor";

export const dynamic = "force-dynamic";

/**
 * Página inicial. Quem usa a gestão inteira (decisão 0042) cai na tela Hoje; nesta parte 1 ela é
 * provisória (atalhos para cada grupo do menu). A tela Hoje de verdade, com os números do dia e o
 * "Precisa de você", é a parte 2. Os outros cargos veem o lançador dos aplicativos; com um só, vão
 * direto para ele.
 */
export default async function Inicio() {
  const ator = await carregarAtor();
  if (usaMenuAgrupado(ator.cargoAtivo)) return <Hoje ator={ator} />;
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

/** Tela Hoje provisória (parte 1 do layout novo): um atalho por grupo do menu, com o que tem dentro. */
function Hoje({ ator }: { ator: Awaited<ReturnType<typeof carregarAtor>> }) {
  const grupos = menuAgrupadoDoCargo(ator.cargoAtivo).filter((g) => g.codigo !== "hoje");
  const hoje = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" });
  return (
    <Casca ator={ator}>
      <div className="hor-tela">
        <h1>Hoje</h1>
        <p className="hor-tela__intro">
          {hoje.charAt(0).toUpperCase() + hoje.slice(1)}. Escolha por onde começar.
        </p>
        <ul className="erp-grade-ladrilhos" aria-label="Grupos do menu">
          {grupos.map((g) => (
            <li key={g.codigo}>
              <Link href={g.itens[0]!.caminho} className="erp-ladrilho">
                <span className="erp-ladrilho__titulo">{g.nome}</span>
                <span className="erp-ladrilho__descricao">{g.itens.map((i) => i.texto).join(", ")}.</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Casca>
  );
}
