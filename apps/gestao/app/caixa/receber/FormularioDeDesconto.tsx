"use client";

/** Desconto, cortesia, desconto de funcionário e convênio. Passo da gaveta da conta (JanelaDaConta). */
import { useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais, type ContaNoCaixa } from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { QUEM_DIGITA_O_CODIGO_NO_DESCONTO } from "@erp/dominio/permissoes";
import { comMinuscula, NOME_DA_IDENTIFICACAO, type ConvenioNoCaixa } from "@erp/dominio/convenios";
import { chamar } from "../../chamar";
import { Campo, Selecao } from "../../Campo";
import { novaChave } from "../../atendimento/acoes-do-pedido";
import { PedirAoGerente } from "../PedirAoGerente";
import { NoRodape, usarEnvioUnico } from "./rodape-da-gaveta";
import { Autorizacao } from "../Autorizacao";

export function FormularioDeDesconto({ conta, aoMudar, aoVoltar }: { conta: ContaNoCaixa; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const [tipo, setTipo] = useState<"porcento" | "valor" | "cortesia" | "nenhum" | "funcionario" | "convenio">("porcento");
  const [convenios, setConvenios] = useState<ConvenioNoCaixa[] | null>(null);
  const [convenioId, setConvenioId] = useState("");
  const [quem, setQuem] = useState("");
  /** Itens da pessoa do convênio (itemId -> quantidade). */
  const [daPessoa, setDaPessoa] = useState<Record<number, number>>({});
  const [porcento, setPorcento] = useState("");
  const [valor, setValor] = useState("");
  const [itens, setItens] = useState<Record<number, number>>({});
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  /** Decisão 0062: quem entra com o código do celular (CARGOS_COM_SEGUNDO_FATOR) digita também o código (a senha sozinha não basta). */
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState("");
  const [chave, setChave] = useState(() => novaChave("caixa-desconto"));
  const idDoForm = useId();
  const envio = usarEnvioUnico();

  /** O que o desconto leva (o mesmo que o pedido pelo celular leva): erro em texto se faltar algo. */
  function extraDoDesconto(): Record<string, unknown> | string {
    const extra: Record<string, unknown> = {};
    if (tipo === "porcento") {
      if (!/^\d{1,3}$/.test(porcento.trim()) || Number(porcento) < 1 || Number(porcento) > 100) return "Porcentagem inteira, de 1 a 100.";
      extra.porcento = Number(porcento);
    } else if (tipo === "valor") {
      const c = centavosDoTexto(valor);
      if (!c) return "Digite o valor do desconto em reais, como 5,00.";
      extra.valorCentavos = c;
    } else if (tipo === "cortesia") {
      const lista = Object.entries(itens)
        .filter(([, q]) => q > 0)
        .map(([itemId, quantidade]) => ({ itemId: Number(itemId), quantidade }));
      if (lista.length === 0) return "Marque os itens da cortesia.";
      extra.itens = lista;
    }
    return extra;
  }
  const extraAgora = tipo === "funcionario" || tipo === "convenio" ? "" : extraDoDesconto();
  useEffect(() => {
    if (tipo !== "convenio" || convenios) return;
    void chamar<ConvenioNoCaixa[]>("/api/caixa/convenios").then((r) => {
      if (r.ok && r.dados) {
        setConvenios(r.dados);
        if (r.dados.length === 1) setConvenioId(String(r.dados[0]!.id));
      } else setErro(r.mensagem);
    });
  }, [tipo, convenios]);
  const convenio = convenios?.find((c) => String(c.id) === convenioId) ?? null;
  // Os itens que valem no convênio escolhido; com um só (uma unidade), ele já vem marcado (B1 da revisão da 0047).
  const valemNoConvenio = convenio ? conta.linhas.filter((l) => convenio.categorias === null || convenio.categorias.includes(l.categoriaId ?? -1)) : [];
  useEffect(() => {
    setDaPessoa(valemNoConvenio.length === 1 && valemNoConvenio[0]!.quantidade === 1 ? { [valemNoConvenio[0]!.itemId]: 1 } : {});
  }, [convenioId]);
  const contextoDoCelular = typeof extraAgora === "string" ? null : { operacao: `desconto_${tipo}`, pedidoId: conta.pedidoId, ...extraAgora };

  async function aplicar(e: FormEvent) {
    e.preventDefault();
    if (tipo === "convenio") return envio.enviar(() => aplicarConvenio());
    await enviar({ login, senha });
  }

  /** Convênio (decisão 0047): a pessoa se identifica e o servidor confere tudo e calcula (vale o maior). */
  async function aplicarConvenio() {
    setErro("");
    if (!convenio) return setErro("Escolha a empresa do convênio.");
    if (!quem.trim()) return setErro(`Digite ${convenio.identificacao === "cpf" ? "o CPF" : convenio.identificacao === "codigo" ? "o código" : "o nome completo"} da pessoa.`);
    const identificacao = convenio.identificacao === "cpf" ? { cpf: quem } : convenio.identificacao === "codigo" ? { codigo: quem } : { nome: quem };
    const itens = Object.entries(daPessoa)
      .filter(([, q]) => q > 0)
      .map(([itemId, quantidade]) => ({ itemId: Number(itemId), quantidade }));
    if (itens.length === 0) return setErro("Marque os itens da pessoa do convênio (só a compra dela entra).");
    const r = await chamar<ContaNoCaixa & { limiteTexto: string | null }>("/api/caixa/convenio", "POST", { pedidoId: conta.pedidoId, convenioId: convenio.id, identificacao, itens, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-desconto"));
    setQuem("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, `Convênio de ${convenio.empresa} aplicado.${r.dados.limiteTexto ? ` ${r.dados.limiteTexto}` : ""}`);
  }

  const enviar = (autorizacao: { login: string; senha: string } | { autorizacaoId: number }) => envio.enviar(() => enviarDesconto(autorizacao));
  async function enviarDesconto(autorizacao: { login: string; senha: string } | { autorizacaoId: number }) {
    setErro("");
    const extra = extraDoDesconto();
    if (typeof extra === "string") return setErro(extra);
    const r =
      tipo === "funcionario"
        ? await chamar<ContaNoCaixa>("/api/caixa/desconto-funcionario", "POST", {
            pedidoId: conta.pedidoId,
            identificacao: { login, senha, ...(codigo.trim() ? { codigo: codigo.trim() } : {}) },
            chave,
          })
        : await chamar<ContaNoCaixa>("/api/caixa/desconto", "POST", { pedidoId: conta.pedidoId, tipo, ...extra, motivo, autorizacao, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-desconto"));
    setSenha("");
    setCodigo("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, tipo === "nenhum" ? "Desconto retirado." : tipo === "funcionario" ? "Desconto de funcionário aplicado." : "Desconto aplicado.");
  }

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void aplicar(e)} data-testid="desconto">
      <h3>Desconto ou cortesia</h3>
      <p className="hor-secao__intro">Um por conta: o novo substitui o anterior.</p>
      <div className="balcao-chips" role="group" aria-label="Tipo de desconto">
        {(
          [
            ["porcento", "Porcentagem"],
            ["valor", "Valor"],
            ["cortesia", "Cortesia de itens"],
            ["funcionario", "Funcionário"],
            ["convenio", "Convênio"],
            ...(conta.desconto ? [["nenhum", "Tirar o desconto"]] : []),
          ] as [typeof tipo, string][]
        ).map(([t, texto]) => (
          <button key={t} type="button" className="balcao-chip" aria-pressed={tipo === t} onClick={() => setTipo(t)}>
            {texto}
          </button>
        ))}
      </div>
      {tipo === "porcento" && (
        <Campo rotulo="Porcentagem (%)" explicacao="Sobre os itens da conta." exemplo="10" inputMode="numeric" maxLength={3} value={porcento} onChange={(e) => setPorcento(e.target.value)} data-testid="porcento" />
      )}
      {tipo === "valor" && (
        <Campo rotulo="Valor do desconto (R$)" explicacao="Sai do valor dos itens." exemplo="5,00" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} data-testid="valor-desconto" />
      )}
      {tipo === "cortesia" && (
        <ul className="cx-lista" data-testid="itens-cortesia">
          {conta.linhas.map((l) => (
            <li key={l.itemId}>
              <label>
                <input
                  type="checkbox"
                  checked={(itens[l.itemId] ?? 0) > 0}
                  onChange={(e) => setItens({ ...itens, [l.itemId]: e.target.checked ? l.quantidade : 0 })}
                />{" "}
                {l.quantidade}x {l.produto} ({reais(l.totalCentavos)})
              </label>
            </li>
          ))}
        </ul>
      )}
      {tipo === "convenio" ? (
        <fieldset className="cx-autoriza" data-testid="convenio">
          <legend>A pessoa se identifica (o servidor confere a lista, o dia, o horário e o limite; vale o maior)</legend>
          {!convenios ? (
            <p className="cx-nota">Carregando os convênios...</p>
          ) : convenios.length === 0 ? (
            <p className="cx-nota">Nenhum convênio vigente. Os sócios cadastram em Convênios de empresas.</p>
          ) : (
            <>
              <Selecao
                rotulo="Empresa"
                explicacao="O convênio da empresa onde a pessoa trabalha."
                exemplo="Construtora Horizonte"
                opcoes={[{ valor: "", texto: "Escolha" }, ...convenios.map((c) => ({ valor: String(c.id), texto: c.empresa }))]}
                value={convenioId}
                onChange={(e) => setConvenioId(e.target.value)}
                data-testid="convenio-empresa"
              />
              {convenio && (
                <>
                  <p className="cx-nota" data-testid="convenio-regra">
                    {convenio.descontoTexto}; {convenio.quemPaga === "empresa" ? "a empresa paga na fatura do mês" : "a pessoa paga na hora"}; {comMinuscula(convenio.limiteTexto)}.
                  </p>
                  {convenio.foraAgora && (
                    <Aviso tipo="atencao">
                      <span data-testid="convenio-fora">{convenio.foraAgora}</span>
                    </Aviso>
                  )}
                  <fieldset className="cx-autoriza" data-testid="itens-do-convenio">
                    <legend>Itens de quem se identifica (o convênio vale só para eles)</legend>
                    {valemNoConvenio.length === 0 ? (
                      <p className="cx-nota">Nenhum item desta conta está no convênio.</p>
                    ) : (
                      <ul className="cx-lista">
                        {valemNoConvenio.map((l) => (
                          <li key={l.itemId}>
                            <label>
                              <input
                                type="checkbox"
                                checked={(daPessoa[l.itemId] ?? 0) > 0}
                                onChange={(e) => setDaPessoa({ ...daPessoa, [l.itemId]: e.target.checked ? 1 : 0 })}
                              />{" "}
                              {l.produto} ({reais(l.unitarioCentavos)} cada)
                            </label>
                            {l.quantidade > 1 && (daPessoa[l.itemId] ?? 0) > 0 && (
                              <Campo
                                rotulo={`Quantos de ${l.produto} são dela (de ${l.quantidade})`}
                                explicacao="Só o que é da pessoa do convênio."
                                exemplo="1"
                                inputMode="numeric"
                                maxLength={2}
                                value={String(daPessoa[l.itemId] ?? 1)}
                                onChange={(e) => setDaPessoa({ ...daPessoa, [l.itemId]: Math.max(0, Math.min(l.quantidade, Number(e.target.value.replace(/\D/g, "")) || 0)) })}
                              />
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </fieldset>
                  <Campo
                    rotulo={NOME_DA_IDENTIFICACAO[convenio.identificacao]}
                    explicacao={convenio.identificacao === "lista" ? "O nome completo, como está na lista da empresa." : "A própria pessoa diz ou mostra. Não fica guardado neste aparelho."}
                    exemplo={convenio.identificacao === "cpf" ? "529.982.247-25" : convenio.identificacao === "codigo" ? "CR-0042" : "Maria Aparecida Souza"}
                    inputMode={convenio.identificacao === "cpf" ? "numeric" : "text"}
                    autoComplete="off"
                    maxLength={convenio.identificacao === "lista" ? 120 : 40}
                    value={quem}
                    onChange={(e) => setQuem(e.target.value)}
                    data-testid="convenio-identificacao"
                  />
                </>
              )}
            </>
          )}
        </fieldset>
      ) : tipo === "funcionario" ? (
        <fieldset className="cx-autoriza">
          <legend>O próprio funcionário se identifica (o servidor calcula o desconto; vale o maior)</legend>
          <Campo rotulo="Usuário do funcionário" explicacao="Ninguém aplica na própria compra: outro caixa lança." exemplo="maria.atendente" autoComplete="off" required value={login} onChange={(e) => setLogin(e.target.value)} data-testid="login-autoriza" />
          <Campo rotulo="Senha do funcionário" explicacao="A senha não fica guardada neste aparelho." exemplo="A senha de entrar no sistema." type="password" autoComplete="off" required value={senha} onChange={(e) => setSenha(e.target.value)} data-testid="senha-autoriza" />
          <Campo
            rotulo="Código do celular (só quem entra com ele)"
            explicacao={`Os 6 números do aplicativo autenticador da pessoa (${QUEM_DIGITA_O_CODIGO_NO_DESCONTO}). Os outros cargos deixam em branco. Quem tem o desconto é a gerência que escolhe, no cadastro de funcionários. O contador externo não tem desconto.`}
            exemplo="482913"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
            data-testid="codigo-autenticador-funcionario"
          />
        </fieldset>
      ) : (
        <>
          <Campo
            rotulo="Motivo"
            explicacao="Por que a casa dá o desconto ou a cortesia."
            exemplo="Pedido demorou; aniversário do cliente."
            required
            maxLength={200}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            data-testid="motivo-desconto"
          />
          <PedirAoGerente contexto={contextoDoCelular} falta={motivo.trim().length < 3 ? "Escreva o motivo antes de pedir." : undefined} aoAprovar={(id) => void enviar({ autorizacaoId: id })} />
          <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
        </>
      )}
      <NoRodape erro={erro}>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" form={idDoForm} disabled={envio.ocupado} data-testid="aplicar-desconto">
          {envio.ocupado ? "Aplicando..." : "Aplicar"}
        </Botao>
      </NoRodape>
    </form>
  );
}
