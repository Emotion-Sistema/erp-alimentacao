"use client";

/**
 * Produção ao vivo na gestão (E14): os cartões andam sozinhos entre Na fila, Em preparo e Pronto (a cada
 * 3 s). Só para ver: quem toca é a cozinha, no tablet da estação.
 * Visual novo (decisão 0042, parte 12b): o que cada coluna quer dizer fica embaixo do nome dela (antes, numa legenda à
 * parte), o cartão atrasado ou perto do prazo leva a palavra num selo, e o erro tem "Tentar de novo".
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { corDoItem, NOME_DA_SITUACAO, ORDEM_DA_SITUACAO, type CartaoNaTela, type FilaDaTela, type Situacao } from "@erp/dominio/producao";
import { chamar } from "../chamar";

const ETAPAS = [
  { chave: "fila", nome: "Na fila", legenda: "Esperando começar.", icone: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2" },
  { chave: "preparo", nome: "Em preparo", legenda: "A cozinha está fazendo.", icone: "M12 3c2 3 5 4.5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.5 1.5 1.5 2.5 3 2.5-1-2-1-4.5 0-7z" },
  { chave: "pronto", nome: "Pronto", legenda: "Chamar o atendente.", icone: "M5 12l5 5 9-10" },
] as const;
type Etapa = (typeof ETAPAS)[number]["chave"];

function Desenho({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="prod-icone">
      <path d={d} />
    </svg>
  );
}

const mmss = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** A etapa do cartão é a do item mais atrasado (o que ainda não andou). */
function etapaDoCartao(c: CartaoNaTela): { etapa: Etapa; situacao: Situacao } | null {
  const itens = c.itens.filter((i) => !i.cancelado && i.situacao !== "enviado");
  if (!itens.length) return null;
  const s = itens.reduce((a, b) => (ORDEM_DA_SITUACAO[b.situacao] < ORDEM_DA_SITUACAO[a.situacao] ? b : a)).situacao;
  return { etapa: s === "novo" || s === "fila" ? "fila" : s === "preparo" ? "preparo" : "pronto", situacao: s };
}

export function PainelDaProducao() {
  const [fila, setFila] = useState<FilaDaTela | null>(null);
  const [desvio, setDesvio] = useState(0);
  const [agora, setAgora] = useState(() => Date.now());
  const [erro, setErro] = useState("");

  const carregar = useCallback(async () => {
    const r = await chamar<FilaDaTela>("/api/producao/painel");
    if (r.ok && r.dados) {
      setDesvio(Date.parse(r.dados.agora) - Date.now());
      setFila(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), 3_000);
    const r = setInterval(() => setAgora(Date.now()), 1_000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [carregar]);

  const hora = agora + desvio;
  const porEtapa = new Map<Etapa, { c: CartaoNaTela; situacao: Situacao }[]>(ETAPAS.map((e) => [e.chave, []]));
  for (const c of fila?.cartoes ?? []) {
    const e = etapaDoCartao(c);
    if (e) porEtapa.get(e.etapa)!.push({ c, situacao: e.situacao });
  }

  return (
    <>
      {erro && (
        <div className="lp-estado" data-testid="producao-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      <div className="prod-colunas">
        {ETAPAS.map((e) => {
          const lista = porEtapa.get(e.chave)!;
          return (
            <section key={e.chave} className="prod-coluna" aria-labelledby={`prod-${e.chave}`} data-testid={`coluna-${e.chave}`}>
              <h2 id={`prod-${e.chave}`} className={`prod-etapa prod-etapa--${e.chave} prod-coluna__cab`}>
                <Desenho d={e.icone} />
                {e.nome}
                <span className="prod-coluna__qtd">{lista.length}</span>
              </h2>
              <p className="prod-coluna__legenda">{e.legenda}</p>
              {!fila ? (
                <p className="prod-vazio" aria-busy="true">
                  Carregando…
                </p>
              ) : lista.length === 0 ? (
                <p className="prod-vazio">Nenhum pedido aqui agora.</p>
              ) : (
                lista.map(({ c, situacao }) => {
                  const cores = c.itens.filter((i) => !i.cancelado).map((i) => corDoItem(i, hora));
                  const tempo = cores.includes("vermelho") ? "atraso" : cores.includes("amarelo") ? "atencao" : "";
                  return (
                    <article key={c.ticketId} className={`prod-tk prod-tk--${e.chave}${tempo ? ` prod-tk--${tempo}` : ""}`} aria-label={`${c.rotulo}, ${c.tipoProducao}`}>
                      <div className="prod-tk__l1">
                        <b>{c.rotulo}</b>
                        <span>{c.tipoProducao}</span>
                      </div>
                      {tempo && (
                        <SeloDeSituacao situacao={tempo === "atraso" ? "urgente" : "atencao"} className="prod-tk__selo">
                          {tempo === "atraso" ? "Atrasado" : "Perto do prazo"}
                        </SeloDeSituacao>
                      )}
                      <ul>
                        {c.itens.map((i) => (
                          <li key={i.id} className={i.cancelado ? "prod-tk__tirado" : undefined}>
                            {i.quantidade}× {i.descricao}
                            {i.alerta && (
                              <strong className="prod-tk__alerta" role="note">
                                {i.alerta}
                              </strong>
                            )}
                            <small>{i.cancelado ? "tirado do pedido" : NOME_DA_SITUACAO[i.situacao]}</small>
                          </li>
                        ))}
                      </ul>
                      <div className="prod-tk__tempo">
                        <small>{tempo === "atraso" ? "Atrasado" : situacao === "novo" ? "Chegou, ninguém tocou" : "Pedido há"}</small>
                        <b>{mmss((hora - Date.parse(c.criadoEm)) / 1000)}</b>
                      </div>
                    </article>
                  );
                })
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
