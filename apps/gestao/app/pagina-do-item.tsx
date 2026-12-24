import type { ReactNode } from "react";
import { SeloDeSituacao } from "@erp/interface";
import { aplicativoPorCodigo, itemDoCaminho } from "@erp/dominio";
import { Casca } from "./Casca";
import { carregarAtor } from "./sessao-servidor";
import "./caixa/caixa.css";

/**
 * Página provisória de um item do catálogo de aplicativos (decisão 0012).
 * A Casca confere a ação do item no servidor: quem não pode ver recebe só a recusa,
 * sem nenhum conteúdo do item.
 *
 * Layout novo (decisão 0042, parte 12a): o topo de sempre (título e frase) e um aviso de "Em construção" com a etapa e
 * o que a tela vai fazer, no lugar do cartão antigo. Usam esta página: Pacote contábil (financeiro) e Compras de materiais
 * (estoque). Motoboys (caixa) e Minhas entregas (motoboy) ganharam tela na E29 (decisão 0073). Contas e Faturamento ganharam tela na E21 (decisão 0044).
 */
export async function paginaDoItem(codigoApp: string, caminho: string, oQueVem: string, depois?: ReactNode) {
  const ator = await carregarAtor();
  const app = aplicativoPorCodigo(codigoApp);
  const item = itemDoCaminho(app, caminho);
  if (!item) throw new Error(`Item sem cadastro no catálogo: ${codigoApp} ${caminho}`);
  return (
    <Casca ator={ator} app={codigoApp} exige={item.acao}>
      <div className="cx-tela">
        <header className="lp-topo">
          <div className="lp-topo__texto">
            <h1>{item.texto}</h1>
            <p className="hor-tela__intro">Esta tela ainda está em construção.</p>
          </div>
        </header>
        <section className="hor-vazio lp-estado cx-em-construcao" aria-label="Em construção" data-testid="em-construcao">
          <SeloDeSituacao situacao="info">Em construção</SeloDeSituacao>
          <p>Esta tela chega na etapa {item.etapa ?? "ainda sem data"}.</p>
          <p>O que ela vai fazer: {oQueVem}</p>
        </section>
        {depois}
      </div>
    </Casca>
  );
}
