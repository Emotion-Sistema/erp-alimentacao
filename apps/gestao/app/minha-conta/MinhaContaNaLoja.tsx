"use client";

/** O que a pessoa comprou na conta do funcionário e quanto deve (E17, RC-13 §3a; decisão 0038). */
import { useEffect, useState } from "react";
import { Aviso } from "@erp/interface";
import { reais, type ExtratoDoFuncionario } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { ExtratoDaConta } from "../caixa/funcionario/ExtratoDaConta";

export function MinhaContaNaLoja() {
  const [extrato, setExtrato] = useState<ExtratoDoFuncionario | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    void chamar<ExtratoDoFuncionario>("/api/minha-conta/extrato").then((r) => (r.ok && r.dados ? setExtrato(r.dados) : setErro(r.mensagem)));
  }, []);
  if (erro) return <Aviso tipo="perigo">{erro}</Aviso>;
  if (!extrato || extrato.lancamentos.length === 0) return null;
  return (
    <section className="hor-secao" aria-labelledby="mc-loja" data-testid="minha-conta-na-loja">
      <h2 id="mc-loja">Compras na conta do funcionário</h2>
      <p className="hor-secao__intro">Você deve hoje: {reais(extrato.saldoCentavos)}. Para pagar, procure o caixa.</p>
      <ExtratoDaConta extrato={extrato} />
    </section>
  );
}
