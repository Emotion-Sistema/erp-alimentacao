import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ResultadoDoMes } from "./ResultadoDoMes";
import "../financeiro.css";

export const dynamic = "force-dynamic";

/**
 * Resultado do mês (E30 PR 18, decisão 0079; modelo Painel da decisão 0042): quanto a casa ganhou ou perdeu no mês, por
 * competência ou por caixa, por frente; todo número abre a origem. Só leitura. Sócios, administrador, financeiro e programador
 * (financeiro.ver); a Casca confere no servidor e a API confere de novo. O gerente (não sócio) e o caixa são recusados (RC-12,
 * decisão 0041). O nome de cada sócio no pró-labore, só com financeiro.socios (R6).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <ResultadoDoMes />
    </Casca>
  );
}
