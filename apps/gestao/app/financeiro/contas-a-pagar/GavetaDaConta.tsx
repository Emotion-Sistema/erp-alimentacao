"use client";

/**
 * Gaveta da conta a pagar (E30 PR 5; decisão 0079), com as abas:
 * - Conta: a situação, as parcelas (o que está pago e o que falta de cada uma) e as ações que a pessoa pode fazer agora
 *   (aprovar, pagar, mudar, cancelar), cada uma só quando o servidor diz que pode (`podeAprovar`, `podePagar`, `podeMudar`);
 * - Pagamentos: os registrados (com os estornados), o comprovante para baixar e o Estornar (quem registrou, os sócios e o
 *   programador; `podeEstornar`). O reenvio de um pagamento já estornado mostra o aviso do servidor e a situação de agora
 *   (revisão do PR 740, L5), nunca "pago";
 * - Anexos: os arquivos da conta (boleto, nota), para baixar, e Anexar (foto ou PDF);
 * - Histórico: as versões (com o motivo), as aprovações e o cancelamento, do mais novo para o mais antigo (nada se apaga).
 * A chave de cada envio e o pagamento que pode ter entrado (revisão do PR 748, B1 e L9): o pagamento é guardado na aba ANTES de
 * ir ao servidor (`pendencias-das-contas.ts`, um por conta e parcela). Sem resposta (ou com 401 ou 5xx), tocar em Voltar e
 * registrar de novo volta com o mesmo conteúdo e a mesma chave (o servidor devolve o que já entrou); só 2xx ou 409 apagam a
 * pendência. Enquanto houver uma, a aba Conta avisa e oferece conferir. Depois de qualquer falha, a conta e a lista são lidas de
 * novo. O comprovante (o arquivo) não fica guardado: no reenvio, escolha de novo. Os botões do pagamento ficam no rodapé (L8).
 */
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  CODIGO_JA_GRAVADO,
  CODIGO_VERSAO_MUDOU,
  LIMITES_DA_CONTA_A_PAGAR as L,
  textoDaPagaPeloSocio,
  type BaixaDaConta,
  type DetalheDaContaAPagar,
} from "@erp/dominio/contas-a-pagar";
import {
  NOME_DO_TIPO_DE_CONTA,
  type ContasFinanceiras,
} from "@erp/dominio/financeiro-contas";
import { textoDoRateio } from "@erp/dominio/despesas-fixas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import {
  AjudaRecolhida,
  AreaDeTexto,
  BotaoExemplos,
  Campo,
  Selecao,
} from "../../Campo";
import { chamar } from "../../chamar";
import {
  formatarDataHora,
  horaNaLoja,
  hojeNaLoja,
  reaisNoCampo,
} from "../../formatar";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import {
  alvoDePagar,
  codigoDaResposta,
  pendenciasDasContas,
  type Pendencia,
} from "./pendencias-das-contas";
import { dataCurta, SeloDaConta } from "./ContasAPagar";
import { FormularioDaConta } from "./FormularioDaConta";

type Aba = "conta" | "pagamentos" | "anexos" | "historico";
const ABAS: { id: Aba; nome: string }[] = [
  { id: "conta", nome: "Conta" },
  { id: "pagamentos", nome: "Pagamentos" },
  { id: "anexos", nome: "Anexos" },
  { id: "historico", nome: "Histórico" },
];
/** De onde o dinheiro pode sair (D25: banco, cofre e cartão da empresa; o banco confere a mesma lista). */
const PODE_SAIR_DE = new Set(["banco", "cofre", "cartao_credito"]);

const novaChave = () => crypto.randomUUID();

/** O arquivo escolhido em base64 (sem o "data:...;base64,"). */
function emBase64(arquivo: File): Promise<string> {
  return new Promise((resolver, recusar) => {
    const leitor = new FileReader();
    leitor.onload = () =>
      resolver(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.onerror = () =>
      recusar(new Error("Não foi possível ler o arquivo."));
    leitor.readAsDataURL(arquivo);
  });
}

/**
 * Escolher um arquivo (foto ou PDF): o botão abre a escolha do aparelho; o campo de arquivo fica escondido (como a foto do
 * produto), sem `capture`: no celular a pessoa escolhe entre a galeria e a câmera.
 */
function EscolherArquivo({
  texto,
  rotulo,
  testid,
  desligado,
  aoEscolher,
}: {
  texto: string;
  rotulo: string;
  testid: string;
  desligado?: boolean;
  aoEscolher: (a: File | null) => void;
}) {
  const campo = useRef<HTMLInputElement>(null);
  return (
    <>
      <Botao
        type="button"
        variante="secundario"
        disabled={desligado}
        onClick={() => campo.current?.click()}
      >
        {texto}
      </Botao>
      <input
        ref={campo}
        type="file"
        accept="image/*,application/pdf"
        hidden
        aria-label={rotulo}
        data-testid={testid}
        onChange={(e) => {
          aoEscolher(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
        onInput={(e) => e.stopPropagation()}
      />
    </>
  );
}

/**
 * "Descartar este envio" (revisão do PR 748, L2), com confirmação: tira o aviso do envio que pode ter entrado sem perguntar
 * ao servidor (se o envio entrou, ele já está na conta; descartar não desfaz nada).
 */
function DescartarEnvio({ aoDescartar }: { aoDescartar: () => void }) {
  const [confirmando, setConfirmando] = useState(false);
  return confirmando ? (
    <span>
      Descartar? Se o envio anterior entrou, ele já está em Pagamentos; descartar só tira este aviso.{" "}
      <Botao type="button" variante="perigo" onClick={aoDescartar} data-testid="confirmar-descartar-envio">
        Sim, descartar
      </Botao>{" "}
      <Botao type="button" variante="secundario" onClick={() => setConfirmando(false)}>
        Não
      </Botao>
    </span>
  ) : (
    <Botao type="button" variante="secundario" onClick={() => setConfirmando(true)} data-testid="descartar-envio">
      Descartar este envio
    </Botao>
  );
}

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

/** O que fica guardado do pagamento que pode ter entrado (nada sensível; o arquivo do comprovante não). */
type PagamentoGuardado = {
  parcela: string;
  valor: string;
  juros: string;
  multa: string;
  desconto: string;
  dia: string;
  origem: string;
  versao: number;
  comComprovante: boolean;
};

export function GavetaDaConta({
  contaId,
  usuarioId,
  podeGerenciar,
  podeVerSocios = false,
  aoFechar,
  aoMudar,
}: {
  contaId: number;
  usuarioId: number;
  podeGerenciar: boolean;
  /** Vê o movimento dos sócios (`financeiro.socios`, E30 PR 9b): só então a conta paga pelo sócio mostra o link do aporte. */
  podeVerSocios?: boolean;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [conta, setConta] = useState<DetalheDaContaAPagar | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [aba, setAba] = useState<Aba>("conta");
  const [acao, setAcao] = useState<"pagar" | "cancelar" | "mudar" | null>(null);
  const [sujo, setSujo] = useState(false);
  const [gravandoPagamento, setGravandoPagamento] = useState(false);
  const prefixo = useId();
  const idDoPagar = useId();

  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<DetalheDaContaAPagar>(
      `/api/financeiro/contas-a-pagar/conta?id=${contaId}`,
    );
    if (r.ok && r.dados) setConta(r.dados);
    else setErro(r.mensagem);
  }, [contaId]);
  useEffect(() => {
    void ler();
  }, [ler]);

  /** Depois de qualquer falha: a conta e a lista lidas de novo (B1). */
  const falhou = () => {
    void ler();
    aoMudar();
  };
  /** A resposta de uma gravação: a conta como está agora (e o aviso do servidor, se veio). */
  const gravou = (d: DetalheDaContaAPagar) => {
    setConta(d);
    setAviso(d.aviso ?? "");
    setAcao(null);
    setSujo(false);
    aoMudar();
  };

  if (acao === "mudar" && conta)
    return (
      <FormularioDaConta
        conta={conta}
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
      titulo={
        conta ? `Conta a pagar ${conta.atual.descricao}` : "Conta a pagar"
      }
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-conta-a-pagar"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Conta a pagar</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">
              {conta?.atual.descricao ?? "Carregando…"}
            </span>
            {conta && (
              <span className="cad-gaveta__sub" data-testid="numero-da-conta">
                Nº {conta.id}, {reais(conta.atual.valorCentavos)}
                {conta.atual.fornecedor ? `, ${conta.atual.fornecedor}` : ""}
              </span>
            )}
          </span>
        </>
      }
      topo={
        <AbasDaGaveta
          abas={ABAS}
          atual={aba}
          aoEscolher={(a) => setAba(a as Aba)}
          prefixo={prefixo}
        />
      }
      rodape={
        acao === "pagar" ? (
          <>
            <Botao
              type="button"
              variante="secundario"
              onClick={() => setAcao(null)}
            >
              Voltar
            </Botao>
            <Botao
              type="submit"
              form={idDoPagar}
              disabled={gravandoPagamento}
              data-testid="confirmar-pagamento"
            >
              <Icone nome="ok" />
              Registrar o pagamento
            </Botao>
          </>
        ) : (
          <Fechar />
        )
      }
    >
      <div className="pn-detalhe">
        {!conta && !erro && <p className="hor-vazio">Carregando a conta…</p>}
        {erro && (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void ler()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {aviso && (
          <Aviso tipo="atencao" data-testid="aviso-do-servidor">
            {aviso}
          </Aviso>
        )}
        {conta && (
          <>
            <PainelDaAba id="conta" atual={aba} prefixo={prefixo}>
              <AbaDaConta
                conta={conta}
                usuarioId={usuarioId}
                podeVerSocios={podeVerSocios}
                idDoPagar={idDoPagar}
                acao={acao}
                setAcao={setAcao}
                gravou={gravou}
                falhou={falhou}
                setGravandoPagamento={setGravandoPagamento}
              />
            </PainelDaAba>
            <PainelDaAba id="pagamentos" atual={aba} prefixo={prefixo}>
              <Pagamentos conta={conta} gravou={gravou} falhou={falhou} />
            </PainelDaAba>
            <PainelDaAba id="anexos" atual={aba} prefixo={prefixo}>
              <Anexos
                conta={conta}
                podeGerenciar={podeGerenciar}
                aoAnexar={() => void ler().then(aoMudar)}
              />
            </PainelDaAba>
            <PainelDaAba id="historico" atual={aba} prefixo={prefixo}>
              <Historico conta={conta} />
            </PainelDaAba>
          </>
        )}
      </div>
    </JanelaModal>
  );
}

// ---------------------------------------------------------------- aba Conta

function AbaDaConta({
  conta,
  usuarioId,
  podeVerSocios,
  idDoPagar,
  acao,
  setAcao,
  gravou,
  falhou,
  setGravandoPagamento,
}: {
  conta: DetalheDaContaAPagar;
  usuarioId: number;
  podeVerSocios: boolean;
  idDoPagar: string;
  acao: "pagar" | "cancelar" | "mudar" | null;
  setAcao: (a: "pagar" | "cancelar" | "mudar" | null) => void;
  gravou: (d: DetalheDaContaAPagar) => void;
  falhou: () => void;
  setGravandoPagamento: (b: boolean) => void;
}) {
  // Só para desenhar de novo depois de "Descartar este envio".
  const [, setDescartados] = useState(0);
  // O pagamento desta conta que pode ter entrado (B1), lido de novo a cada desenho (some quando o servidor responde).
  const pendente =
    acao === null
      ? pendenciasDasContas.doPagamento<PagamentoGuardado>(usuarioId, conta.id)
      : null;
  const [erro, setErro] = useState("");
  const [aprovando, setAprovando] = useState(false);
  const hoje = hojeNaLoja();
  async function aprovar() {
    setErro("");
    setAprovando(true);
    const r = await chamar<DetalheDaContaAPagar>(
      "/api/financeiro/contas-a-pagar/aprovar",
      "POST",
      { id: conta.id, versao: conta.atual.versao },
    );
    setAprovando(false);
    if (r.ok && r.dados) gravou(r.dados);
    else {
      setErro(r.mensagem);
      falhou();
    }
  }
  const pagoDe = (n: number) =>
    conta.pagoPorParcela.find((p) => p.numero === n);
  // A conta paga pelo sócio (D58) não parece devida: nunca "Atrasada".
  const atrasada =
    !conta.pagaPeloSocio &&
    conta.situacao !== "paga" &&
    conta.situacao !== "cancelada" &&
    conta.pagoPorParcela.some(
      (p, i) =>
        p.faltaCentavos > 0 && conta.atual.parcelas[i]!.vencimento < hoje,
    );
  return (
    <div className="cad-form">
      <SeloDaConta situacao={conta.situacao} atrasada={atrasada} />
      {conta.pagaPeloSocio && (
        <Aviso tipo="info" data-testid="paga-pelo-socio">
          {textoDaPagaPeloSocio(conta.pagaPeloSocio)}
          {/* O aporte que pagou a conta (E30 PR 9b): só quem vê o movimento dos sócios (os sócios e o programador). */}
          {podeVerSocios && (
            <>
              {" "}
              <Link
                href={`/financeiro/socios?conta=${conta.id}&dia=${conta.pagaPeloSocio.dia}`}
                data-testid="link-do-movimento-do-socio"
              >
                Ver o aporte do sócio
              </Link>
            </>
          )}
        </Aviso>
      )}
      <dl className="ct-dados">
        {conta.origem === "compra" && (
          <div data-testid="origem-da-conta">
            <dt>Origem</dt>
            <dd>Compra recebida (entrada de mercadoria nº {conta.entradaId}): nasceu sozinha da entrada.</dd>
          </div>
        )}
        {conta.origem === "fatura" && conta.fatura && (
          <div data-testid="origem-da-conta">
            <dt>Origem</dt>
            <dd>
              Fatura do cartão {conta.fatura.cartao}, fechou em {dataCurta(conta.fatura.fechamento)}: nasceu sozinha do fechamento. As compras
              dela já estão pagas no cartão; pague só esta conta.
              <ul className="cp-lista-simples" aria-label="O que entrou na fatura" data-testid="itens-da-fatura">
                {conta.fatura.itens.map((i) => (
                  <li key={i.id}>
                    {dataCurta(i.dia)}: {i.descricao}
                    {i.contaPagarId ? ` (conta nº ${i.contaPagarId})` : ""}, {reais(i.valorCentavos)}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        {conta.origem === "motoboy" && conta.prestacao && (
          <div data-testid="origem-da-conta">
            <dt>Origem</dt>
            <dd>
              Prestação de contas nº {conta.prestacao.id} do motoboy {conta.prestacao.motoboy}: nasceu sozinha do fechamento no caixa.
            </dd>
          </div>
        )}
        {conta.origem === "despesa_fixa" && conta.despesaFixa && (
          <>
            <div data-testid="origem-da-conta">
              <dt>Origem</dt>
              <dd>
                Despesa fixa “{conta.despesaFixa.descricao}”, conta de{" "}
                {conta.despesaFixa.mes.split("-").reverse().join("/")}
                {conta.despesaFixa.automatica
                  ? conta.despesaFixa.herdouAprovacao
                    ? ": gerada pelo “repetir todo mês”, já aprovada com a despesa fixa."
                    : ": gerada pelo “repetir todo mês”."
                  : ": lançada à mão."}
              </dd>
            </div>
            <div data-testid="rateio-da-conta">
              <dt>Rateio</dt>
              <dd>{textoDoRateio(conta.despesaFixa.rateio)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Categoria</dt>
          <dd>
            {conta.atual.grupo}: {conta.atual.categoria}
          </dd>
        </div>
        <div>
          <dt>Mês de competência</dt>
          <dd>{conta.atual.competencia.split("-").reverse().join("/")}</dd>
        </div>
        <div>
          <dt>Aprovação</dt>
          <dd>
            {conta.aprovacao
              ? `${conta.aprovacao.por}, ${formatarDataHora(conta.aprovacao.em)}`
              : conta.situacao === "cancelada"
                ? "-"
                : "Esperando um sócio"}
          </dd>
        </div>
      </dl>
      {conta.cancelamento && (
        <Aviso tipo="atencao">
          Cancelada por {conta.cancelamento.por} em{" "}
          {formatarDataHora(conta.cancelamento.em)}: {conta.cancelamento.motivo}
        </Aviso>
      )}
      <ul
        className="cp-lista-simples"
        aria-label="Parcelas"
        data-testid="parcelas-da-conta"
      >
        {conta.atual.parcelas.map((p) => {
          const pg = pagoDe(p.numero);
          return (
            <li key={p.numero} data-testid={`parcela-da-conta-${p.numero}`}>
              <span>
                <strong>Parcela {p.numero}</strong>, vence{" "}
                {dataCurta(p.vencimento)}
              </span>
              <span className="lp-numero">
                {reais(p.valorCentavos)}
                {pg && pg.pagoCentavos > 0
                  ? pg.faltaCentavos > 0
                    ? `: pago ${reais(pg.pagoCentavos)}, falta ${reais(pg.faltaCentavos)}`
                    : ": paga"
                  : ""}
              </span>
            </li>
          );
        })}
      </ul>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {pendente && (
        <Aviso tipo="atencao" data-testid="aviso-pagamento-pendente">
          O pagamento da parcela {pendente.pendencia.campos.parcela} enviado às{" "}
          {horaNaLoja(new Date(pendente.pendencia.em))} pode ter entrado. Tocar
          em Conferir o envio confere sem gravar de novo.{" "}
          <Botao
            variante="secundario"
            onClick={() => setAcao("pagar")}
            data-testid="conferir-pagamento"
          >
            Conferir o envio
          </Botao>{" "}
          <DescartarEnvio
            aoDescartar={() => {
              pendenciasDasContas.descartar(usuarioId, pendente.alvo);
              setDescartados((n) => n + 1);
            }}
          />
        </Aviso>
      )}
      {acao === null && (
        <div className="cp-acoes">
          {conta.podeAprovar && (
            <Botao
              onClick={() => void aprovar()}
              disabled={aprovando}
              data-testid="aprovar-conta"
            >
              <Icone nome="ok" />
              Aprovar
            </Botao>
          )}
          {conta.podePagar && !pendente && (
            <Botao
              onClick={() => setAcao("pagar")}
              variante={conta.podeAprovar ? "secundario" : "primario"}
              data-testid="registrar-pagamento"
            >
              Registrar pagamento
            </Botao>
          )}
          {conta.podeMudar && (
            <Botao
              variante="secundario"
              onClick={() => setAcao("mudar")}
              data-testid="mudar-conta"
            >
              Mudar
            </Botao>
          )}
          {/* A fatura do cartão não se cancela (revisão do PR 813, B2): o valor se corrige ao pagar. */}
          {conta.podeMudar && conta.origem !== "fatura" && (
            <Botao
              variante="secundario"
              onClick={() => setAcao("cancelar")}
              data-testid="cancelar-conta"
            >
              Cancelar a conta
            </Botao>
          )}
        </div>
      )}
      {!conta.podeAprovar && conta.situacao === "a_aprovar" && (
        <p className="lp-suave">
          Quem lançou ou mudou a conta não aprova: um sócio (ou o programador)
          aprova antes do pagamento.
        </p>
      )}
      {acao === "pagar" && (
        <Pagar
          conta={conta}
          usuarioId={usuarioId}
          idDoForm={idDoPagar}
          gravou={gravou}
          falhou={falhou}
          setGravando={setGravandoPagamento}
        />
      )}
      {acao === "cancelar" && (
        <CancelarConta
          conta={conta}
          aoCancelar={() => setAcao(null)}
          gravou={gravou}
          falhou={falhou}
        />
      )}
    </div>
  );
}

function Pagar({
  conta,
  usuarioId,
  idDoForm,
  gravou,
  falhou,
  setGravando: avisarGravando,
}: {
  conta: DetalheDaContaAPagar;
  usuarioId: number;
  idDoForm: string;
  gravou: (d: DetalheDaContaAPagar) => void;
  falhou: () => void;
  setGravando: (b: boolean) => void;
}) {
  // O pagamento que pode ter entrado (B1) volta com o mesmo conteúdo e a mesma chave.
  const [pendente] = useState<{
    alvo: string;
    pendencia: Pendencia<PagamentoGuardado>;
  } | null>(() =>
    pendenciasDasContas.doPagamento<PagamentoGuardado>(usuarioId, conta.id),
  );
  const g = pendente?.pendencia.campos;
  const abertas = conta.pagoPorParcela.filter(
    (p) => p.faltaCentavos > 0 || String(p.numero) === g?.parcela,
  );
  const [parcela, setParcela] = useState(
    g?.parcela ?? String(abertas[0]?.numero ?? ""),
  );
  const falta =
    conta.pagoPorParcela.find((p) => String(p.numero) === parcela)
      ?.faltaCentavos ?? 0;
  const [valor, setValor] = useState(
    g?.valor ?? reaisNoCampo(abertas[0]?.faltaCentavos ?? 0),
  );
  const [juros, setJuros] = useState(g?.juros ?? "");
  const [multa, setMulta] = useState(g?.multa ?? "");
  const [desconto, setDesconto] = useState(g?.desconto ?? "");
  const [dia, setDia] = useState(g?.dia ?? hojeNaLoja());
  const [origem, setOrigem] = useState(g?.origem ?? "");
  const [contas, setContas] = useState<ContasFinanceiras | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState("");
  const [gravando, setGravandoLocal] = useState(false);
  const [jaEntrou, setJaEntrou] = useState(false);
  const [chave, setChave] = useState(
    () => pendente?.pendencia.chave ?? novaChave(),
  );
  const setGravando = (b: boolean) => {
    setGravandoLocal(b);
    avisarGravando(b || jaEntrou);
  };
  useEffect(() => {
    void chamar<ContasFinanceiras>("/api/financeiro/contas").then((r) =>
      r.ok && r.dados ? setContas(r.dados) : setErro(r.mensagem),
    );
  }, []);
  useEffect(() => () => avisarGravando(false), [avisarGravando]);
  /** O formulário ainda está na tela (L4). */
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);
  // O cartão só com os dias da fatura cadastrados, e nunca para pagar a própria fatura de um cartão (E30 PR 6b; o banco confere).
  const origens = (contas?.contas ?? []).filter(
    (c) =>
      (c.ativa &&
        PODE_SAIR_DE.has(c.tipo) &&
        (c.tipo !== "cartao_credito" || (conta.origem !== "fatura" && c.diaFechamento !== null && c.diaVencimento !== null))) ||
      String(c.id) === origem,
  );
  const opcional = (t: string) => (t.trim() === "" ? 0 : centavosDoTexto(t));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const v = centavosDoTexto(valor);
    const [j, m, d] = [opcional(juros), opcional(multa), opcional(desconto)];
    if (!parcela) return setErro("Escolha a parcela.");
    if (v === null || v < 1)
      return setErro("Valor pago da parcela inválido. Use o formato 1.250,90.");
    // A chave desta gaveta já foi enviada (L3): o reenvio vai direto ao servidor, que devolve o que já entrou; "passa do que
    // falta" seria o próprio envio anterior.
    const chaveJaEnviada = pendenciasDasContas.doPagamento(usuarioId, conta.id)?.pendencia.chave === chave;
    if (!chaveJaEnviada && v > falta)
      return setErro(
        `O valor passa do que falta na parcela (${reais(falta)}).`,
      );
    if (j === null || m === null || d === null)
      return setErro(
        "Juros, multa ou desconto inválidos. Use o formato 12,50.",
      );
    if (d > v) return setErro("O desconto não passa do valor pago da parcela.");
    if (!origem) return setErro("Escolha de onde saiu o dinheiro.");
    setErro("");
    setGravando(true);
    let comprovante: { arquivo: string; nome: string } | null = null;
    try {
      if (arquivo)
        comprovante = {
          arquivo: await emBase64(arquivo),
          nome: arquivo.name.slice(0, L.nomeDoArquivoMaximo),
        };
    } catch {
      setGravando(false);
      return setErro(
        "Não foi possível ler o comprovante. Escolha o arquivo de novo.",
      );
    }
    if (jaEntrou) return;
    const chaveUsada = chave;
    const versao = g?.versao ?? conta.atual.versao;
    const alvo = alvoDePagar(conta.id, Number(parcela));
    // Uma pendência por conta e parcela: trocar de parcela num reenvio troca o alvo (a anterior sai com a resposta da chave).
    const anterior = pendenciasDasContas.doPagamento(usuarioId, conta.id);
    if (anterior && anterior.alvo !== alvo && anterior.pendencia.chave === chaveUsada) pendenciasDasContas.descartar(usuarioId, anterior.alvo);
    // Guardado ANTES de enviar (B1).
    pendenciasDasContas.guardar<PagamentoGuardado>(
      usuarioId,
      alvo,
      chaveUsada,
      {
        parcela,
        valor,
        juros,
        multa,
        desconto,
        dia,
        origem,
        versao,
        comComprovante: !!arquivo,
      },
    );
    const r = await chamar<DetalheDaContaAPagar>(
      "/api/financeiro/contas-a-pagar/pagar",
      "POST",
      {
        chave: chaveUsada,
        id: conta.id,
        versao,
        parcela: Number(parcela),
        contaFinanceiraId: Number(origem),
        dia,
        valorCentavos: v,
        jurosCentavos: j,
        multaCentavos: m,
        descontoCentavos: d,
        comprovante,
      },
    );
    const codigo = codigoDaResposta(r);
    pendenciasDasContas.responder(usuarioId, alvo, chaveUsada, r.status, codigo);
    // A pessoa tocou em Voltar durante o envio (L4): a resposta atrasada só relê a conta e a lista.
    if (!montado.current) return falhou();
    setGravando(false);
    if (r.ok && r.dados) {
      setChave(novaChave());
      return gravou(r.dados);
    }
    // O 409 decide pelo código, nunca pelo texto (L1).
    if (r.status === 409 && codigo === CODIGO_JA_GRAVADO) {
      setJaEntrou(true);
      avisarGravando(true);
      setErro(`${r.mensagem} O envio anterior já entrou: toque em Voltar e confira em Pagamentos.`);
    } else if (r.status === 409 && codigo === CODIGO_VERSAO_MUDOU) {
      setJaEntrou(true);
      avisarGravando(true);
      setErro(`${r.mensagem} Toque em Voltar: a conta já foi lida de novo.`);
    } else setErro(r.mensagem);
    falhou();
  }

  const total =
    (centavosDoTexto(valor) ?? 0) +
    (opcional(juros) ?? 0) +
    (opcional(multa) ?? 0) -
    (opcional(desconto) ?? 0);
  return (
    <AjudaRecolhida>
      <form
        id={idDoForm}
        className="cad-form cp-parcela"
        onSubmit={(e) => void enviar(e)}
        noValidate
        data-testid="form-pagar"
        aria-busy={gravando}
      >
        <p>
          <strong>Registrar pagamento.</strong> Pague no aplicativo do banco e
          registre aqui o que foi pago.
        </p>
        <BotaoExemplos />
        {pendente && (
          <Aviso tipo="atencao" data-testid="aviso-pendente">
            O envio anterior (às {horaNaLoja(new Date(pendente.pendencia.em))})
            pode ter entrado. Tocar em Registrar o pagamento confere sem gravar
            de novo.
            {pendente.pendencia.campos.comComprovante
              ? " O comprovante não fica guardado: escolha o arquivo de novo."
              : ""}
          </Aviso>
        )}
        <Selecao
          rotulo="Parcela"
          explicacao="A parcela que foi paga."
          exemplo="Parcela 1"
          opcoes={abertas.map((p) => ({
            valor: String(p.numero),
            texto: `Parcela ${p.numero}: falta ${reais(p.faltaCentavos)}`,
          }))}
          value={parcela}
          onChange={(e) => {
            setParcela(e.target.value);
            setValor(
              reaisNoCampo(
                abertas.find((p) => String(p.numero) === e.target.value)
                  ?.faltaCentavos ?? 0,
              ),
            );
          }}
        />
        <Campo
          rotulo="Valor pago da parcela"
          explicacao="Quanto da parcela foi pago (sem juros e multa). Menos que o total deixa o resto em aberto."
          exemplo="1.250,90"
          prefixo="R$"
          value={valor}
          inputMode="decimal"
          maxLength={16}
          onChange={(e) => setValor(e.target.value)}
          autoComplete="off"
          data-testid="campo-valor-pago"
        />
        <Campo
          rotulo="Juros"
          explicacao="Opcional. Os juros pagos por atraso."
          exemplo="12,50"
          prefixo="R$"
          value={juros}
          inputMode="decimal"
          maxLength={16}
          onChange={(e) => setJuros(e.target.value)}
          autoComplete="off"
        />
        <Campo
          rotulo="Multa"
          explicacao="Opcional. A multa paga por atraso."
          exemplo="25,00"
          prefixo="R$"
          value={multa}
          inputMode="decimal"
          maxLength={16}
          onChange={(e) => setMulta(e.target.value)}
          autoComplete="off"
        />
        <Campo
          rotulo="Desconto"
          explicacao="Opcional. O desconto dado pelo fornecedor (não passa do valor pago da parcela)."
          exemplo="10,00"
          prefixo="R$"
          value={desconto}
          inputMode="decimal"
          maxLength={16}
          onChange={(e) => setDesconto(e.target.value)}
          autoComplete="off"
        />
        <Campo
          rotulo="Dia do pagamento"
          explicacao="Hoje ou um dia que já passou."
          exemplo="Hoje"
          type="date"
          max={hojeNaLoja()}
          value={dia}
          onChange={(e) => setDia(e.target.value)}
        />
        <Selecao
          rotulo="De onde saiu o dinheiro"
          explicacao="A conta do banco, o cofre ou o cartão da empresa (no cartão, a conta fica paga no dia)."
          exemplo="Itaú (banco)"
          opcoes={[
            { valor: "", texto: contas ? "Escolha a conta" : "Carregando…" },
            ...origens.map((c) => ({
              valor: String(c.id),
              texto: `${c.nome} (${NOME_DO_TIPO_DE_CONTA[c.tipo]})`,
            })),
          ]}
          value={origem}
          onChange={(e) => setOrigem(e.target.value)}
          data-testid="campo-origem"
        />
        <EscolherArquivo
          texto={
            arquivo
              ? `Comprovante: ${arquivo.name} (trocar)`
              : "Anexar o comprovante (opcional, foto ou PDF)"
          }
          rotulo="Comprovante do pagamento"
          testid="arquivo-comprovante"
          aoEscolher={setArquivo}
        />
        <p className="lp-suave">Total que saiu: {reais(Math.max(total, 0))}</p>
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </form>
    </AjudaRecolhida>
  );
}

/** Pede o motivo e confirma (cancelar a conta, estornar um pagamento). */
function ComMotivo({
  titulo,
  explicacao,
  exemplo,
  botao,
  testid,
  aoCancelar,
  aoConfirmar,
}: {
  titulo: ReactNode;
  explicacao: string;
  exemplo: string;
  botao: string;
  testid: string;
  aoCancelar: () => void;
  aoConfirmar: (motivo: string) => Promise<string>;
}) {
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (motivo.trim().length < L.motivoMinimo)
      return setErro("Escreva o motivo.");
    setGravando(true);
    const problema = await aoConfirmar(motivo.trim());
    setGravando(false);
    setErro(problema);
  }
  return (
    <AjudaRecolhida>
      <form
        className="cad-form cp-parcela"
        onSubmit={(e) => void enviar(e)}
        noValidate
        data-testid={testid}
      >
        <p>{titulo}</p>
        <BotaoExemplos />
        <AreaDeTexto
          rotulo="Motivo"
          explicacao={explicacao}
          exemplo={exemplo}
          value={motivo}
          maxLength={L.motivoMaximo}
          onChange={(e) => setMotivo(e.target.value)}
        />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cp-acoes">
          <Botao type="button" variante="secundario" onClick={aoCancelar}>
            Voltar
          </Botao>
          <Botao type="submit" variante="perigo" disabled={gravando}>
            {botao}
          </Botao>
        </div>
      </form>
    </AjudaRecolhida>
  );
}

function CancelarConta({
  conta,
  aoCancelar,
  gravou,
  falhou,
}: {
  conta: DetalheDaContaAPagar;
  aoCancelar: () => void;
  gravou: (d: DetalheDaContaAPagar) => void;
  falhou: () => void;
}) {
  return (
    <ComMotivo
      titulo={<strong>Cancelar a conta.</strong>}
      explicacao="Por que a conta não vai ser paga. Fica no histórico, com o seu nome; nada se apaga."
      exemplo="Lançada em dobro: a mesma nota já está na conta 12"
      botao="Cancelar a conta"
      testid="form-cancelar"
      aoCancelar={aoCancelar}
      aoConfirmar={async (motivo) => {
        const r = await chamar<DetalheDaContaAPagar>(
          "/api/financeiro/contas-a-pagar/cancelar",
          "POST",
          { id: conta.id, motivo },
        );
        if (r.ok && r.dados) {
          gravou(r.dados);
          return "";
        }
        falhou();
        return r.mensagem;
      }}
    />
  );
}

// ---------------------------------------------------------------- aba Pagamentos

function Pagamentos({
  conta,
  gravou,
  falhou,
}: {
  conta: DetalheDaContaAPagar;
  gravou: (d: DetalheDaContaAPagar) => void;
  falhou: () => void;
}) {
  const [estornando, setEstornando] = useState<BaixaDaConta | null>(null);
  if (conta.baixas.length === 0)
    return <p className="hor-vazio">Nenhum pagamento registrado ainda.</p>;
  return (
    <div className="cad-form">
      <ul
        className="cp-lista-simples"
        aria-label="Pagamentos"
        data-testid="pagamentos"
      >
        {conta.baixas.map((b) => (
          <li key={b.id} data-testid={`pagamento-${b.id}`}>
            <span>
              <strong>
                Parcela {b.parcela}: {reais(b.totalCentavos)}
              </strong>{" "}
              em {dataCurta(b.dia)}, {b.socio !== null ? `pago com o dinheiro do sócio ${b.socio} (aporte)` : `de ${b.contaFinanceira}`}
              {b.naEntrada && " (informado na entrada de mercadoria)"}
              {b.fatura && (
                <span data-testid={`fatura-do-pagamento-${b.id}`}>
                  {b.fatura.fechada ? `; entrou na fatura que fechou em ${dataCurta(b.fatura.fechamento)}` : `; entra na fatura que fecha em ${dataCurta(b.fatura.fechamento)}`}
                </span>
              )}
              {b.socio !== null && b.estorno === null && (
                <>
                  <br />
                  <span className="lp-suave">Para desfazer, um sócio estorna o aporte em Movimento dos sócios.</span>
                </>
              )}
              <br />
              <span className="lp-suave">
                Registrado por {b.por}, {formatarDataHora(b.em)}
                {b.jurosCentavos + b.multaCentavos + b.descontoCentavos > 0 &&
                  ` (parcela ${reais(b.principalCentavos)}, juros ${reais(b.jurosCentavos)}, multa ${reais(b.multaCentavos)}, desconto ${reais(b.descontoCentavos)})`}
              </span>
              {b.estorno && (
                <>
                  <br />
                  <strong>Estornado</strong> por {b.estorno.por},{" "}
                  {formatarDataHora(b.estorno.em)}: {b.estorno.motivo}
                </>
              )}
            </span>
            <span className="cp-acoes">
              {b.comprovante && (
                <a
                  className="erp-botao erp-botao--secundario"
                  href={`/api/financeiro/contas-a-pagar/comprovante?id=${b.id}`}
                  download
                >
                  Baixar o comprovante
                </a>
              )}
              {b.podeEstornar && estornando === null && (
                <Botao
                  variante="secundario"
                  onClick={() => setEstornando(b)}
                  data-testid={`estornar-${b.id}`}
                >
                  Estornar
                </Botao>
              )}
            </span>
          </li>
        ))}
      </ul>
      {estornando && (
        <ComMotivo
          titulo={
            <>
              <strong>Estornar o pagamento</strong> da parcela{" "}
              {estornando.parcela} ({reais(estornando.totalCentavos)}). A
              parcela volta a ficar em aberto.
            </>
          }
          explicacao="Por que o pagamento está sendo desfeito. Fica no histórico, com o seu nome."
          exemplo="Registrado na conta errada"
          botao="Estornar"
          testid="form-estornar"
          aoCancelar={() => setEstornando(null)}
          aoConfirmar={async (motivo) => {
            const r = await chamar<DetalheDaContaAPagar>(
              "/api/financeiro/contas-a-pagar/estornar-pagamento",
              "POST",
              { baixaId: estornando.id, motivo },
            );
            if (r.ok && r.dados) {
              setEstornando(null);
              gravou(r.dados);
              return "";
            }
            falhou();
            return r.mensagem;
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- aba Anexos

function Anexos({
  conta,
  podeGerenciar,
  aoAnexar,
}: {
  conta: DetalheDaContaAPagar;
  podeGerenciar: boolean;
  aoAnexar: () => void;
}) {
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Anexa quem tem financeiro.gerenciar (o servidor confere); a conta paga ainda recebe anexo (a nota que chegou depois, D32).
  const podeAnexar = podeGerenciar && conta.situacao !== "cancelada";
  async function escolhido(arquivo: File | undefined) {
    if (!arquivo) return;
    setErro("");
    setEnviando(true);
    try {
      const r = await chamar("/api/financeiro/contas-a-pagar/anexo", "POST", {
        contaId: conta.id,
        arquivo: await emBase64(arquivo),
        nome: arquivo.name.slice(0, L.nomeDoArquivoMaximo),
      });
      if (r.ok) aoAnexar();
      else setErro(r.mensagem);
    } catch {
      setErro("Não foi possível ler o arquivo. Escolha de novo.");
    }
    setEnviando(false);
  }
  return (
    <div className="cad-form">
      {conta.anexos.length === 0 ? (
        <p className="hor-vazio">
          Nenhum anexo. Anexe o boleto ou a nota (foto ou PDF).
        </p>
      ) : (
        <ul
          className="cp-lista-simples"
          aria-label="Anexos"
          data-testid="anexos"
        >
          {conta.anexos.map((a) => (
            <li key={a.id}>
              <span>
                {a.nome ??
                  (a.tipo === "application/pdf" ? "Arquivo PDF" : "Foto")}
                <br />
                <span className="lp-suave">
                  {a.por}, {formatarDataHora(a.em)}
                </span>
              </span>
              <a
                className="erp-botao erp-botao--secundario"
                href={`/api/financeiro/contas-a-pagar/anexo?id=${a.id}`}
                download
              >
                Baixar
              </a>
            </li>
          ))}
        </ul>
      )}
      {podeAnexar && conta.anexos.length < L.anexosPorConta && (
        <EscolherArquivo
          texto={
            enviando
              ? "Enviando…"
              : `Anexar foto ou PDF (até ${L.anexosPorConta} por conta)`
          }
          rotulo="Anexo da conta"
          testid="arquivo-anexo"
          desligado={enviando}
          aoEscolher={(a) => void escolhido(a ?? undefined)}
        />
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
    </div>
  );
}

// ---------------------------------------------------------------- aba Histórico

function Historico({ conta }: { conta: DetalheDaContaAPagar }) {
  type Evento = { em: string; texto: string };
  const eventos: Evento[] = [
    ...[conta.atual, ...conta.anteriores].map((v) => ({
      em: v.em,
      texto:
        v.versao === 1
          ? conta.origem === "compra"
            ? `Nasceu da compra recebida (entrada de ${v.por}, ${reais(v.valorCentavos)})`
            : conta.origem === "motoboy"
              ? `Nasceu da prestação do motoboy (fechada por ${v.por}, ${reais(v.valorCentavos)})`
              : conta.origem === "fatura"
                ? `Nasceu do fechamento da fatura do cartão (${reais(v.valorCentavos)})`
              : conta.despesaFixa?.automatica
                ? `Gerada pela despesa fixa, pelo “repetir todo mês” (${reais(v.valorCentavos)})`
                : `Lançada por ${v.por} (${reais(v.valorCentavos)})`
          : `Mudada por ${v.por} (versão ${v.versao}, ${reais(v.valorCentavos)}): ${v.motivo ?? ""}`,
    })),
    ...conta.aprovacoes.map((a) => ({
      em: a.em,
      texto: `Aprovada por ${a.por} (versão ${a.versao})`,
    })),
    ...conta.baixas.map((b) => ({
      em: b.em,
      texto: `Pagamento da parcela ${b.parcela} (${reais(b.totalCentavos)}) registrado por ${b.por}`,
    })),
    ...conta.baixas.flatMap((b) =>
      b.estorno
        ? [
            {
              em: b.estorno.em,
              texto: `Pagamento da parcela ${b.parcela} estornado por ${b.estorno.por}: ${b.estorno.motivo}`,
            },
          ]
        : [],
    ),
    ...conta.anexos.map((a) => ({ em: a.em, texto: `Anexo de ${a.por}` })),
    ...(conta.cancelamento
      ? [
          {
            em: conta.cancelamento.em,
            texto: `Cancelada por ${conta.cancelamento.por}: ${conta.cancelamento.motivo}`,
          },
        ]
      : []),
  ].sort((a, b) => b.em.localeCompare(a.em));
  return (
    <ul
      className="cp-lista-simples"
      aria-label="Histórico"
      data-testid="historico"
    >
      {eventos.map((e, i) => (
        <li key={i}>
          <span>{e.texto}</span>
          <span className="lp-suave lp-numero">{formatarDataHora(e.em)}</span>
        </li>
      ))}
    </ul>
  );
}
