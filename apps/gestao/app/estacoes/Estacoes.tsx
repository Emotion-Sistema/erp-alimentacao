"use client";

import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Cartao, Etiqueta } from "@erp/interface";
import { BotaoExemplos, Campo } from "../Campo";
import { chamar } from "../chamar";

type Tela = "tudo" | "geral" | "tipos" | "elevador";
type TelaDaEstacao = { estacaoId: number; tela: Tela; tipos: number[] };
type TipoDeProducao = { id: number; nome: string; area: "cozinha" | "cafeteria"; ativo: boolean };
const NOME_DA_TELA: Record<Tela, string> = {
  tudo: "Tudo (ainda não escolhida)",
  geral: "Geral da cozinha",
  tipos: "Por tipo de produto",
  elevador: "Elevador",
};
const EXPLICACAO_DA_TELA: Record<Tela, string> = {
  tudo: "Mostra todos os pedidos, da cozinha e da cafeteria.",
  geral: "Todos os pedidos da cozinha (a cafeteria tem a tela dela).",
  tipos: "Só os tipos marcados abaixo. Para a cafeteria, marque o tipo da cafeteria.",
  elevador: "Os pedidos da cozinha por mesa, com o botão Enviar quando estão prontos.",
};

type Estacao = {
  id: number;
  nome: string;
  pessoas: { id: number; nome: string; cargo: string; ativa: boolean }[];
};

export function Estacoes({ podeGerenciar }: { podeGerenciar: boolean }) {
  const [lista, setLista] = useState<Estacao[] | null>(null);
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const [revogando, setRevogando] = useState<number | null>(null);
  const [telas, setTelas] = useState<Map<number, TelaDaEstacao>>(new Map());
  const [tipos, setTipos] = useState<TipoDeProducao[]>([]);

  const carregar = useCallback(async () => {
    const r = await chamar<Estacao[]>("/api/estacoes");
    if (r.ok && r.dados) setLista(r.dados);
    else setMensagem({ tipo: "perigo", texto: r.mensagem });
    const t = await chamar<TelaDaEstacao[]>("/api/estacoes/telas");
    if (t.ok && t.dados) setTelas(new Map(t.dados.map((x) => [x.estacaoId, x])));
    const tp = await chamar<TipoDeProducao[]>("/api/cadastros/tipos-producao");
    if (tp.ok && tp.dados) setTipos(tp.dados.filter((x) => x.ativo));
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function cadastrar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setMensagem(null);
    const nome = String(new FormData(form).get("nome") ?? "");
    const r = await chamar("/api/estacoes", "POST", { nome });
    if (r.ok) {
      // O servidor encerra o seu acesso neste aparelho: a partir de agora ele é só a estação.
      window.location.assign("/estacao");
    } else setMensagem({ tipo: "perigo", texto: r.mensagem });
  }

  async function revogar(id: number) {
    setMensagem(null);
    const r = await chamar(`/api/estacoes/${id}/revogar`, "POST");
    setRevogando(null);
    if (r.ok) {
      setMensagem({ tipo: "sucesso", texto: "Estação desligada." });
      await carregar();
    } else setMensagem({ tipo: "perigo", texto: r.mensagem });
  }

  return (
    <>
      <h1>Estações da cozinha</h1>
      <BotaoExemplos />
      <p>Cada estação é um tablet da cozinha. Aqui você vê quem está em cada uma.</p>
      <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
      {podeGerenciar && (
        <Cartao>
          <h2>Cadastrar ESTE aparelho como estação</h2>
          <p>Faça isso no próprio tablet da cozinha. Ao cadastrar, o seu acesso neste aparelho é encerrado e ele passa a mostrar a tela da estação.</p>
          <form onSubmit={cadastrar} noValidate>
            <Campo
              rotulo="Nome da estação (ex.: Cozinha 1)"
              explicacao="O nome que aparece para a equipe. Use algo que diga onde fica o tablet."
              exemplo="Cozinha 1, Chapa, Bar."
              name="nome" autoComplete="off" required />
            <Botao type="submit">Cadastrar ESTE aparelho como estação</Botao>
          </form>
        </Cartao>
      )}
      {!lista ? (
        <p>Carregando...</p>
      ) : lista.length === 0 ? (
        <p>Nenhuma estação cadastrada ainda.</p>
      ) : (
        <ul className="lista-simples">
          {lista.map((e) => (
            <li key={e.id}>
              <Cartao data-testid={`estacao-${e.nome}`}>
                <h2>{e.nome}</h2>
                {e.pessoas.length === 0 ? (
                  <p>Ninguém está nesta estação agora.</p>
                ) : (
                  <ul className="lista-simples">
                    {e.pessoas.map((p) => (
                      <li key={p.id} className={p.ativa ? "pessoa-ativa" : undefined}>
                        {p.nome} {p.ativa && <Etiqueta tipo="sucesso">Ativa agora</Etiqueta>}
                      </li>
                    ))}
                  </ul>
                )}
                <EscolherTela
                  estacao={e}
                  atual={telas.get(e.id) ?? { estacaoId: e.id, tela: "tudo", tipos: [] }}
                  tipos={tipos}
                  podeGerenciar={podeGerenciar}
                  aoSalvar={async (texto) => {
                    setMensagem({ tipo: "sucesso", texto });
                    await carregar();
                  }}
                  aoErrar={(texto) => setMensagem({ tipo: "perigo", texto })}
                />
                {podeGerenciar &&
                  (revogando === e.id ? (
                    <Aviso tipo="atencao">
                      <p>Desligar a estação tira o acesso deste tablet na hora. Confirmar?</p>
                      <Botao variante="perigo" onClick={() => void revogar(e.id)}>
                        Sim, desligar {e.nome}
                      </Botao>{" "}
                      <Botao variante="secundario" onClick={() => setRevogando(null)}>
                        Cancelar
                      </Botao>
                    </Aviso>
                  ) : (
                    <Botao variante="perigo" onClick={() => setRevogando(e.id)}>
                      Desligar estação
                    </Botao>
                  ))}
              </Cartao>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function EscolherTela({
  estacao,
  atual,
  tipos,
  podeGerenciar,
  aoSalvar,
  aoErrar,
}: {
  estacao: Estacao;
  atual: TelaDaEstacao;
  tipos: TipoDeProducao[];
  podeGerenciar: boolean;
  aoSalvar: (texto: string) => Promise<void>;
  aoErrar: (texto: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [tela, setTela] = useState<Tela>(atual.tela);
  const [marcados, setMarcados] = useState<number[]>(atual.tipos);
  const [salvando, setSalvando] = useState(false);
  const nomes = atual.tipos.map((id) => tipos.find((t) => t.id === id)?.nome ?? `tipo ${id}`).join(", ");

  async function salvar() {
    setSalvando(true);
    const r = await chamar("/api/estacoes/telas", "POST", { estacaoId: estacao.id, tela, tipos: tela === "tipos" ? marcados : [] });
    setSalvando(false);
    if (!r.ok) return aoErrar(r.mensagem);
    setAberto(false);
    await aoSalvar(`Tela de ${estacao.nome}: ${NOME_DA_TELA[tela]}. O tablet muda sozinho em alguns segundos.`);
  }

  return (
    <div className="estacao-tela">
      <p>
        <strong>Tela:</strong> {NOME_DA_TELA[atual.tela]}
        {atual.tela === "tipos" && nomes ? ` (${nomes})` : ""}
      </p>
      {podeGerenciar && !aberto && (
        <Botao
          variante="secundario"
          onClick={() => {
            setTela(atual.tela);
            setMarcados(atual.tipos);
            setAberto(true);
          }}
        >
          Escolher a tela
        </Botao>
      )}
      {aberto && (
        <fieldset className="estacao-tela__escolha">
          <legend>O que o tablet {estacao.nome} mostra</legend>
          {(Object.keys(NOME_DA_TELA) as Tela[]).map((t) => (
            <label key={t} className="estacao-tela__opcao">
              <input type="radio" name={`tela-${estacao.id}`} value={t} checked={tela === t} onChange={() => setTela(t)} />
              <span>
                <strong>{NOME_DA_TELA[t]}</strong>
                <small>{EXPLICACAO_DA_TELA[t]}</small>
              </span>
            </label>
          ))}
          {tela === "tipos" && (
            <div className="estacao-tela__tipos" role="group" aria-label="Tipos desta tela">
              {tipos.length === 0 && <p>Nenhum tipo de produção cadastrado. Cadastre em Tipos de produção.</p>}
              {tipos.map((t) => (
                <label key={t.id} className="estacao-tela__opcao">
                  <input
                    type="checkbox"
                    checked={marcados.includes(t.id)}
                    onChange={(ev) => setMarcados(ev.target.checked ? [...marcados, t.id] : marcados.filter((x) => x !== t.id))}
                  />
                  <span>
                    {t.nome} <small>{t.area === "cafeteria" ? "cafeteria" : "cozinha"}</small>
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="estacao-tela__botoes">
            <Botao variante="secundario" onClick={() => setAberto(false)}>
              Cancelar
            </Botao>
            <Botao disabled={salvando || (tela === "tipos" && marcados.length === 0)} onClick={() => void salvar()}>
              Salvar a tela
            </Botao>
          </div>
        </fieldset>
      )}
    </div>
  );
}
