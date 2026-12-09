"use client";

/**
 * O roteiro do cargo ativo na tela Meu treino (E24, decisão 0050). Cada tarefa abre com o passo a passo, "como saber que
 * deu certo" e os erros comuns; a caixinha "Fiz esta tarefa" grava na hora (`POST /api/treino`) e o servidor devolve o
 * roteiro atualizado. Desmarcar também grava (uma linha nova; nada se apaga).
 */
import { Fragment, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { MeuTreino } from "@erp/dominio";
import { chamar } from "../chamar";

export type TarefaNaTela = {
  codigo: string;
  titulo: string;
  antes: string | null;
  passos: string[];
  deuCerto: string;
  erros: { problema: string; solucao: string }[];
};

/** "Toque em **Abrir**." vira "Toque em <strong>Abrir</strong>." (o negrito do documento). */
function ComNegrito({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(/\*\*(.+?)\*\*/g).map((parte, i) => (i % 2 === 1 ? <strong key={i}>{parte}</strong> : <Fragment key={i}>{parte}</Fragment>))}
    </>
  );
}

export function MeuRoteiro({ inicial, tarefas, intro }: { inicial: MeuTreino; tarefas: TarefaNaTela[]; intro: string | null }) {
  const [meu, setMeu] = useState(inicial);
  const [gravando, setGravando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  if (!meu.roteiro)
    return (
      <section className="cfg-cartao tr-cartao" aria-label="Seu roteiro">
        <p className="hor-vazio">
          O cargo {meu.nomeDoCargo} ainda não tem roteiro de treino. Se você tem outro cargo, troque o cargo na sua conta (no alto da tela).
        </p>
      </section>
    );

  const r = meu.roteiro;
  async function marcar(codigo: string, feita: boolean) {
    setErro(null);
    setGravando(codigo);
    const resposta = await chamar<MeuTreino>("/api/treino", "POST", { tarefa: codigo, feita });
    setGravando(null);
    if (resposta.ok && resposta.dados) setMeu(resposta.dados);
    else setErro(resposta.mensagem);
  }
  function imprimir() {
    for (const d of document.querySelectorAll<HTMLDetailsElement>(".tr-tarefa details")) d.open = true;
    window.print();
  }

  return (
    <section className="cfg-cartao tr-cartao" aria-labelledby="tr-titulo" data-testid="meu-roteiro">
      <header className="tr-cabeca">
        <div>
          <h2 id="tr-titulo" className="tr-cabeca__titulo">
            {r.titulo}
          </h2>
          {intro && <p className="tr-cabeca__intro">{intro}</p>}
        </div>
        <div className="tr-cabeca__lado">
          <p className="tr-contagem" data-testid="treino-contagem" aria-live="polite">
            {r.feitas} de {r.total} tarefas feitas
          </p>
          {r.completoEm ? (
            <SeloDeSituacao situacao="ok" data-testid="treino-completo">
              Roteiro completo em {r.completoEm}
            </SeloDeSituacao>
          ) : (
            <SeloDeSituacao situacao="info">Em andamento</SeloDeSituacao>
          )}
          <Botao type="button" variante="secundario" onClick={imprimir}>
            Imprimir o roteiro
          </Botao>
        </div>
      </header>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <ol className="tr-lista">
        {tarefas.map((t, i) => {
          const marcada = r.tarefas.find((x) => x.codigo === t.codigo);
          return (
            <li key={t.codigo} className="tr-tarefa" data-testid={`tarefa-${t.codigo}`}>
              <details>
                <summary className="tr-tarefa__resumo">
                  <span className="tr-tarefa__numero">{i + 1}.</span>
                  <span className="tr-tarefa__titulo">{t.titulo}</span>
                  <SeloDeSituacao situacao={marcada?.feita ? "ok" : "inativo"}>{marcada?.feita ? "Feita" : "A fazer"}</SeloDeSituacao>
                </summary>
                <div className="tr-tarefa__corpo">
                  {t.antes && (
                    <p className="tr-tarefa__antes">
                      <strong>Antes:</strong> {t.antes}
                    </p>
                  )}
                  <ol className="tr-passos">
                    {t.passos.map((p, k) => (
                      <li key={k}>
                        <ComNegrito texto={p} />
                      </li>
                    ))}
                  </ol>
                  <p className="tr-tarefa__certo">
                    <strong>Como saber que deu certo:</strong> <ComNegrito texto={t.deuCerto} />
                  </p>
                  {t.erros.length > 0 && (
                    <dl className="tr-erros">
                      {t.erros.map((e, k) => (
                        <Fragment key={k}>
                          <dt>
                            <ComNegrito texto={e.problema} />
                          </dt>
                          <dd>
                            <ComNegrito texto={e.solucao} />
                          </dd>
                        </Fragment>
                      ))}
                    </dl>
                  )}
                </div>
              </details>
              <label className="tr-tarefa__feita">
                <input
                  type="checkbox"
                  aria-label={`Fiz a tarefa: ${t.titulo}`}
                  checked={marcada?.feita ?? false}
                  // Uma gravação por vez: a resposta de uma não passa por cima da outra.
                  disabled={gravando !== null}
                  onChange={(e) => void marcar(t.codigo, e.target.checked)}
                />
                <span>Fiz esta tarefa{marcada?.em ? ` (marcada em ${marcada.em})` : ""}</span>
              </label>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
