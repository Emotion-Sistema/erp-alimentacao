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
import { DescontoDoFuncionario } from "./DescontoDoFuncionario";

const emTexto = (c: number) => reais(c).replace("R$ ", "");

export function AjustesDoCaixa() {
  const [dados, setDados] = useState<Ajustes | null>(null);
  const [limite, setLimite] = useState("");
  const [tolerancia, setTolerancia] = useState("");
  const [lista, setLista] = useState("");
  const [terminal, setTerminal] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [desfazer, setDesfazer] = useState<{ id: number; nome: string } | null>(null);

  const aplicar = useCallback((d: Ajustes) => {
    setDados(d);
    setLimite(emTexto(d.limiteGavetaCentavos));
    setTolerancia(emTexto(d.toleranciaCentavos));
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
    const t = centavosDoTexto(tolerancia);
    if (t === null) return setErro("Digite a tolerância em reais, como 2,00.");
    const itens = lista
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const r = await chamar<Ajustes>("/api/caixa/ajustes", "POST", { limiteGavetaCentavos: c, toleranciaCentavos: t, checklist: itens });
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
    setDesfazer(null);
    setTerminal("");
    setOk(`Terminal ${r.dados.nome} criado.`);
  }

  async function mudar(t: { id: number; nome: string }, ativo: boolean) {
    setErro("");
    setOk("");
    setDesfazer(null);
    const r = await chamar<Ajustes>("/api/caixa/terminais/ativo", "POST", { terminalId: t.id, ativo });
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aplicar(r.dados);
    setOk(ativo ? `Terminal ${t.nome} reativado.` : `Terminal ${t.nome} desativado: não aparece mais na abertura do caixa.`);
    if (!ativo) setDesfazer(t);
  }

  return (
    <>
      <h1>Ajustes do caixa</h1>
      <p className="hor-tela__intro">Limite de dinheiro na gaveta, tolerância do fechamento, lista do início do turno e os computadores do caixa.</p>
      <BotaoExemplos />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && (
        <Aviso tipo="sucesso">
          {ok}{" "}
          {desfazer && (
            <Botao variante="secundario" onClick={() => void mudar(desfazer, true)}>
              Desfazer
            </Botao>
          )}
        </Aviso>
      )}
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
              <Campo
                rotulo="Tolerância do fechamento (R$)"
                explicacao="Diferença entre o contado e o esperado que o sistema aceita sozinho. Acima dela, a gerência e os sócios recebem um alerta e o fechamento espera a sua conferência."
                exemplo="2,00"
                inputMode="decimal"
                required
                value={tolerancia}
                onChange={(e) => setTolerancia(e.target.value)}
                data-testid="tolerancia"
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
          <DescontoDoFuncionario />
          <section className="hor-secao" aria-labelledby="aj-terminais">
            <h2 id="aj-terminais">Terminais</h2>
            <p className="hor-secao__intro">Cada computador do caixa. Um caixa aberto por terminal e por pessoa.</p>
            <ul className="hor-cats" data-testid="terminais">
              {dados.terminais.map((t) => (
                <li key={t.id} className="hor-cats__item">
                  <div className="hor-cat">
                    <span className="hor-cat__nome">{t.nome}</span>
                    <span className="hor-cat__acoes">
                      <Botao variante="secundario" aria-label={`Desativar o terminal ${t.nome}`} onClick={() => void mudar(t, false)}>
                        Desativar
                      </Botao>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            {dados.desativados.length > 0 && (
              <>
                <h3>Desativados</h3>
                <ul className="hor-cats" data-testid="terminais-desativados">
                  {dados.desativados.map((t) => (
                    <li key={t.id} className="hor-cats__item">
                      <div className="hor-cat hor-cat--inativa">
                        <span className="hor-cat__nome">{t.nome}</span>
                        <span className="hor-cat__acoes">
                          <Botao variante="secundario" aria-label={`Reativar o terminal ${t.nome}`} onClick={() => void mudar(t, true)}>
                            Reativar
                          </Botao>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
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
