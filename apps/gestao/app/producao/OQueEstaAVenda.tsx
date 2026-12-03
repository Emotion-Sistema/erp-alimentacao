"use client";

/**
 * "O que está à venda agora" na tela Produção (E12, RC-09, decisão 0033). Cada produto da loja com a
 * situação que o servidor calculou (estoque, "acabou" e horário). A cozinheira toca em "Acabou" quando
 * o produto acaba de verdade, mesmo que o sistema mostre saldo: ele sai de todos os canais e quem cuida
 * da área recebe o aviso para contar. "Voltou" devolve a decisão ao estoque. O servidor confere quem
 * pode (só a cozinheira) em cada toque. A lista se atualiza sozinha a cada 30 segundos.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import type { LinhaDoPainelDeVenda } from "@erp/dominio";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";

const ATUALIZAR_A_CADA_MS = 30_000;

const SITUACAO: Record<LinhaDoPainelDeVenda["situacao"], { texto: string; variante: "sucesso" | "alerta" | "perigo" | "neutro" }> = {
  disponivel: { texto: "À venda", variante: "sucesso" },
  ultimas: { texto: "Últimas unidades", variante: "alerta" },
  esgotado: { texto: "Esgotado no estoque", variante: "perigo" },
  acabou: { texto: "Acabou", variante: "perigo" },
  fora_do_horario: { texto: "Fora do horário", variante: "neutro" },
};

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

export function OQueEstaAVenda({ podeMarcar }: { podeMarcar: boolean }) {
  const [lista, setLista] = useState<LinhaDoPainelDeVenda[] | null>(null);
  const [erro, setErro] = useState("");
  const [feito, setFeito] = useState("");
  const [busca, setBusca] = useState("");
  const [so, setSo] = useState<"todos" | "fora">("todos");
  const [ocupado, setOcupado] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    const r = await chamar<LinhaDoPainelDeVenda[]>("/api/producao/venda");
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    void carregar();
    const relogio = setInterval(() => void carregar(), ATUALIZAR_A_CADA_MS);
    return () => clearInterval(relogio);
  }, [carregar]);

  async function marcar(l: LinhaDoPainelDeVenda, acao: "acabou" | "voltou") {
    setOcupado(l.produtoId);
    setFeito("");
    const r = await chamar(`/api/producao/${acao}`, "POST", { produtoId: l.produtoId });
    setOcupado(null);
    if (!r.ok) return setErro(r.mensagem);
    setFeito(acao === "acabou" ? `"${l.nome}" saiu de todos os canais. Quem cuida do estoque recebeu o aviso para contar.` : `"${l.nome}" voltou: o estoque decide de novo.`);
    await carregar();
  }

  const termo = semAcento(busca.trim());
  const todos = lista ?? [];
  const fora = todos.filter((l) => l.situacao !== "disponivel");
  const visiveis = (so === "fora" ? fora : todos).filter((l) => !termo || semAcento(l.nome).includes(termo));

  return (
    <section className="hor-secao prod-venda" aria-labelledby="prod-venda" data-testid="o-que-esta-a-venda">
      <h2 id="prod-venda">O que está à venda agora</h2>
      <p className="hor-secao__intro">
        O sistema tira do cardápio sozinho o que o estoque não cobre. Se acabar de verdade antes, toque em &quot;Acabou&quot;: o produto sai do
        salão e do delivery na hora.
      </p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {feito && (
        <Aviso tipo="sucesso" data-testid="venda-feito">
          {feito}
        </Aviso>
      )}
      {!lista && !erro && <p className="hor-vazio">Carregando…</p>}
      {lista && lista.length === 0 && <p className="hor-vazio">Nenhum produto à venda. Quem cuida dos cadastros ativa os produtos em Cadastros, Produtos.</p>}
      {todos.length > 0 && (
        <>
          <div className="balcao-barra">
            <div className="balcao-chips" role="group" aria-label="Quais produtos mostrar">
              <button type="button" className="balcao-chip" aria-pressed={so === "todos"} onClick={() => setSo("todos")}>
                Todos <em>{todos.length}</em>
              </button>
              <button type="button" className="balcao-chip" aria-pressed={so === "fora"} onClick={() => setSo("fora")}>
                Com aviso <em>{fora.length}</em>
              </button>
            </div>
            <div className="balcao-acoes">
              <label className="balcao-busca">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />
                </svg>
                <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar, ex.: frango" aria-label="Buscar produto à venda" />
              </label>
            </div>
          </div>
          {visiveis.length === 0 ? (
            <p className="hor-vazio">{so === "fora" && !termo ? "Tudo à venda agora." : `Nenhum produto com "${busca.trim()}".`}</p>
          ) : (
            <ul className="hor-cats" aria-label="Produtos da loja">
              {visiveis.map((l) => {
                const s = SITUACAO[l.situacao];
                return (
                  <li key={l.produtoId} className="hor-cats__item">
                  <article className="hor-cat" data-testid={`venda-${l.nome}`}>
                    <header className="hor-cat__cabeca">
                      <h3 className="hor-cat__nome">{l.nome}</h3>
                      <Selo variante={s.variante} data-testid="situacao-de-venda">
                        {s.texto}
                      </Selo>
                    </header>
                    <p className="hor-cat__descricao">
                      {l.categoria}.
                      {l.porcoes !== null && l.situacao !== "acabou" && ` O estoque dá para ${l.porcoes === 1 ? "1 porção" : `${l.porcoes} porções`}.`}
                      {l.acabou && ` Marcado por ${l.acabou.por} em ${formatarDataHora(l.acabou.em)}.`}
                    </p>
                    {podeMarcar && (
                      <div className="hor-cat__acoes">
                        {l.acabou ? (
                          <Botao variante="secundario" disabled={ocupado === l.produtoId} aria-label={`Voltou: ${l.nome}`} onClick={() => void marcar(l, "voltou")}>
                            Voltou
                          </Botao>
                        ) : (
                          <Botao variante="secundario" disabled={ocupado === l.produtoId} aria-label={`Acabou: ${l.nome}`} onClick={() => void marcar(l, "acabou")}>
                            Acabou
                          </Botao>
                        )}
                      </div>
                    )}
                  </article>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
