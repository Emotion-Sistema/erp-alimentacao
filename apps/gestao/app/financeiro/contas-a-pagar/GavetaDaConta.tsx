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
 * Cada envio leva a sua chave, que só muda depois de uma resposta 2xx (tocar de novo depois de uma falha manda a mesma).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { LIMITES_DA_CONTA_A_PAGAR as L, type BaixaDaConta, type DetalheDaContaAPagar } from "@erp/dominio/contas-a-pagar";
import { NOME_DO_TIPO_DE_CONTA, type ContasFinanceiras } from "@erp/dominio/financeiro-contas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora, hojeNaLoja, reaisNoCampo } from "../../formatar";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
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
    leitor.onload = () => resolver(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.onerror = () => recusar(new Error("Não foi possível ler o arquivo."));
    leitor.readAsDataURL(arquivo);
  });
}

/**
 * Escolher um arquivo (foto ou PDF): o botão abre a escolha do aparelho; o campo de arquivo fica escondido (como a foto do
 * produto), sem `capture`: no celular a pessoa escolhe entre a galeria e a câmera.
 */
function EscolherArquivo({ texto, rotulo, testid, desligado, aoEscolher }: { texto: string; rotulo: string; testid: string; desligado?: boolean; aoEscolher: (a: File | null) => void }) {
  const campo = useRef<HTMLInputElement>(null);
  return (
    <>
      <Botao type="button" variante="secundario" disabled={desligado} onClick={() => campo.current?.click()}>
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

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

export function GavetaDaConta({ contaId, podeGerenciar, aoFechar, aoMudar }: { contaId: number; podeGerenciar: boolean; aoFechar: () => void; aoMudar: () => void }) {
  const [conta, setConta] = useState<DetalheDaContaAPagar | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [aba, setAba] = useState<Aba>("conta");
  const [acao, setAcao] = useState<"pagar" | "cancelar" | "mudar" | null>(null);
  const [sujo, setSujo] = useState(false);
  const prefixo = useId();

  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<DetalheDaContaAPagar>(`/api/financeiro/contas-a-pagar/conta?id=${contaId}`);
    if (r.ok && r.dados) setConta(r.dados);
    else setErro(r.mensagem);
  }, [contaId]);
  useEffect(() => {
    void ler();
  }, [ler]);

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
        aoFechar={() => setAcao(null)}
        aoGravar={() => {
          setAcao(null);
          aoMudar();
          void ler();
        }}
      />
    );

  return (
    <JanelaModal
      titulo={conta ? `Conta a pagar ${conta.atual.descricao}` : "Conta a pagar"}
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-conta-a-pagar"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Conta a pagar</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{conta?.atual.descricao ?? "Carregando…"}</span>
            {conta && (
              <span className="cad-gaveta__sub">
                {reais(conta.atual.valorCentavos)}
                {conta.atual.fornecedor ? `, ${conta.atual.fornecedor}` : ""}
              </span>
            )}
          </span>
        </>
      }
      topo={<AbasDaGaveta abas={ABAS} atual={aba} aoEscolher={(a) => setAba(a as Aba)} prefixo={prefixo} />}
      rodape={<Fechar />}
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
              <AbaDaConta conta={conta} acao={acao} setAcao={setAcao} gravou={gravou} />
            </PainelDaAba>
            <PainelDaAba id="pagamentos" atual={aba} prefixo={prefixo}>
              <Pagamentos conta={conta} gravou={gravou} />
            </PainelDaAba>
            <PainelDaAba id="anexos" atual={aba} prefixo={prefixo}>
              <Anexos conta={conta} podeGerenciar={podeGerenciar} aoAnexar={() => void ler().then(aoMudar)} />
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
  acao,
  setAcao,
  gravou,
}: {
  conta: DetalheDaContaAPagar;
  acao: "pagar" | "cancelar" | "mudar" | null;
  setAcao: (a: "pagar" | "cancelar" | "mudar" | null) => void;
  gravou: (d: DetalheDaContaAPagar) => void;
}) {
  const [erro, setErro] = useState("");
  const [aprovando, setAprovando] = useState(false);
  const hoje = hojeNaLoja();
  async function aprovar() {
    setErro("");
    setAprovando(true);
    const r = await chamar<DetalheDaContaAPagar>("/api/financeiro/contas-a-pagar/aprovar", "POST", { id: conta.id, versao: conta.atual.versao });
    setAprovando(false);
    if (r.ok && r.dados) gravou(r.dados);
    else setErro(r.mensagem);
  }
  const pagoDe = (n: number) => conta.pagoPorParcela.find((p) => p.numero === n);
  const atrasada = conta.situacao !== "paga" && conta.situacao !== "cancelada" && conta.pagoPorParcela.some((p, i) => p.faltaCentavos > 0 && conta.atual.parcelas[i]!.vencimento < hoje);
  return (
    <div className="cad-form">
      <SeloDaConta situacao={conta.situacao} atrasada={atrasada} />
      <dl className="ct-dados">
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
          <dd>{conta.aprovacao ? `${conta.aprovacao.por}, ${formatarDataHora(conta.aprovacao.em)}` : conta.situacao === "cancelada" ? "-" : "Esperando um sócio"}</dd>
        </div>
      </dl>
      {conta.cancelamento && (
        <Aviso tipo="atencao">
          Cancelada por {conta.cancelamento.por} em {formatarDataHora(conta.cancelamento.em)}: {conta.cancelamento.motivo}
        </Aviso>
      )}
      <ul className="cp-lista-simples" aria-label="Parcelas" data-testid="parcelas-da-conta">
        {conta.atual.parcelas.map((p) => {
          const pg = pagoDe(p.numero);
          return (
            <li key={p.numero} data-testid={`parcela-da-conta-${p.numero}`}>
              <span>
                <strong>Parcela {p.numero}</strong>, vence {dataCurta(p.vencimento)}
              </span>
              <span className="lp-numero">
                {reais(p.valorCentavos)}
                {pg && pg.pagoCentavos > 0 ? (pg.faltaCentavos > 0 ? `: pago ${reais(pg.pagoCentavos)}, falta ${reais(pg.faltaCentavos)}` : ": paga") : ""}
              </span>
            </li>
          );
        })}
      </ul>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {acao === null && (
        <div className="cp-acoes">
          {conta.podeAprovar && (
            <Botao onClick={() => void aprovar()} disabled={aprovando} data-testid="aprovar-conta">
              <Icone nome="ok" />
              Aprovar
            </Botao>
          )}
          {conta.podePagar && (
            <Botao onClick={() => setAcao("pagar")} variante={conta.podeAprovar ? "secundario" : "primario"} data-testid="registrar-pagamento">
              Registrar pagamento
            </Botao>
          )}
          {conta.podeMudar && (
            <Botao variante="secundario" onClick={() => setAcao("mudar")} data-testid="mudar-conta">
              Mudar
            </Botao>
          )}
          {conta.podeMudar && (
            <Botao variante="secundario" onClick={() => setAcao("cancelar")} data-testid="cancelar-conta">
              Cancelar a conta
            </Botao>
          )}
        </div>
      )}
      {!conta.podeAprovar && conta.situacao === "a_aprovar" && (
        <p className="lp-suave">Quem lançou ou mudou a conta não aprova: um sócio (ou o programador) aprova antes do pagamento.</p>
      )}
      {acao === "pagar" && <Pagar conta={conta} aoCancelar={() => setAcao(null)} gravou={gravou} />}
      {acao === "cancelar" && <CancelarConta conta={conta} aoCancelar={() => setAcao(null)} gravou={gravou} />}
    </div>
  );
}

function Pagar({ conta, aoCancelar, gravou }: { conta: DetalheDaContaAPagar; aoCancelar: () => void; gravou: (d: DetalheDaContaAPagar) => void }) {
  const abertas = conta.pagoPorParcela.filter((p) => p.faltaCentavos > 0);
  const [parcela, setParcela] = useState(String(abertas[0]?.numero ?? ""));
  const falta = abertas.find((p) => String(p.numero) === parcela)?.faltaCentavos ?? 0;
  const [valor, setValor] = useState(reaisNoCampo(abertas[0]?.faltaCentavos ?? 0));
  const [juros, setJuros] = useState("");
  const [multa, setMulta] = useState("");
  const [desconto, setDesconto] = useState("");
  const [dia, setDia] = useState(hojeNaLoja());
  const [origem, setOrigem] = useState("");
  const [contas, setContas] = useState<ContasFinanceiras | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(novaChave);
  const idDoForm = useId();
  useEffect(() => {
    void chamar<ContasFinanceiras>("/api/financeiro/contas").then((r) => (r.ok && r.dados ? setContas(r.dados) : setErro(r.mensagem)));
  }, []);
  const origens = (contas?.contas ?? []).filter((c) => c.ativa && PODE_SAIR_DE.has(c.tipo));
  const opcional = (t: string) => (t.trim() === "" ? 0 : centavosDoTexto(t));

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const v = centavosDoTexto(valor);
    const [j, m, d] = [opcional(juros), opcional(multa), opcional(desconto)];
    if (!parcela) return setErro("Escolha a parcela.");
    if (v === null || v < 1) return setErro("Valor pago da parcela inválido. Use o formato 1.250,90.");
    if (v > falta) return setErro(`O valor passa do que falta na parcela (${reais(falta)}).`);
    if (j === null || m === null || d === null) return setErro("Juros, multa ou desconto inválidos. Use o formato 12,50.");
    if (d > v) return setErro("O desconto não passa do valor pago da parcela.");
    if (!origem) return setErro("Escolha de onde saiu o dinheiro.");
    setErro("");
    setGravando(true);
    let comprovante: { arquivo: string; nome: string } | null = null;
    try {
      if (arquivo) comprovante = { arquivo: await emBase64(arquivo), nome: arquivo.name.slice(0, L.nomeDoArquivoMaximo) };
    } catch {
      setGravando(false);
      return setErro("Não foi possível ler o comprovante. Escolha o arquivo de novo.");
    }
    const r = await chamar<DetalheDaContaAPagar>("/api/financeiro/contas-a-pagar/pagar", "POST", {
      chave,
      id: conta.id,
      versao: conta.atual.versao,
      parcela: Number(parcela),
      contaFinanceiraId: Number(origem),
      dia,
      valorCentavos: v,
      jurosCentavos: j,
      multaCentavos: m,
      descontoCentavos: d,
      comprovante,
    });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setChave(novaChave());
    gravou(r.dados);
  }

  const total = (centavosDoTexto(valor) ?? 0) + (opcional(juros) ?? 0) + (opcional(multa) ?? 0) - (opcional(desconto) ?? 0);
  return (
    <AjudaRecolhida>
      <form id={idDoForm} className="cad-form cp-parcela" onSubmit={(e) => void enviar(e)} noValidate data-testid="form-pagar">
        <p>
          <strong>Registrar pagamento.</strong> Pague no aplicativo do banco e registre aqui o que foi pago.
        </p>
        <BotaoExemplos />
        <Selecao
          rotulo="Parcela"
          explicacao="A parcela que foi paga."
          exemplo="Parcela 1"
          opcoes={abertas.map((p) => ({ valor: String(p.numero), texto: `Parcela ${p.numero}: falta ${reais(p.faltaCentavos)}` }))}
          value={parcela}
          onChange={(e) => {
            setParcela(e.target.value);
            setValor(reaisNoCampo(abertas.find((p) => String(p.numero) === e.target.value)?.faltaCentavos ?? 0));
          }}
        />
        <Campo rotulo="Valor pago da parcela" explicacao="Quanto da parcela foi pago (sem juros e multa). Menos que o total deixa o resto em aberto." exemplo="1.250,90" prefixo="R$" value={valor} inputMode="decimal" maxLength={16} onChange={(e) => setValor(e.target.value)} autoComplete="off" data-testid="campo-valor-pago" />
        <Campo rotulo="Juros" explicacao="Opcional. Os juros pagos por atraso." exemplo="12,50" prefixo="R$" value={juros} inputMode="decimal" maxLength={16} onChange={(e) => setJuros(e.target.value)} autoComplete="off" />
        <Campo rotulo="Multa" explicacao="Opcional. A multa paga por atraso." exemplo="25,00" prefixo="R$" value={multa} inputMode="decimal" maxLength={16} onChange={(e) => setMulta(e.target.value)} autoComplete="off" />
        <Campo rotulo="Desconto" explicacao="Opcional. O desconto dado pelo fornecedor (não passa do valor pago da parcela)." exemplo="10,00" prefixo="R$" value={desconto} inputMode="decimal" maxLength={16} onChange={(e) => setDesconto(e.target.value)} autoComplete="off" />
        <Campo rotulo="Dia do pagamento" explicacao="Hoje ou um dia que já passou." exemplo="Hoje" type="date" max={hojeNaLoja()} value={dia} onChange={(e) => setDia(e.target.value)} />
        <Selecao
          rotulo="De onde saiu o dinheiro"
          explicacao="A conta do banco, o cofre ou o cartão da empresa (no cartão, a conta fica paga no dia)."
          exemplo="Itaú (banco)"
          opcoes={[{ valor: "", texto: contas ? "Escolha a conta" : "Carregando…" }, ...origens.map((c) => ({ valor: String(c.id), texto: `${c.nome} (${NOME_DO_TIPO_DE_CONTA[c.tipo]})` }))]}
          value={origem}
          onChange={(e) => setOrigem(e.target.value)}
          data-testid="campo-origem"
        />
        <EscolherArquivo
          texto={arquivo ? `Comprovante: ${arquivo.name} (trocar)` : "Anexar o comprovante (opcional, foto ou PDF)"}
          rotulo="Comprovante do pagamento"
          testid="arquivo-comprovante"
          aoEscolher={setArquivo}
        />
        <p className="lp-suave">Total que saiu: {reais(Math.max(total, 0))}</p>
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cp-acoes">
          <Botao type="button" variante="secundario" onClick={aoCancelar}>
            Voltar
          </Botao>
          <Botao type="submit" disabled={gravando} data-testid="confirmar-pagamento">
            <Icone nome="ok" />
            Registrar o pagamento
          </Botao>
        </div>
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
    if (motivo.trim().length < L.motivoMinimo) return setErro("Escreva o motivo.");
    setGravando(true);
    const problema = await aoConfirmar(motivo.trim());
    setGravando(false);
    setErro(problema);
  }
  return (
    <AjudaRecolhida>
      <form className="cad-form cp-parcela" onSubmit={(e) => void enviar(e)} noValidate data-testid={testid}>
        <p>{titulo}</p>
        <BotaoExemplos />
        <AreaDeTexto rotulo="Motivo" explicacao={explicacao} exemplo={exemplo} value={motivo} maxLength={L.motivoMaximo} onChange={(e) => setMotivo(e.target.value)} />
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

function CancelarConta({ conta, aoCancelar, gravou }: { conta: DetalheDaContaAPagar; aoCancelar: () => void; gravou: (d: DetalheDaContaAPagar) => void }) {
  return (
    <ComMotivo
      titulo={<strong>Cancelar a conta.</strong>}
      explicacao="Por que a conta não vai ser paga. Fica no histórico, com o seu nome; nada se apaga."
      exemplo="Lançada em dobro: a mesma nota já está na conta 12"
      botao="Cancelar a conta"
      testid="form-cancelar"
      aoCancelar={aoCancelar}
      aoConfirmar={async (motivo) => {
        const r = await chamar<DetalheDaContaAPagar>("/api/financeiro/contas-a-pagar/cancelar", "POST", { id: conta.id, motivo });
        if (r.ok && r.dados) {
          gravou(r.dados);
          return "";
        }
        return r.mensagem;
      }}
    />
  );
}

// ---------------------------------------------------------------- aba Pagamentos

function Pagamentos({ conta, gravou }: { conta: DetalheDaContaAPagar; gravou: (d: DetalheDaContaAPagar) => void }) {
  const [estornando, setEstornando] = useState<BaixaDaConta | null>(null);
  if (conta.baixas.length === 0) return <p className="hor-vazio">Nenhum pagamento registrado ainda.</p>;
  return (
    <div className="cad-form">
      <ul className="cp-lista-simples" aria-label="Pagamentos" data-testid="pagamentos">
        {conta.baixas.map((b) => (
          <li key={b.id} data-testid={`pagamento-${b.id}`}>
            <span>
              <strong>
                Parcela {b.parcela}: {reais(b.totalCentavos)}
              </strong>{" "}
              em {dataCurta(b.dia)}, de {b.contaFinanceira}
              <br />
              <span className="lp-suave">
                Registrado por {b.por}, {formatarDataHora(b.em)}
                {b.jurosCentavos + b.multaCentavos + b.descontoCentavos > 0 &&
                  ` (parcela ${reais(b.principalCentavos)}, juros ${reais(b.jurosCentavos)}, multa ${reais(b.multaCentavos)}, desconto ${reais(b.descontoCentavos)})`}
              </span>
              {b.estorno && (
                <>
                  <br />
                  <strong>Estornado</strong> por {b.estorno.por}, {formatarDataHora(b.estorno.em)}: {b.estorno.motivo}
                </>
              )}
            </span>
            <span className="cp-acoes">
              {b.comprovante && (
                <a className="erp-botao erp-botao--secundario" href={`/api/financeiro/contas-a-pagar/comprovante?id=${b.id}`} download>
                  Baixar o comprovante
                </a>
              )}
              {b.podeEstornar && estornando === null && (
                <Botao variante="secundario" onClick={() => setEstornando(b)} data-testid={`estornar-${b.id}`}>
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
              <strong>Estornar o pagamento</strong> da parcela {estornando.parcela} ({reais(estornando.totalCentavos)}). A parcela volta a ficar em aberto.
            </>
          }
          explicacao="Por que o pagamento está sendo desfeito. Fica no histórico, com o seu nome."
          exemplo="Registrado na conta errada"
          botao="Estornar"
          testid="form-estornar"
          aoCancelar={() => setEstornando(null)}
          aoConfirmar={async (motivo) => {
            const r = await chamar<DetalheDaContaAPagar>("/api/financeiro/contas-a-pagar/estornar-pagamento", "POST", { baixaId: estornando.id, motivo });
            if (r.ok && r.dados) {
              setEstornando(null);
              gravou(r.dados);
              return "";
            }
            return r.mensagem;
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- aba Anexos

function Anexos({ conta, podeGerenciar, aoAnexar }: { conta: DetalheDaContaAPagar; podeGerenciar: boolean; aoAnexar: () => void }) {
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Anexa quem tem financeiro.gerenciar (o servidor confere); a conta paga ainda recebe anexo (a nota que chegou depois, D32).
  const podeAnexar = podeGerenciar && conta.situacao !== "cancelada";
  async function escolhido(arquivo: File | undefined) {
    if (!arquivo) return;
    setErro("");
    setEnviando(true);
    try {
      const r = await chamar("/api/financeiro/contas-a-pagar/anexo", "POST", { contaId: conta.id, arquivo: await emBase64(arquivo), nome: arquivo.name.slice(0, L.nomeDoArquivoMaximo) });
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
        <p className="hor-vazio">Nenhum anexo. Anexe o boleto ou a nota (foto ou PDF).</p>
      ) : (
        <ul className="cp-lista-simples" aria-label="Anexos" data-testid="anexos">
          {conta.anexos.map((a) => (
            <li key={a.id}>
              <span>
                {a.nome ?? (a.tipo === "application/pdf" ? "Arquivo PDF" : "Foto")}
                <br />
                <span className="lp-suave">
                  {a.por}, {formatarDataHora(a.em)}
                </span>
              </span>
              <a className="erp-botao erp-botao--secundario" href={`/api/financeiro/contas-a-pagar/anexo?id=${a.id}`} download>
                Baixar
              </a>
            </li>
          ))}
        </ul>
      )}
      {podeAnexar && conta.anexos.length < L.anexosPorConta && (
        <EscolherArquivo
          texto={enviando ? "Enviando…" : `Anexar foto ou PDF (até ${L.anexosPorConta} por conta)`}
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
      texto: v.versao === 1 ? `Lançada por ${v.por} (${reais(v.valorCentavos)})` : `Mudada por ${v.por} (versão ${v.versao}, ${reais(v.valorCentavos)}): ${v.motivo ?? ""}`,
    })),
    ...conta.aprovacoes.map((a) => ({ em: a.em, texto: `Aprovada por ${a.por} (versão ${a.versao})` })),
    ...conta.baixas.map((b) => ({ em: b.em, texto: `Pagamento da parcela ${b.parcela} (${reais(b.totalCentavos)}) registrado por ${b.por}` })),
    ...conta.baixas.flatMap((b) => (b.estorno ? [{ em: b.estorno.em, texto: `Pagamento da parcela ${b.parcela} estornado por ${b.estorno.por}: ${b.estorno.motivo}` }] : [])),
    ...conta.anexos.map((a) => ({ em: a.em, texto: `Anexo de ${a.por}` })),
    ...(conta.cancelamento ? [{ em: conta.cancelamento.em, texto: `Cancelada por ${conta.cancelamento.por}: ${conta.cancelamento.motivo}` }] : []),
  ].sort((a, b) => b.em.localeCompare(a.em));
  return (
    <ul className="cp-lista-simples" aria-label="Histórico" data-testid="historico">
      {eventos.map((e, i) => (
        <li key={i}>
          <span>{e.texto}</span>
          <span className="lp-suave lp-numero">{formatarDataHora(e.em)}</span>
        </li>
      ))}
    </ul>
  );
}
