"use client";

/**
 * Edição da ficha técnica com REVISÃO ANTES DE SALVAR (decisão 0042, parte 5; imagens aprovadas
 * `ficha-edicao-v1` e `ficha-revisao-v1` em cerebro/frentes/layout-gestao/).
 *
 * 1. Edição: à esquerda os ingredientes em linhas (item, quantidade, unidade e custo da linha), porção, tempo,
 *    modo de preparo, equipamentos, pendências e observações; à direita o resumo fixo (custo, rendimento, preço
 *    e margem com selo). O custo vem ao vivo da PRÉVIA do servidor (`POST /api/fichas/previa`, a mesma conta da
 *    gravação, que não grava nada). Custo e margem só para quem tem `custos.ver` (o servidor nem manda).
 * 2. Revisão: só o que mudou ("Queijo: 120 g, era 100 g"), com "Alterar" em cada parte, a frase do
 *    versionamento e "Salvar a ficha". Nada mudou: avisa e não grava.
 * Gravar é a rota de sempre (`POST /api/fichas` com `versaoBase`): versão nova, a antiga fica no histórico, os
 * pedidos já feitos continuam com a receita deles e a baixa do estoque continua uma vez só (RC-01).
 * No celular: as linhas viram cartões e o resumo do custo vira uma faixa fixa embaixo, com o botão.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import type { FichaCompleta, PainelDeFichas, PreviaDaFicha } from "@erp/dominio";
import {
  EQUIPAMENTOS_POR_FICHA,
  ETAPAS_POR_FICHA,
  ITENS_POR_FICHA,
  NOME_DO_TIPO_DE_FICHA,
  PENDENCIAS_POR_FICHA,
  UNIDADES_DA_FICHA,
  type ParteDaFicha,
  type UnidadeDaFicha,
} from "@erp/dominio/fichas";
import { margemPb, percentualInteiro, seloDaMargem } from "@erp/dominio/lista-de-produtos";
import { nomeComparavel } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { AjudaRecolhida, AreaDeTexto, Campo, CampoDoGrupo, Grupo, OpcaoDoGrupo, Selecao, SelecaoDoGrupo } from "../../Campo";
import { mover } from "../BotoesDaLinha";
import { textoDoCusto, unidadesParaDigitar, type UnidadeDigitada } from "./contas";
import { montarReceita, novaChave, rascunhoDaFicha, type LinhaDoItem, type Montagem, type Rascunho } from "./rascunho";
import { TF } from "./textos";

const E = TF.edicao;
const T = TF.editor;

type Etapa = "edicao" | "revisao";
type Previa = { dados: PreviaDaFicha; chaves: number[] };
type Opcao = { chave: string; ingredienteId: number | null; preparoId: number | null; nome: string; unidade: UnidadeDaFicha; preparo: boolean };

const chaveDoItem = (i: { ingredienteId: number | null; preparoId: number | null }) => (i.ingredienteId ? `i${i.ingredienteId}` : `p${i.preparoId}`);

/** "+ R$ 0,90", "− R$ 0,30". */
function textoDaVariacao(centavos: number): string {
  return `${centavos > 0 ? "+" : "−"} ${textoDoCusto(Math.abs(centavos))}`;
}

export function EdicaoDaFicha({
  ficha,
  painel,
  podeVerCusto,
  aoSair,
  aoSalvo,
  aoRecarregar,
}: {
  ficha: FichaCompleta;
  painel: PainelDeFichas;
  podeVerCusto: boolean;
  aoSair: () => void;
  aoSalvo: (f: FichaCompleta) => void;
  /** Depois de um conflito (outra pessoa gravou antes): sai e abre a versão mais nova. */
  aoRecarregar: () => void;
}) {
  const base = useId();
  const r0 = ficha.resumo;
  const v = ficha.versao;
  const ehPreparo = r0.tipo === "preparo";
  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDaFicha(ficha));
  const [sujo, setSujo] = useState(false);
  const [etapa, setEtapa] = useState<Etapa>("edicao");
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erroDaConta, setErroDaConta] = useState("");
  const [erro, setErro] = useState("");
  const [conflito, setConflito] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [busca, setBusca] = useState("");
  const [abertos, setAbertos] = useState<Set<number>>(new Set());
  const [sair, setSair] = useState(false);
  const [foco, setFoco] = useState<{ parte: ParteDaFicha | "resumo" | "topo"; chave?: number } | null>(null);
  const sequencia = useRef(0);

  const mudar = (m: Partial<Rascunho>) => {
    setRascunho((x) => ({ ...x, ...m }));
    setSujo(true);
  };
  const mudarItem = (chave: number, m: Partial<LinhaDoItem>) => {
    setRascunho((x) => ({ ...x, itens: x.itens.map((i) => (i.chave === chave ? { ...i, ...m } : i)) }));
    setSujo(true);
  };

  // ---------------------------------------------------------------- o que dá para pôr na receita
  const opcoes = useMemo<Opcao[]>(
    () => [
      ...painel.ingredientes.filter((g) => g.ativo).map((g) => ({ chave: `i${g.id}`, ingredienteId: g.id, preparoId: null, nome: g.nome, unidade: g.unidade, preparo: false })),
      ...painel.fichas
        .filter((f) => f.tipo === "preparo" && f.ativo && f.id !== r0.id && f.unidadeRendimento)
        .map((f) => ({ chave: `p${f.id}`, ingredienteId: null, preparoId: f.id, nome: f.nome, unidade: f.unidadeRendimento!, preparo: true })),
    ],
    [painel, r0.id],
  );
  const naReceita = new Set(rascunho.itens.map(chaveDoItem));
  const termo = nomeComparavel(busca);
  const achados = termo ? opcoes.filter((o) => !naReceita.has(o.chave) && nomeComparavel(o.nome).includes(termo)).slice(0, 8) : [];

  function porItem(o: Opcao) {
    const chave = novaChave();
    setRascunho((x) => ({
      ...x,
      itens: [...x.itens, { chave, ingredienteId: o.ingredienteId, preparoId: o.preparoId, nome: o.nome, unidade: o.unidade, quantidade: "", digitada: o.unidade, medida: "", opcional: false, observacao: null }],
    }));
    setSujo(true);
    setBusca("");
    setBuscando(false);
    setFoco({ parte: "itens", chave });
  }

  function trocarItem(i: LinhaDoItem, chaveNova: string) {
    const o = opcoes.find((x) => x.chave === chaveNova);
    if (!o) return;
    mudarItem(i.chave, { ingredienteId: o.ingredienteId, preparoId: o.preparoId, nome: o.nome, unidade: o.unidade, digitada: o.unidade });
  }

  // ---------------------------------------------------------------- prévia (a conta do servidor, sem gravar)
  const montagem = useMemo<Montagem>(() => montarReceita(rascunho, { tipo: r0.tipo, nomeAtual: r0.nome }), [rascunho, r0.tipo, r0.nome]);
  const corpo = (m: Extract<Montagem, { ok: true }>) => ({ id: r0.id, ...(m.nome ? { nome: m.nome } : {}), receita: m.receita });

  useEffect(() => {
    if (!montagem.ok) return;
    const n = ++sequencia.current;
    const espera = setTimeout(async () => {
      const r = await chamar<PreviaDaFicha>("/api/fichas/previa", "POST", corpo(montagem));
      if (n !== sequencia.current) return;
      if (r.ok && r.dados) {
        setPrevia({ dados: r.dados, chaves: montagem.chaves });
        setErroDaConta("");
      } else setErroDaConta(r.mensagem || E.erroDaConta);
    }, 300);
    return () => clearTimeout(espera);
    // `corpo` só usa o id da ficha, que não muda.
  }, [montagem]);

  // Leva a pessoa até a parte pedida (Alterar, erro de um campo, item novo).
  useEffect(() => {
    if (!foco) return;
    const alvo =
      foco.parte === "topo"
        ? document.getElementById(`${base}-titulo`)
        : ((foco.chave !== undefined ? (document.querySelector<HTMLElement>(`[data-chave="${foco.chave}"] input`) ?? document.querySelector<HTMLElement>(`[data-chave="${foco.chave}"] select`)) : null) ??
          document.getElementById(`${base}-parte-${foco.parte}`)?.querySelector<HTMLElement>("input, select, textarea, button") ??
          null);
    if (foco.parte === "topo") window.scrollTo({ top: 0 });
    else document.getElementById(`${base}-parte-${foco.parte}`)?.scrollIntoView({ block: "start" });
    alvo?.focus({ preventScroll: true });
    setFoco(null);
  }, [foco, base]);

  async function revisar() {
    setErro("");
    setConflito(false);
    if (!montagem.ok) {
      setErro(montagem.erro);
      setFoco({ parte: montagem.parte, chave: montagem.chave });
      return;
    }
    setOcupado(true);
    const r = await chamar<PreviaDaFicha>("/api/fichas/previa", "POST", corpo(montagem));
    setOcupado(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    sequencia.current++;
    setPrevia({ dados: r.dados, chaves: montagem.chaves });
    setEtapa("revisao");
    setFoco({ parte: "topo" });
  }

  async function salvar() {
    setErro("");
    setConflito(false);
    if (!montagem.ok) {
      setEtapa("edicao");
      setErro(montagem.erro);
      setFoco({ parte: montagem.parte, chave: montagem.chave });
      return;
    }
    setOcupado(true);
    const r = await chamar<FichaCompleta>("/api/fichas", "POST", {
      ...corpo(montagem),
      ...(v ? { versaoBase: v.numero } : {}),
      receita: { ...montagem.receita, motivo: motivo.trim() || null },
    });
    setOcupado(false);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      setConflito(r.status === 409);
      return;
    }
    aoSalvo(r.dados);
  }

  function alterar(parte: ParteDaFicha) {
    setErro("");
    setEtapa("edicao");
    setFoco({ parte });
  }

  // ---------------------------------------------------------------- números do resumo
  const dados = previa?.dados ?? null;
  const custo = dados?.custo ?? null;
  const depois = custo?.depois ?? null;
  const antes = custo?.antes ?? null;
  const custoDaLinha = new Map<number, number | null>();
  if (previa && custo) previa.chaves.forEach((k, i) => custoDaLinha.set(k, custo.custoDosItens[i] ?? null));
  const limite = dados?.limiteCustoPb ?? undefined;
  const seloDe = (pb: number | null | undefined, parcial: boolean) =>
    pb === null || pb === undefined || limite === undefined ? null : seloDaMargem({ custoCentavos: null, custoParcial: parcial, custoPb: pb }, limite);
  const selo = depois ? seloDe(depois.custoPbLoja, depois.custoParcial) : null;
  const custoGrande = depois ? (ehPreparo ? depois.receitaCentavos : depois.custoCentavos) : null;
  const variacao = depois && antes && depois.custoCentavos !== null && antes.custoCentavos !== null ? depois.custoCentavos - antes.custoCentavos : null;
  const rendeTexto = () => {
    const t = rascunho.rende.trim();
    if (!t) return "—";
    return ehPreparo ? `${t} ${rascunho.rendeEm}` : TF.ficha.porcoes(t);
  };

  // ---------------------------------------------------------------- partes da tela
  const titulo = etapa === "edicao" ? E.tituloEdicao : E.tituloRevisao;
  const passo = (n: 1 | 2, texto: string, atual: boolean) => (
    <li className="ficha-ed__passo" aria-current={atual ? "step" : undefined}>
      <span className="ficha-ed__passo-numero" aria-hidden="true">
        {n}
      </span>
      {texto}
    </li>
  );

  const resumo = (
    <aside className="ficha-ed__resumo" aria-labelledby={`${base}-resumo`} data-testid="resumo-da-ficha">
      <h2 id={`${base}-resumo`} className="ficha-ed__resumo-titulo">
        {E.resumo}
      </h2>
      {podeVerCusto && (
        <div className="ficha-ed__bloco-resumo">
          <p className="ficha-ed__rotulo">{ehPreparo ? E.custoTotalPreparo : E.custoTotal}</p>
          <p className="ficha-ed__custo" data-testid="custo-total" aria-live="polite">
            {custoGrande === null || custoGrande === undefined ? "—" : textoDoCusto(custoGrande)}
          </p>
          {depois && !ehPreparo && depois.receitaCentavos !== null && rascunho.rende.trim() && rascunho.rende.trim() !== "1" && (
            <p className="ficha-ed__linha-resumo">{E.receitaInteira(textoDoCusto(depois.receitaCentavos))}</p>
          )}
          {depois && ehPreparo && depois.porMilCentavos !== null && <p className="ficha-ed__linha-resumo">{E.porMil(textoDoCusto(depois.porMilCentavos), r0.unidadeRendimento ?? "g")}</p>}
          {depois && ehPreparo && r0.unidadeRendimento === "un" && depois.custoCentavos !== null && <p className="ficha-ed__linha-resumo">{E.porUnidade(textoDoCusto(depois.custoCentavos))}</p>}
          {depois?.custoParcial && (
            <p className="ficha-ed__aviso-custo" data-testid="custo-parcial">
              {custo!.semCusto.length > 0 ? E.parcial(custo!.semCusto.length) : E.parcialSemPreco}
            </p>
          )}
          {etapa === "revisao" && variacao !== null && (
            <div className="ficha-ed__variacao" data-testid="variacao-do-custo">
              {variacao === 0 ? (
                <p className="ficha-ed__linha-resumo">{E.semVariacao}</p>
              ) : (
                <>
                  <p className="ficha-ed__par">
                    <span>{E.variacao}</span>
                    <strong>{textoDaVariacao(variacao)}</strong>
                  </p>
                  <p className="ficha-ed__linha-resumo">{E.variacaoDe(textoDoCusto(antes!.custoCentavos!), textoDoCusto(depois!.custoCentavos!))}</p>
                </>
              )}
            </div>
          )}
          {etapa === "edicao" && !montagem.ok && <p className="ficha-ed__linha-resumo">{E.contaParada}</p>}
          {erroDaConta && etapa === "edicao" && <p className="ficha-ed__aviso-custo">{erroDaConta}</p>}
        </div>
      )}
      <div className="ficha-ed__bloco-resumo" id={`${base}-parte-resumo`}>
        <AjudaRecolhida>
        {etapa === "edicao" ? (
          ehPreparo ? (
            <div className="ficha-ed__rende">
              <Campo rotulo={T.rendePreparo} explicacao={T.rendePreparoAjuda} exemplo={T.rendePreparoExemplo} value={rascunho.rende} inputMode="decimal" maxLength={16} autoComplete="off" onChange={(e) => mudar({ rende: e.target.value })} />
              {unidadesParaDigitar(r0.unidadeRendimento ?? "un").length > 1 && (
                <Selecao
                  rotulo={T.unidadeDoRende}
                  explicacao={T.unidadeDoRendeAjuda}
                  exemplo={T.unidadeDoRendeExemplo}
                  value={rascunho.rendeEm}
                  onChange={(e) => mudar({ rendeEm: e.target.value as UnidadeDigitada })}
                  opcoes={unidadesParaDigitar(r0.unidadeRendimento ?? "un").map((u) => ({ valor: u, texto: u }))}
                />
              )}
            </div>
          ) : (
            <Campo rotulo={T.rendeProduto} explicacao={T.rendeProdutoAjuda} exemplo={T.rendeProdutoExemplo} value={rascunho.rende} inputMode="decimal" maxLength={16} autoComplete="off" onChange={(e) => mudar({ rende: e.target.value })} />
          )
        ) : (
          <p className="ficha-ed__par">
            <span>{E.rendimento}</span>
            <strong>{rendeTexto()}</strong>
          </p>
        )}
        </AjudaRecolhida>
      </div>
      {!ehPreparo && dados && dados.precoLojaCentavos !== null && (
        <div className="ficha-ed__bloco-resumo" data-testid="preco-de-venda">
          <p className="ficha-ed__rotulo">{E.preco}</p>
          <p className="ficha-ed__par">
            <span>{E.precoLoja}</span>
            <strong>{textoDoCusto(dados.precoLojaCentavos)}</strong>
          </p>
          {dados.precoDeliveryCentavos !== null && dados.precoDeliveryCentavos !== dados.precoLojaCentavos && (
            <p className="ficha-ed__par">
              <span>{E.precoDelivery}</span>
              <strong>{textoDoCusto(dados.precoDeliveryCentavos)}</strong>
            </p>
          )}
          <p className="ficha-ed__linha-resumo">{E.precoNota}</p>
        </div>
      )}
      {podeVerCusto && !ehPreparo && (
        <div className="ficha-ed__bloco-resumo">
          <p className="ficha-ed__par">
            <span className="ficha-ed__rotulo">{E.margem}</span>
            {selo ? (
              <SeloDeSituacao situacao={selo.situacao} data-testid="margem-da-ficha">
                {selo.texto}
              </SeloDeSituacao>
            ) : (
              <span className="fl-sem">—</span>
            )}
          </p>
          <p className="ficha-ed__linha-resumo">{E.margemNota}</p>
          {etapa === "revisao" && antes && antes.custoPbLoja !== null && antes.custoPbLoja !== depois?.custoPbLoja && (
            <p className="ficha-ed__linha-resumo" data-testid="margem-anterior">
              {E.margemAnterior(percentualInteiro(margemPb(antes.custoPbLoja)!))}
            </p>
          )}
        </div>
      )}
    </aside>
  );

  // Faixa do celular: o custo, a margem e o botão (fixa embaixo; no computador o rodapé é a barra de baixo da tela).
  const rodape = (
    <div className="ficha-ed__rodape" data-testid="rodape-da-ficha">
      <p className="ficha-ed__rodape-nome">
        <Icone nome="documento" />
        {E.rodape(r0.nome)}
      </p>
      {podeVerCusto && (
        <p className="ficha-ed__faixa" aria-hidden="true">
          <span>
            {ehPreparo ? E.custoTotalPreparo : E.custoTotal}: <strong>{custoGrande === null || custoGrande === undefined ? "—" : textoDoCusto(custoGrande)}</strong>
          </span>
          {selo && <SeloDeSituacao situacao={selo.situacao}>{selo.texto}</SeloDeSituacao>}
        </p>
      )}
      <div className="ficha-ed__rodape-botoes">
        {etapa === "edicao" ? (
          <>
            <Botao variante="secundario" onClick={() => (sujo ? setSair(true) : aoSair())}>
              {E.cancelar}
            </Botao>
            <Botao onClick={() => void revisar()} disabled={ocupado}>
              <Icone nome="enviar" />
              {E.revisar}
            </Botao>
          </>
        ) : (
          <>
            <Botao variante="secundario" onClick={() => alterar("itens")}>
              {E.voltar}
            </Botao>
            {dados && !dados.diferenca.nadaMudou && (
              <Botao onClick={() => void salvar()} disabled={ocupado}>
                <Icone nome="ok" />
                {ocupado ? E.salvando : E.salvar}
              </Botao>
            )}
          </>
        )}
      </div>
    </div>
  );

  const avisos = (
    <div aria-live="polite" className="ficha-ed__avisos">
      {sair && (
        <Aviso tipo="atencao" data-testid="sair-sem-salvar">
          {E.sairSemSalvar}{" "}
          <span className="ficha-ed__botoes-aviso">
            <Botao variante="secundario" onClick={aoSair}>
              {E.sairMesmo}
            </Botao>
            <Botao variante="secundario" onClick={() => setSair(false)}>
              {E.continuar}
            </Botao>
          </span>
        </Aviso>
      )}
      {erro && (
        <Aviso tipo="perigo">
          {erro}
          {conflito && (
            <>
              {" "}
              <Botao variante="secundario" onClick={aoRecarregar}>
                {T.recarregar}
              </Botao>
            </>
          )}
        </Aviso>
      )}
    </div>
  );

  return (
    <div className="hor-tela fichas ficha-ed" data-testid="edicao-da-ficha" data-etapa={etapa} role="region" aria-label={E.regiao(r0.nome)}>
      <header className="ficha-ed__topo">
        <div className="ficha-ed__titulos">
          <h1 id={`${base}-titulo`} tabIndex={-1}>
            {titulo}
          </h1>
          <p className="ficha-ed__nome">
            <strong>{r0.nome}</strong>
            <span>
              {NOME_DO_TIPO_DE_FICHA[r0.tipo]}, {E.versaoAtual(v?.numero ?? null)}
            </span>
          </p>
        </div>
        <ol className="ficha-ed__passos" aria-label={E.passos}>
          {passo(1, E.passoEdicao, etapa === "edicao")}
          {passo(2, E.passoRevisao, etapa === "revisao")}
        </ol>
      </header>
      {avisos}
      <div className="ficha-ed__grade">
        <div className="ficha-ed__principal">
          {etapa === "edicao" ? (
            <AjudaRecolhida>
              {/* ---------------- ingredientes */}
              <section className="ficha-ed__bloco" id={`${base}-parte-itens`}>
                <Grupo legenda={E.ingredientes} explicacao={E.ingredientesAjuda} exemplo={E.ingredientesExemplo} className="ficha-ed__grupo ficha-ed__grupo--itens">
                  <span className="ficha-ed__contagem" aria-label={`${rascunho.itens.length} itens`}>
                    {rascunho.itens.length}
                  </span>
                  {rascunho.itens.length < ITENS_POR_FICHA ? (
                    <Botao variante="secundario" className="ficha-ed__adicionar" aria-expanded={buscando} onClick={() => setBuscando(!buscando)}>
                      <Icone nome={buscando ? "fechar" : "mais"} />
                      {buscando ? E.fecharBusca : E.adicionarIngrediente}
                    </Botao>
                  ) : (
                    <p className="ficha-ed__nota ficha-ed__limite">{T.limiteItens(ITENS_POR_FICHA)}</p>
                  )}
                  {buscando && (
                    <div className="ficha-ed__busca">
                      <CampoDoGrupo rotulo={T.procurar} value={busca} maxLength={60} autoComplete="off" autoFocus placeholder={T.procurarExemplo} onChange={(e) => setBusca(e.target.value)} />
                      {termo && (
                        <ul className="fichas-editor__achados" aria-label={T.achados} data-testid="achados">
                          {achados.length === 0 ? (
                            <li className="hor-vazio">{T.nadaAchado}</li>
                          ) : (
                            achados.map((o) => (
                              <li key={o.chave}>
                                <Botao variante="secundario" onClick={() => porItem(o)}>
                                  <Icone nome="mais" />
                                  {T.adicionarItem(o.nome, o.unidade)}
                                  {o.preparo && <span className="fichas-editor__tipo"> ({TF.ficha.preparo})</span>}
                                </Botao>
                              </li>
                            ))
                          )}
                        </ul>
                      )}
                    </div>
                  )}
                  {rascunho.itens.length === 0 ? (
                    <p className="hor-vazio">{E.ingredientes}: {T.nenhumItem}</p>
                  ) : (
                    <>
                      <div className="ficha-ed__cabecalho" aria-hidden="true">
                        <span>{E.colItem}</span>
                        <span>{E.colQuantidade}</span>
                        <span>{E.colUnidade}</span>
                        {podeVerCusto && <span className="ficha-ed__a-direita">{E.colCusto}</span>}
                      </div>
                      <ol className="ficha-ed__linhas" data-testid="itens-da-ficha" data-com-custo={podeVerCusto || undefined}>
                        {rascunho.itens.map((i, k) => {
                          const unidades = unidadesParaDigitar(i.unidade);
                          const aberto = abertos.has(i.chave);
                          const disponiveis = opcoes.filter((o) => o.chave === chaveDoItem(i) || !naReceita.has(o.chave));
                          const atual = disponiveis.some((o) => o.chave === chaveDoItem(i)) ? [] : [{ valor: chaveDoItem(i), texto: i.nome }];
                          const c = custoDaLinha.get(i.chave);
                          const notas = [i.preparoId && TF.ficha.preparo, i.opcional && TF.ficha.opcional, i.medida.trim() && `${T.medida}: ${i.medida.trim()}`].filter(Boolean).join(". ");
                          return (
                            <li key={i.chave} className="ficha-ed__linha" data-chave={i.chave} role="group" aria-label={i.nome} data-testid={`linha-${i.nome}`}>
                              <SelecaoDoGrupo
                                rotulo={E.item}
                                complemento={E.itemDaLinha(k + 1)}
                                className="ficha-ed__item"
                                value={chaveDoItem(i)}
                                onChange={(e) => trocarItem(i, e.target.value)}
                                opcoes={[
                                  ...atual,
                                  { grupo: E.ingredientesGrupo, opcoes: disponiveis.filter((o) => !o.preparo).map((o) => ({ valor: o.chave, texto: o.nome })) },
                                  ...(disponiveis.some((o) => o.preparo) ? [{ grupo: E.preparosGrupo, opcoes: disponiveis.filter((o) => o.preparo).map((o) => ({ valor: o.chave, texto: o.nome })) }] : []),
                                ]}
                              />
                              <CampoDoGrupo rotulo={T.quantidade} complemento={T.complemento(i.nome)} className="ficha-ed__numero" value={i.quantidade} inputMode="decimal" maxLength={16} autoComplete="off" onChange={(e) => mudarItem(i.chave, { quantidade: e.target.value })} />
                              {unidades.length > 1 ? (
                                <SelecaoDoGrupo
                                  rotulo={T.unidadeDigitada}
                                  complemento={T.complemento(i.nome)}
                                  className="ficha-ed__numero"
                                  value={i.digitada}
                                  onChange={(e) => mudarItem(i.chave, { digitada: e.target.value as UnidadeDigitada })}
                                  opcoes={unidades.map((u) => ({ valor: u, texto: u }))}
                                />
                              ) : (
                                <p className="ficha-ed__unidade">
                                  <span className="ficha-ed__rotulo-celular">{T.unidadeDigitada}</span> {i.unidade}
                                </p>
                              )}
                              {podeVerCusto && (
                                <p className="ficha-ed__custo-linha" data-testid="custo-da-linha">
                                  <span className="ficha-ed__rotulo-celular">{E.colCusto}</span>{" "}
                                  {c === undefined ? <span className="fl-sem">{E.custoCalculando}</span> : c === null ? <span className="fl-sem">{E.semPreco}</span> : textoDoCusto(c)}
                                </p>
                              )}
                              <div className="ficha-ed__acoes">
                                <Botao
                                  variante="secundario"
                                  className="ficha-ed__mais-linha"
                                  aria-label={E.detalhes(i.nome)}
                                  aria-expanded={aberto}
                                  aria-controls={`${base}-det-${i.chave}`}
                                  onClick={() => setAbertos((s) => (s.has(i.chave) ? new Set([...s].filter((x) => x !== i.chave)) : new Set([...s, i.chave])))}
                                >
                                  {aberto ? E.menosCurto : E.detalhesCurto}
                                </Botao>
                                <Botao
                                  variante="secundario"
                                  className="ficha-ed__icone"
                                  aria-label={E.tirar(i.nome)}
                                  title={T.remover}
                                  onClick={() => {
                                    setRascunho((x) => ({ ...x, itens: x.itens.filter((y) => y.chave !== i.chave) }));
                                    setSujo(true);
                                  }}
                                >
                                  <Icone nome="fechar" />
                                </Botao>
                              </div>
                              {notas && !aberto && <p className="ficha-ed__nota ficha-ed__nota--linha">{notas}</p>}
                              {aberto && (
                                <div className="ficha-ed__detalhes" id={`${base}-det-${i.chave}`}>
                                  <CampoDoGrupo rotulo={T.medida} complemento={T.complemento(i.nome)} value={i.medida} placeholder={T.medidaPlaceholder} maxLength={60} autoComplete="off" onChange={(e) => mudarItem(i.chave, { medida: e.target.value })} />
                                  <OpcaoDoGrupo rotulo={`${T.opcional} ${T.complemento(i.nome)}`} conteudo={T.opcional} className="cadastros__opcao" checked={i.opcional} onChange={(e) => mudarItem(i.chave, { opcional: e.target.checked })} />
                                  <span className="ficha-ed__mover">
                                    <Botao variante="secundario" aria-label={`Subir ${i.nome}`} disabled={k === 0} onClick={() => { setRascunho((x) => ({ ...x, itens: mover(x.itens, k, -1) })); setSujo(true); }}>
                                      <Icone nome="subir" />
                                    </Botao>
                                    <Botao variante="secundario" aria-label={`Descer ${i.nome}`} disabled={k === rascunho.itens.length - 1} onClick={() => { setRascunho((x) => ({ ...x, itens: mover(x.itens, k, 1) })); setSujo(true); }}>
                                      <Icone nome="descer" />
                                    </Botao>
                                  </span>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </>
                  )}
                  {podeVerCusto && custo && custo.semCusto.length > 0 && (
                    <p className="ficha-ed__nota" data-testid="sem-custo">
                      {TF.ficha.semCusto}: {custo.semCusto.map((s) => s.nome).join(", ")}. <a href="/cadastros/fichas?aba=custos">{E.irParaCustos}</a>
                    </p>
                  )}
                </Grupo>
              </section>

              {/* ---------------- nome, porção, tempo e validade */}
              <section className="ficha-ed__bloco" id={`${base}-parte-rendimento`} aria-labelledby={`${base}-t-rendimento`}>
                <h2 id={`${base}-t-rendimento`} className="ficha-ed__titulo">
                  {E.porcaoTempo}
                </h2>
                {ehPreparo && <Campo rotulo={T.nomePreparo} explicacao={T.nomePreparoAjuda} exemplo={T.nomePreparoExemplo} value={rascunho.nome} maxLength={80} autoComplete="off" onChange={(e) => mudar({ nome: e.target.value })} />}
                <div className="ficha-ed__campos">
                  <Campo rotulo={T.porcao} explicacao={T.porcaoAjuda} exemplo={T.porcaoExemplo} value={rascunho.porcao} inputMode="decimal" maxLength={16} autoComplete="off" onChange={(e) => mudar({ porcao: e.target.value })} />
                  <Selecao
                    rotulo={T.porcaoUnidade}
                    explicacao={T.porcaoUnidadeAjuda}
                    exemplo={T.porcaoUnidadeExemplo}
                    value={rascunho.porcaoUnidade}
                    onChange={(e) => mudar({ porcaoUnidade: e.target.value as UnidadeDaFicha })}
                    opcoes={UNIDADES_DA_FICHA.map((u) => ({ valor: u, texto: T.unidades[u]! }))}
                  />
                  <Campo rotulo={T.tempo} explicacao={T.tempoAjuda} exemplo={T.tempoExemplo} value={rascunho.tempo} inputMode="numeric" maxLength={4} autoComplete="off" onChange={(e) => mudar({ tempo: e.target.value })} />
                  <Campo rotulo={T.validade} explicacao={T.validadeAjuda} exemplo={T.validadeExemplo} value={rascunho.validade} inputMode="numeric" maxLength={3} autoComplete="off" onChange={(e) => mudar({ validade: e.target.value })} />
                </div>
              </section>

              {/* ---------------- modo de preparo e equipamentos */}
              <section className="ficha-ed__bloco" id={`${base}-parte-preparo`}>
                <Grupo legenda={T.etapas} explicacao={T.etapasAjuda} exemplo={T.etapasExemplo} className="ficha-ed__grupo">
                  {rascunho.etapas.length === 0 ? (
                    <p className="hor-vazio">{T.semEtapas}</p>
                  ) : (
                    <ol className="ficha-ed__textos" data-testid="etapas-da-ficha">
                      {rascunho.etapas.map((et, k) => (
                        <li key={et.chave} className="ficha-ed__texto" data-chave={et.chave} role="group" aria-label={`${T.etapa} ${k + 1}`}>
                          <CampoDoGrupo rotulo={`${T.etapa} ${k + 1}`} value={et.texto} maxLength={500} autoComplete="off" onChange={(e) => mudar({ etapas: rascunho.etapas.map((x) => (x.chave === et.chave ? { ...x, texto: e.target.value } : x)) })} />
                          <CampoDoGrupo rotulo={T.minutos} complemento={`da etapa ${k + 1}`} className="ficha-ed__numero" value={et.minutos} inputMode="numeric" maxLength={4} autoComplete="off" onChange={(e) => mudar({ etapas: rascunho.etapas.map((x) => (x.chave === et.chave ? { ...x, minutos: e.target.value } : x)) })} />
                          <span className="ficha-ed__mover">
                            <Botao variante="secundario" aria-label={`Subir ${T.etapa} ${k + 1}`} disabled={k === 0} onClick={() => mudar({ etapas: mover(rascunho.etapas, k, -1) })}>
                              <Icone nome="subir" />
                            </Botao>
                            <Botao variante="secundario" aria-label={`Descer ${T.etapa} ${k + 1}`} disabled={k === rascunho.etapas.length - 1} onClick={() => mudar({ etapas: mover(rascunho.etapas, k, 1) })}>
                              <Icone nome="descer" />
                            </Botao>
                            <Botao variante="secundario" aria-label={`Remover ${T.etapa} ${k + 1}`} onClick={() => mudar({ etapas: rascunho.etapas.filter((x) => x.chave !== et.chave) })}>
                              <Icone nome="fechar" />
                            </Botao>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                  {rascunho.etapas.length < ETAPAS_POR_FICHA && (
                    <Botao variante="secundario" className="ficha-ed__mais" onClick={() => mudar({ etapas: [...rascunho.etapas, { chave: novaChave(), texto: "", minutos: "" }] })}>
                      <Icone nome="mais" />
                      {T.adicionarEtapa}
                    </Botao>
                  )}
                </Grupo>
                <Grupo legenda={T.equipamentos} explicacao={T.equipamentosAjuda} exemplo={T.equipamentosExemplo} className="ficha-ed__grupo">
                  {rascunho.equipamentos.length === 0 ? (
                    <p className="hor-vazio">{T.semEquipamentos}</p>
                  ) : (
                    <ol className="ficha-ed__textos">
                      {rascunho.equipamentos.map((eq, k) => (
                        <li key={eq.chave} className="ficha-ed__texto" data-chave={eq.chave}>
                          <CampoDoGrupo rotulo={`${T.equipamento} ${k + 1}`} value={eq.texto} maxLength={60} autoComplete="off" onChange={(e) => mudar({ equipamentos: rascunho.equipamentos.map((x) => (x.chave === eq.chave ? { ...x, texto: e.target.value } : x)) })} />
                          <Botao variante="secundario" aria-label={T.removerEquipamento(k + 1)} onClick={() => mudar({ equipamentos: rascunho.equipamentos.filter((x) => x.chave !== eq.chave) })}>
                            {T.remover}
                          </Botao>
                        </li>
                      ))}
                    </ol>
                  )}
                  {rascunho.equipamentos.length < EQUIPAMENTOS_POR_FICHA && (
                    <Botao variante="secundario" className="ficha-ed__mais" onClick={() => mudar({ equipamentos: [...rascunho.equipamentos, { chave: novaChave(), texto: "" }] })}>
                      <Icone nome="mais" />
                      {T.adicionarEquipamento}
                    </Botao>
                  )}
                </Grupo>
              </section>

              {/* ---------------- pendências anotadas */}
              <section className="ficha-ed__bloco" id={`${base}-parte-pendencias`}>
                <Grupo legenda={T.pendencias} explicacao={T.pendenciasAjuda} exemplo={T.pendenciasExemplo} className="ficha-ed__grupo">
                  {rascunho.pendencias.length === 0 ? (
                    <p className="hor-vazio">{T.semPendencias}</p>
                  ) : (
                    <ol className="ficha-ed__textos" data-testid="pendencias-anotadas">
                      {rascunho.pendencias.map((p, k) => (
                        <li key={p.chave} className="ficha-ed__texto" data-chave={p.chave}>
                          <CampoDoGrupo rotulo={`${T.pendencia} ${k + 1}`} value={p.texto} maxLength={200} autoComplete="off" onChange={(e) => mudar({ pendencias: rascunho.pendencias.map((x) => (x.chave === p.chave ? { ...x, texto: e.target.value } : x)) })} />
                          <Botao variante="secundario" aria-label={T.removerPendencia(k + 1)} onClick={() => mudar({ pendencias: rascunho.pendencias.filter((x) => x.chave !== p.chave) })}>
                            {T.remover}
                          </Botao>
                        </li>
                      ))}
                    </ol>
                  )}
                  {rascunho.pendencias.length < PENDENCIAS_POR_FICHA && (
                    <Botao variante="secundario" className="ficha-ed__mais" onClick={() => mudar({ pendencias: [...rascunho.pendencias, { chave: novaChave(), texto: "" }] })}>
                      <Icone nome="mais" />
                      {T.anotarPendencia}
                    </Botao>
                  )}
                </Grupo>
              </section>

              {/* ---------------- observações */}
              <section className="ficha-ed__bloco" id={`${base}-parte-observacoes`}>
                <AreaDeTexto rotulo={T.observacoes} explicacao={T.observacoesAjuda} exemplo={T.observacoesExemplo} value={rascunho.observacoes} maxLength={2000} rows={3} onChange={(e) => mudar({ observacoes: e.target.value })} />
              </section>
            </AjudaRecolhida>
          ) : (
            <Revisao previa={dados} motivo={motivo} aoMudarMotivo={setMotivo} aoAlterar={alterar} base={base} />
          )}
        </div>
        {resumo}
      </div>
      {rodape}
    </div>
  );
}

/** A revisão: só o que mudou, com "Alterar" em cada parte, a frase do versionamento e o "O que mudou" do histórico. */
function Revisao({
  previa,
  motivo,
  aoMudarMotivo,
  aoAlterar,
  base,
}: {
  previa: PreviaDaFicha | null;
  motivo: string;
  aoMudarMotivo: (t: string) => void;
  aoAlterar: (p: ParteDaFicha) => void;
  base: string;
}) {
  if (!previa) return null;
  const d = previa.diferenca;
  if (d.nadaMudou)
    return (
      <section className="ficha-ed__bloco" data-testid="nada-mudou">
        <Aviso tipo="info">{E.nadaMudou}</Aviso>
      </section>
    );
  const situacao = { entrou: "ok", saiu: "inativo", mudou: "info" } as const;
  return (
    <>
      <Aviso tipo="info" data-testid="versionamento">
        {E.versionamento((previa.versaoAtual ?? 0) + 1)}
      </Aviso>
      {!previa.completa && (
        <Aviso tipo="atencao" data-testid="fica-incompleta">
          {E.incompleta} {previa.pendencias.map((p) => p.texto).join(" ")}
        </Aviso>
      )}
      {d.partes.map(({ parte, linhas }) => (
        <section key={parte} className="ficha-ed__bloco ficha-ed__revisao" aria-labelledby={`${base}-rev-${parte}`} data-testid={`mudou-${parte}`}>
          <div className="ficha-ed__cabeca">
            <h2 id={`${base}-rev-${parte}`} className="ficha-ed__titulo">
              {E.partes[parte]}
            </h2>
            <Botao variante="secundario" aria-label={E.alterarParte(E.partes[parte]!)} onClick={() => aoAlterar(parte)}>
              {E.alterar}
            </Botao>
          </div>
          <ul className="ficha-ed__mudancas">
            {linhas.map((l, k) => (
              <li key={k} className="ficha-ed__mudanca" data-tipo={l.tipo}>
                <span className="ficha-ed__mudanca-texto">{l.texto}</span>
                <SeloDeSituacao situacao={situacao[l.tipo]}>{E.selo[l.tipo]}</SeloDeSituacao>
              </li>
            ))}
          </ul>
          {parte === "itens" && d.itensSemMudanca.length > 0 && (
            <details className="ficha-ed__iguais" data-testid="itens-sem-mudanca">
              <summary>{E.semMudanca(d.itensSemMudanca.length)}</summary>
              <ul>
                {d.itensSemMudanca.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      ))}
      <section className="ficha-ed__bloco">
        <AjudaRecolhida>
          <Campo rotulo={T.motivo} explicacao={T.motivoAjuda} exemplo={T.motivoExemplo} value={motivo} maxLength={200} autoComplete="off" onChange={(e) => aoMudarMotivo(e.target.value)} />
        </AjudaRecolhida>
      </section>
    </>
  );
}
