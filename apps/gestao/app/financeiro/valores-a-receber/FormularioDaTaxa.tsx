"use client";

/**
 * Gaveta do formulário da taxa do cartão (E30 PR 12; decisão 0079, adendo do PR 11, D71 a D85): cadastrar uma regra nova
 * (maquininha, forma, bandeira ou todas, a empresa, a taxa em %, o prazo em dias e o "vale a partir de") ou mudar a que existe
 * (uma versão nova, inteira, com o motivo; a anterior fica no histórico, nada se apaga: D85).
 * - Na loja online e no totem, o cartão é sempre crédito, sem bandeira (D72): a tela já trava os dois campos.
 * - A taxa vai em milésimos de ponto percentual (`milesimosDoTexto`, sem número quebrado); nenhum número de taxa de verdade nos
 *   exemplos (o sistema não traz taxa nenhuma; R4).
 * - A proteção do envio é a das contas a pagar, das despesas fixas e do movimento dos sócios (`pendencias-das-contas.ts`): a
 *   pendência fica salva antes de enviar, por operador e por alvo (cadastrar, ou mudar uma taxa); o 409 com código
 *   (`ja_gravado`, `versao_mudou`, `ja_cadastrada`); "Descartar este envio" pede confirmação; a resposta que chega depois de o
 *   formulário fechar só relê a tela; os campos ficam travados enquanto o envio sai. O servidor confere tudo de novo.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { CODIGO_JA_GRAVADO, CODIGO_VERSAO_MUDOU } from "@erp/dominio/contas-a-pagar";
import {
  BANDEIRAS_DA_TAXA,
  FORMAS_COM_TAXA,
  MAQUININHAS,
  NOME_DA_FORMA_COM_TAXA,
  NOME_DA_MAQUININHA,
  PRAZO_MAXIMO_DIAS,
  milesimosDoTexto,
  nomeDaRegra,
  taxaNoCampo,
  type FormaComTaxa,
  type Maquininha,
  type TaxaCadastrada,
} from "@erp/dominio/valores-a-receber";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { hojeNaLoja, horaNaLoja } from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { codigoDaResposta, pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";

export type CamposDaTaxa = {
  maquininha: Maquininha;
  forma: FormaComTaxa;
  /** "" = todas as bandeiras da forma. */
  bandeira: string;
  empresa: string;
  taxa: string;
  prazo: string;
  desde: string;
  motivo: string;
  versao: number | null;
};
/** A regra já escolhida (o "Cadastrar a taxa" do que está sem taxa). */
export type RegraInicial = { maquininha: Maquininha; forma: FormaComTaxa; bandeira: string | null };
export const alvoDeCadastrarTaxa = "taxas:cadastrar";
export const alvoDeMudarTaxa = (id: number) => `taxas:mudar:${id}`;
const CODIGO_JA_CADASTRADA = "ja_cadastrada";
const novaChave = () => crypto.randomUUID();
/** Na loja online e no totem, só crédito sem bandeira (D72). */
const soCredito = (m: Maquininha) => m !== "caixa";

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** Confere antes de enviar (o servidor confere tudo de novo). */
function conferir(c: CamposDaTaxa, mudando: boolean): string {
  if (c.empresa.trim().length < 2) return "Escreva o nome da empresa da maquininha (pelo menos 2 letras).";
  if (milesimosDoTexto(c.taxa) === null)
    return c.taxa.includes(".") ? "Use vírgula, não ponto (exemplo: 2,5)." : "Taxa inválida: use até 3 casas depois da vírgula, de 0 a 100.";
  if (!/^\d{1,3}$/.test(c.prazo.trim()) || Number(c.prazo) > PRAZO_MAXIMO_DIAS) return `O prazo vai de 0 a ${PRAZO_MAXIMO_DIAS} dias.`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.desde)) return "Escolha a partir de que dia a taxa vale.";
  if (mudando && c.motivo.trim().length < 3) return "Escreva o motivo da mudança.";
  return "";
}

export function FormularioDaTaxa({
  usuarioId,
  taxa,
  inicial,
  aoFechar,
  aoGravar,
  aoFalhar,
  aoAbrirTaxa,
}: {
  usuarioId: number;
  /** A taxa que está sendo mudada (sem ela: cadastrar). */
  taxa?: TaxaCadastrada;
  inicial?: RegraInicial | null;
  aoFechar: () => void;
  aoGravar: (t: TaxaCadastrada) => void;
  aoFalhar: () => void;
  /** Abrir a taxa que já existe (o 409 `ja_cadastrada`). */
  aoAbrirTaxa?: (id: number) => void;
}) {
  const ultima = taxa?.ultima;
  const alvo = taxa ? alvoDeMudarTaxa(taxa.id) : alvoDeCadastrarTaxa;
  const [pendente, setPendente] = useState(() => pendenciasDasContas.ler<CamposDaTaxa>(usuarioId, alvo));
  const [campos, setCampos] = useState<CamposDaTaxa>(() => {
    if (pendente) return pendente.campos;
    const m = taxa?.maquininha ?? inicial?.maquininha ?? "caixa";
    return {
      maquininha: m,
      forma: taxa?.forma ?? (soCredito(m) ? "credito" : (inicial?.forma ?? "credito")),
      bandeira: taxa ? (taxa.bandeira ?? "") : soCredito(m) ? "" : (inicial?.bandeira ?? ""),
      empresa: ultima?.empresa ?? "",
      taxa: ultima ? taxaNoCampo(ultima.taxaMilesimos) : "",
      prazo: ultima ? String(ultima.prazoDias) : "",
      desde: ultima?.vigenteDesde ?? hojeNaLoja(),
      motivo: "",
      versao: ultima?.versao ?? null,
    };
  });
  const mudar = <K extends keyof CamposDaTaxa>(k: K, v: CamposDaTaxa[K]) => setCampos((c) => ({ ...c, [k]: v }));
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const [erro, setErro] = useState("");
  const [existente, setExistente] = useState<number | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const [jaEntrou, setJaEntrou] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  /** O formulário ainda está aberto: a resposta que chega depois de fechar só relê a tela (não fecha nem troca outro). */
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => {
      aberto.current = false;
    };
  }, []);

  function escolherMaquininha(m: Maquininha) {
    // Na loja online e no totem, o cartão aparece como crédito, sem bandeira (D72).
    setCampos((c) => ({ ...c, maquininha: m, ...(soCredito(m) ? { forma: "credito" as const, bandeira: "" } : {}) }));
  }
  function descartar() {
    pendenciasDasContas.descartar(usuarioId, alvo);
    setPendente(null);
    setDescartando(false);
    setChave(novaChave());
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    // O duplo toque: o segundo toque não envia de novo enquanto o primeiro não volta.
    if (jaEntrou || enviandoAgora.current) return;
    const problema = conferir(campos, !!taxa);
    if (problema) return setErro(problema);
    setErro("");
    setExistente(null);
    enviandoAgora.current = true;
    setEnviando(true);
    const chaveUsada = chave;
    pendenciasDasContas.guardar<CamposDaTaxa>(usuarioId, alvo, chaveUsada, campos);
    const versao = { empresa: campos.empresa.trim(), taxaMilesimos: milesimosDoTexto(campos.taxa)!, prazoDias: Number(campos.prazo), vigenteDesde: campos.desde };
    const r = taxa
      ? await chamar<TaxaCadastrada>("/api/financeiro/taxas/mudar", "POST", {
          chave: chaveUsada,
          id: taxa.id,
          versao: campos.versao ?? taxa.ultima.versao,
          motivo: campos.motivo.trim(),
          ...versao,
        })
      : await chamar<TaxaCadastrada>("/api/financeiro/taxas", "POST", {
          chave: chaveUsada,
          maquininha: campos.maquininha,
          forma: campos.forma,
          bandeira: campos.bandeira || null,
          ...versao,
        });
    const codigo = codigoDaResposta(r);
    pendenciasDasContas.responder(usuarioId, alvo, chaveUsada, r.status, codigo);
    enviandoAgora.current = false;
    // A resposta atrasada (o formulário já fechou): só relê; não fecha nem troca outro formulário.
    if (!aberto.current) return aoFalhar();
    setEnviando(false);
    setPendente(pendenciasDasContas.ler<CamposDaTaxa>(usuarioId, alvo));
    if (r.ok && r.dados) {
      setChave(novaChave());
      return aoGravar(r.dados);
    }
    if (r.status === 409 && codigo === CODIGO_JA_GRAVADO) {
      setJaEntrou(true);
      setErro(`${r.mensagem} O envio anterior já entrou: feche e confira na lista.`);
    } else if (r.status === 409 && codigo === CODIGO_VERSAO_MUDOU) {
      setJaEntrou(true);
      setErro(`${r.mensagem} Feche e abra a taxa de novo.`);
    } else if (r.status === 409 && codigo === CODIGO_JA_CADASTRADA) {
      // A mesma maquininha, forma e bandeira já tem taxa: muda-se a que existe (nada entrou; a pendência saiu).
      const id = (r.dados as { dados?: { id?: unknown } } | null)?.dados?.id;
      setExistente(typeof id === "number" ? id : null);
      setChave(novaChave());
      setErro(r.mensagem);
    } else setErro(r.mensagem);
    aoFalhar();
  }

  const travadoOnline = soCredito(campos.maquininha);
  const opcoesDaMaquininha = MAQUININHAS.map((m) => ({ valor: m, texto: NOME_DA_MAQUININHA[m] }));
  const opcoesDaForma = FORMAS_COM_TAXA.filter((f) => !travadoOnline || f === "credito").map((f) => ({ valor: f, texto: NOME_DA_FORMA_COM_TAXA[f] }));
  const opcoesDaBandeira = [{ valor: "", texto: "Todas as bandeiras" }, ...(travadoOnline ? [] : BANDEIRAS_DA_TAXA.map((b) => ({ valor: b, texto: b })))];
  const regra = { maquininha: campos.maquininha, forma: campos.forma, bandeira: campos.bandeira || null };
  const textoDoBotao = taxa ? "Salvar a versão nova" : "Cadastrar taxa";

  return (
    <JanelaModal
      titulo={taxa ? `Mudar a taxa ${nomeDaRegra(taxa)}` : "Cadastrar taxa do cartão"}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{taxa ? "Mudar a taxa (versão nova)" : "Nova taxa do cartão"}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDaRegra(regra)}</span>
            <span className="cad-gaveta__sub">{campos.taxa.trim() ? `${campos.taxa.trim().replace(/%$/, "").trim()}%` : "Taxa a preencher"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && (
              <Aviso tipo="perigo" data-testid="erro-da-taxa">
                {erro}{" "}
                {existente !== null && aoAbrirTaxa && (
                  <Botao type="button" variante="secundario" onClick={() => aoAbrirTaxa(existente)} data-testid="abrir-taxa-existente">
                    Abrir a taxa que já existe
                  </Botao>
                )}
              </Aviso>
            )}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={enviando || jaEntrou} data-testid="salvar-taxa">
            <Icone nome="ok" />
            {textoDoBotao}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-formulario-da-taxa"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="cad-form" onSubmit={(e) => void enviar(e)} noValidate>
          <BotaoExemplos />
          {pendente && (
            <Aviso tipo="atencao" data-testid="aviso-pendente">
              O envio anterior (às {horaNaLoja(new Date(pendente.em))}) pode ter entrado. Tocar em {textoDoBotao} confere sem gravar de novo.{" "}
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
          {taxa ? (
            <Aviso tipo="info">
              Mudar grava uma versão nova (a anterior fica no histórico; nada se apaga). As vendas que a mudança atinge são calculadas de novo
              sozinhas, em alguns minutos.
            </Aviso>
          ) : (
            <>
              <Selecao
                rotulo="Maquininha"
                explicacao="Onde o cartão passou: a maquininha do caixa, a loja online (pelo provedor de pagamento) ou o totem."
                exemplo="Maquininha do caixa"
                opcoes={opcoesDaMaquininha}
                value={campos.maquininha}
                onChange={(e) => escolherMaquininha(e.target.value as Maquininha)}
                disabled={enviando}
                data-testid="campo-maquininha"
              />
              <Selecao
                rotulo="Forma"
                explicacao={travadoOnline ? "Na loja online e no totem, o cartão aparece sempre como crédito." : "Débito, crédito, vale-refeição ou vale-alimentação."}
                exemplo="Crédito"
                opcoes={opcoesDaForma}
                value={campos.forma}
                onChange={(e) => mudar("forma", e.target.value as FormaComTaxa)}
                disabled={enviando || travadoOnline}
                data-testid="campo-forma"
              />
              <Selecao
                rotulo="Bandeira"
                explicacao={
                  travadoOnline
                    ? "Na loja online e no totem, a taxa vale para todas as bandeiras."
                    : "Todas as bandeiras, ou uma só. A taxa de uma bandeira vale no lugar da de todas, para aquela bandeira."
                }
                exemplo="Todas as bandeiras"
                opcoes={opcoesDaBandeira}
                value={campos.bandeira}
                onChange={(e) => mudar("bandeira", e.target.value)}
                disabled={enviando || travadoOnline}
                data-testid="campo-bandeira"
              />
            </>
          )}
          <Campo
            rotulo="Empresa da maquininha"
            explicacao="O nome da empresa que cobra a taxa, como está no contrato."
            exemplo="Empresa Exemplo de Pagamentos (nome fictício)"
            value={campos.empresa}
            maxLength={60}
            onChange={(e) => mudar("empresa", e.target.value)}
            disabled={enviando}
            autoComplete="off"
            data-testid="campo-empresa"
          />
          <Campo
            rotulo="Taxa"
            explicacao="O percentual que a empresa desconta de cada venda, com até 3 casas depois da vírgula. Use o número do seu contrato."
            exemplo="9,999 (número só de exemplo, não é uma taxa de verdade)"
            sufixo="%"
            value={campos.taxa}
            inputMode="decimal"
            maxLength={20}
            onChange={(e) => mudar("taxa", e.target.value)}
            disabled={enviando}
            autoComplete="off"
            data-testid="campo-taxa"
          />
          <Campo
            rotulo="Prazo em dias"
            explicacao={`Quantos dias corridos depois da venda o dinheiro cai na conta (0 = no mesmo dia; até ${PRAZO_MAXIMO_DIAS}).`}
            exemplo="99 (número só de exemplo)"
            sufixo="dias"
            value={campos.prazo}
            inputMode="numeric"
            maxLength={10}
            onChange={(e) => mudar("prazo", e.target.value)}
            disabled={enviando}
            autoComplete="off"
            data-testid="campo-prazo"
          />
          <Campo
            rotulo="Vale a partir de"
            explicacao="O dia das vendas em que a taxa passa a valer. Pode ser um dia que já passou (a taxa que chegou depois): as vendas desde esse dia são calculadas de novo."
            exemplo="O dia em que o contrato começou"
            type="date"
            value={campos.desde}
            onChange={(e) => mudar("desde", e.target.value)}
            disabled={enviando}
            data-testid="campo-desde"
          />
          {taxa && (
            <AreaDeTexto
              rotulo="Motivo da mudança"
              explicacao="Por que a taxa mudou. Fica no histórico, com o seu nome."
              exemplo="Contrato novo com a empresa da maquininha"
              value={campos.motivo}
              maxLength={300}
              onChange={(e) => mudar("motivo", e.target.value)}
              disabled={enviando}
              data-testid="campo-motivo"
            />
          )}
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
