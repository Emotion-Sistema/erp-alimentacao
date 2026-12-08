import { pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { FechamentosDoCaixa } from "./FechamentosDoCaixa";
import "../cadastros/ingredientes.css";
import "../caixa/caixa.css";
import "./fechamentos.css";

export const dynamic = "force-dynamic";

/**
 * Fechamentos do caixa (E18, decisão 0039): gerente geral, dono e administrador pela Gestão; o financeiro
 * pelo aplicativo Financeiro. A Casca confere caixa.fechamentos_ver no servidor e a API confere de novo.
 * Layout novo (decisão 0042, parte 7): lista padrão com o relatório na gaveta.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="caixa.fechamentos_ver">
      <div className="hor-tela">
        <h1>Fechamentos do caixa</h1>
        {/* A frase segue a permissão: quem não confere (ex.: o financeiro) não "tem conferência esperando". */}
        <p className="hor-tela__intro">
          {pode(ator.cargoAtivo, "caixa.conferir")
            ? "Cada fechamento com o esperado, o contado e a diferença. Os que passaram da tolerância esperam a sua conferência."
            : "Cada fechamento com o esperado, o contado e a diferença. Os que passaram da tolerância esperam a conferência da gerência."}
        </p>
        <FechamentosDoCaixa podeConferir={pode(ator.cargoAtivo, "caixa.conferir")} usuarioId={ator.usuarioId} />
      </div>
    </Casca>
  );
}
