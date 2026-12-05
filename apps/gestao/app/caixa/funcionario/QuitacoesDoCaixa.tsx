"use client";

/**
 * Quitações da conta do funcionário feitas neste caixa (E18 parte 4; decisão 0039), com o estorno da lançada
 * errada: motivo e senha de quem autoriza. O saldo do funcionário volta; em dinheiro, sai da gaveta.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { formatarDataHora } from "../../formatar";

type Quitacao = { id: number; funcionario: string; forma: string; valorCentavos: number; em: string; estornada: boolean };

export function QuitacoesDoCaixa({ versao }: { versao: number }) {
  const [lista, setLista] = useState<Quitacao[]>([]);
  const [aberta, setAberta] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  const carregar = useCallback(async () => {
    const r = await chamar<Quitacao[]>("/api/caixa/funcionario/quitacoes");
    if (r.ok && r.dados) setLista(r.dados);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar, versao]);

  async function estornar(e: FormEvent, q: Quitacao) {
    e.preventDefault();
    setErro("");
    const r = await chamar<Quitacao[]>("/api/caixa/funcionario/estornar-quitacao", "POST", { quitacaoId: q.id, motivo, autorizacao: { login, senha } });
    setSenha("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setLista(r.dados);
    setAberta(null);
    setMotivo("");
    setOk(`Quitação de ${q.funcionario} (${reais(q.valorCentavos)}) estornada. ${q.forma === "dinheiro" ? "Devolva o dinheiro: ele sai da sua gaveta." : "Desfaça também na maquininha ou no banco."}`);
  }

  if (lista.length === 0) return null;
  return (
    <section className="hor-secao" aria-labelledby="quit-caixa" data-testid="quitacoes-do-caixa">
      <h2 id="quit-caixa">Quitações feitas neste caixa</h2>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      <ul className="hor-cats">
        {lista.map((q) => (
          <li key={q.id} className="hor-cats__item">
            <div className="hor-cat">
              <span className="hor-cat__nome">
                {q.funcionario}: {reais(q.valorCentavos)} ({q.forma})
              </span>
              <span className="hor-cat__descricao">{q.estornada ? "Estornada" : `Às ${formatarDataHora(q.em)}`}</span>
              {!q.estornada && aberta !== q.id && (
                <span className="hor-cat__acoes">
                  <Botao variante="secundario" onClick={() => (setOk(""), setErro(""), setAberta(q.id))} aria-label={`Estornar a quitação de ${q.funcionario}`}>
                    Estornar
                  </Botao>
                </span>
              )}
            </div>
            {aberta === q.id && (
              <form className="hor-form" onSubmit={(e) => void estornar(e, q)} data-testid="estornar-quitacao">
                <Campo rotulo="Motivo" explicacao="Por que a quitação é desfeita." exemplo="Lançada no funcionário errado." required maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                <fieldset className="cx-autoriza">
                  <legend>Quem autoriza (supervisor ou gerente)</legend>
                  <Campo rotulo="Usuário de quem autoriza" explicacao="A pessoa digita o próprio usuário e a senha aqui." exemplo="maria.supervisora" autoComplete="off" required value={login} onChange={(e) => setLogin(e.target.value)} />
                  <Campo rotulo="Senha de quem autoriza" explicacao="A senha não fica guardada neste aparelho." exemplo="A senha de entrar no sistema." type="password" autoComplete="off" required value={senha} onChange={(e) => setSenha(e.target.value)} />
                </fieldset>
                {erro && <Aviso tipo="perigo">{erro}</Aviso>}
                <div className="cadastros__botoes">
                  <Botao type="button" variante="secundario" onClick={() => setAberta(null)}>
                    Cancelar
                  </Botao>
                  <Botao type="submit">Estornar a quitação</Botao>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
