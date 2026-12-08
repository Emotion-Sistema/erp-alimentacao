import { redirect } from "next/navigation";
import { aplicativoPorCodigo, itemDoCaminho, usaMenuAgrupado } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";

export const dynamic = "force-dynamic";

/**
 * Resumo da Gestão (/gestao): absorvido pela tela Hoje (decisão 0042, parte 2; "Telas faltantes"). O endereço continua: é a
 * entrada (start_url) do aplicativo instalável da Gestão, e sócios, gerente e supervisor o abrem pelo atalho. Quem tem a tela
 * Hoje (a mesma condição dela: o menu agrupado; sócios, administrador, gerente e supervisor) vai para "/", dentro do escopo
 * do atalho ("/"). Os outros cargos continuam recebendo a recusa de sempre (a ação do item, `usuarios.ver`, que eles não têm).
 */
export default async function Resumo() {
  const ator = await carregarAtor();
  const exige = itemDoCaminho(aplicativoPorCodigo("gestao"), "/gestao")!.acao;
  if (usaMenuAgrupado(ator.cargoAtivo)) redirect("/");
  return (
    <Casca ator={ator} app="gestao" exige={exige}>
      {null}
    </Casca>
  );
}
