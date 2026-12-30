"use client";

/**
 * A pagar aos motoboys (E29 parte 3, decisão 0073), no modelo Painel (decisão 0042): vem sozinho das prestações de contas
 * fechadas no caixa (o caixa confere as entregas; o valor de cada uma é gravado pela regra dos sócios que valia no fim dela).
 * Os totais por motoboy são a soma de TODAS as prestações do período (no banco, sem limite); a lista mostra as mais novas, com
 * o aviso quando corta. "A definir" nunca aparece como R$ 0,00: aparece "A definir" e o motivo.
 * A diferença em dinheiro (a mais ou a menos) é registrada aqui, por quem cuida do financeiro (financeiro.gerenciar), só com
 * justificativa (ao menos 10 letras), nunca pelo próprio motoboy; cada uma é um movimento novo (nada se apaga).
 * O pagamento é feito pela conta em Contas a pagar (E30 PR 8): cada prestação mostra se já virou conta e se já foi paga, com
 * o link para a conta. O servidor confere a permissão em cada leitura e gravação.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { JUSTIFICATIVA_MINIMA, letrasDe, type APagarAosMotoboys as Dados, type PrestacaoNoFinanceiro } from "@erp/dominio/entregas-prestacao";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { BotaoExemplos, Campo, Selecao } from "../../Campo";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { formatarDataHora } from "../../formatar";
import { EstadoDaLista } from "../../lista-padrao";
import { BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";

const PERIODOS = [7, 30, 90] as const;
const valorOuADefinir = (c: number | null) => (c === null ? "A definir" : reais(c));
/** O devido de um grupo: quem só tem prestações "a definir" mostra "A definir", nunca R$ 0,00 (B4). */
const devidoDoGrupo = (centavos: number, prestacoes: number, aDefinir: number) => (prestacoes > 0 && prestacoes === aDefinir ? "A definir" : reais(centavos));

export function APagarAosMotoboys() {
  const [dias, setDias] = useState<(typeof PERIODOS)[number]>(30);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ajustando, setAjustando] = useState<PrestacaoNoFinanceiro | null>(null);

  const carregar = useCallback(async (d: number) => {
    setErro("");
    const r = await chamar<Dados>(`/api/financeiro/motoboys?dias=${d}`);
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar(dias);
  }, [carregar, dias]);

  const vazio = dados !== null && dados.prestacoes === 0;
  return (
    <div className="hor-tela pn" data-testid="a-pagar-aos-motoboys">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>A pagar aos motoboys</h1>
          <p className="hor-tela__intro">
            Vem sozinho das prestações de contas fechadas no caixa, pela regra que os sócios cadastraram. A diferença em dinheiro é registrada aqui, com justificativa.
            Pague pela conta em Contas a pagar. As de antes do financeiro e as &quot;a definir&quot; não viram conta sozinhas.
          </p>
        </div>
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel atual={String(dias)} opcoes={PERIODOS.map((d) => ({ id: String(d), texto: `${d} dias`, aoEscolher: () => setDias(d) }))} />
      </div>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {(!dados || erro) && (
        <EstadoDaLista carregando={!dados && !erro} erro={erro} vazio={null} textoCarregando="Carregando o que a casa deve aos motoboys..." aoTentarDeNovo={() => void carregar(dias)}>
          {null}
        </EstadoDaLista>
      )}
      {dados && (
        <NumerosDoPainel rotulo="Números do período">
          <NumeroDoPainel id="total" rotulo="Devido no período" icone="moto" valor={devidoDoGrupo(dados.totalCentavos, dados.prestacoes, dados.aDefinir)} />
          <NumeroDoPainel id="a-definir" rotulo="Prestações a definir" icone="moto" valor={String(dados.aDefinir)} />
        </NumerosDoPainel>
      )}
      {dados && dados.aDefinir > 0 && (
        <Aviso tipo="atencao">
          {dados.aDefinir === 1 ? "1 prestação tem" : `${dados.aDefinir} prestações têm`} o valor a definir: a regra de quanto o motoboy recebe ainda não estava cadastrada pelos
          sócios (Configurações, seção Motoboys). Esse valor não entra no total.
        </Aviso>
      )}
      {vazio && (
        <p className="hor-vazio" data-testid="vazio">
          Nenhuma prestação de contas fechada neste período. Ela aparece aqui quando o caixa fecha a prestação do motoboy.
        </p>
      )}
      {dados && !vazio && (
        <>
          <BlocoDoPainel id="por-motoboy" titulo="Por motoboy">
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="por-motoboy">
                <thead>
                  <tr>
                    <th scope="col">Motoboy</th>
                    <th scope="col">Prestações</th>
                    <th scope="col">A definir</th>
                    <th scope="col">Com diferença</th>
                    <th scope="col">Devido</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.motoboys.map((m) => (
                    <tr key={m.motoboyId}>
                      <th scope="row">{m.nome}</th>
                      <td data-rotulo="Prestações">{m.prestacoes}</td>
                      <td data-rotulo="A definir">{m.aDefinir}</td>
                      <td data-rotulo="Com diferença">{m.comAjuste}</td>
                      <td data-rotulo="Devido">{devidoDoGrupo(m.devidoCentavos, m.prestacoes, m.aDefinir)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td data-rotulo="Prestações">{dados.prestacoes}</td>
                    <td data-rotulo="A definir">{dados.aDefinir}</td>
                    <td data-rotulo="Com diferença">{dados.motoboys.reduce((s, m) => s + m.comAjuste, 0)}</td>
                    <td data-rotulo="Devido">{devidoDoGrupo(dados.totalCentavos, dados.prestacoes, dados.aDefinir)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </BlocoDoPainel>
          <BlocoDoPainel id="prestacoes" titulo="Prestações fechadas">
            {dados.cortada && <Aviso tipo="info">{`A lista mostra as ${dados.limite} mais novas; os totais acima somam todas as ${dados.prestacoes} do período.`}</Aviso>}
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="prestacoes">
                <thead>
                  <tr>
                    <th scope="col">Fechada</th>
                    <th scope="col">Motoboy</th>
                    <th scope="col">Entregas</th>
                    <th scope="col">Regra</th>
                    <th scope="col">Pela regra</th>
                    <th scope="col">Diferença</th>
                    <th scope="col">Devido</th>
                    <th scope="col">Conta a pagar</th>
                    {dados.podeAjustar && (
                      // Sem texto escondido em posição absoluta (fugiria da rolagem da tabela): o nome vai no aria-label.
                      <th scope="col" aria-label="Ação" />
                    )}
                  </tr>
                </thead>
                <tbody>
                  {dados.lista.map((p) => (
                    <tr key={p.prestacaoId} data-testid={`prestacao-${p.prestacaoId}`}>
                      <th scope="row">
                        {formatarDataHora(p.fechadaEm)}
                        <span className="lp-suave">{` por ${p.fechadaPor}`}</span>
                      </th>
                      <td data-rotulo="Motoboy">{p.motoboy}</td>
                      <td data-rotulo="Entregas">{`${p.entregas} (${p.entregues} ${p.entregues === 1 ? "entregue" : "entregues"})`}</td>
                      <td data-rotulo="Regra">{p.regras.length ? p.regras.join("; ") : "A definir"}</td>
                      <td data-rotulo="Pela regra">
                        {p.pelaRegraCentavos === null ? (
                          <>
                            <SeloDeSituacao situacao="atencao">A definir</SeloDeSituacao> <span className="lp-suave">{p.motivoADefinir}</span>
                          </>
                        ) : (
                          <>
                            {reais(p.pelaRegraCentavos)}
                            {p.entregasPorVersaoPosterior > 0 && (
                              <span className="mb-ajuste lp-suave" data-testid={`posterior-${p.prestacaoId}`}>
                                {`${p.entregasPorVersaoPosterior === 1 ? "1 entrega com o valor" : `${p.entregasPorVersaoPosterior} entregas com o valor`} de uma regra salva depois do fim dela (o bairro que faltava)`}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td data-rotulo="Diferença">
                        {p.ajustes.length === 0
                          ? "Nenhuma"
                          : p.ajustes.map((a, i) => (
                              <span key={i} className="mb-ajuste">
                                {`${reais(a.diferencaCentavos)}: ${a.justificativa}`}
                                <span className="lp-suave">{` (${a.por}, ${formatarDataHora(a.em)})`}</span>
                              </span>
                            ))}
                      </td>
                      <td data-rotulo="Devido">{valorOuADefinir(p.devidoCentavos)}</td>
                      <td data-rotulo="Conta a pagar" data-testid={`conta-da-prestacao-${p.prestacaoId}`}>
                        {p.naoVirouConta ? (
                          <span className="mb-ajuste">{`Não virou conta: lance à mão em Contas a pagar (devido ${valorOuADefinir(p.devidoCentavos)})`}</span>
                        ) : p.conta && !p.conta.cancelada ? (
                          <>
                            <a href={`/financeiro/contas-a-pagar?conta=${p.conta.id}`}>{`Conta nº ${p.conta.id}`}</a>{" "}
                            <SeloDeSituacao situacao={p.conta.cancelada ? "inativo" : p.conta.paga ? "ok" : "atencao"}>
                              {p.conta.cancelada ? "Cancelada" : p.conta.paga ? "Paga" : "A pagar"}
                            </SeloDeSituacao>
                          </>
                        ) : p.pelaRegraCentavos === null ? (
                          <span className="mb-ajuste lp-suave">Valor a definir: defina o valor da entrega para virar conta</span>
                        ) : p.antesDoFinanceiro ? (
                          <span className="mb-ajuste lp-suave">De antes do financeiro: confira se já foi paga</span>
                        ) : p.conta ? (
                          <>
                            <a href={`/financeiro/contas-a-pagar?conta=${p.conta.id}`}>{`Conta nº ${p.conta.id}`}</a>{" "}
                            <SeloDeSituacao situacao="inativo">Cancelada</SeloDeSituacao>
                          </>
                        ) : p.devidoCentavos === 0 ? (
                          <span className="mb-ajuste lp-suave">Nada a pagar</span>
                        ) : (
                          <span className="mb-ajuste lp-suave">A conta entra em alguns minutos</span>
                        )}
                      </td>
                      {dados.podeAjustar && (
                        <td data-rotulo="Ação">
                          {p.devidoCentavos !== null && (
                            <Botao variante="secundario" onClick={() => setAjustando(p)} aria-label={`Registrar diferença na prestação de ${p.motoboy} de ${formatarDataHora(p.fechadaEm)}`}>
                              Registrar diferença
                            </Botao>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </BlocoDoPainel>
        </>
      )}
      {ajustando && (
        <GavetaDoAjuste
          prestacao={ajustando}
          aoFechar={() => setAjustando(null)}
          aoGravar={(p) => {
            setAjustando(null);
            setOk(`Diferença registrada na prestação de ${p.motoboy}: devido agora ${valorOuADefinir(p.devidoCentavos)}.`);
            void carregar(dias);
          }}
        />
      )}
    </div>
  );
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** A diferença em dinheiro (a mais ou a menos), com justificativa. Grava um movimento novo (nada se apaga). */
function GavetaDoAjuste({ prestacao, aoFechar, aoGravar }: { prestacao: PrestacaoNoFinanceiro; aoFechar: () => void; aoGravar: (p: PrestacaoNoFinanceiro) => void }) {
  const [sujo, setSujo] = useState(false);
  const [sinal, setSinal] = useState<"mais" | "menos">("mais");
  const [valor, setValor] = useState("");
  const [justificativa, setJustificativa] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave] = useState(() => crypto.randomUUID());
  const idDoForm = useId();
  const c = centavosDoTexto(valor.trim());
  const diferenca = c === null ? null : sinal === "menos" ? -c : c;
  const depois = diferenca === null || prestacao.devidoCentavos === null ? null : prestacao.devidoCentavos + diferenca;

  async function gravar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (!diferenca) return setErro("Digite a diferença em reais, como 5,00.");
    if (letrasDe(justificativa.trim()) < JUSTIFICATIVA_MINIMA) return setErro(`A justificativa precisa de ao menos ${JUSTIFICATIVA_MINIMA} letras (espaços, números e sinais não contam).`);
    setGravando(true);
    const r = await chamar<PrestacaoNoFinanceiro>("/api/financeiro/motoboys/ajuste", "POST", { chave, prestacaoId: prestacao.prestacaoId, diferencaCentavos: diferenca, justificativa: justificativa.trim() });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoGravar(r.dados);
  }

  return (
    <JanelaModal
      titulo={`Diferença na prestação de ${prestacao.motoboy}`}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-ajuste"
      rodape={
        <>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando}>
            Registrar a diferença
          </Botao>
        </>
      }
    >
      <form id={idDoForm} className="hor-form" onSubmit={(e) => void gravar(e)} noValidate>
        <BotaoExemplos />
        <p data-testid="ajuste-devido">
          Devido hoje: <strong>{valorOuADefinir(prestacao.devidoCentavos)}</strong>
        </p>
        <Selecao
          rotulo="A diferença é"
          explicacao="A mais: a casa deve mais que a regra. A menos: deve menos."
          exemplo="A mais"
          opcoes={[
            { valor: "mais", texto: "A mais" },
            { valor: "menos", texto: "A menos" },
          ]}
          value={sinal}
          onChange={(e) => setSinal(e.target.value as "mais" | "menos")}
          data-testid="ajuste-sinal"
        />
        <Campo
          rotulo="Diferença (R$)"
          explicacao="Quanto a mais ou a menos que a regra, até R$ 10.000,00."
          exemplo="5,00"
          inputMode="decimal"
          prefixo="R$"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          data-testid="ajuste-valor"
        />
        <Campo
          rotulo="Justificativa"
          explicacao={`Por que o valor é diferente (ao menos ${JUSTIFICATIVA_MINIMA} letras). Fica registrada, com o seu nome e a hora.`}
          exemplo="Chuva forte: combinado com o gerente"
          maxLength={300}
          value={justificativa}
          onChange={(e) => setJustificativa(e.target.value)}
          data-testid="ajuste-justificativa"
        />
        <p data-testid="ajuste-depois">
          Devido depois: <strong>{depois === null ? "confira a diferença" : reais(depois)}</strong>
        </p>
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      </form>
    </JanelaModal>
  );
}
