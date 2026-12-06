import { CARGOS_QUE_LIBERAM } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Autorizacoes } from "./Autorizacoes";

export const dynamic = "force-dynamic";

/** Autorizações do caixa pelo celular (E18 parte 3, decisão 0039): supervisor, sócio gerente e gerente. A API confere de novo. */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="atendimento" exige="caixa.autorizar">
      <div className="hor-tela">
        <h1>Autorizações</h1>
        <p className="hor-tela__intro">O caixa pede e você aprova ou recusa daqui. Cada aprovação vale uma vez, só para aquela operação, por 10 minutos.</p>
        {/* Aprovam o supervisor, o sócio gerente e o gerente (decisão 0041); sócio investidor e administrador acompanham. */}
        <Autorizacoes podeResponder={(CARGOS_QUE_LIBERAM as readonly string[]).includes(ator.cargoAtivo ?? "")} />
      </div>
    </Casca>
  );
}
