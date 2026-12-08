import { pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Cofre } from "./Cofre";
import "../cadastros/ingredientes.css";
import "../caixa/caixa.css";
import "../fechamentos-do-caixa/fechamentos.css";

export const dynamic = "force-dynamic";

/** Cofre (E18 parte 2, decisão 0039): envelopes para o gerente recontar às cegas. A API confere de novo. */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="caixa.fechamentos_ver">
      <div className="hor-tela">
        <h1>Cofre</h1>
        {/* A frase segue a permissão: quem não reconta (ex.: o financeiro, que só vê) não recebe o "conte e registre". */}
        <p className="hor-tela__intro">
          {pode(ator.cargoAtivo, "caixa.conferir")
            ? "Os envelopes das sangrias e dos fechamentos. Abra cada um, conte e registre: o sistema compara depois."
            : "Os envelopes das sangrias e dos fechamentos e a situação da recontagem, só para ver. Quem reconta é a gerência."}
        </p>
        <Cofre podeRecontar={pode(ator.cargoAtivo, "caixa.conferir")} usuarioId={ator.usuarioId} />
      </div>
    </Casca>
  );
}
