"use client";

/**
 * Escolher a tela de um tablet da cozinha (Geral, Por tipo, Elevador; decisão 0037). Grava na hora pela rota de
 * sempre (POST /api/estacoes/telas, estacoes.gerenciar). Veio da antiga tela Estações (decisão 0042, parte 8).
 */
import { useState } from "react";
import { Botao } from "@erp/interface";
import { chamar } from "../chamar";

type Tela = "tudo" | "geral" | "tipos" | "elevador";
export type TelaDaEstacao = { estacaoId: number; tela: Tela; tipos: number[] };
export type TipoDaEstacao = { id: number; nome: string; area: "cozinha" | "cafeteria"; ativo: boolean };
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

export type Estacao = {
  id: number;
  nome: string;
  pessoas: { id: number; nome: string; cargo: string; ativa: boolean }[];
};

export function EscolherTela({
  estacao,
  atual,
  tipos,
  podeGerenciar,
  aoSalvar,
  aoErrar,
}: {
  estacao: Estacao;
  atual: TelaDaEstacao;
  tipos: TipoDaEstacao[];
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
            <Botao variante="secundario" disabled={salvando || (tela === "tipos" && marcados.length === 0)} onClick={() => void salvar()}>
              Salvar a tela
            </Botao>
          </div>
        </fieldset>
      )}
    </div>
  );
}
