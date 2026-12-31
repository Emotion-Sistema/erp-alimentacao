"use client";

/**
 * Gaveta do formulário do movimento dos sócios (E30 PR 9b; decisão 0079, H19 com as respostas R6 e R9): o tipo (aporte,
 * retirada ou pró-labore), o sócio, o valor, o dia (hoje ou antes) e UM caminho só:
 * - a conta do financeiro por onde o dinheiro entrou (aporte) ou saiu (retirada e pró-labore); ou
 * - só no aporte: a conta a pagar que o sócio pagou com o dinheiro dele (resposta R9). O valor é o da conta (a tela preenche e
 *   não deixa mudar; o servidor recusa outro valor e recusa os dois caminhos juntos).
 * O valor vai em centavos inteiros (`centavosDoTexto`), nunca float.
 * O envio que pode ter entrado: o mesmo cuidado das contas a pagar e das despesas fixas (`pendencias-das-contas.ts`): a
 * pendência é guardada ANTES de enviar, por operador e por tipo; sem resposta, o formulário aberto de novo (no mesmo tipo) volta
 * com o mesmo conteúdo e a mesma chave, e tocar em Lançar confere sem gravar de novo. Trocar o tipo traz a pendência daquele
 * tipo (ou uma chave nova). A resposta que chega depois de o formulário fechar só relê a lista: não fecha nem troca outro
 * formulário. O servidor confere tudo de novo (a permissão, o sócio, a conta, o valor, o dia e o caminho).
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { CODIGO_JA_GRAVADO, LIMITES_DA_CONTA_A_PAGAR as L, type ContaAPagarNaLista } from "@erp/dominio/contas-a-pagar";
import { CODIGO_CHAVE_OUTRA } from "@erp/dominio/despesas-fixas";
import { NOME_DO_TIPO_DE_CONTA, type ContasFinanceiras } from "@erp/dominio/financeiro-contas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { NOME_DO_MOVIMENTO_DO_SOCIO, TIPOS_DE_MOVIMENTO_DO_SOCIO, type MovimentoDoSocio, type TipoDeMovimentoDoSocio } from "@erp/dominio/socios";
import { AjudaRecolhida, BotaoExemplos, Campo, Grupo, OpcaoDoGrupo, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { hojeNaLoja, horaNaLoja, reaisNoCampo } from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { codigoDaResposta, pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";

export type CamposDoMovimento = {
  tipo: TipoDeMovimentoDoSocio | "";
  socioId: string;
  caminho: "conta" | "pagar";
  contaFinanceiraId: string;
  contaPagarId: string;
  valor: string;
  dia: string;
  descricao: string;
};
/** A pendência do lançamento é por operador (a chave do `sessionStorage` leva o id da pessoa) e por tipo. */
export const alvoDeLancarMovimento = (tipo: TipoDeMovimentoDoSocio) => `socios:lancar:${tipo}`;
const novaChave = () => crypto.randomUUID();
/** A conta a pagar que o sócio pode pagar (o servidor confere de novo, depois da trava): em aberto, sem pagamento, sem aporte. */
export const contaQueOSocioPodePagar = (c: ContaAPagarNaLista) =>
  (c.situacao === "a_aprovar" || c.situacao === "aprovada") && c.pagoCentavos === 0 && !c.pagaPeloSocio;
const dataCurta = (d: string) => d.split("-").reverse().join("/");
/** Onde o dinheiro do aporte pode entrar (coordenador, 31/12/2026): só o banco e o cofre; o cartão de crédito da empresa, não. */
const ENTRADA_DO_APORTE = new Set(["banco", "cofre"]);
/** A conta serve para este tipo? No aporte, só banco e cofre; na retirada e no pró-labore, todas as ativas. */
const contaServe = (tipo: TipoDeMovimentoDoSocio | "", conta: { tipo: string }) => tipo !== "aporte" || ENTRADA_DO_APORTE.has(conta.tipo);
type ListaDeContas = { contas: ContaAPagarNaLista[]; maisContas: boolean };

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** Confere antes de enviar (o servidor confere tudo de novo). */
function conferir(c: CamposDoMovimento, valorDaConta: number | null, contaFinanceira: { tipo: string } | null): string {
  if (!c.tipo) return "Escolha o tipo: aporte, retirada ou pró-labore.";
  if (!c.socioId) return "Escolha o sócio.";
  if (c.caminho === "pagar") {
    if (c.tipo !== "aporte") return "Só o aporte pode ter pago uma conta a pagar.";
    if (!c.contaPagarId) return "Escolha a conta a pagar que o sócio pagou.";
  } else if (!c.contaFinanceiraId) return c.tipo === "aporte" ? "Escolha a conta em que o dinheiro entrou." : "Escolha a conta de onde o dinheiro saiu.";
  else if (contaFinanceira && !contaServe(c.tipo, contaFinanceira)) return "O aporte entra na conta do banco ou no cofre (o cartão de crédito da empresa não recebe aporte).";
  const v = centavosDoTexto(c.valor);
  if (v === null || v < 1) return "Valor inválido. Use o formato 1.250,90.";
  if (c.caminho === "pagar" && valorDaConta !== null && v !== valorDaConta) return `O aporte que paga a conta é do valor da conta (${reais(valorDaConta)}).`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.dia)) return "Escolha o dia.";
  if (c.dia > hojeNaLoja()) return "O dia do movimento não pode ser depois de hoje.";
  if (c.descricao.trim().length < L.descricaoMinima) return `Escreva a descrição (pelo menos ${L.descricaoMinima} letras).`;
  return "";
}

export function FormularioDoMovimento({
  usuarioId,
  socios,
  tipoInicial,
  aoFechar,
  aoGravar,
  aoFalhar,
}: {
  usuarioId: number;
  socios: readonly { id: number; nome: string }[];
  /** O tipo já escolhido (o "Conferir" do envio pendente daquele tipo); sem ele, a pessoa escolhe. */
  tipoInicial: TipoDeMovimentoDoSocio | null;
  aoFechar: () => void;
  aoGravar: (m: MovimentoDoSocio) => void;
  aoFalhar: () => void;
}) {
  const lerPendente = (t: TipoDeMovimentoDoSocio | "") => (t ? pendenciasDasContas.ler<CamposDoMovimento>(usuarioId, alvoDeLancarMovimento(t)) : null);
  const [pendente, setPendente] = useState(() => lerPendente(tipoInicial ?? ""));
  const [campos, setCampos] = useState<CamposDoMovimento>(
    () =>
      pendente?.campos ?? {
        tipo: tipoInicial ?? "",
        socioId: "",
        caminho: "conta",
        contaFinanceiraId: "",
        contaPagarId: "",
        valor: "",
        dia: hojeNaLoja(),
        descricao: "",
      },
  );
  const mudar = <K extends keyof CamposDoMovimento>(k: K, v: CamposDoMovimento[K]) => setCampos((c) => ({ ...c, [k]: v }));
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const [contas, setContas] = useState<ContasFinanceiras | null>(null);
  const [aPagar, setAPagar] = useState<ContaAPagarNaLista[] | null>(null);
  /** O servidor cortou a lista das contas em aberto (mais de 500). */
  const [maisContas, setMaisContas] = useState(false);
  const [erro, setErro] = useState("");
  const [erroDaLeitura, setErroDaLeitura] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const [jaEntrou, setJaEntrou] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  /** O formulário ainda está aberto: a resposta que chega depois de fechar só relê a lista (não fecha nem troca outro). */
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => {
      aberto.current = false;
    };
  }, []);
  useEffect(() => {
    void Promise.all([chamar<ContasFinanceiras>("/api/financeiro/contas"), chamar<ListaDeContas>("/api/financeiro/contas-a-pagar?situacao=em_aberto&limite=500")]).then(([c, p]) => {
      if (!aberto.current) return;
      if (c.ok && c.dados) setContas(c.dados);
      else setErroDaLeitura(c.mensagem);
      if (p.ok && p.dados) {
        setAPagar(p.dados.contas);
        setMaisContas(!!p.dados.maisContas);
      }
      else setErroDaLeitura(p.mensagem);
    });
  }, []);

  const contaEscolhida = (aPagar ?? []).find((c) => String(c.id) === campos.contaPagarId) ?? null;
  const valorDaConta = campos.caminho === "pagar" && contaEscolhida ? contaEscolhida.valorCentavos : null;

  /** Outro tipo: a pendência daquele tipo (o conteúdo e a chave dela) ou uma chave nova; o que foi digitado fica. */
  function escolherTipo(t: TipoDeMovimentoDoSocio | "") {
    setErro("");
    setJaEntrou(false);
    setDescartando(false);
    const p = lerPendente(t);
    setPendente(p);
    setChave(p?.chave ?? novaChave());
    if (p) return setCampos(p.campos);
    // No aporte, a conta escolhida antes que não recebe aporte (o cartão) sai da escolha.
    const conta = (contas?.contas ?? []).find((c) => String(c.id) === campos.contaFinanceiraId);
    const semConta = conta && !contaServe(t, conta) ? { contaFinanceiraId: "" } : {};
    setCampos((c) => ({ ...c, tipo: t, ...semConta, ...(t !== "aporte" && c.caminho === "pagar" ? { caminho: "conta" as const, contaPagarId: "", valor: "" } : {}) }));
  }
  function escolherContaAPagar(id: string) {
    const conta = (aPagar ?? []).find((c) => String(c.id) === id);
    setCampos((c) => ({
      ...c,
      contaPagarId: id,
      valor: conta ? reaisNoCampo(conta.valorCentavos) : "",
      descricao: c.descricao.trim() || !conta ? c.descricao : `Pagou a conta nº ${conta.id}: ${conta.descricao}`.slice(0, L.descricaoMaxima),
    }));
  }
  function descartar() {
    if (campos.tipo) pendenciasDasContas.descartar(usuarioId, alvoDeLancarMovimento(campos.tipo));
    setPendente(null);
    setDescartando(false);
    setChave(novaChave());
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    // O duplo toque: o segundo toque não envia de novo enquanto o primeiro não volta.
    if (jaEntrou || enviandoAgora.current) return;
    const contaFinanceira = (contas?.contas ?? []).find((c) => String(c.id) === campos.contaFinanceiraId) ?? null;
    const problema = conferir(campos, valorDaConta, contaFinanceira);
    if (problema || !campos.tipo) return setErro(problema);
    setErro("");
    enviandoAgora.current = true;
    setEnviando(true);
    const alvo = alvoDeLancarMovimento(campos.tipo);
    const chaveUsada = chave;
    const pagar = campos.caminho === "pagar";
    pendenciasDasContas.guardar<CamposDoMovimento>(usuarioId, alvo, chaveUsada, campos);
    const r = await chamar<MovimentoDoSocio>("/api/financeiro/socios", "POST", {
      chave: chaveUsada,
      socioId: Number(campos.socioId),
      tipo: campos.tipo,
      valorCentavos: centavosDoTexto(campos.valor)!,
      dia: campos.dia,
      contaFinanceiraId: pagar ? null : Number(campos.contaFinanceiraId),
      contaPagarId: pagar ? Number(campos.contaPagarId) : null,
      descricao: campos.descricao.trim(),
    });
    const codigo = codigoDaResposta(r);
    pendenciasDasContas.responder(usuarioId, alvo, chaveUsada, r.status, codigo);
    enviandoAgora.current = false;
    // A resposta atrasada (o formulário já fechou): só relê; não fecha nem troca outro formulário.
    if (!aberto.current) return aoFalhar();
    setEnviando(false);
    setPendente(lerPendente(campos.tipo));
    if (r.ok && r.dados) {
      setChave(novaChave());
      return aoGravar(r.dados);
    }
    if (r.status === 409 && codigo === CODIGO_CHAVE_OUTRA) {
      // A chave é de outro lançamento: uma chave nova; tocar de novo grava este.
      setChave(novaChave());
      setErro("Este envio já foi usado em outro lançamento. Toque de novo para lançar este.");
    } else if (r.status === 409 && codigo === CODIGO_JA_GRAVADO) {
      setJaEntrou(true);
      setErro(`${r.mensagem} O envio anterior já entrou: feche e confira na lista.`);
    } else setErro(r.mensagem);
    aoFalhar();
  }

  const opcoesDoTipo = [{ valor: "", texto: "Escolha o tipo" }, ...TIPOS_DE_MOVIMENTO_DO_SOCIO.map((t) => ({ valor: t, texto: NOME_DO_MOVIMENTO_DO_SOCIO[t] }))];
  const opcoesDoSocio = [{ valor: "", texto: "Escolha o sócio" }, ...socios.map((s) => ({ valor: String(s.id), texto: s.nome }))];
  const opcoesDaConta = [
    { valor: "", texto: contas ? "Escolha a conta" : "Carregando as contas…" },
    ...(contas?.contas ?? [])
      .filter((c) => (c.ativa || String(c.id) === campos.contaFinanceiraId) && contaServe(campos.tipo, c))
      .map((c) => ({ valor: String(c.id), texto: `${c.nome} (${NOME_DO_TIPO_DE_CONTA[c.tipo]})` })),
  ];
  const podemSerPagas = (aPagar ?? []).filter((c) => contaQueOSocioPodePagar(c) || String(c.id) === campos.contaPagarId);
  const opcoesDaContaAPagar = [
    { valor: "", texto: aPagar ? (podemSerPagas.length ? "Escolha a conta a pagar" : "Nenhuma conta em aberto sem pagamento") : "Carregando as contas a pagar…" },
    ...podemSerPagas.map((c) => ({ valor: String(c.id), texto: `Nº ${c.id}: ${c.descricao}, ${reais(c.valorCentavos)} (vence ${dataCurta(c.primeiroVencimento)})` })),
  ];
  const nomeDoTipo = campos.tipo ? NOME_DO_MOVIMENTO_DO_SOCIO[campos.tipo] : "Movimento";

  return (
    <JanelaModal
      titulo="Lançar movimento dos sócios"
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Novo movimento dos sócios</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDoTipo}</span>
            <span className="cad-gaveta__sub">R$ {campos.valor || "0,00"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && (
              <Aviso tipo="perigo" data-testid="erro-do-movimento">
                {erro}
              </Aviso>
            )}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={enviando || jaEntrou} data-testid="salvar-movimento">
            <Icone nome="ok" />
            Lançar movimento
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-lancar-movimento"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="cad-form" onSubmit={(e) => void enviar(e)} noValidate>
          <BotaoExemplos />
          {pendente && campos.tipo && (
            <Aviso tipo="atencao" data-testid="aviso-pendente">
              O lançamento de {NOME_DO_MOVIMENTO_DO_SOCIO[campos.tipo].toLowerCase()} enviado às {horaNaLoja(new Date(pendente.em))} pode ter entrado. Tocar
              em Lançar movimento confere sem gravar de novo.{" "}
              {descartando ? (
                <>
                  Descartar? Se o envio anterior entrou, ele já está na lista; descartar só tira este aviso.{" "}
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
          {erroDaLeitura && <Aviso tipo="perigo">{erroDaLeitura}</Aviso>}
          <Selecao
            rotulo="Tipo"
            explicacao="Aporte: o sócio pôs dinheiro na empresa. Retirada: o sócio tirou dinheiro (fora do resultado). Pró-labore: o pagamento do sócio pelo trabalho (entra abaixo do resultado da operação)."
            exemplo="Aporte"
            opcoes={opcoesDoTipo}
            value={campos.tipo}
            onChange={(e) => escolherTipo(e.target.value as TipoDeMovimentoDoSocio | "")}
            disabled={enviando}
            data-testid="campo-tipo"
          />
          <Selecao
            rotulo="Sócio"
            explicacao="De qual sócio é o movimento: o sócio investidor ou o sócio gerente."
            exemplo="O sócio investidor"
            opcoes={opcoesDoSocio}
            value={campos.socioId}
            onChange={(e) => mudar("socioId", e.target.value)}
            disabled={enviando}
            data-testid="campo-socio"
          />
          {campos.tipo === "aporte" && (
            <Grupo
              className="sc-caminho"
              legenda="Por onde o dinheiro passou"
              explicacao="Um caminho só. Entrou numa conta: o dinheiro do sócio caiu no banco ou no cofre. Pagou uma conta a pagar: o sócio pagou uma conta da empresa com o dinheiro dele (a conta fica paga pelo sócio)."
              exemplo="A compra do mercado paga pelo sócio: pagou uma conta a pagar."
            >
              <OpcaoDoGrupo
                tipo="radio"
                name="caminho"
                className="sc-opcao"
                rotulo="Entrou numa conta do financeiro"
                checked={campos.caminho === "conta"}
                onChange={() => setCampos((c) => ({ ...c, caminho: "conta", contaPagarId: "", valor: c.caminho === "pagar" ? "" : c.valor }))}
                disabled={enviando}
                data-testid="caminho-conta"
              />
              <OpcaoDoGrupo
                tipo="radio"
                name="caminho"
                className="sc-opcao"
                rotulo="Pagou uma conta a pagar"
                checked={campos.caminho === "pagar"}
                onChange={() => setCampos((c) => ({ ...c, caminho: "pagar", contaFinanceiraId: "" }))}
                disabled={enviando}
                data-testid="caminho-pagar"
              />
            </Grupo>
          )}
          {campos.caminho === "pagar" && campos.tipo === "aporte" ? (
            <>
            <Selecao
              rotulo="Conta a pagar que o sócio pagou"
              explicacao="Só as contas em aberto sem nenhum pagamento. O valor do aporte é o valor da conta. A conta fica como paga pelo sócio e não recebe outro pagamento até o aporte ser estornado."
              exemplo="Nº 12: Compra do mercado"
              opcoes={opcoesDaContaAPagar}
              value={campos.contaPagarId}
              onChange={(e) => escolherContaAPagar(e.target.value)}
              disabled={enviando}
              data-testid="campo-conta-a-pagar"
            />
            {maisContas && (
              <p className="lp-suave" data-testid="aviso-mais-contas">
                Mostrando as 500 contas que vencem primeiro.
              </p>
            )}
            </>
          ) : (
            <Selecao
              rotulo={campos.tipo === "aporte" ? "Conta em que o dinheiro entrou" : "Conta de onde o dinheiro saiu"}
              explicacao={campos.tipo === "aporte" ? "A conta do banco ou o cofre da loja, onde o dinheiro do sócio entrou." : "A conta do financeiro (banco, cofre ou cartão da empresa)."}
              exemplo="Conta no banco"
              opcoes={opcoesDaConta}
              value={campos.contaFinanceiraId}
              onChange={(e) => mudar("contaFinanceiraId", e.target.value)}
              disabled={enviando}
              data-testid="campo-conta"
            />
          )}
          <Campo
            rotulo="Valor"
            explicacao={
              campos.caminho === "pagar"
                ? "O valor da conta a pagar escolhida (não muda: o aporte paga a conta inteira)."
                : "Em reais, com vírgula nos centavos."
            }
            exemplo="5.000,00"
            prefixo="R$"
            value={campos.valor}
            readOnly={campos.caminho === "pagar"}
            inputMode="decimal"
            maxLength={16}
            onChange={(e) => mudar("valor", e.target.value)}
            autoComplete="off"
            disabled={enviando}
            data-testid="campo-valor"
          />
          <Campo
            rotulo="Dia"
            explicacao="O dia em que o dinheiro entrou ou saiu: hoje ou um dia que já passou."
            exemplo="Hoje"
            type="date"
            max={hojeNaLoja()}
            value={campos.dia}
            onChange={(e) => mudar("dia", e.target.value)}
            disabled={enviando}
            data-testid="campo-dia"
          />
          <Campo
            rotulo="Descrição"
            explicacao="Para que foi o dinheiro, do jeito que vocês falam."
            exemplo="Aporte para o capital de giro"
            value={campos.descricao}
            maxLength={L.descricaoMaxima}
            onChange={(e) => mudar("descricao", e.target.value)}
            autoComplete="off"
            disabled={enviando}
            data-testid="campo-descricao"
          />
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
