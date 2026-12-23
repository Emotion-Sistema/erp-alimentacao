"use client";

/**
 * Aba "Pontos e prêmios": pontos por real pago (0 a 100, com a frase "R$ 25,90 pago = 25 pontos" calculada pela regra do
 * servidor, `pontosDoPagamento`), a validade dos pontos em meses (decisão 0072, parte 3: sem ela, os pontos ficam
 * desligados) e o catálogo de prêmios na LISTA PADRÃO (decisão 0042, parte 11b): visões Todos, Ativos e
 * Desativados com a contagem, busca sem acento, Colunas guardadas neste aparelho, a linha abre a gaveta do prêmio
 * (`JanelaDoPremio`) e o interruptor "Ativo" é o Desativar/Reativar de antes (`POST /api/clube/premios { id, ativo }`),
 * com "Desfazer". Nada se apaga: inativos ficam esmaecidos no fim. No celular, cartões.
 */
import { useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { PONTOS_POR_REAL_MAXIMO, pontosDoPagamento, type Premio } from "@erp/dominio/clube";
import { PONTOS_VALIDADE_MAXIMA_MESES, PONTOS_VALIDADE_MINIMA_MESES } from "@erp/dominio/clube-pontos";
import { centesimosDeCentavoDoTexto, textoDaReferencia } from "@erp/dominio/clube-premios";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  Interruptor,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { inteiroDoTexto } from "./contas";
import { JanelaDoPremio } from "./JanelaDoPremio";
import type { PropsDaAba } from "./TelaDoClube";
import { TC } from "./textos";

const EXEMPLO_PAGO = 2590;
const ID_DA_LISTA = "lista-de-premios";
const VISOES = ["todos", "ativos", "desativados"] as const;
type VisaoDePremios = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDePremios, string> = { todos: "Todos", ativos: "Ativos", desativados: "Desativados" };
const PADRAO: PreferenciasDaLista<VisaoDePremios> = { visao: "todos", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (p: Premio, v: VisaoDePremios) => v === "todos" || (v === "ativos" ? p.ativo : !p.ativo);

export function AbaPontos({ painel, podeGerenciar, avisar, recarregar, usuarioId }: PropsDaAba) {
  const [porReal, setPorReal] = useState(String(painel.regras.pontosPorReal));
  const [validade, setValidade] = useState(painel.regras.pontosValidadeMeses === null ? "" : String(painel.regras.pontosValidadeMeses));
  const [erro, setErro] = useState("");
  const [erroPremio, setErroPremio] = useState("");
  const ref0 = painel.pontos?.referencia ?? null;
  const [referencia, setReferencia] = useState(ref0 === null ? "" : textoDaReferencia(ref0).replace("R$ ", ""));
  const [erroReferencia, setErroReferencia] = useState("");
  const [gravando, setGravando] = useState(false);
  const [janela, setJanela] = useState<{ premio?: Premio } | null>(null);
  const [mudando, setMudando] = useState<number | null>(null);
  const [busca, setBusca] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista(`clube-premios.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const n = inteiroDoTexto(porReal, 0, PONTOS_POR_REAL_MAXIMO);
  // Vazio: sem validade (os pontos ficam desligados). Indefinido: escrito errado.
  const meses = validade.trim() === "" ? null : (inteiroDoTexto(validade, PONTOS_VALIDADE_MINIMA_MESES, PONTOS_VALIDADE_MAXIMA_MESES) ?? undefined);
  const mudou = n !== painel.regras.pontosPorReal || meses !== painel.regras.pontosValidadeMeses;
  const r = painel.regras;
  const situacaoDosPontos = !r.ligado
    ? TC.pontos.clubeDesligado
    : r.pontosPorReal > 0 && r.pontosValidadeMeses !== null
      ? TC.pontos.ligados(r.pontosPorReal, r.pontosValidadeMeses)
      : TC.pontos.desligados;
  const premios = [...painel.premios.filter((p) => p.ativo), ...painel.premios.filter((p) => !p.ativo)];
  const nomeDoProduto = (id: number | null) => (id === null ? null : (painel.produtos.find((p) => p.id === id)?.nome ?? null));

  async function salvarPontos() {
    setErro("");
    if (n === null) return setErro(TC.pontos.erro);
    if (meses === undefined) return setErro(TC.pontos.erroValidade);
    if (n > 0 && meses === null) return setErro(TC.pontos.semValidade);
    setGravando(true);
    const r = await chamar("/api/clube/regras", "POST", { pontosPorReal: n, pontosValidadeMeses: meses });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    avisar(TC.pontos.salvo);
    await recarregar();
  }

  // O valor de referência do ponto (parte 4 da 0072, H14): só para a gestão.
  const refDigitada = referencia.trim() === "" ? null : (centesimosDeCentavoDoTexto(referencia) ?? undefined);
  async function salvarReferencia() {
    setErroReferencia("");
    if (refDigitada === undefined) return setErroReferencia(TC.pontos.erroReferencia);
    setGravando(true);
    const r = await chamar("/api/clube/referencia", "POST", { referencia: refDigitada });
    setGravando(false);
    if (!r.ok) return setErroReferencia(r.mensagem);
    avisar(TC.pontos.referenciaSalva);
    await recarregar();
  }

  async function mudarAtivo(p: Premio, ativo: boolean, desfazendo = false) {
    setErroPremio("");
    setMudando(p.id);
    const r = await chamar<Premio>("/api/clube/premios", "POST", { id: p.id, ativo });
    setMudando(null);
    if (!r.ok) return setErroPremio(r.mensagem);
    await recarregar();
    if (desfazendo) return avisar(`Pronto: ${p.nome} voltou.`);
    if (ativo) return avisar(`Prêmio ${p.nome} reativado.`);
    avisar(`Prêmio ${p.nome} desativado.`, { desfazer: () => void mudarAtivo(p, true, true), focar: true });
  }

  const filtrados = premios.filter((p) => achaNaBusca(busca, p.nome, p.descricao, nomeDoProduto(p.produtoId)));
  const visao = prefs.visao;
  const naAba = filtrados.filter((p) => naVisao(p, visao));
  const abrir = podeGerenciar ? (p: Premio) => setJanela({ premio: p }) : undefined;

  const pontos = (p: Premio) => (
    <span className="lp-numero" data-testid="pontos-do-premio">
      {TC.pontos.pontosDoPremio(p.pontos)}
    </span>
  );
  const situacao = (p: Premio) => <SeloDeSituacao situacao={p.ativo ? "ok" : "inativo"}>{p.ativo ? "Ativo" : TC.pontos.desativado}</SeloDeSituacao>;
  const interruptor = (p: Premio) => (
    <Interruptor ligado={p.ativo} rotulo={`Ativo: ${p.nome}`} ocupado={mudando === p.id} aoMudar={(v) => void mudarAtivo(p, v)} testid="ativo-do-premio" />
  );

  const todasAsColunas: ColunaDaLista<Premio>[] = [
    {
      id: "premio",
      titulo: "Prêmio",
      fixa: true,
      celula: (p) => <NomeQueAbre nome={p.nome} rotulo={TC.pontos.editar(p.nome)} aoAbrir={abrir && (() => abrir(p))} detalhe={p.descricao || undefined} />,
      ordenar: (p) => p.nome,
    },
    { id: "pontos", titulo: "Pontos para trocar", alinhar: "fim", celula: pontos, ordenar: (p) => p.pontos },
    { id: "produto", titulo: "Produto", celula: (p) => nomeDoProduto(p.produtoId) ?? <span className="lp-suave">{TC.pontos.semProdutoNaLoja}</span>, ordenar: (p) => nomeDoProduto(p.produtoId) },
    { id: "versao", titulo: "Versão", alinhar: "fim", celula: (p) => <span className="lp-numero">{TC.pontos.versao(p.versao)}</span>, ordenar: (p) => p.versao },
    { id: "situacao", titulo: "Situação", celula: situacao, ordenar: (p) => (p.ativo ? 0 : 1) },
    ...(podeGerenciar ? [{ id: "ativo", titulo: "Ativo", fixa: true, alinhar: "centro", largura: "5.5rem", celula: interruptor } satisfies ColunaDaLista<Premio>] : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (p: Premio) => ({ "data-testid": `premio-${p.nome}`, className: p.ativo ? undefined : "lp-linha--desligada" });
  const vazio =
    premios.length === 0 ? TC.pontos.nenhum : linhas.length === 0 ? (busca.trim() ? `Nada encontrado para "${busca.trim()}".` : "Nenhum prêmio nesta visão.") : null;

  return (
    <>
      <section className="hor-secao" aria-labelledby="clube-pontos-titulo" data-testid="aba-pontos">
        <h2 id="clube-pontos-titulo">{TC.pontos.titulo}</h2>
        <p className="hor-secao__intro">{TC.pontos.intro}</p>
        <Aviso tipo={r.ligado && r.pontosPorReal > 0 && r.pontosValidadeMeses !== null ? "sucesso" : "info"}>
          <span data-testid="situacao-dos-pontos">{situacaoDosPontos}</span>
        </Aviso>
        <div className="hor-form">
          <Campo
            rotulo={TC.pontos.porReal}
            explicacao={TC.pontos.porRealAjuda}
            exemplo={TC.pontos.porRealExemplo}
            value={porReal}
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            className="linha-editavel__numero"
            disabled={!podeGerenciar}
            onChange={(e) => setPorReal(e.target.value)}
          />
          <p className="clube__previa-frase" aria-live="polite" data-testid="frase-dos-pontos">
            {n === null ? TC.pontos.erro : TC.pontos.frase(textoDosCentavos(EXEMPLO_PAGO), pontosDoPagamento({ ligado: true, pontosPorReal: n }, EXEMPLO_PAGO))}
          </p>
          <Campo
            rotulo={TC.pontos.validade}
            explicacao={TC.pontos.validadeAjuda}
            exemplo={TC.pontos.validadeExemplo}
            value={validade}
            inputMode="numeric"
            maxLength={2}
            autoComplete="off"
            className="linha-editavel__numero"
            disabled={!podeGerenciar}
            onChange={(e) => setValidade(e.target.value)}
          />
          <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
          {podeGerenciar && (
            <div className="hor-secao__botoes">
              {/* Secundário: o botão forte da aba é o "Adicionar prêmio" (um laranja só). */}
              <Botao variante="secundario" onClick={() => void salvarPontos()} disabled={!mudou || gravando}>
                {TC.pontos.salvar}
              </Botao>
            </div>
          )}
          {painel.pontos?.financeiro && (
          <Campo
            rotulo={TC.pontos.referencia}
            explicacao={TC.pontos.referenciaAjuda}
            exemplo={TC.pontos.referenciaExemplo}
            value={referencia}
            inputMode="decimal"
            maxLength={12}
            autoComplete="off"
            className="linha-editavel__dinheiro"
            disabled={!podeGerenciar}
            onChange={(e) => setReferencia(e.target.value)}
          />
          )}
          {painel.pontos && (
            <p className="clube__previa-frase" data-testid="pontos-em-aberto">
              {TC.pontos.emAberto(
                painel.pontos.pontosEmAberto.toLocaleString("pt-BR"),
                painel.pontos.valorEmAbertoCentavos === null ? null : textoDosCentavos(painel.pontos.valorEmAbertoCentavos),
              )}
            </p>
          )}
          <div aria-live="polite">{erroReferencia && <Aviso tipo="perigo">{erroReferencia}</Aviso>}</div>
          {podeGerenciar && painel.pontos?.financeiro && (
            <div className="hor-secao__botoes">
              <Botao variante="secundario" onClick={() => void salvarReferencia()} disabled={refDigitada === ref0 || gravando}>
                {TC.pontos.salvarReferencia}
              </Botao>
            </div>
          )}
        </div>
      </section>
      <section className="hor-secao clube__lista-padrao" aria-labelledby="clube-premios-titulo" data-testid="premios">
        <div className="hor-secao__cabeca">
          <h2 id="clube-premios-titulo">{TC.pontos.premios}</h2>
          {podeGerenciar && (
            <Botao variante={janela ? "secundario" : "primario"} onClick={() => setJanela({})} className="hor-secao__acao">
              <Icone nome="mais" />
              {TC.pontos.novo}
            </Botao>
          )}
        </div>
        <p className="hor-secao__intro">{TC.pontos.premiosIntro}</p>
        {premios.length > 0 && (
          <>
            <BarraDaLista
              direita={
                !celular && (
                  <BotaoColunas
                    colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
                    aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
                  />
                )
              }
            >
              <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar prêmio" exemplo="Buscar, ex.: café" />
            </BarraDaLista>
            <AbasDeVisoes
              rotulo="Visões dos prêmios"
              controla={ID_DA_LISTA}
              atual={visao}
              aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDePremios })}
              visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((p) => naVisao(p, v)).length }))}
            />
          </>
        )}
        <div aria-live="polite">{erroPremio && <Aviso tipo="perigo">{erroPremio}</Aviso>}</div>
        <EstadoDaLista
          id={ID_DA_LISTA}
          carregando={false}
          erro=""
          textoCarregando=""
          vazio={vazio}
          acao={
            busca.trim() && (
              <Botao variante="secundario" onClick={() => setBusca("")}>
                Limpar a busca
              </Botao>
            )
          }
        >
          {celular ? (
            <CartoesDaLista
              rotulo={TC.pontos.premios}
              id={ID_DA_LISTA}
              linhas={linhas}
              chave={(p) => p.id}
              propsDaLinha={propsDaLinha}
              cartao={(p) => (
                <CartaoQueAbre titulo={p.nome} rotulo={TC.pontos.editar(p.nome)} aoAbrir={abrir && (() => abrir(p))} lado={podeGerenciar ? interruptor(p) : situacao(p)}>
                  {pontos(p)}
                  {nomeDoProduto(p.produtoId) && <span className="lp-suave">{TC.pontos.produto(nomeDoProduto(p.produtoId)!)}</span>}
                  {p.descricao && <span className="lp-suave">{p.descricao}</span>}
                </CartaoQueAbre>
              )}
            />
          ) : (
            <div className="lp-lista">
              <TabelaPadrao
                rotulo={TC.pontos.premios}
                id={ID_DA_LISTA}
                colunas={colunas}
                linhas={linhas}
                chave={(p) => p.id}
                ordem={prefs.ordem}
                aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                aoAbrir={abrir}
                linhaAberta={janela?.premio?.id ?? null}
                propsDaLinha={propsDaLinha}
              />
            </div>
          )}
        </EstadoDaLista>
      </section>
      {janela && (
        <JanelaDoPremio
          premio={janela.premio}
          produtos={painel.produtos}
          pontos={painel.pontos}
          aoFechar={() => setJanela(null)}
          aoSalvo={(p, criado) => {
            setJanela(null);
            void recarregar();
            avisar(criado ? `Prêmio ${p.nome} criado.` : `Prêmio ${p.nome} salvo.`);
          }}
        />
      )}
    </>
  );
}
