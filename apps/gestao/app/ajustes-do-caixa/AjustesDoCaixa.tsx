"use client";

/**
 * Ajustes do caixa (E17, decisão 0038): limite de dinheiro na gaveta (acima dele a tela do caixa
 * sugere sangria), a lista de conferência do início do turno e os terminais (computadores do caixa).
 * Gerente geral, dono e administrador. Tudo fica com histórico; o servidor confere de novo.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais, type AjustesDoCaixa as Ajustes } from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { AreaDeTexto, BotaoExemplos, Campo } from "../Campo";

const emTexto = (c: number) => reais(c).replace("R$ ", "");

export function AjustesDoCaixa() {
  const [dados, setDados] = useState<Ajustes | null>(null);
  const [limite, setLimite] = useState("");
  const [lista, setLista] = useState("");
  const [terminal, setTerminal] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  const aplicar = useCallback((d: Ajustes) => {
    setDados(d);
    setLimite(emTexto(d.limiteGavetaCentavos));
    setLista(d.checklist.join("\n"));
  }, []);
  useEffect(() => {
    let vivo = true;
    void chamar<Ajustes>("/api/caixa/ajustes").then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) aplicar(r.dados);
      else setErro(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [aplicar]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setOk("");
    const c = centavosDoTexto(limite);
    if (c === null) return setErro("Digite o limite em reais, como 500,00.");
    const itens = lista
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const r = await chamar<Ajustes>("/api/caixa/ajustes", "POST", { limiteGavetaCentavos: c, checklist: itens });
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aplicar(r.dados);
    setOk("Ajustes do caixa salvos.");
  }

  async function criar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setOk("");
    const r = await chamar<{ id: number; nome: string }>("/api/caixa/terminais", "POST", { nome: terminal });
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setDados((d) => (d ? { ...d, terminais: [...d.terminais, r.dados!] } : d));
    setTerminal("");
    setOk(`Terminal ${r.dados.nome} criado.`);
  }

  async function desativar(t: { id: number; nome: string }) {
    setErro("");
    setOk("");
    if (!window.confirm(`Desativar o terminal ${t.nome}? Ele some da abertura do caixa; o histórico fica.`)) return;
    const r = await chamar<Ajustes>("/api/caixa/terminais/desativar", "POST", { terminalId: t.id });
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aplicar(r.dados);
    setOk(`Terminal ${t.nome} desativado.`);
  }

  return (
    <>
      <h1>Ajustes do caixa</h1>
      <p className="hor-tela__intro">Limite de dinheiro na gaveta, lista do início do turno e os computadores do caixa.</p>
      <BotaoExemplos />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {!dados && !erro && <p>Carregando...</p>}
      {dados && (
        <>
          <section className="hor-secao" aria-labelledby="aj-gaveta">
            <h2 id="aj-gaveta">Gaveta e lista do turno</h2>
            <form className="hor-form" onSubmit={(e) => void salvar(e)} data-testid="ajustes-caixa">
              <Campo
                rotulo="Limite da gaveta (R$)"
                explicacao="Quando o dinheiro na gaveta passa deste valor, a tela do caixa pede uma sangria."
                exemplo="500,00"
                inputMode="decimal"
                required
                value={limite}
                onChange={(e) => setLimite(e.target.value)}
                data-testid="limite-gaveta"
              />
              <AreaDeTexto
                rotulo="Lista do início do turno (um item por linha)"
                explicacao="O caixa confere cada item antes de abrir. Até 30 itens."
                exemplo="Conferir os horários do dia; maquininha ligada e com papel."
                rows={6}
                value={lista}
                onChange={(e) => setLista(e.target.value)}
                data-testid="lista-turno"
              />
              <div className="cadastros__botoes">
                <Botao type="submit">Salvar ajustes</Botao>
              </div>
            </form>
          </section>
          <section className="hor-secao" aria-labelledby="aj-terminais">
            <h2 id="aj-terminais">Terminais</h2>
            <p className="hor-secao__intro">Cada computador do caixa. Um caixa aberto por terminal e por pessoa.</p>
            <ul className="hor-cats" data-testid="terminais">
              {dados.terminais.map((t) => (
                <li key={t.id} className="hor-cats__item">
                  <div className="hor-cat">
                    <span className="hor-cat__nome">{t.nome}</span>
                    <span className="hor-cat__acoes">
                      <Botao variante="secundario" onClick={() => void desativar(t)}>
                        Desativar
                      </Botao>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <form className="hor-form" onSubmit={(e) => void criar(e)}>
              <Campo
                rotulo="Novo terminal"
                explicacao="O nome que o caixa escolhe ao abrir."
                exemplo="Caixa 2"
                maxLength={30}
                required
                value={terminal}
                onChange={(e) => setTerminal(e.target.value)}
                data-testid="novo-terminal"
              />
              <div className="cadastros__botoes">
                <Botao type="submit" variante="secundario">
                  Criar terminal
                </Botao>
              </div>
            </form>
          </section>
        </>
      )}
    </>
  );
}
