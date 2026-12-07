"use client";

/**
 * Aba "Cargos" de Funcionários (decisão 0042, parte 9; formato da imagem `cargos-v1`): a tabela "Pode / Não pode".
 * SÓ LEITURA. Os valores vêm prontos do servidor (`tabelaDeCargos`, montada da matriz `permissoes.ts`): esta tela não
 * decide nada. No computador, a tabela com um cargo por coluna (Colunas esconde cargos; a primeira coluna fica parada
 * ao rolar para o lado). No celular, escolhe-se um cargo nas abas e aparece a lista do que ele pode.
 */
import { useState } from "react";
import type { TabelaDeCargos } from "@erp/dominio/tabela-de-cargos";
import { AbasDeVisoes, BarraDaLista, BotaoColunas, BuscaDaLista, usarCelular, usarPreferenciaDaLista } from "../lista-padrao";

type Preferencias = { escondidos: string[]; cargoNoCelular: string };
const PADRAO: Preferencias = { escondidos: [], cargoNoCelular: "" };
function validar(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  return {
    escondidos: Array.isArray(x.escondidos) ? x.escondidos.filter((c): c is string => typeof c === "string").slice(0, 20) : [],
    cargoNoCelular: typeof x.cargoNoCelular === "string" ? x.cargoNoCelular : "",
  };
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

function Marca({ pode }: { pode: boolean }) {
  return (
    <span className="fun-pode" data-pode={pode ? "sim" : "nao"}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {pode ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <path d="M7 12h10" />}
      </svg>
      {pode ? "Pode" : "Não pode"}
    </span>
  );
}

export function TabelaDosCargos({ tabela, usuarioId }: { tabela: TabelaDeCargos; usuarioId: number }) {
  const [busca, setBusca] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`cargos.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const termo = semAcento(busca.trim());
  const grupos = tabela.grupos
    .map((g) => ({ ...g, linhas: g.linhas.filter((l) => !termo || semAcento(`${l.frase} ${g.nome}`).includes(termo)) }))
    .filter((g) => g.linhas.length > 0);
  const indices = tabela.cargos.map((c, i) => ({ ...c, i }));
  const visiveis = indices.filter((c) => !prefs.escondidos.includes(c.codigo));
  const doCelular = indices.find((c) => c.codigo === prefs.cargoNoCelular) ?? indices[0]!;
  const comSegundoFator = tabela.cargos.filter((c) => c.comSegundoFator).map((c) => c.nome);

  return (
    <section className="lp-tela fun-permissoes" aria-labelledby="titulo-permissoes">
      <header className="fun-permissoes__topo">
        <h2 id="titulo-permissoes">Permissões por cargo</h2>
        <p className="fun-suave">
          Só para ler: é o que o sistema deixa cada cargo fazer hoje, a mesma regra que ele confere a cada ação. Para mudar, fale com o
          responsável pelo sistema.
        </p>
        {comSegundoFator.length > 0 && <p className="fun-suave">Entram também com o código do aplicativo autenticador: {comSegundoFator.join(", ")}.</p>}
      </header>
      <BarraDaLista
        direita={
          !celular && (
            <BotaoColunas
              colunas={indices.map((c) => ({ id: c.codigo, titulo: c.nome, visivel: !prefs.escondidos.includes(c.codigo) }))}
              aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidos: visivel ? prefs.escondidos.filter((x) => x !== id) : [...prefs.escondidos, id] })}
            />
          )
        }
      >
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar o que a pessoa pode fazer" exemplo="Buscar uma permissão (ex.: marcar pago)" />
      </BarraDaLista>

      {grupos.length === 0 ? (
        <div className="hor-vazio lp-estado" data-testid="lista-vazia">
          <p>Nenhuma permissão com &quot;{busca.trim()}&quot;. Apague a busca.</p>
        </div>
      ) : celular ? (
        <>
          <AbasDeVisoes
            rotulo="Cargo"
            controla="permissoes-do-cargo"
            atual={doCelular.codigo}
            aoEscolher={(c) => setPrefs({ ...prefs, cargoNoCelular: c })}
            visoes={indices.map((c) => ({ id: c.codigo, nome: c.nome }))}
          />
          <div id="permissoes-do-cargo" className="fun-permissoes__celular" data-testid="permissoes-do-cargo">
            {grupos.map((g) => (
              <section key={g.nome} className="fun-permissoes__bloco">
                <h3>{g.nome}</h3>
                <ul>
                  {g.linhas.map((l) => (
                    <li key={l.id} data-acao={l.id}>
                      <span className="fun-permissoes__frase">
                        {l.frase}
                        {l.soQuemFaz && <span className="fun-permissoes__nota">Só quem faz o trabalho</span>}
                      </span>
                      <Marca pode={l.pode[doCelular.i]!} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      ) : (
        <div className="lp-lista fun-permissoes__cartao">
          <div className="lp-tabela-rolagem">
            <table className="lp-tabela fun-permissoes__tabela" aria-label="Permissões por cargo" data-testid="tabela-de-cargos">
              <thead>
                <tr>
                  <th scope="col">Permissão</th>
                  {visiveis.map((c) => (
                    <th key={c.codigo} scope="col" data-cargo={c.codigo}>
                      {c.nome}
                    </th>
                  ))}
                </tr>
              </thead>
              {grupos.map((g) => (
                <tbody key={g.nome}>
                  <tr className="fun-permissoes__grupo">
                    <th scope="colgroup" colSpan={visiveis.length + 1}>
                      {g.nome}
                    </th>
                  </tr>
                  {g.linhas.map((l) => (
                    <tr key={l.id} data-acao={l.id}>
                      <th scope="row" className="fun-permissoes__frase">
                        {l.frase}
                        {l.soQuemFaz && <span className="fun-permissoes__nota">Só quem faz o trabalho (nem os sócios)</span>}
                      </th>
                      {visiveis.map((c) => (
                        <td key={c.codigo} data-cargo={c.codigo}>
                          <Marca pode={l.pode[c.i]!} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
