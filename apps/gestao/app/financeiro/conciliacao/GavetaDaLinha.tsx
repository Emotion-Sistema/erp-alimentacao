"use client";

/**
 * A gaveta de uma linha do extrato (E30 PR 15; decisão 0079, adendo do PR 14):
 * - a linha (dia, valor, descrição, identificador do banco, importação);
 * - sem par: as sugestões (até 5, as melhores primeiro; H8) e "Escolher à mão" (o tipo e os itens, N para 1: D129); a soma
 *   escolhida, a diferença e a observação, que é obrigatória quando o valor é diferente ou é o depósito do cofre (D134, D143).
 *   "Conciliar" é o botão forte;
 * - conciliada: o par (o tipo, os itens, os valores, a observação, quem e quando), o aviso da taxa que mudou depois (L3 da
 *   revisão do PR 802: desfazer e conciliar de novo) e "Desfazer" com motivo, sempre à mão (D136);
 * - restrita (o aporte do sócio, para quem não é sócio; D147): só "Conciliada; só os sócios veem.", sem detalhe nem ação;
 * - as conciliações desfeitas desta linha (nada se apaga).
 * A proteção do envio é a das outras telas do financeiro (`pendencias-das-contas.ts`): a pendência fica salva antes de enviar,
 * por operador e por alvo (a linha; a conciliação a desfazer); o clique repetido do mesmo par volta 200 sem gravar de novo; o
 * 409 apaga a pendência (`responderAqui`: aqui ele quer dizer que já entrou ou que não há o que reenviar); "Descartar este envio" pede confirmação; a
 * resposta que chega depois de a gaveta fechar só relê a tela; os campos ficam travados durante o envio. O servidor confere tudo.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  AVISO_DA_CONCILIACAO_RESTRITA,
  LIMITES_DA_CONCILIACAO as L,
  NOME_DO_TIPO_DE_CONCILIACAO,
  TIPO_RESTRITO,
  type ConciliacaoResumida,
  type LinhaParaConciliar,
  type TipoDeConciliacao,
  type VisaoDaConciliacao,
} from "@erp/dominio/conciliacao";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import { CaixaDeSelecao } from "../../lista-padrao";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { AvisoDoEnvio } from "./AvisoDoEnvio";
import {
  alvoDoDesfazer,
  alvoDoPar,
  corpoDoPar,
  dataCurta,
  maisDias,
  novaChave,
  parDaSugestao,
  responderAqui,
  avisoDaTaxaQueMudou,
  parNaoEntrou,
  textoDaSugestao,
  textoDoItem,
  valorComSinal,
  type ParEscolhido,
} from "./comum";

/** O que fica guardado do par enviado (nada sensível: ids, o tipo e a observação). */
export type ParGuardado = { par: ParEscolhido; observacao: string };
export type DesfazerGuardado = { motivo: string };

type Candidato = { chave: string; tipo: TipoDeConciliacao; id: number; dia: string; valorCentavos: number; texto: string };
const MOSTRAR = 60;

function Cancelar({ texto = "Cancelar" }: { texto?: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      {texto}
    </Botao>
  );
}

/** A situação da conciliação, sempre com a palavra (decisão 0042). */
export function SeloDaConciliacao({ c }: { c: ConciliacaoResumida | null }) {
  if (!c) return <SeloDeSituacao situacao="atencao">Sem par</SeloDeSituacao>;
  if (c.desfeita) return <SeloDeSituacao situacao="inativo">Desfeita</SeloDeSituacao>;
  if (c.tipo === TIPO_RESTRITO) return <SeloDeSituacao situacao="info">Conciliada (só os sócios veem)</SeloDeSituacao>;
  if (c.diferencaCentavos !== 0) return <SeloDeSituacao situacao="atencao">Conciliada com diferença</SeloDeSituacao>;
  return <SeloDeSituacao situacao="ok">Conciliada</SeloDeSituacao>;
}

/** Os itens de uma conciliação, em texto (vazio na restrita). */
export function itensDaConciliacao(v: VisaoDaConciliacao, c: ConciliacaoResumida): string[] {
  if (c.tipo === TIPO_RESTRITO) return [];
  if (c.tipo === "transferencia") {
    const par = c.linhas.find((l) => l.papel === "par");
    const ext = c.linhas.find((l) => l.papel === "extrato");
    return [par, ext].filter((l): l is NonNullable<typeof l> => !!l && l.contaId !== v.conta.id).map((l) => `A linha de ${l.conta} de ${dataCurta(l.dia)}: ${l.descricao} (${valorComSinal(l.valorCentavos)})`);
  }
  if (c.tipo === "deposito_cofre") return ["O dinheiro do cofre depositado no banco"];
  return c.itens.map((i) => {
    const texto = i.baixaId !== null ? textoDoItem(v, "baixa", i.baixaId) : i.recebivelId !== null ? textoDoItem(v, "recebivel", i.recebivelId) : textoDoItem(v, "aporte_socio", i.socioMovimentoId!);
    return `${texto} (${valorComSinal(i.valorCentavos)})`;
  });
}

/** Os detalhes de uma conciliação (sem nada da restrita além do aviso; D147). */
export function DetalheDaConciliacao({ v, c }: { v: VisaoDaConciliacao; c: ConciliacaoResumida }) {
  if (c.tipo === TIPO_RESTRITO)
    return (
      <Aviso tipo="info" data-testid="conciliacao-restrita">
        {c.aviso ?? AVISO_DA_CONCILIACAO_RESTRITA}
        {c.desfeita ? ` Desfeita em ${formatarDataHora(c.desfeita.em)}.` : ""}
      </Aviso>
    );
  const itens = itensDaConciliacao(v, c);
  return (
    <dl className="cad-gaveta__dados" data-testid={`conciliacao-${c.id}`}>
      <dt>Tipo</dt>
      <dd>{NOME_DO_TIPO_DE_CONCILIACAO[c.tipo]}</dd>
      <dt>Com</dt>
      <dd>
        <ul className="cc-itens">
          {itens.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </dd>
      <dt>No extrato</dt>
      <dd className="lp-numero">{valorComSinal(c.valorExtratoCentavos)}</dd>
      <dt>No sistema</dt>
      <dd className="lp-numero">{valorComSinal(c.valorSistemaCentavos)}</dd>
      {c.diferencaCentavos !== 0 && (
        <>
          <dt>Diferença</dt>
          <dd className="lp-numero" data-testid="diferenca-da-conciliacao">
            {valorComSinal(c.diferencaCentavos)}
          </dd>
        </>
      )}
      {c.observacao && (
        <>
          <dt>Observação</dt>
          <dd>{c.observacao}</dd>
        </>
      )}
      <dt>Conciliada por</dt>
      <dd>
        {c.por}, {formatarDataHora(c.em)}
        {c.origem === "exatos" ? " (confirmar os exatos)" : ""}
      </dd>
      {c.desfeita && (
        <>
          <dt>Desfeita</dt>
          <dd>
            {c.desfeita.por}, {formatarDataHora(c.desfeita.em)}: {c.desfeita.motivo}
          </dd>
        </>
      )}
    </dl>
  );
}

/** Os itens livres do tipo, do mesmo sinal da linha (D141), os mais perto do dia dela primeiro. */
function candidatos(v: VisaoDaConciliacao, linha: LinhaParaConciliar, tipo: TipoDeConciliacao): Candidato[] {
  const sinal = Math.sign(linha.valorCentavos);
  const lista: Candidato[] =
    tipo === "baixa"
      ? v.pagamentos.filter((p) => p.conciliacaoId === null).map((p) => ({ chave: `b${p.baixaId}`, tipo, id: p.baixaId, dia: p.dia, valorCentavos: p.valorCentavos, texto: textoDoItem(v, "baixa", p.baixaId) }))
      : tipo === "recebivel"
        ? v.recebiveis
            .filter((r) => r.conciliacaoId === null)
            .map((r) => ({ chave: `r${r.recebivelId}`, tipo, id: r.recebivelId, dia: r.dataPrevista ?? r.diaDaVenda, valorCentavos: r.liquidoCentavos ?? r.brutoCentavos, texto: textoDoItem(v, "recebivel", r.recebivelId) }))
        : tipo === "aporte_socio"
          ? v.aportes.filter((a) => a.conciliacaoId === null).map((a) => ({ chave: `a${a.socioMovimentoId}`, tipo, id: a.socioMovimentoId, dia: a.dia, valorCentavos: a.valorCentavos, texto: textoDoItem(v, "aporte_socio", a.socioMovimentoId) }))
          : tipo === "transferencia"
            ? v.outrasLinhas.map((o) => ({ chave: `l${o.id}`, tipo, id: o.id, dia: o.dia, valorCentavos: -o.valorCentavos, texto: `A linha de ${o.conta} de ${dataCurta(o.dia)}: ${o.descricao} (${valorComSinal(o.valorCentavos)})` }))
            : [];
  const longe = (c: Candidato) => Math.abs(Date.parse(`${c.dia}T12:00:00Z`) - Date.parse(`${linha.dia}T12:00:00Z`));
  return lista.filter((c) => Math.sign(c.valorCentavos) === sinal).sort((a, b) => Math.abs(a.valorCentavos - linha.valorCentavos) - Math.abs(b.valorCentavos - linha.valorCentavos) || longe(a) - longe(b) || a.id - b.id);
}

const vazio = (linhaId: number, tipo: TipoDeConciliacao): ParEscolhido => ({ linhaId, tipo, baixaIds: [], recebivelIds: [], aporteIds: [], parLinhaId: null });

/** Os tipos que servem para a linha (o sinal: a saída com o que saiu, a entrada com o que entrou; D141). */
function tiposDaLinha(linha: LinhaParaConciliar, veSocios: boolean): TipoDeConciliacao[] {
  return linha.valorCentavos < 0 ? ["baixa", "recebivel", "transferencia"] : ["recebivel", "deposito_cofre", "transferencia", ...(veSocios ? (["aporte_socio"] as const) : [])];
}

export function GavetaDaLinha({
  v,
  linha,
  usuarioId,
  desfazerPrimeiro,
  lidoEm = 0,
  aoFechar,
  aoMudar,
}: {
  v: VisaoDaConciliacao;
  linha: LinhaParaConciliar;
  usuarioId: number;
  /** A hora (ms) da última leitura que deu certo: depois do envio, ela diz se o par entrou (L6 da revisão do PR 818). */
  lidoEm?: number;
  /** Abre já no "Desfazer" (o botão da lista das conciliadas e das divergências). */
  desfazerPrimeiro?: boolean;
  aoFechar: () => void;
  /** Relê a tela (depois de gravar, de uma falha ou da resposta que chegou tarde). */
  aoMudar: () => void;
}) {
  const conciliacao = linha.conciliacaoId === null ? null : (v.conciliacoes.find((c) => c.id === linha.conciliacaoId) ?? null);
  const desfeitas = v.conciliacoes.filter((c) => c.desfeita && c.linhas.some((l) => l.id === linha.id));
  const sugestoes = v.sugestoes.filter((s) => s.linhaId === linha.id);
  const podeDesfazer = v.podeConciliar && !!conciliacao && conciliacao.tipo !== TIPO_RESTRITO;
  const alvoPar = alvoDoPar(linha.id);

  const [pendentePar, setPendentePar] = useState(() => pendenciasDasContas.ler<ParGuardado>(usuarioId, alvoPar));
  const [escolha, setEscolha] = useState<ParEscolhido | null>(() => pendentePar?.campos.par ?? null);
  const [aMao, setAMao] = useState(false);
  const [observacao, setObservacao] = useState(() => pendentePar?.campos.observacao ?? "");
  const [chave, setChave] = useState(() => pendentePar?.chave ?? novaChave());
  const [desfazendo, setDesfazendo] = useState(!!desfazerPrimeiro && podeDesfazer);
  const alvoDesfazer = conciliacao ? alvoDoDesfazer(conciliacao.id) : null;
  const [pendenteDesfazer, setPendenteDesfazer] = useState(() => (alvoDesfazer ? pendenciasDasContas.ler<DesfazerGuardado>(usuarioId, alvoDesfazer) : null));
  const [motivo, setMotivo] = useState(() => pendenteDesfazer?.campos.motivo ?? "");
  const [chaveDesfazer, setChaveDesfazer] = useState(() => pendenteDesfazer?.chave ?? novaChave());
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  const aberta = useRef(true);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);
  // A tela lida de novo pode mostrar que o envio já entrou (a pendência some lá; aqui só se acompanha).
  useEffect(() => {
    setPendentePar(pendenciasDasContas.ler<ParGuardado>(usuarioId, alvoPar));
    if (alvoDesfazer) setPendenteDesfazer(pendenciasDasContas.ler<DesfazerGuardado>(usuarioId, alvoDesfazer));
    if (linha.conciliacaoId !== null) setEscolha(null);
    else setDesfazendo(false);
  }, [v, linha.conciliacaoId, usuarioId, alvoPar, alvoDesfazer]);

  const tipos = tiposDaLinha(linha, v.veSocios);
  const lista = useMemo(() => (escolha && aMao ? candidatos(v, linha, escolha.tipo) : []), [v, linha, escolha, aMao]);
  const somaEscolhida = useMemo(() => {
    if (!escolha) return 0;
    if (escolha.tipo === "deposito_cofre") return linha.valorCentavos;
    if (escolha.tipo === "transferencia") return -(v.outrasLinhas.find((o) => o.id === escolha.parLinhaId)?.valorCentavos ?? 0);
    const valor = (tipo: TipoDeConciliacao, id: number) => candidatos(v, linha, tipo).find((c) => c.id === id)?.valorCentavos ?? 0;
    if (escolha.tipo === "baixa") return escolha.baixaIds.reduce((t, i) => t + valor("baixa", i), 0);
    if (escolha.tipo === "recebivel") return escolha.recebivelIds.reduce((t, i) => t + valor("recebivel", i), 0);
    return escolha.aporteIds.reduce((t, i) => t + valor("aporte_socio", i), 0);
  }, [escolha, v, linha]);
  const temItens = !!escolha && (escolha.tipo === "deposito_cofre" || escolha.baixaIds.length + escolha.recebivelIds.length + escolha.aporteIds.length > 0 || escolha.parLinhaId !== null);
  const diferenca = linha.valorCentavos - somaEscolhida;
  const pedeObservacao = !!escolha && temItens && (diferenca !== 0 || escolha.tipo === "deposito_cofre");

  function marcar(c: Candidato, marcado: boolean) {
    if (!escolha || enviandoAgora.current) return;
    const troca = (ids: number[]) => (marcado ? [...ids, c.id] : ids.filter((i) => i !== c.id));
    if (escolha.tipo === "transferencia") return setEscolha({ ...escolha, parLinhaId: marcado ? c.id : null });
    setEscolha({
      ...escolha,
      baixaIds: escolha.tipo === "baixa" ? troca(escolha.baixaIds) : [],
      recebivelIds: escolha.tipo === "recebivel" ? troca(escolha.recebivelIds) : [],
      aporteIds: escolha.tipo === "aporte_socio" ? troca(escolha.aporteIds) : [],
    });
    setSujo(true);
  }
  const marcado = (c: Candidato) =>
    !!escolha && (c.tipo === "baixa" ? escolha.baixaIds.includes(c.id) : c.tipo === "recebivel" ? escolha.recebivelIds.includes(c.id) : c.tipo === "aporte_socio" ? escolha.aporteIds.includes(c.id) : escolha.parLinhaId === c.id);

  async function conciliar(e: FormEvent) {
    e.preventDefault();
    // O duplo toque: o segundo não envia enquanto o primeiro não volta.
    if (enviandoAgora.current || !escolha) return;
    if (!temItens) return setErro("Escolha com o que esta linha bate.");
    const obs = observacao.trim();
    if (pedeObservacao && obs.length < L.observacaoMinima)
      return setErro(escolha.tipo === "deposito_cofre" ? "Escreva de onde veio o dinheiro do cofre (a observação)." : "O valor é diferente: escreva a observação (por que a diferença).");
    setErro("");
    setAviso("");
    enviandoAgora.current = true;
    setEnviando(true);
    const chaveUsada = chave;
    pendenciasDasContas.guardar<ParGuardado>(usuarioId, alvoPar, chaveUsada, { par: escolha, observacao: obs });
    const r = await chamar<{ conciliacao: ConciliacaoResumida; repetida: boolean }>("/api/financeiro/conciliacao", "POST", { ...corpoDoPar(escolha), ...(obs ? { observacao: obs } : {}) });
    responderAqui(usuarioId, alvoPar, chaveUsada, r);
    enviandoAgora.current = false;
    // A resposta atrasada (a gaveta já fechou): só relê a tela.
    if (!aberta.current) return aoMudar();
    setEnviando(false);
    const ficou = pendenciasDasContas.ler<ParGuardado>(usuarioId, alvoPar);
    setPendentePar(ficou);
    // O que foi escolhido fica guardado na pendência: fechar a gaveta não perde nada (não pergunta).
    if (ficou) setSujo(false);
    if (r.ok && r.dados) {
      setChave(novaChave());
      setSujo(false);
      setObservacao("");
      setAviso(r.dados.repetida ? "Este par já estava conciliado: nada mudou." : "Conciliado.");
    } else setErro(r.mensagem);
    aoMudar();
  }

  async function desfazer(e: FormEvent) {
    e.preventDefault();
    if (enviandoAgora.current || !conciliacao || !alvoDesfazer) return;
    const texto = motivo.trim();
    if (texto.length < 3) return setErro("Escreva o motivo de desfazer.");
    setErro("");
    setAviso("");
    enviandoAgora.current = true;
    setEnviando(true);
    const chaveUsada = chaveDesfazer;
    pendenciasDasContas.guardar<DesfazerGuardado>(usuarioId, alvoDesfazer, chaveUsada, { motivo: texto });
    const r = await chamar<ConciliacaoResumida>("/api/financeiro/conciliacao/desfazer", "POST", { conciliacaoId: conciliacao.id, motivo: texto });
    responderAqui(usuarioId, alvoDesfazer, chaveUsada, r);
    enviandoAgora.current = false;
    if (!aberta.current) return aoMudar();
    setEnviando(false);
    const ficou = pendenciasDasContas.ler<DesfazerGuardado>(usuarioId, alvoDesfazer);
    setPendenteDesfazer(ficou);
    if (ficou) setSujo(false);
    if (r.ok) {
      setChaveDesfazer(novaChave());
      setDesfazendo(false);
      setMotivo("");
      setSujo(false);
      setAviso("Conciliação desfeita. A linha e os itens ficaram livres para outra conciliação.");
    } else setErro(r.mensagem);
    aoMudar();
  }

  const taxa = conciliacao ? avisoDaTaxaQueMudou(v, conciliacao) : null;
  const livre = linha.conciliacaoId === null;
  const conciliando = livre && v.podeConciliar && escolha !== null;
  const rodape = desfazendo ? (
    <>
      <div className="lp-gaveta-erro" aria-live="polite">
        {erro && (
          <Aviso tipo="perigo" data-testid="erro-da-linha">
            {erro}
          </Aviso>
        )}
      </div>
      <Botao type="button" variante="secundario" onClick={() => (setDesfazendo(false), setErro(""))} disabled={enviando}>
        Voltar
      </Botao>
      <Botao type="submit" form={idDoForm} variante="perigo" disabled={enviando} data-testid="confirmar-desfazer">
        <Icone nome="desfazer" />
        Desfazer a conciliação
      </Botao>
    </>
  ) : conciliando ? (
    <>
      <div className="lp-gaveta-erro" aria-live="polite">
        {erro && (
          <Aviso tipo="perigo" data-testid="erro-da-linha">
            {erro}
          </Aviso>
        )}
      </div>
      <Cancelar />
      <Botao type="submit" form={idDoForm} disabled={enviando || !temItens} data-testid="conciliar">
        <Icone nome="ok" />
        Conciliar
      </Botao>
    </>
  ) : (
    <>
      <div className="lp-gaveta-erro" aria-live="polite">
        {erro && (
          <Aviso tipo="perigo" data-testid="erro-da-linha">
            {erro}
          </Aviso>
        )}
      </div>
      <Cancelar texto="Fechar" />
    </>
  );

  return (
    <JanelaModal
      titulo={`Linha do extrato de ${dataCurta(linha.dia)}`}
      className="lp-gaveta"
      sujo={sujo && !enviando}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-linha"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Linha do extrato, {v.conta.nome}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{valorComSinal(linha.valorCentavos)}</span>
            <span className="cad-gaveta__sub">
              {dataCurta(linha.dia)}, {linha.descricao}
            </span>
          </span>
        </>
      }
      rodape={rodape}
    >
      <div className="pn-detalhe">
        {aviso && (
          <Aviso tipo="sucesso" data-testid="aviso-da-linha">
            {aviso}
          </Aviso>
        )}
        <dl className="cad-gaveta__dados" data-testid="dados-da-linha">
          <dt>Dia</dt>
          <dd>{dataCurta(linha.dia)}</dd>
          <dt>Valor</dt>
          <dd className="lp-numero">{valorComSinal(linha.valorCentavos)}</dd>
          <dt>Descrição</dt>
          <dd>{linha.descricao}</dd>
          {linha.identificador && (
            <>
              <dt>Identificador do banco</dt>
              <dd className="cc-quebra">{linha.identificador}</dd>
            </>
          )}
          <dt>Importação</dt>
          <dd>
            nº {linha.importacaoId}, linha {linha.linhaNoArquivo} do arquivo
          </dd>
          <dt>Situação</dt>
          <dd>
            <SeloDaConciliacao c={conciliacao} />
          </dd>
        </dl>

        {conciliacao && (
          <section className="cc-parte" aria-label="A conciliação desta linha">
            <DetalheDaConciliacao v={v} c={conciliacao} />
            {taxa && (
              <Aviso tipo="atencao" data-testid="aviso-taxa-mudou">
                {taxa.texto}
              </Aviso>
            )}
            {pendenteDesfazer && (
              <AvisoDoEnvio
                em={pendenteDesfazer.em}
                testid="aviso-pendente-desfazer"
                aoDescartar={() => {
                  pendenciasDasContas.descartar(usuarioId, alvoDesfazer!);
                  setPendenteDesfazer(null);
                  setChaveDesfazer(novaChave());
                }}
              >
                Desfazer de novo confere sem gravar duas vezes (se já entrou, a tela mostra a conciliação desfeita).
              </AvisoDoEnvio>
            )}
            {podeDesfazer && !desfazendo && (
              <div className="cp-acoes">
                <Botao variante="secundario" onClick={() => (setDesfazendo(true), setAviso(""), setErro(""))} data-testid="desfazer">
                  <Icone nome="desfazer" />
                  Desfazer a conciliação
                </Botao>
              </div>
            )}
            {desfazendo && (
              <AjudaRecolhida>
                <form id={idDoForm} className="cad-form cp-parcela" onSubmit={(e) => void desfazer(e)} noValidate data-testid="form-desfazer">
                  <p>
                    <strong>Desfazer a conciliação.</strong> Ela continua no histórico, marcada como desfeita, e a linha e os itens ficam livres
                    para outra conciliação. Nada se apaga.
                  </p>
                  <BotaoExemplos />
                  <AreaDeTexto
                    rotulo="Motivo"
                    explicacao="Por que a conciliação está sendo desfeita. Fica no histórico, com o seu nome."
                    exemplo="Conciliei com o pagamento errado"
                    value={motivo}
                    maxLength={300}
                    disabled={enviando}
                    onChange={(e) => setMotivo(e.target.value)}
                    data-testid="campo-motivo-desfazer"
                  />
                </form>
              </AjudaRecolhida>
            )}
          </section>
        )}

        {livre && v.podeConciliar && (
          <section className="cc-parte" aria-label="Conciliar esta linha">
            {pendentePar && (
              <AvisoDoEnvio
                em={pendentePar.em}
                naoEntrou={parNaoEntrou(v, pendentePar.campos.par, lidoEm, pendentePar.em)}
                aoDescartar={() => {
                  pendenciasDasContas.descartar(usuarioId, alvoPar);
                  setPendentePar(null);
                  setChave(novaChave());
                }}
              >
                {parNaoEntrou(v, pendentePar.campos.par, lidoEm, pendentePar.em)
                  ? "Confira o par e toque em Conciliar para enviar de novo."
                  : "Tocar em Conciliar com o mesmo par confere sem gravar de novo."}
              </AvisoDoEnvio>
            )}
            <form id={idDoForm} onSubmit={(e) => void conciliar(e)} noValidate>
              <fieldset className="cc-campos" disabled={enviando}>
                <legend className="cc-titulo">Sugestões</legend>
                {sugestoes.length === 0 ? (
                  <p className="lp-suave" data-testid="sem-sugestao">
                    Nenhuma sugestão com o mesmo valor e o dia perto. Escolha à mão abaixo.
                  </p>
                ) : (
                  <ul className="cc-sugestoes" data-testid="sugestoes-da-linha">
                    {sugestoes.map((s, i) => {
                      const par = parDaSugestao(s);
                      const escolhida = !aMao && !!escolha && JSON.stringify(corpoDoPar(escolha)) === JSON.stringify(corpoDoPar(par));
                      return (
                        <li key={i} className={escolhida ? "cc-sugestao cc-sugestao--escolhida" : "cc-sugestao"} data-testid={`sugestao-${i}`}>
                          <span className="cc-sugestao__texto">
                            <span>{textoDaSugestao(v, s)}</span>
                            <span className="lp-suave">
                              {NOME_DO_TIPO_DE_CONCILIACAO[s.tipo]}, {valorComSinal(s.valorSistemaCentavos)},{" "}
                              {s.distanciaDiasUteis === 0 ? "o mesmo dia" : `${s.distanciaDiasUteis} dia${s.distanciaDiasUteis > 1 ? "s" : ""} útil${s.distanciaDiasUteis > 1 ? "eis" : ""} de distância`}
                            </span>
                          </span>
                          <span className="cc-sugestao__lado">
                            {s.exata && <SeloDeSituacao situacao="ok">Exata</SeloDeSituacao>}
                            <Botao
                              type="button"
                              variante="secundario"
                              aria-pressed={escolhida}
                              onClick={() => (setAMao(false), setEscolha(par), setSujo(true), setErro(""))}
                              data-testid={`escolher-sugestao-${i}`}
                            >
                              {escolhida ? "Escolhida" : "Escolher"}
                            </Botao>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="cc-a-mao">
                  {!aMao ? (
                    <Botao type="button" variante="secundario" onClick={() => (setAMao(true), setEscolha(vazio(linha.id, tipos[0]!)), setErro(""))} data-testid="escolher-a-mao">
                      Escolher à mão
                    </Botao>
                  ) : (
                    <AjudaRecolhida>
                      <Selecao
                        rotulo="Esta linha é"
                        explicacao={
                          linha.valorCentavos < 0
                            ? "Uma saída da conta: um pagamento de conta a pagar, a devolução de uma venda no cartão ou uma transferência para outra conta da loja."
                            : v.veSocios
                              ? "Uma entrada na conta: um valor a receber do cartão, o dinheiro do cofre depositado, uma transferência de outra conta da loja ou um aporte de sócio."
                              : "Uma entrada na conta: um valor a receber do cartão, o dinheiro do cofre depositado ou uma transferência de outra conta da loja. Se não reconhecer esta entrada, peça a um sócio para conferir."
                        }
                        exemplo={linha.valorCentavos < 0 ? "Pagamento de conta a pagar" : "Valor a receber do cartão ou do vale"}
                        opcoes={tipos.map((t) => ({ valor: t, texto: NOME_DO_TIPO_DE_CONCILIACAO[t] }))}
                        value={escolha?.tipo ?? tipos[0]}
                        onChange={(e) => setEscolha(vazio(linha.id, e.target.value as TipoDeConciliacao))}
                        data-testid="campo-tipo-do-par"
                      />
                    </AjudaRecolhida>
                  )}
                </div>
                {aMao && escolha && escolha.tipo !== "deposito_cofre" && (
                  <div className="cc-escolha" data-testid="itens-para-escolher">
                    {lista.length === 0 ? (
                      <p className="lp-suave">
                        Nada livre deste tipo no período (de {dataCurta(maisDias(v.de, -7))} a {dataCurta(maisDias(v.ate, 7))}).
                        {escolha.tipo === "transferencia" ? " A outra ponta aparece quando o extrato da outra conta tem a linha com o mesmo valor." : ""}
                      </p>
                    ) : (
                      <ul className="cc-itens-escolha">
                        {lista.slice(0, MOSTRAR).map((c) => (
                          <li key={c.chave} data-testid={`item-${c.chave}`}>
                            <CaixaDeSelecao marcada={marcado(c)} rotulo={`Escolher ${c.texto}`} aoMudar={(m) => marcar(c, m)} />
                            <span className="cc-item__texto">{c.texto}</span>
                            <span className="lp-numero">{valorComSinal(c.valorCentavos)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {lista.length > MOSTRAR && <p className="lp-suave">Mostrando os {MOSTRAR} de valor mais perto. Escolha um período menor para ver outros.</p>}
                  </div>
                )}
                {aMao && escolha?.tipo === "deposito_cofre" && (
                  <p className="lp-suave">
                    O depósito do dinheiro do cofre ainda não é lançado antes no sistema: esta conciliação é o próprio registro dele. Escreva de onde veio o dinheiro.
                  </p>
                )}
                {escolha && temItens && (
                  <div className="cc-soma" data-testid="soma-escolhida">
                    <span>
                      Linha {valorComSinal(linha.valorCentavos)}, escolhido {valorComSinal(somaEscolhida)}
                    </span>
                    {diferenca === 0 ? (
                      <SeloDeSituacao situacao="ok">Valor igual</SeloDeSituacao>
                    ) : (
                      <SeloDeSituacao situacao="atencao">Diferença de {valorComSinal(diferenca)}</SeloDeSituacao>
                    )}
                  </div>
                )}
                {escolha && temItens && diferenca !== 0 && (escolha.tipo === "transferencia" || escolha.tipo === "aporte_socio") && (
                  <Aviso tipo="atencao">Na transferência e no aporte o valor tem de ser igual: o sistema recusa a diferença.</Aviso>
                )}
                {pedeObservacao && (
                  <AjudaRecolhida>
                    <AreaDeTexto
                      rotulo="Observação"
                      explicacao={
                        escolha!.tipo === "deposito_cofre"
                          ? "De onde veio o dinheiro depositado (o cofre de que dia). Fica no histórico, com o seu nome."
                          : "Por que o valor do extrato é diferente do sistema. Fica no histórico e na lista das divergências."
                      }
                      exemplo={escolha!.tipo === "deposito_cofre" ? "Dinheiro do cofre de sexta e sábado" : "O banco cobrou uma tarifa junto"}
                      value={observacao}
                      maxLength={L.observacaoMaxima}
                      onChange={(e) => setObservacao(e.target.value)}
                      data-testid="campo-observacao"
                    />
                  </AjudaRecolhida>
                )}
              </fieldset>
            </form>
          </section>
        )}
        {livre && !v.podeConciliar && <p className="lp-suave">Você pode ver, mas não conciliar.</p>}

        {desfeitas.length > 0 && (
          <section className="cc-parte" aria-label="Conciliações desfeitas desta linha" data-testid="desfeitas-da-linha">
            <h3 className="cc-titulo">Conciliações desfeitas</h3>
            {desfeitas.map((c) => (
              <DetalheDaConciliacao key={c.id} v={v} c={c} />
            ))}
          </section>
        )}
      </div>
    </JanelaModal>
  );
}
