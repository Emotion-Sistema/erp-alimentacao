import { aplicativoPorCodigo, itemDoCaminho, pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { nomeDaTela } from "../nome-da-tela";
import { carregarAtor } from "../sessao-servidor";
import { OQueEstaAVenda } from "./OQueEstaAVenda";
import { PainelDaProducao } from "./PainelDaProducao";
import { TemposDaProducao } from "./TemposDaProducao";

export const dynamic = "force-dynamic";

/**
 * Produção: visão geral (igual à tela Produção do protótipo A, decisão 0028). Três colunas com a cor
 * forte de cada etapa; os pedidos andam sozinhos (E14, só para ver). A Casca confere producao.ver no servidor.
 * Embaixo, "O que está à venda agora" (E12): situação de cada produto e o botão "Acabou" (só a cozinheira).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  const item = itemDoCaminho(aplicativoPorCodigo("producao"), "/producao")!;
  return (
    <Casca ator={ator} app="producao" exige={item.acao}>
      <div className="prod">
        {/* O nome do item no menu de quem vê: "Produção agora" no menu agrupado, "Visão geral" no aplicativo da cozinha. */}
        <h1>{nomeDaTela(ator.cargoAtivo, "producao", "/producao")}</h1>
        <p className="hor-tela__intro">Os pedidos chegam sozinhos e andam de uma coluna para a outra: na fila, em preparo e pronto.</p>
        <PainelDaProducao />
        <TemposDaProducao />
        <OQueEstaAVenda podeMarcar={pode(ator.cargoAtivo, "producao.sensivel")} />
        <p className="prod-nota">
          A equipe da cozinha trabalha no tablet da estação, que abre na tela /estacao do próprio aparelho. Começar e
          marcar pronto não mexem no estoque: a baixa acontece uma vez só, quando o pedido é liberado.
        </p>
      </div>
    </Casca>
  );
}
