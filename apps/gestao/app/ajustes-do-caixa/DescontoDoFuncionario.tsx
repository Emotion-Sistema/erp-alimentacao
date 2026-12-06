"use client";

/** Percentual do desconto de funcionário (regra da casa, hoje 15%): só dono e administrador mudam. */
import { useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { chamar } from "../chamar";
import { Campo } from "../Campo";

type Dados = { porcento: number; podeMudar: boolean };

export function DescontoDoFuncionario() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => {
    void chamar<Dados>("/api/caixa/desconto-funcionario/config").then((r) => {
      if (r.ok && r.dados) {
        setDados(r.dados);
        setValor(String(r.dados.porcento));
      } else setErro(r.mensagem);
    });
  }, []);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setOk("");
    if (!/^\d{1,3}$/.test(valor.trim())) return setErro("Porcentagem inteira, de 1 a 100.");
    const r = await chamar<Dados>("/api/caixa/desconto-funcionario/config", "POST", { porcento: Number(valor) });
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setDados(r.dados);
    setOk("Desconto de funcionário salvo. Vale para os próximos descontos; os pedidos antigos não mudam.");
  }
  return (
    <section className="hor-secao" aria-labelledby="aj-func" data-testid="desconto-funcionario">
      <h2 id="aj-func">Desconto de funcionário</h2>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {dados && !dados.podeMudar && <p className="hor-secao__intro">Hoje: {dados.porcento}%. Só os sócios ou o administrador mudam.</p>}
      {dados?.podeMudar && (
        <form className="hor-form" onSubmit={(e) => void salvar(e)}>
          <Campo rotulo="Porcentagem (%)" explicacao="O desconto que todo funcionário tem nos produtos da loja." exemplo="15" inputMode="numeric" maxLength={3} value={valor} onChange={(e) => setValor(e.target.value)} data-testid="porcento-funcionario" />
          <div className="cadastros__botoes">
            <Botao type="submit" variante="secundario">
              Salvar desconto
            </Botao>
          </div>
        </form>
      )}
    </section>
  );
}
