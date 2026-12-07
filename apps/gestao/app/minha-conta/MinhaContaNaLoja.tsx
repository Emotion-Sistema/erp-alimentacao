"use client";

/**
 * O que a pessoa comprou na conta do funcionário e quanto deve (E17, RC-13 §3a; decisão 0038), como um bloco largo de Minha
 * conta (modelo Configurações, decisão 0042, parte 11b). Só aparece quando há compras; o valor vem pronto do servidor
 * (centavos), só da própria pessoa (`GET /api/minha-conta/extrato`).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais, type ExtratoDoFuncionario } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { ExtratoDaConta } from "../caixa/funcionario/ExtratoDaConta";
import { Bloco } from "../configuracoes/contexto";

export function MinhaContaNaLoja() {
  const [extrato, setExtrato] = useState<ExtratoDoFuncionario | null>(null);
  const [erro, setErro] = useState("");
  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<ExtratoDoFuncionario>("/api/minha-conta/extrato");
    if (r.ok && r.dados) setExtrato(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);
  if (erro)
    return (
      <section className="cfg-cartao mc-cartao" aria-label="Compras na conta do funcionário">
        <div className="lp-estado mc-erro" data-testid="minha-conta-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void ler()}>
            Tentar de novo
          </Botao>
        </div>
      </section>
    );
  if (!extrato || extrato.lancamentos.length === 0) return null;
  return (
    <section className="cfg-cartao mc-cartao" aria-label="Compras na conta do funcionário" data-testid="minha-conta-na-loja">
      <Bloco id="compras" titulo="Compras na conta do funcionário" explicacao={`Você deve hoje: ${reais(extrato.saldoCentavos)}. Para pagar, procure o caixa.`} largo>
        <ExtratoDaConta extrato={extrato} />
      </Bloco>
    </section>
  );
}
