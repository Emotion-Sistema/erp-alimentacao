"use client";

/**
 * Consumo dos funcionários no mês (E17 parte 4; RC-13 §3a; decisão 0038): compras com desconto de
 * funcionário, o desconto, o que foi para a conta, o que foi quitado e o saldo de hoje. Gestor e financeiro.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Celula, Tabela } from "@erp/interface";
import { reais, type ConsumoDoFuncionario } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo } from "../Campo";

const mesAtual = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);

export function ConsumoDosFuncionarios() {
  const [mes, setMes] = useState(mesAtual);
  const [linhas, setLinhas] = useState<ConsumoDoFuncionario[] | null>(null);
  const [erro, setErro] = useState("");
  const carregar = useCallback(async (m: string) => {
    const r = await chamar<ConsumoDoFuncionario[]>(`/api/funcionarios/consumo?mes=${encodeURIComponent(m)}`);
    if (r.ok && r.dados) {
      setLinhas(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    if (/^\d{4}-\d{2}$/.test(mes)) void carregar(mes);
  }, [mes, carregar]);
  const soma = (f: (x: ConsumoDoFuncionario) => number) => (linhas ?? []).reduce((t, x) => t + f(x), 0);

  return (
    <>
      <h1>Consumo dos funcionários</h1>
      <p className="hor-tela__intro">O que cada funcionário consumiu com desconto no mês, o que ficou na conta dele e o que já pagou.</p>
      <BotaoExemplos />
      <Campo rotulo="Mês" explicacao="Escolha o mês do relatório." exemplo="2026-12" type="month" value={mes} onChange={(e) => setMes(e.target.value)} data-testid="mes" />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {!linhas && !erro && <p>Carregando...</p>}
      {linhas && linhas.length === 0 && <p className="hor-vazio">Nenhum consumo de funcionário neste mês.</p>}
      {linhas && linhas.length > 0 && (
        <Tabela data-testid="consumo">
          <thead>
            <tr>
              <th scope="col">Funcionário</th>
              <th scope="col">Compras</th>
              <th scope="col">Consumo</th>
              <th scope="col">Desconto</th>
              <th scope="col">Na conta</th>
              <th scope="col">Pagou da conta</th>
              <th scope="col">Deve hoje</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((x) => (
              <tr key={x.funcionarioId}>
                <Celula rotulo="Funcionário">{x.nome}</Celula>
                <Celula rotulo="Compras">{x.compras}</Celula>
                <Celula rotulo="Consumo">{reais(x.consumoCentavos)}</Celula>
                <Celula rotulo="Desconto">{reais(x.descontoCentavos)}</Celula>
                <Celula rotulo="Na conta">{reais(x.naContaCentavos)}</Celula>
                <Celula rotulo="Pagou da conta">{reais(x.quitadoCentavos)}</Celula>
                <Celula rotulo="Deve hoje">{reais(x.saldoCentavos)}</Celula>
              </tr>
            ))}
            <tr>
              <Celula rotulo="Funcionário">
                <strong>Total</strong>
              </Celula>
              <Celula rotulo="Compras">{soma((x) => x.compras)}</Celula>
              <Celula rotulo="Consumo">{reais(soma((x) => x.consumoCentavos))}</Celula>
              <Celula rotulo="Desconto">{reais(soma((x) => x.descontoCentavos))}</Celula>
              <Celula rotulo="Na conta">{reais(soma((x) => x.naContaCentavos))}</Celula>
              <Celula rotulo="Pagou da conta">{reais(soma((x) => x.quitadoCentavos))}</Celula>
              <Celula rotulo="Deve hoje">{reais(soma((x) => x.saldoCentavos))}</Celula>
            </tr>
          </tbody>
        </Tabela>
      )}
    </>
  );
}
