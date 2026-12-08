"use client";

/**
 * Quitações da conta do funcionário feitas neste caixa (E18 parte 4; decisão 0039), com o estorno da lançada
 * errada: motivo e senha de quem autoriza. O saldo do funcionário volta; em dinheiro, sai da gaveta.
 *
 * Layout novo (decisão 0042, parte 12a): a lista num bloco, com o selo "Estornada" (cinza, com a palavra), e o estorno
 * na gaveta (no celular, folha de baixo), com o "Estornar a quitação" no rodapé. A mesma rota e o mesmo corpo de antes.
 *
 * Conferência final (0042, grupo B): a leitura que falha não some calada; o bloco aparece com o aviso e "Tentar de novo"
 * (numa releitura que falha, a lista que já estava fica).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { chamar } from "../../chamar";
import { AjudaRecolhida, Campo } from "../../Campo";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { formatarDataHora } from "../../formatar";

type Quitacao = { id: number; funcionario: string; forma: string; valorCentavos: number; em: string; estornada: boolean };

export function QuitacoesDoCaixa({ versao }: { versao: number }) {
  const [lista, setLista] = useState<Quitacao[]>([]);
  const [aberta, setAberta] = useState<Quitacao | null>(null);
  const [ok, setOk] = useState("");
  const [erro, setErro] = useState("");

  const carregar = useCallback(async () => {
    const r = await chamar<Quitacao[]>("/api/caixa/funcionario/quitacoes");
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar, versao]);

  if (lista.length === 0 && !erro) return null;
  return (
    <section className="hor-secao cx-quitacoes" aria-labelledby="quit-caixa" data-testid="quitacoes-do-caixa">
      <h2 id="quit-caixa">
        Quitações feitas neste caixa {lista.length > 0 && <span className="lp-contagem">{lista.length}</span>}
      </h2>
      {erro && (
        <div className="lp-estado" data-testid="quitacoes-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {lista.length > 0 && (
        <ul className="hor-cats">
          {lista.map((q) => (
            <li key={q.id} className="hor-cats__item">
              <div className={q.estornada ? "hor-cat hor-cat--inativa" : "hor-cat"}>
                <span className="hor-cat__nome">
                  {q.funcionario}: {reais(q.valorCentavos)} ({q.forma})
                </span>
                <span className="hor-cat__descricao">{q.estornada ? <SeloDeSituacao situacao="inativo">Estornada</SeloDeSituacao> : `Às ${formatarDataHora(q.em)}`}</span>
                {!q.estornada && (
                  <span className="hor-cat__acoes">
                    <Botao variante="secundario" onClick={() => (setOk(""), setAberta(q))} aria-label={`Estornar a quitação de ${q.funcionario}`}>
                      Estornar
                    </Botao>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {aberta && (
        <GavetaDoEstorno
          quitacao={aberta}
          aoFechar={() => setAberta(null)}
          aoEstornar={(nova, texto) => {
            setLista(nova);
            setAberta(null);
            setOk(texto);
          }}
        />
      )}
    </section>
  );
}

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

function GavetaDoEstorno({ quitacao: q, aoFechar, aoEstornar }: { quitacao: Quitacao; aoFechar: () => void; aoEstornar: (lista: Quitacao[], texto: string) => void }) {
  const [sujo, setSujo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  // Trava contra clique duplo: a ref vale já no segundo clique, antes de a tela desabilitar o botão.
  const trava = useRef(false);
  const idDoForm = useId();

  async function estornar(e: FormEvent) {
    e.preventDefault();
    if (trava.current) return;
    trava.current = true;
    setGravando(true);
    setErro("");
    const r = await chamar<Quitacao[]>("/api/caixa/funcionario/estornar-quitacao", "POST", { quitacaoId: q.id, motivo, autorizacao: { login, senha } }).finally(() => {
      trava.current = false;
      setGravando(false);
    });
    setSenha("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoEstornar(
      r.dados,
      `Quitação de ${q.funcionario} (${reais(q.valorCentavos)}) estornada. ${q.forma === "dinheiro" ? "Devolva o dinheiro: ele sai da sua gaveta." : "Desfaça também na maquininha ou no banco."}`,
    );
  }

  return (
    <JanelaModal
      titulo={`Estornar a quitação de ${q.funcionario}`}
      className="lp-gaveta cx-gaveta"
      tituloVisivel={
        <>
          <span className="cx-gaveta__olho">Conta do funcionário</span>
          <span className="cx-gaveta__titulo">Estornar a quitação</span>
          <span className="cx-gaveta__apoio">
            {q.funcionario}: {reais(q.valorCentavos)} ({q.forma})
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando} data-testid="confirmar-estorno-quitacao">
            {gravando ? "Estornando..." : "Estornar a quitação"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-estornar-quitacao"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void estornar(e)} data-testid="estornar-quitacao">
          <p className="cx-nota">{q.forma === "dinheiro" ? "Em dinheiro: o valor sai da sua gaveta e volta para a conta do funcionário." : "Desfaça também na maquininha ou no banco. O valor volta para a conta do funcionário."}</p>
          <Campo rotulo="Motivo" explicacao="Por que a quitação é desfeita." exemplo="Lançada no funcionário errado." required maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <fieldset className="cx-autoriza">
            <legend>Quem autoriza (supervisor ou gerente)</legend>
            <Campo rotulo="Usuário de quem autoriza" explicacao="A pessoa digita o próprio usuário e a senha aqui." exemplo="maria.supervisora" autoComplete="off" required value={login} onChange={(e) => setLogin(e.target.value)} />
            <Campo rotulo="Senha de quem autoriza" explicacao="A senha não fica guardada neste aparelho." exemplo="A senha de entrar no sistema." type="password" autoComplete="off" required value={senha} onChange={(e) => setSenha(e.target.value)} />
          </fieldset>
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
