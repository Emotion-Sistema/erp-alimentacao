"use client";

/**
 * Conta do funcionário no caixa (E17 parte 4; RC-13 §3a; decisão 0038): o caixa digita o usuário do
 * funcionário, vê o extrato e o que ele deve e recebe a conta inteira ou em partes. Nunca mais do que deve.
 */
import { useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { BANDEIRAS, reais, type ExtratoDoFuncionario } from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { BotaoExemplos, Campo, Selecao } from "../../Campo";
import { novaChave } from "../../atendimento/acoes-do-pedido";
import { ExtratoDaConta } from "./ExtratoDaConta";
import { QuitacoesDoCaixa } from "./QuitacoesDoCaixa";

type Forma = "dinheiro" | "pix" | "debito" | "credito";
const FORMAS: [Forma, string][] = [
  ["dinheiro", "Dinheiro"],
  ["pix", "Pix"],
  ["debito", "Débito"],
  ["credito", "Crédito"],
];

export function ContaDoFuncionario() {
  const [versaoQuitacoes, setVersaoQuitacoes] = useState(0);
  const [login, setLogin] = useState("");
  const [extrato, setExtrato] = useState<ExtratoDoFuncionario | null>(null);
  const [forma, setForma] = useState<Forma>("dinheiro");
  const [valor, setValor] = useState("");
  const [recebido, setRecebido] = useState("");
  const [bandeira, setBandeira] = useState("");
  const [comprovante, setComprovante] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [chave, setChave] = useState(() => novaChave("caixa-conta-funcionario"));

  async function buscar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setOk("");
    const r = await chamar<ExtratoDoFuncionario>(`/api/caixa/funcionario?login=${encodeURIComponent(login.trim())}`);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setExtrato(r.dados);
    setValor(reais(r.dados.saldoCentavos).replace("R$ ", ""));
  }

  async function receber(e: FormEvent) {
    e.preventDefault();
    if (!extrato) return;
    setErro("");
    setOk("");
    const v = centavosDoTexto(valor);
    const rec = centavosDoTexto(recebido);
    if (!v) return setErro("Digite o valor em reais, como 50,00.");
    if (forma === "dinheiro" && (rec === null || rec < v)) return setErro("Digite quanto foi entregue (igual ou maior do que o valor).");
    const cartao = forma === "debito" || forma === "credito";
    if (cartao && (!bandeira || !comprovante.trim())) return setErro("Escolha a bandeira e digite o número do comprovante.");
    const r = await chamar<ExtratoDoFuncionario>("/api/caixa/funcionario/quitar", "POST", {
      funcionarioId: extrato.funcionarioId,
      forma,
      valorCentavos: v,
      ...(forma === "dinheiro" ? { recebidoCentavos: rec } : {}),
      ...(cartao ? { bandeira, comprovante: comprovante.trim() } : {}),
      chave,
    });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-conta-funcionario"));
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setExtrato(r.dados);
    setValor(reais(r.dados.saldoCentavos).replace("R$ ", ""));
    setRecebido("");
    setComprovante("");
    setOk(`Recebido ${reais(v)}${forma === "dinheiro" && rec && rec > v ? `. Troco: ${reais(rec - v)}` : ""}.`);
    setVersaoQuitacoes((x) => x + 1);
  }

  return (
    <>
      <h1>Conta do funcionário</h1>
      <p className="hor-tela__intro">Veja o que o funcionário deve e receba a conta dele, inteira ou em partes.</p>
      <BotaoExemplos />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      <form className="hor-form" onSubmit={(e) => void buscar(e)}>
        <Campo
          rotulo="Usuário do funcionário"
          explicacao="O usuário com que ele entra no sistema."
          exemplo="maria.atendente"
          required
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          data-testid="login-funcionario"
        />
        <div className="cadastros__botoes">
          <Botao type="submit" variante="secundario">
            Ver a conta
          </Botao>
        </div>
      </form>
      {extrato && (
        <section className="hor-secao" aria-labelledby="cf-conta" data-testid="conta-funcionario">
          <h2 id="cf-conta">
            {extrato.nome}: deve {reais(extrato.saldoCentavos)}
          </h2>
          {extrato.lancamentos.length > 0 ? (
            <ExtratoDaConta extrato={extrato} />
          ) : (
            <p className="hor-secao__intro">Os itens de cada compra ficam com o funcionário (Minha conta), o gerente e o financeiro.</p>
          )}
          {extrato.saldoCentavos > 0 && (
            <form className="hor-form" onSubmit={(e) => void receber(e)}>
              <h3>Receber</h3>
              <div className="balcao-chips" role="group" aria-label="Forma de pagamento">
                {FORMAS.map(([f, t]) => (
                  <button key={f} type="button" className="balcao-chip" aria-pressed={forma === f} onClick={() => setForma(f)}>
                    {t}
                  </button>
                ))}
              </div>
              <Campo rotulo="Valor (R$)" explicacao="Já vem com tudo o que ele deve. Para pagar parte, diminua." exemplo="50,00" inputMode="decimal" required value={valor} onChange={(e) => setValor(e.target.value)} data-testid="valor-quitar" />
              {forma === "dinheiro" && (
                <Campo rotulo="Entregou (R$)" explicacao="Quanto ele entregou em dinheiro. O sistema calcula o troco." exemplo="100,00" inputMode="decimal" required value={recebido} onChange={(e) => setRecebido(e.target.value)} data-testid="recebido-quitar" />
              )}
              {(forma === "debito" || forma === "credito") && (
                <>
                  <Selecao
                    rotulo="Bandeira"
                    explicacao="A bandeira do comprovante da maquininha."
                    exemplo="Visa"
                    opcoes={[{ valor: "", texto: "Escolha" }, ...BANDEIRAS.map((b) => ({ valor: b, texto: b }))]}
                    value={bandeira}
                    onChange={(e) => setBandeira(e.target.value)}
                  />
                  <Campo rotulo="Número do comprovante" explicacao="De 4 a 40 letras ou números." exemplo="123456" maxLength={40} required value={comprovante} onChange={(e) => setComprovante(e.target.value)} />
                </>
              )}
              <div className="cadastros__botoes">
                <Botao type="submit" data-testid="confirmar-quitar">
                  Receber
                </Botao>
              </div>
            </form>
          )}
        </section>
      )}
      <QuitacoesDoCaixa versao={versaoQuitacoes} />
    </>
  );
}
