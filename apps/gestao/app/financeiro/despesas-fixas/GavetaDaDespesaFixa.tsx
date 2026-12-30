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
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { CODIGO_JA_GRAVADO, CODIGO_VERSAO_MUDOU, type DetalheDaContaAPagar } from "@erp/dominio/contas-a-pagar";
import { CODIGO_CHAVE_OUTRA, CODIGO_MES_JA_LANCADO, diaDeGerar, somarMesesAoMes, textoDoRateio, vencimentoNoMes, type DetalheDaDespesaFixa } from "@erp/dominio/despesas-fixas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { AjudaRecolhida, Campo } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora, hojeNaLoja, horaNaLoja, mesNaLoja, reaisNoCampo } from "../../formatar";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { codigoDaResposta, pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { alvoDeMudarDespesa, FormularioDaDespesaFixa } from "./FormularioDaDespesaFixa";

type Aba = "despesa" | "contas" | "historico";
const ABAS: { id: Aba; nome: string }[] = [
  { id: "despesa", nome: "Despesa" },
  { id: "contas", nome: "Contas" },
  { id: "historico", nome: "Histórico" },
];
export const mesCurto = (m: string) => m.split("-").reverse().join("/");
const dataCurta = (d: string) => d.split("-").reverse().join("/");
/** A pendência da conta do mês é por despesa E mês (revisão do PR 772, B1). */
const alvoDoMes = (id: number, mes: string) => `despesa-fixa:mes:${id}:${mes}`;
const prefixoDosMeses = (id: number) => `despesa-fixa:mes:${id}:`;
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
  /**
   * O número do envio da conta do mês (2ª rodada da revisão do PR 772, L1): só a resposta do envio mais novo desliga o "enviando"
   * do botão; a resposta velha (que chega depois de fechar o formulário) não religa nem desliga o botão de um envio novo.
   */
  const envioDoMes = useRef(0);
  const comecarEnvioDoMes = () => {
    envioDoMes.current += 1;
    setGravandoMes(true);
    return envioDoMes.current;
  };
  const terminarEnvioDoMes = (n: number) => {
    if (n === envioDoMes.current) setGravandoMes(false);
  };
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
                aoConferirMes={(m) => {
                  setMesEscolhido(m);
                  setAcao("mes");
                }}
                idDoMes={idDoMes}
                comecarEnvio={comecarEnvioDoMes}
                terminarEnvio={terminarEnvioDoMes}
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
  aoConferirMes,
  idDoMes,
  comecarEnvio,
  terminarEnvio,
  gravou,
  falhou,
  lerDeNovo,
}: {
  despesa: DetalheDaDespesaFixa;
  usuarioId: number;
  acao: "mudar" | "mes" | null;
  setAcao: (a: "mudar" | "mes" | null) => void;
  mesEscolhido: string | null;
  /** Abre o formulário da conta do mês com o mês do envio pendente. */
  aoConferirMes: (mes: string) => void;
  idDoMes: string;
  comecarEnvio: () => number;
  terminarEnvio: (n: number) => void;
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
  /**
   * A próxima conta que o "repetir" lança sozinho (revisão do PR 772, L3): o primeiro mês, do "a partir de" (ou do mês de hoje)
   * em diante, ainda sem conta e cujo dia de gerar ainda não passou.
   */
  const proxima = (() => {
    if (!a.repetir || !a.desde) return null;
    const hoje = hojeNaLoja();
    const comConta = new Set(despesa.contas.map((c) => c.mes));
    let m = a.desde > mesNaLoja() ? a.desde : mesNaLoja();
    for (let i = 0; i < 24; i++, m = somarMesesAoMes(m, 1)) {
      const dia = diaDeGerar(m, a.diaVencimento);
      if (!comConta.has(m) && dia >= hoje) return { mes: m, dia };
    }
    return null;
  })();
  // O envio que pode ter entrado (L4): a conta de um mês ou a mudança, mostrado fora do formulário, como nas contas a pagar.
  const [, setDescartados] = useState(0);
  const [descartando, setDescartando] = useState<string | null>(null);
  const pendenteDoMes = acao === null ? pendenciasDasContas.doPrefixo<MesGuardado>(usuarioId, prefixoDosMeses(despesa.id)) : null;
  const pendenteDaMudanca = acao === null ? pendenciasDasContas.ler(usuarioId, alvoDeMudarDespesa(despesa.id)) : null;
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
              ? `Ligado, a partir de ${mesCurto(a.desde)}.${proxima ? ` A conta de ${mesCurto(proxima.mes)} sai sozinha em ${dataCurta(proxima.dia)}.` : ""}`
              : "Desligado: a conta de cada mês é lançada à mão."}
          </dd>
        </div>
        <div>
          <dt>Aprovação</dt>
          <dd>{despesa.aprovacao ? `${despesa.aprovacao.por}, ${formatarDataHora(despesa.aprovacao.em)}` : "Esperando um sócio"}</dd>
        </div>
      </dl>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {[
        pendenteDoMes && {
          alvo: pendenteDoMes.alvo,
          texto: `O lançamento da conta de ${mesCurto(pendenteDoMes.pendencia.campos.mes)} enviado às ${horaNaLoja(new Date(pendenteDoMes.pendencia.em))} pode ter entrado.`,
          conferir: () => aoConferirMes(pendenteDoMes.pendencia.campos.mes),
          testid: "aviso-mes-pendente-na-gaveta",
        },
        pendenteDaMudanca && {
          alvo: alvoDeMudarDespesa(despesa.id),
          texto: `A mudança enviada às ${horaNaLoja(new Date(pendenteDaMudanca.em))} pode ter entrado.`,
          conferir: () => setAcao("mudar"),
          testid: "aviso-mudanca-pendente-na-gaveta",
        },
      ]
        .filter((x): x is { alvo: string; texto: string; conferir: () => void; testid: string } => !!x)
        .map((x) => (
          <Aviso key={x.alvo} tipo="atencao" data-testid={x.testid}>
            {x.texto} Tocar em Conferir o envio confere sem gravar de novo.{" "}
            <Botao variante="secundario" onClick={x.conferir} data-testid={`${x.testid}-conferir`}>
              Conferir o envio
            </Botao>{" "}
            {descartando === x.alvo ? (
              <>
                Descartar? Se o envio entrou, ele já está gravado; descartar só tira este aviso.{" "}
                <Botao
                  variante="perigo"
                  onClick={() => {
                    pendenciasDasContas.descartar(usuarioId, x.alvo);
                    setDescartando(null);
                    setDescartados((n) => n + 1);
                  }}
                >
                  Sim, descartar
                </Botao>{" "}
                <Botao variante="secundario" onClick={() => setDescartando(null)}>
                  Não
                </Botao>
              </>
            ) : (
              <Botao variante="secundario" onClick={() => setDescartando(x.alvo)}>
                Descartar este envio
              </Botao>
            )}
          </Aviso>
        ))}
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
          comecarEnvio={comecarEnvio}
          terminarEnvio={terminarEnvio}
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
  comecarEnvio,
  terminarEnvio,
  aoLancar,
  falhou,
}: {
  despesa: DetalheDaDespesaFixa;
  usuarioId: number;
  /** O mês já escolhido (na lista dos meses sem conta, ou o do envio pendente); sem ele, o primeiro mês livre a partir de hoje. */
  mesInicial: string | null;
  idDoForm: string;
  /** Liga o "enviando" do botão e devolve o número deste envio. */
  comecarEnvio: () => number;
  /** Desliga o "enviando", só se este ainda for o envio mais novo. */
  terminarEnvio: (n: number) => void;
  aoLancar: (conta: DetalheDaContaAPagar) => void;
  falhou: () => void;
}) {
  const ocupados = new Set(despesa.contas.map((c) => c.mes));
  const primeiroLivre =
    mesInicial ??
    (() => {
      let m = mesNaLoja();
      for (let i = 0; i < 13 && ocupados.has(m); i++) m = somarMesesAoMes(m, 1);
      return m;
    })();
  /** O envio pendente DESTE mês (revisão do PR 772, B1): a pendência é por despesa e mês; a de outro mês não aparece aqui. */
  const lerPendente = (m: string) => pendenciasDasContas.ler<MesGuardado>(usuarioId, alvoDoMes(despesa.id, m));
  const [pendente, setPendente] = useState(() => lerPendente(primeiroLivre));
  const [mes, setMes] = useState(primeiroLivre);
  const [valor, setValor] = useState(pendente?.campos.valor ?? reaisNoCampo(despesa.atual.valorCentavos));
  const [vencimento, setVencimento] = useState(pendente?.campos.vencimento ?? vencimentoNoMes(primeiroLivre, despesa.atual.diaVencimento));
  const [chave, setChave] = useState(() => pendente?.chave ?? crypto.randomUUID());
  const [erro, setErro] = useState("");
  const [jaEntrou, setJaEntrou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [descartando, setDescartando] = useState(false);
  /** O formulário ainda está aberto (L2, a regra do L4 do PR 748): a resposta que chega depois de fechar só relê a gaveta. */
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => {
      aberto.current = false;
    };
  }, []);

  /** Outro mês: os campos e a chave dele (a pendência daquele mês, se houver; senão, uma chave nova). */
  function escolherMes(m: string) {
    setMes(m);
    setErro("");
    setJaEntrou(false);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return;
    const p = lerPendente(m);
    setPendente(p);
    setChave(p?.chave ?? crypto.randomUUID());
    // Sem pendência no mês novo, o valor digitado fica (2ª rodada, L2); com pendência, o que foi enviado naquele mês.
    if (p) setValor(p.campos.valor);
    setVencimento(p?.campos.vencimento ?? vencimentoNoMes(m, despesa.atual.diaVencimento));
  }
  function descartar() {
    pendenciasDasContas.descartar(usuarioId, alvoDoMes(despesa.id, mes));
    setPendente(null);
    setDescartando(false);
    setChave(crypto.randomUUID());
  }
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (jaEntrou || enviando) return;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return setErro("Escolha o mês.");
    const c = centavosDoTexto(valor);
    if (c === null || c < 1) return setErro("Valor inválido. Use o formato 1.250,90.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) return setErro("Escolha o vencimento.");
    setErro("");
    setEnviando(true);
    const numero = comecarEnvio();
    const alvo = alvoDoMes(despesa.id, mes);
    const chaveUsada = chave;
    const versao = pendente?.campos.versao ?? despesa.atual.versao;
    pendenciasDasContas.guardar<MesGuardado>(usuarioId, alvo, chaveUsada, { mes, valor, vencimento, versao });
    const r = await chamar<DetalheDaContaAPagar>("/api/financeiro/despesas-fixas/conta-do-mes", "POST", {
      chave: chaveUsada,
      id: despesa.id,
      versao,
      mes,
      valorCentavos: c,
      vencimento,
    });
    const codigo = codigoDaResposta(r);
    pendenciasDasContas.responder(usuarioId, alvo, chaveUsada, r.status, codigo);
    // A resposta deste envio desliga o "enviando" (se não houver um envio mais novo, L1 da 2ª rodada).
    terminarEnvio(numero);
    // A resposta atrasada (o formulário já fechou ou trocou): só relê; não fecha nem troca outro formulário (L2).
    if (!aberto.current) return falhou();
    setEnviando(false);
    setPendente(lerPendente(mes));
    if (r.ok && r.dados) {
      setChave(crypto.randomUUID());
      return aoLancar(r.dados);
    }
    if (r.status === 409 && codigo === CODIGO_CHAVE_OUTRA) {
      // A chave é de outro lançamento: uma chave nova; tocar de novo lança este mês (B1).
      setChave(crypto.randomUUID());
      setErro("Este envio já foi usado em outro lançamento. Toque de novo para lançar este mês.");
    } else if (r.status === 409 && codigo === CODIGO_MES_JA_LANCADO) {
      setJaEntrou(true);
      setErro("A conta deste mês já foi lançada. Veja a aba Contas.");
    } else if (r.status === 409 && (codigo === CODIGO_JA_GRAVADO || codigo === CODIGO_VERSAO_MUDOU)) {
      setJaEntrou(true);
      setErro(r.mensagem);
    } else setErro(r.mensagem);
    falhou();
  }
  return (
    <AjudaRecolhida>
      <form id={idDoForm} className="cad-form cp-pagar" onSubmit={(e) => void enviar(e)} noValidate data-testid="form-conta-do-mes">
        <h3>Lançar a conta de um mês</h3>
        {pendente && (
          <Aviso tipo="atencao" data-testid="aviso-mes-pendente">
            O envio da conta de {mesCurto(mes)} (às {horaNaLoja(new Date(pendente.em))}) pode ter entrado. Tocar em Lançar a conta do
            mês confere sem gravar de novo.{" "}
            {descartando ? (
              <>
                Descartar? Se o envio anterior entrou, a conta já está na lista; descartar só tira este aviso.{" "}
                <Botao type="button" variante="perigo" onClick={descartar} data-testid="confirmar-descartar-envio">
                  Sim, descartar
                </Botao>{" "}
                <Botao type="button" variante="secundario" onClick={() => setDescartando(false)}>
                  Não
                </Botao>
              </>
            ) : (
              <Botao type="button" variante="secundario" onClick={() => setDescartando(true)} data-testid="descartar-envio">
                Descartar este envio
              </Botao>
            )}
          </Aviso>
        )}
        <Campo
          rotulo="Mês"
          explicacao="O mês da conta (a competência). Cada mês tem uma conta só desta despesa."
          exemplo="Janeiro de 2027"
          type="month"
          value={mes}
          disabled={enviando}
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
        {erro && (
          <Aviso tipo="perigo" data-testid="erro-conta-do-mes">
            {erro}
          </Aviso>
        )}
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
