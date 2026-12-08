import { CARGOS_QUE_LIBERAM, NOME_DO_CARGO } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Autorizacoes } from "./Autorizacoes";
import "./autorizacoes.css";

export const dynamic = "force-dynamic";

/** "A, B ou C". */
const ou = (nomes: string[]) => (nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} ou ${nomes[nomes.length - 1]}` : (nomes[0] ?? ""));

/**
 * Autorizações do caixa pelo celular (E18 parte 3, decisão 0039), na lista padrão com cartões com ação (decisão 0042, "Telas
 * faltantes"): supervisor, sócio gerente e gerente. A API confere de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="atendimento" exige="caixa.autorizar">
      {/* Aprovam o supervisor, o sócio gerente e o gerente (decisão 0041); sócio investidor e administrador acompanham. */}
      <Autorizacoes
        podeResponder={(CARGOS_QUE_LIBERAM as readonly string[]).includes(ator.cargoAtivo ?? "")}
        quemLibera={ou(CARGOS_QUE_LIBERAM.map((c) => NOME_DO_CARGO[c]))}
      />
    </Casca>
  );
}
