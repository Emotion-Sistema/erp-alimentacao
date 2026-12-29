"use client";

/**
 * Escala de receita (E32 PR 2, decisão 0083), na gaveta da tela Calculadoras: a versão atual da ficha técnica multiplicada
 * para a quantidade que a pessoa quer fazer, item por item, e os ingredientes crus com os preparos abertos. Trocar o
 * rendimento da receita é simulação. Sem custo e sem gravar nada: a ficha não muda.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import type { TipoDeFicha, UnidadeDaFicha } from "@erp/dominio/fichas";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo, Selecao } from "../Campo";
import { EstadoDaLista } from "../lista-padrao";
import { JanelaModal } from "../pecas/JanelaModal";
import { TopoDaGaveta } from "../painel/Painel";
import { ResultadoNaTela } from "./ResultadoNaTela";
import { usarConta } from "./usarConta";

type Ficha = { id: number; tipo: TipoDeFicha; nome: string; unidadeRendimento: UnidadeDaFicha | null; rende: string | null };
const unidade = (f: Ficha | null) => (f?.tipo === "preparo" && f.unidadeRendimento ? f.unidadeRendimento : "porções");
const numero = (t: string) => t.replace(".", ",");

export function EscalaDeReceita({ aoFechar }: { aoFechar: () => void }) {
  const [fichas, setFichas] = useState<Ficha[] | null>(null);
  const [erroAoCarregar, setErroAoCarregar] = useState("");
  const [fichaId, setFichaId] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [rendeSimulado, setRendeSimulado] = useState("");
  const conta = usarConta("/api/calculadoras/escala");

  const carregar = async () => {
    setErroAoCarregar("");
    const r = await chamar<{ fichas: Ficha[] }>("/api/calculadoras/escala");
    if (r.ok && r.dados) setFichas(r.dados.fichas);
    else setErroAoCarregar(r.mensagem);
  };
  useEffect(() => {
    void carregar();
  }, []);

  const ficha = fichas?.find((f) => String(f.id) === fichaId) ?? null;
  const un = unidade(ficha);
  const calcular = (e: FormEvent) => {
    e.preventDefault();
    void conta.calcular({ fichaId: ficha ? ficha.id : null, quantidade, rendeSimulado: rendeSimulado || null });
  };

  return (
    <JanelaModal
      titulo="Escala de receita"
      tituloVisivel={<TopoDaGaveta olho="Calculadoras, Cozinha" titulo="Escala de receita" />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="calculadora-aberta-escala_de_receita"
      rodape={
        <Botao type="submit" form="form-escala" disabled={!fichas || conta.calculando}>
          {conta.calculando ? "Calculando..." : "Calcular"}
        </Botao>
      }
    >
      {!fichas ? (
        <EstadoDaLista carregando={!erroAoCarregar} erro={erroAoCarregar} vazio={null} textoCarregando="Carregando as fichas técnicas..." aoTentarDeNovo={() => void carregar()}>
          {null}
        </EstadoDaLista>
      ) : (
        <form id="form-escala" className="pn-detalhe" onSubmit={calcular} noValidate>
          <p>Quanto de cada ingrediente para fazer a quantidade que você quer, pela ficha técnica. A ficha não muda.</p>
          <BotaoExemplos />
          <Selecao
            rotulo="Ficha técnica"
            explicacao="A receita que você vai fazer (a versão atual da ficha)."
            exemplo="Bolo de cenoura (rende 10 porções)"
            value={fichaId}
            onChange={(e) => {
              setFichaId(e.target.value);
              conta.mudou();
            }}
            opcoes={[
              { valor: "", texto: fichas.length ? "Escolha a ficha" : "Nenhuma ficha com receita" },
              ...fichas.map((f) => ({ valor: String(f.id), texto: `${f.nome} (${f.rende ? `rende ${numero(f.rende)} ${unidade(f)}` : "sem rendimento cadastrado"})` })),
            ]}
            data-testid="escala-ficha"
          />
          <Campo
            rotulo={`Quanto fazer (${un})`}
            explicacao={`Quantas ${un === "porções" ? "porções" : `unidades de medida (${un})`} você quer fazer. Use vírgula para os decimais.`}
            exemplo="25"
            inputMode="decimal"
            autoComplete="off"
            sufixo={un}
            value={quantidade}
            onChange={(e) => {
              setQuantidade(e.target.value);
              conta.mudou();
            }}
            data-testid="escala-quantidade"
          />
          <Campo
            rotulo="Rendimento para simular (opcional)"
            explicacao="Deixe vazio para usar o rendimento da ficha. Com um número, a conta vira simulação."
            exemplo="12"
            inputMode="decimal"
            autoComplete="off"
            sufixo={un}
            value={rendeSimulado}
            onChange={(e) => {
              setRendeSimulado(e.target.value);
              conta.mudou();
            }}
            data-testid="escala-rende-simulado"
          />
          {conta.erro && <Aviso tipo="perigo">{conta.erro}</Aviso>}
          {conta.resultado && <ResultadoNaTela r={conta.resultado} />}
        </form>
      )}
    </JanelaModal>
  );
}
