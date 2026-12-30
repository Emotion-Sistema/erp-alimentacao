"use client";

/**
 * A gaveta da despesa fixa (E30 PR 7b; decisão 0079): abas Despesa (os dados, o rateio, a aprovação e as ações), Contas (a
 * conta de cada mês) e Histórico (as versões e as aprovações). Ações, cada uma só quando o servidor diz que pode:
 * - Aprovar (`podeAprovar`: os sócios e o programador, nunca quem lançou ou mudou);
 * - Mudar (`podeMudar`): o formulário, com motivo;
 * - Lançar a conta de um mês (`podeLancarMes`): o mês, o valor e o vencimento daquele mês (sem mudar, os do modelo). Um mês
 *   que já tem conta é recusado pelo servidor. A conta lançada à mão segue a aprovação de sempre.
 * O envio da conta do mês usa o mesmo cuidado do formulário (a pendência guardada antes de enviar, a mesma chave no reenvio).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { CODIGO_JA_GRAVADO, CODIGO_VERSAO_MUDOU, type DetalheDaContaAPagar } from "@erp/dominio/contas-a-pagar";
import { diaDeGerar, textoDoRateio, vencimentoNoMes, type DetalheDaDespesaFixa } from "@erp/dominio/despesas-fixas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { AjudaRecolhida, Campo } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora, horaNaLoja, mesNaLoja, reaisNoCampo } from "../../formatar";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { codigoDaResposta, pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { FormularioDaDespesaFixa } from "./FormularioDaDespesaFixa";

type Aba = "despesa" | "contas" | "historico";
const ABAS: { id: Aba; nome: string }[] = [
  { id: "despesa", nome: "Despesa" },
  { id: "contas", nome: "Contas" },
  { id: "historico", nome: "Histórico" },
];
export const mesCurto = (m: string) => m.split("-").reverse().join("/");
const dataCurta = (d: string) => d.split("-").reverse().join("/");
const alvoDoMes = (id: number) => `despesa-fixa:mes:${id}`;
type MesGuardado = { mes: string; valor: string; vencimento: string; versao: number };

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

/** A situação do modelo, sempre com a palavra. */
export function SeloDaDespesaFixa({ aprovada, repetir }: { aprovada: boolean; repetir: boolean }) {
  return (
    <span className="ct-selos">
      <SeloDeSituacao situacao={aprovada ? "ok" : "atencao"}>{aprovada ? "Aprovada" : "A aprovar"}</SeloDeSituacao>
      <SeloDeSituacao situacao={repetir ? "info" : "inativo"}>{repetir ? "Repete todo mês" : "Lançada à mão"}</SeloDeSituacao>
    </span>
  );
}

export function GavetaDaDespesaFixa({
  despesaId,
  usuarioId,
  aoFechar,
  aoMudar,
}: {
  despesaId: number;
  usuarioId: number;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [despesa, setDespesa] = useState<DetalheDaDespesaFixa | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<Aba>("despesa");
  const [acao, setAcao] = useState<"mudar" | "mes" | null>(null);
  /** O mês escolhido na lista dos meses sem conta (aba Contas): o formulário da conta do mês abre com ele. */
  const [mesEscolhido, setMesEscolhido] = useState<string | null>(null);
  const [sujo, setSujo] = useState(false);
  const [gravandoMes, setGravandoMes] = useState(false);
  const [aviso, setAviso] = useState("");
  const prefixo = useId();
  const idDoMes = useId();

  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<DetalheDaDespesaFixa>(`/api/financeiro/despesas-fixas/despesa?id=${despesaId}`);
    if (r.ok && r.dados) setDespesa(r.dados);
    else setErro(r.mensagem);
  }, [despesaId]);
  useEffect(() => {
    void ler();
  }, [ler]);
  const falhou = () => {
    void ler();
    aoMudar();
  };

  if (acao === "mudar" && despesa)
    return (
      <FormularioDaDespesaFixa
        despesa={despesa}
        usuarioId={usuarioId}
        aoFechar={() => setAcao(null)}
        aoFalhar={falhou}
        aoGravar={() => {
          setAcao(null);
          aoMudar();
          void ler();
        }}
      />
    );

  return (
    <JanelaModal
      titulo={despesa ? `Despesa fixa ${despesa.atual.descricao}` : "Despesa fixa"}
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-despesa-fixa"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Despesa fixa</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{despesa?.atual.descricao ?? "Carregando…"}</span>
            {despesa && (
              <span className="cad-gaveta__sub">
                {reais(despesa.atual.valorCentavos)} por mês, vence dia {despesa.atual.diaVencimento}
              </span>
            )}
          </span>
        </>
      }
      topo={<AbasDaGaveta abas={ABAS} atual={aba} aoEscolher={(a) => setAba(a as Aba)} prefixo={prefixo} />}
      rodape={
        acao === "mes" ? (
          <>
            <Botao type="button" variante="secundario" onClick={() => setAcao(null)}>
              Voltar
            </Botao>
            <Botao type="submit" form={idDoMes} disabled={gravandoMes} data-testid="confirmar-conta-do-mes">
              <Icone nome="ok" />
              Lançar a conta do mês
            </Botao>
          </>
        ) : (
          <Fechar />
        )
      }
    >
      <div className="pn-detalhe">
        {!despesa && !erro && <p className="hor-vazio">Carregando a despesa fixa…</p>}
        {erro && (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void ler()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {aviso && (
          <Aviso tipo="sucesso" data-testid="aviso-conta-lancada">
            {aviso}
          </Aviso>
        )}
        {despesa && (
          <>
            <PainelDaAba id="despesa" atual={aba} prefixo={prefixo}>
              <AbaDaDespesa
                despesa={despesa}
                usuarioId={usuarioId}
                acao={acao}
                setAcao={(a) => {
                  if (a !== "mes") setMesEscolhido(null);
                  setAcao(a);
                }}
                mesEscolhido={mesEscolhido}
                idDoMes={idDoMes}
                setGravandoMes={setGravandoMes}
                gravou={(d, texto) => {
                  setDespesa(d);
                  setAviso(texto ?? "");
                  setAcao(null);
                  setMesEscolhido(null);
                  setSujo(false);
                  aoMudar();
                }}
                falhou={falhou}
                lerDeNovo={ler}
              />
            </PainelDaAba>
            <PainelDaAba id="contas" atual={aba} prefixo={prefixo}>
              <ContasDaDespesa
                despesa={despesa}
                aoLancarMes={(m) => {
                  setMesEscolhido(m);
                  setAcao("mes");
                  setAba("despesa");
                }}
              />
            </PainelDaAba>
            <PainelDaAba id="historico" atual={aba} prefixo={prefixo}>
              <HistoricoDaDespesa despesa={despesa} />
            </PainelDaAba>
          </>
        )}
      </div>
    </JanelaModal>
  );
}

function AbaDaDespesa({
  despesa,
  usuarioId,
  acao,
  setAcao,
  mesEscolhido,
  idDoMes,
  setGravandoMes,
  gravou,
  falhou,
  lerDeNovo,
}: {
  despesa: DetalheDaDespesaFixa;
  usuarioId: number;
  acao: "mudar" | "mes" | null;
  setAcao: (a: "mudar" | "mes" | null) => void;
  mesEscolhido: string | null;
  idDoMes: string;
  setGravandoMes: (b: boolean) => void;
  gravou: (d: DetalheDaDespesaFixa, aviso?: string) => void;
  falhou: () => void;
  lerDeNovo: () => Promise<void>;
}) {
  const [erro, setErro] = useState("");
  const [aprovando, setAprovando] = useState(false);
  const a = despesa.atual;
  async function aprovar() {
    setErro("");
    setAprovando(true);
    const r = await chamar<DetalheDaDespesaFixa>("/api/financeiro/despesas-fixas/aprovar", "POST", { id: despesa.id, versao: a.versao });
    setAprovando(false);
    if (r.ok && r.dados) gravou(r.dados);
    else {
      setErro(r.mensagem);
      falhou();
    }
  }
  const proximoMes = (() => {
    const [y, m] = mesNaLoja().split("-").map(Number) as [number, number];
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  })();
  return (
    <div className="cad-form">
      <SeloDaDespesaFixa aprovada={despesa.aprovacao !== null} repetir={a.repetir} />
      <dl className="ct-dados">
        <div>
          <dt>Categoria</dt>
          <dd>
            {a.grupo}: {a.categoria}
          </dd>
        </div>
        <div>
          <dt>Fornecedor</dt>
          <dd>{a.fornecedor ?? "Sem fornecedor"}</dd>
        </div>
        <div>
          <dt>Valor de cada mês</dt>
          <dd className="lp-numero">{reais(a.valorCentavos)}</dd>
        </div>
        <div>
          <dt>Vencimento</dt>
          <dd>Todo dia {a.diaVencimento} (no mês sem esse dia, o último dia)</dd>
        </div>
        <div data-testid="rateio-da-despesa">
          <dt>Rateio</dt>
          <dd>{textoDoRateio(a.rateio)}</dd>
        </div>
        <div data-testid="repetir-da-despesa">
          <dt>Repetir todo mês</dt>
          <dd>
            {a.repetir && a.desde
              ? `Ligado, a partir de ${mesCurto(a.desde)}. A conta de ${mesCurto(proximoMes)} sai sozinha em ${dataCurta(diaDeGerar(proximoMes, a.diaVencimento))}.`
              : "Desligado: a conta de cada mês é lançada à mão."}
          </dd>
        </div>
        <div>
          <dt>Aprovação</dt>
          <dd>{despesa.aprovacao ? `${despesa.aprovacao.por}, ${formatarDataHora(despesa.aprovacao.em)}` : "Esperando um sócio"}</dd>
        </div>
      </dl>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {acao === null && (
        <div className="cp-acoes">
          {despesa.podeAprovar && (
            <Botao onClick={() => void aprovar()} disabled={aprovando} data-testid="aprovar-despesa-fixa">
              <Icone nome="ok" />
              Aprovar
            </Botao>
          )}
          {despesa.podeLancarMes && (
            <Botao variante={despesa.podeAprovar ? "secundario" : "primario"} onClick={() => setAcao("mes")} data-testid="lancar-conta-do-mes">
              Lançar a conta de um mês
            </Botao>
          )}
          {despesa.podeMudar && (
            <Botao variante="secundario" onClick={() => setAcao("mudar")} data-testid="mudar-despesa-fixa">
              Mudar
            </Botao>
          )}
        </div>
      )}
      {!despesa.podeAprovar && despesa.aprovacao === null && (
        <p className="lp-suave">
          Quem lançou ou mudou a despesa fixa não aprova: um sócio (ou o programador) aprova. Aprovada, a conta que o &quot;repetir
          todo mês&quot; lançar já nasce aprovada.
        </p>
      )}
      {acao === "mes" && (
        <ContaDoMes
          key={mesEscolhido ?? "livre"}
          despesa={despesa}
          usuarioId={usuarioId}
          mesInicial={mesEscolhido}
          idDoForm={idDoMes}
          setGravando={setGravandoMes}
          aoLancar={(conta) => {
            void lerDeNovo().then(() => undefined);
            gravou(despesa, `Conta nº ${conta.id} lançada (${reais(conta.atual.valorCentavos)}, ${mesCurto(conta.atual.competencia)}). Ela está em Contas a pagar, esperando a aprovação.`);
          }}
          falhou={falhou}
        />
      )}
    </div>
  );
}

function ContaDoMes({
  despesa,
  usuarioId,
  mesInicial,
  idDoForm,
  setGravando,
  aoLancar,
  falhou,
}: {
  despesa: DetalheDaDespesaFixa;
  usuarioId: number;
  /** O mês já escolhido (na lista dos meses sem conta); sem ele, o primeiro mês livre a partir de hoje. */
  mesInicial: string | null;
  idDoForm: string;
  setGravando: (b: boolean) => void;
  aoLancar: (conta: DetalheDaContaAPagar) => void;
  falhou: () => void;
}) {
  const alvo = alvoDoMes(despesa.id);
  const [pendente] = useState(() => pendenciasDasContas.ler<MesGuardado>(usuarioId, alvo));
  const ocupados = new Set(despesa.contas.map((c) => c.mes));
  const primeiroLivre = mesInicial ?? (() => {
    let m = mesNaLoja();
    for (let i = 0; i < 13 && ocupados.has(m); i++) {
      const [y, mm] = m.split("-").map(Number) as [number, number];
      m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
    }
    return m;
  })();
  const g = pendente?.campos;
  const [mes, setMes] = useState(g?.mes ?? primeiroLivre);
  const [valor, setValor] = useState(g?.valor ?? reaisNoCampo(despesa.atual.valorCentavos));
  const [vencimento, setVencimento] = useState(g?.vencimento ?? vencimentoNoMes(primeiroLivre, despesa.atual.diaVencimento));
  const [chave, setChave] = useState(() => pendente?.chave ?? crypto.randomUUID());
  const [erro, setErro] = useState("");
  const [jaEntrou, setJaEntrou] = useState(false);

  function escolherMes(m: string) {
    setMes(m);
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) setVencimento(vencimentoNoMes(m, despesa.atual.diaVencimento));
  }
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (jaEntrou) return;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return setErro("Escolha o mês.");
    const c = centavosDoTexto(valor);
    if (c === null || c < 1) return setErro("Valor inválido. Use o formato 1.250,90.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) return setErro("Escolha o vencimento.");
    setErro("");
    setGravando(true);
    const versao = g?.versao ?? despesa.atual.versao;
    pendenciasDasContas.guardar<MesGuardado>(usuarioId, alvo, chave, { mes, valor, vencimento, versao });
    const r = await chamar<DetalheDaContaAPagar>("/api/financeiro/despesas-fixas/conta-do-mes", "POST", {
      chave,
      id: despesa.id,
      versao,
      mes,
      valorCentavos: c,
      vencimento,
    });
    const codigo = codigoDaResposta(r);
    pendenciasDasContas.responder(usuarioId, alvo, chave, r.status, codigo);
    setGravando(false);
    if (r.ok && r.dados) {
      setChave(crypto.randomUUID());
      return aoLancar(r.dados);
    }
    if (r.status === 409 && (codigo === CODIGO_JA_GRAVADO || codigo === CODIGO_VERSAO_MUDOU)) setJaEntrou(true);
    setErro(r.mensagem);
    falhou();
  }
  return (
    <AjudaRecolhida>
      <form id={idDoForm} className="cad-form cp-pagar" onSubmit={(e) => void enviar(e)} noValidate data-testid="form-conta-do-mes">
        <h3>Lançar a conta de um mês</h3>
        {pendente && (
          <Aviso tipo="atencao" data-testid="aviso-mes-pendente">
            O envio anterior (às {horaNaLoja(new Date(pendente.em))}) pode ter entrado. Tocar em Lançar a conta do mês confere sem
            gravar de novo.
          </Aviso>
        )}
        <Campo
          rotulo="Mês"
          explicacao="O mês da conta (a competência). Cada mês tem uma conta só desta despesa."
          exemplo="Janeiro de 2027"
          type="month"
          value={mes}
          onChange={(e) => escolherMes(e.target.value)}
          data-testid="campo-mes"
        />
        <Campo
          rotulo="Valor deste mês"
          explicacao="Em reais. Já vem o da despesa fixa; mude se a conta deste mês veio diferente (ex.: a energia)."
          exemplo="3.000,00"
          prefixo="R$"
          value={valor}
          inputMode="decimal"
          maxLength={16}
          onChange={(e) => setValor(e.target.value)}
          autoComplete="off"
          data-testid="campo-valor-do-mes"
        />
        <Campo
          rotulo="Vencimento"
          explicacao="Já vem o dia da despesa fixa naquele mês; mude se a conta veio com outra data."
          exemplo="10/01/2027"
          type="date"
          value={vencimento}
          onChange={(e) => setVencimento(e.target.value)}
          data-testid="campo-vencimento-do-mes"
        />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </form>
    </AjudaRecolhida>
  );
}

function ContasDaDespesa({ despesa, aoLancarMes }: { despesa: DetalheDaDespesaFixa; aoLancarMes: (mes: string) => void }) {
  return (
    <div className="cad-form">
      {despesa.mesesSemConta.length > 0 && (
        <section aria-label="Meses sem conta" data-testid="meses-sem-conta">
          <h3>Meses sem conta</h3>
          <p className="lp-suave">
            Os meses do &quot;repetir todo mês&quot; que ainda não têm conta. Lance pela própria despesa fixa: cada mês tem uma conta só,
            nunca em dobro.
          </p>
          <ul className="cp-lista-simples">
            {despesa.mesesSemConta.map((m) => (
              <li key={m} data-testid={`mes-sem-conta-${m}`}>
                <span>
                  <strong>{mesCurto(m)}</strong>: sem conta
                </span>
                {despesa.podeLancarMes && (
                  <Botao variante="secundario" onClick={() => aoLancarMes(m)} data-testid={`lancar-mes-${m}`}>
                    Lançar a conta deste mês
                  </Botao>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {despesa.contas.length === 0 ? (
        <p className="hor-vazio">Nenhuma conta lançada ainda. Lance a conta de um mês na aba Despesa, ou ligue o &quot;repetir todo mês&quot;.</p>
      ) : (
        <ul className="cp-lista-simples" aria-label="Contas de cada mês" data-testid="contas-da-despesa">
          {despesa.contas.map((c) => (
            <li key={c.mes} data-testid={`conta-do-mes-${c.mes}`}>
              <span>
                <strong>{mesCurto(c.mes)}</strong>: conta nº {c.contaId}
                {c.automatica ? (c.herdouAprovacao ? ", lançada sozinha e já aprovada" : ", lançada sozinha") : ", lançada à mão"}
              </span>
              {c.cancelada && <SeloDeSituacao situacao="inativo">Cancelada</SeloDeSituacao>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoricoDaDespesa({ despesa }: { despesa: DetalheDaDespesaFixa }) {
  const eventos = [
    ...[despesa.atual, ...despesa.anteriores].map((v) => ({
      em: v.em,
      texto:
        v.versao === 1
          ? `Lançada por ${v.por} (${reais(v.valorCentavos)} por mês)`
          : `Mudada por ${v.por} (versão ${v.versao}, ${reais(v.valorCentavos)} por mês): ${v.motivo ?? ""}`,
    })),
    ...despesa.aprovacoes.map((x) => ({ em: x.em, texto: `Aprovada por ${x.por} (versão ${x.versao})` })),
  ].sort((x, y) => y.em.localeCompare(x.em));
  return (
    <ul className="cp-lista-simples" aria-label="Histórico" data-testid="historico-da-despesa">
      {eventos.map((e, i) => (
        <li key={i}>
          <span>{e.texto}</span>
          <span className="lp-suave lp-numero">{formatarDataHora(e.em)}</span>
        </li>
      ))}
    </ul>
  );
}
