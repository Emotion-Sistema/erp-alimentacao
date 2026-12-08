import { redirect } from "next/navigation";
import { aplicativoPorCodigo, itemDoCaminho, pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";

export const dynamic = "force-dynamic";

/**
 * Resumo da Gestão (/gestao): absorvido pela tela Hoje (decisão 0042, parte 2; "Telas faltantes"). O endereço continua: é a
 * entrada (start_url) do aplicativo instalável da Gestão, e sócios, gerente e supervisor o abrem pelo atalho. Quem podia
 * abrir o Resumo (a mesma ação de antes, `usuarios.ver`: sócios, administrador, gerente e supervisor, todos do menu agrupado)
 * vai para a tela Hoje (/), dentro do escopo do atalho ("/"). Os outros cargos continuam recebendo a recusa de sempre.
 */
export default async function Resumo() {
  const ator = await carregarAtor();
  const exige = itemDoCaminho(aplicativoPorCodigo("gestao"), "/gestao")!.acao;
  if (pode(ator.cargoAtivo, exige)) redirect("/");
  return (
    <Casca ator={ator} app="gestao" exige={exige}>
      {null}
    </Casca>
  );
}
