import { notFound } from "next/navigation";
import { banco } from "@erp/banco";
import { acompanhamentoDoTreino, ehTreino, meuTreino, podeAcompanharTreino, roteiroDoCargo, textoDoPasso } from "@erp/dominio";
import { Casca } from "../Casca";
import { TopoDaLista } from "../lista-padrao";
import { carregarAtor } from "../sessao-servidor";
import { MeuRoteiro, type TarefaNaTela } from "./MeuRoteiro";
import { QuemJaFez } from "./QuemJaFez";
import "../cadastros/horarios/horarios.css";
import "../configuracoes/configuracoes.css";
import "./treino.css";

export const dynamic = "force-dynamic";

/**
 * Meu treino (E24, decisão 0050): SÓ no ambiente de treino (fora dele, a página não existe). Modelo Configurações da
 * pessoa, como Minha conta (decisão 0042): o roteiro do cargo ativo, com o passo a passo de cada tarefa, e a caixinha
 * "Fiz esta tarefa" (grava quem, o cargo e a hora). Quem cuida dos funcionários (`usuarios.ver`) vê também quem já fez
 * o roteiro de cada cargo. Chega-se aqui pela faixa do treino ("Meu roteiro"), em qualquer tela.
 */
export default async function PaginaDoTreino() {
  if (!ehTreino()) notFound();
  const ator = await carregarAtor();
  const meu = await meuTreino(banco(), ator);
  const roteiro = roteiroDoCargo(ator.cargoAtivo);
  const tarefas: TarefaNaTela[] = (roteiro?.tarefas ?? []).map((t) => ({
    codigo: t.codigo,
    titulo: t.titulo,
    antes: t.antes ?? null,
    passos: t.passos.map(textoDoPasso),
    deuCerto: t.deuCerto.texto,
    erros: t.erros.map((e) => ({ ...e })),
  }));
  const acompanhamento = podeAcompanharTreino(ator.cargoAtivo) ? await acompanhamentoDoTreino(banco(), ator) : null;
  return (
    <Casca ator={ator} titulo="Meu treino">
      <div className="hor-tela tr">
        <TopoDaLista
          titulo="Meu treino"
          intro="O roteiro do seu cargo: faça cada tarefa aqui no treino, seguindo os passos, e marque quando terminar. Nada do treino vale de verdade."
        />
        <MeuRoteiro inicial={meu} tarefas={tarefas} intro={roteiro?.intro ?? null} />
        {acompanhamento && <QuemJaFez cargos={acompanhamento} />}
      </div>
    </Casca>
  );
}
