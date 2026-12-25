"use client";

/**
 * Aba "Campanhas": limite por semana (gravado nas regras), o aviso fixo de como as campanhas saem e a lista das campanhas na
 * LISTA PADRÃO (decisão 0042, parte 11b): visões Todas, Agendadas, Enviadas e Canceladas com a contagem, chip Para quem,
 * busca sem acento, Colunas guardadas neste aparelho; no celular, cartões. Ordem padrão: agendadas primeiro (a próxima no
 * alto), depois enviadas e canceladas (a mais nova no alto).
 * A linha abre a gaveta: a agendada (para quem gerencia) abre para editar, com "Cancelar esta campanha" (com motivo; nada se
 * apaga); as outras abrem só para ler. "Agendar campanha" (o botão forte) abre a gaveta vazia. Quem confere dia, hora, casa
 * aberta e limite da semana é o servidor; a mensagem dele aparece na gaveta.
 */
import { useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { NOME_DO_PUBLICO, PUBLICOS, type Campanha } from "@erp/dominio/clube";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { inteiroDoTexto, ordenarCampanhas } from "./contas";
import type { DisparoDaCampanha } from "@erp/dominio/clube-campanhas";
import { formatarDataHora } from "../formatar";
import { ChavesDasCampanhas } from "./ChavesDasCampanhas";
import { TEN } from "./EnvioDaCampanha";
import { JanelaDaCampanha } from "./JanelaDaCampanha";
import type { PropsDaAba } from "./TelaDoClube";
import { TC, textoDoEnvio } from "./textos";

const SITUACAO = { agendada: "info", enviada: "ok", cancelada: "inativo" } as const;
const ID_DA_LISTA = "lista-de-campanhas";
const VISOES = ["todas", "agendada", "enviada", "cancelada"] as const;
type VisaoDeCampanhas = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDeCampanhas, string> = { todas: "Todas", agendada: "Agendadas", enviada: "Enviadas", cancelada: "Canceladas" };
const PADRAO: PreferenciasDaLista<VisaoDeCampanhas> = { visao: "todas", escondidas: ["criada"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (c: Campanha, v: VisaoDeCampanhas) => v === "todas" || c.situacao === v;

function Situacao({ c }: { c: Campanha }) {
  return (
    <SeloDeSituacao situacao={SITUACAO[c.situacao]} data-testid="situacao-da-campanha">
      {TC.campanhas.situacao[c.situacao]}
    </SeloDeSituacao>
  );
}

/** O que aconteceu com a campanha: para quantos saiu ou o motivo do cancelamento. */
function Desfecho({ c, disparo }: { c: Campanha; disparo?: DisparoDaCampanha }) {
  if (c.motivoCancelamento)
    return (
      <span className="cad-texto-curto lp-suave" data-testid="motivo-do-cancelamento">
        {TC.campanhas.motivo(c.motivoCancelamento)}
      </span>
    );
  if (c.destinatarios !== null)
    return (
      <span className="lp-suave" data-testid="envio-da-campanha">
        {TC.campanhas.enviadaPara(c.destinatarios)}
        {disparo ? ` por ${disparo.por} em ${formatarDataHora(disparo.em)}; ${disparo.entregues} entregues${disparo.pendentes ? `, ${disparo.pendentes} saindo` : ""}` : ""}
      </span>
    );
  return <span className="lp-suave">Ainda não saiu</span>;
}

export function AbaCampanhas({ painel, podeGerenciar, avisar, recarregar, usuarioId }: PropsDaAba) {
  const [limite, setLimite] = useState(String(painel.regras.campanhasPorSemana));
  const [erroLimite, setErroLimite] = useState("");
  const [gravando, setGravando] = useState(false);
  const [janela, setJanela] = useState<{ campanha?: Campanha } | null>(null);
  const [vendo, setVendo] = useState<Campanha | null>(null);
  const [busca, setBusca] = useState("");
  const [publico, setPublico] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista(`clube-campanhas.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const n = inteiroDoTexto(limite, 1, 7);
  const campanhas = ordenarCampanhas(painel.campanhas);
  const variasUnidades = painel.unidades.length > 1;
  const nomeDaUnidade = (id: number) => painel.unidades.find((u) => u.id === id)?.nome ?? "";

  async function salvarLimite() {
    setErroLimite("");
    if (n === null) return setErroLimite(TC.campanhas.erroLimite);
    setGravando(true);
    const r = await chamar("/api/clube/regras", "POST", { campanhasPorSemana: n });
    setGravando(false);
    if (!r.ok) return setErroLimite(r.mensagem);
    avisar(TC.campanhas.limiteSalvo);
    await recarregar();
  }

  const filtrados = campanhas.filter((c) => (!publico || c.publico === publico) && achaNaBusca(busca, c.titulo, c.texto, c.criadaPor, c.motivoCancelamento));
  const visao = prefs.visao;
  const naAba = filtrados.filter((c) => naVisao(c, visao));
  const editavel = (c: Campanha) => podeGerenciar && c.situacao === "agendada";
  const abrir = (c: Campanha) => (editavel(c) ? setJanela({ campanha: c }) : setVendo(c));
  const rotuloDe = (c: Campanha) => (editavel(c) ? TC.campanhas.editar(c.titulo) : `Ver ${c.titulo}`);

  const quando = (c: Campanha) => (
    <span className="lp-numero" data-testid="quando-da-campanha">
      {textoDoEnvio(c.enviarEm)}
    </span>
  );
  const todasAsColunas: ColunaDaLista<Campanha>[] = [
    { id: "campanha", titulo: "Campanha", fixa: true, celula: (c) => <NomeQueAbre nome={c.titulo} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)} detalhe={c.texto} />, ordenar: (c) => c.titulo },
    { id: "quando", titulo: "Quando sai", celula: quando, ordenar: (c) => c.enviarEm },
    { id: "publico", titulo: "Para quem", celula: (c) => NOME_DO_PUBLICO[c.publico], ordenar: (c) => NOME_DO_PUBLICO[c.publico] },
    ...(variasUnidades ? [{ id: "loja", titulo: "Loja", celula: (c) => nomeDaUnidade(c.unidadeId), ordenar: (c) => nomeDaUnidade(c.unidadeId) } satisfies ColunaDaLista<Campanha>] : []),
    { id: "situacao", titulo: "Situação", celula: (c) => <Situacao c={c} />, ordenar: (c) => VISOES.indexOf(c.situacao) },
    { id: "desfecho", titulo: "Envio", celula: (c) => <Desfecho c={c} disparo={painel.disparos?.[c.id]} /> },
    { id: "criada", titulo: "Criada por", celula: (c) => c.criadaPor, ordenar: (c) => c.criadaPor },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (c: Campanha) => ({ "data-testid": `campanha-${c.titulo}`, className: c.situacao === "agendada" ? undefined : "lp-linha--desligada" });
  const filtrando = !!(busca.trim() || publico);
  const vazio =
    campanhas.length === 0
      ? TC.campanhas.nenhuma
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : filtrando
            ? "Nenhuma campanha com esse filtro."
            : "Nenhuma campanha nesta visão."
        : null;

  return (
    <>
      {/* A chave geral (decisão 0072, parte 6b): nasce desligada; sem ela, nenhuma campanha sai. */}
      {painel.chaves && <ChavesDasCampanhas chaves={painel.chaves} podeEnviar={!!painel.podeEnviarCampanhas} avisar={avisar} recarregar={recarregar} />}
      {/* O limite por semana é regra: fica no seu cartão. A lista vem embaixo, no molde da lista padrão (sem cartão em
          volta da tabela; conferência final da decisão 0042). */}
      <section className="hor-secao" aria-labelledby="clube-campanhas-limite-titulo" data-testid="limite-das-campanhas">
        <h2 id="clube-campanhas-limite-titulo">{TC.campanhas.limiteTitulo}</h2>
        <Aviso tipo="info" data-testid="aviso-das-campanhas">
          {TC.campanhas.aviso}
        </Aviso>
        <div className="hor-form">
          <Campo
            rotulo={TC.campanhas.limite}
            explicacao={TC.campanhas.limiteAjuda}
            exemplo={TC.campanhas.limiteExemplo}
            value={limite}
            inputMode="numeric"
            maxLength={1}
            autoComplete="off"
            className="linha-editavel__numero"
            disabled={!podeGerenciar}
            onChange={(e) => setLimite(e.target.value)}
          />
          <div aria-live="polite">{erroLimite && <Aviso tipo="perigo">{erroLimite}</Aviso>}</div>
          {podeGerenciar && (
            <div className="hor-secao__botoes">
              <Botao variante="secundario" onClick={() => void salvarLimite()} disabled={n === painel.regras.campanhasPorSemana || gravando}>
                {TC.campanhas.salvarLimite}
              </Botao>
            </div>
          )}
        </div>
      </section>
      <section className="hor-secao clube__lista-padrao" aria-labelledby="clube-campanhas-titulo" data-testid="aba-campanhas">
        <div className="hor-secao__cabeca">
          <h2 id="clube-campanhas-titulo">{TC.campanhas.titulo}</h2>
          {podeGerenciar && (
            <Botao variante={janela ? "secundario" : "primario"} onClick={() => setJanela({})} className="hor-secao__acao">
              <Icone nome="mais" />
              {TC.campanhas.agendar}
            </Botao>
          )}
        </div>
        {campanhas.length > 0 && (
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
              <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar campanha" exemplo="Buscar, ex.: pontos em dobro" />
              <ChipDeFiltro rotulo="Para quem" todosTexto="Todos os públicos" opcoes={PUBLICOS.map((p) => ({ valor: p, texto: NOME_DO_PUBLICO[p] }))} valor={publico} aoMudar={setPublico} />
            </BarraDaLista>
            <AbasDeVisoes
              rotulo="Visões das campanhas"
              controla={ID_DA_LISTA}
              atual={visao}
              aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeCampanhas })}
              visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((c) => naVisao(c, v)).length }))}
            />
          </>
        )}
        <EstadoDaLista
          id={ID_DA_LISTA}
          carregando={false}
          erro=""
          textoCarregando=""
          vazio={vazio}
          acao={
            filtrando && (
              <Botao
                variante="secundario"
                onClick={() => {
                  setBusca("");
                  setPublico("");
                }}
              >
                Limpar a busca e o filtro
              </Botao>
            )
          }
        >
          {celular ? (
            <CartoesDaLista
              rotulo={TC.campanhas.titulo}
              id={ID_DA_LISTA}
              linhas={linhas}
              chave={(c) => c.id}
              propsDaLinha={propsDaLinha}
              cartao={(c) => (
                <CartaoQueAbre titulo={c.titulo} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)} lado={<Situacao c={c} />}>
                  {quando(c)}
                  <span className="lp-suave">
                    {NOME_DO_PUBLICO[c.publico]}
                    {variasUnidades ? `, ${nomeDaUnidade(c.unidadeId)}` : ""}
                  </span>
                  <Desfecho c={c} />
                </CartaoQueAbre>
              )}
            />
          ) : (
            <div className="lp-lista">
              <TabelaPadrao
                rotulo={TC.campanhas.titulo}
                id={ID_DA_LISTA}
                colunas={colunas}
                linhas={linhas}
                chave={(c) => c.id}
                ordem={prefs.ordem}
                aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                aoAbrir={abrir}
                linhaAberta={janela?.campanha?.id ?? vendo?.id ?? null}
                propsDaLinha={propsDaLinha}
              />
            </div>
          )}
        </EstadoDaLista>
      </section>
      {janela && (
        <JanelaDaCampanha
          campanha={janela.campanha}
          unidades={painel.unidades}
          aoFechar={() => setJanela(null)}
          aoSalvo={(c, criada) => {
            setJanela(null);
            void recarregar();
            avisar(criada ? TC.campanhas.agendada(c.titulo) : TC.campanhas.salva(c.titulo));
          }}
          aoCancelada={(c) => {
            setJanela(null);
            void recarregar();
            avisar(TC.campanhas.cancelada(c.titulo));
          }}
          podeEnviar={!!painel.podeEnviarCampanhas}
          aoEnviada={(c, d) => {
            setJanela(null);
            void recarregar();
            avisar(TEN.enviada(d));
            void c;
          }}
        />
      )}
      {vendo && <GavetaDaCampanha c={vendo} loja={variasUnidades ? nomeDaUnidade(vendo.unidadeId) : null} aoFechar={() => setVendo(null)} />}
    </>
  );
}

function BotaoFechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

/** Campanha enviada ou cancelada (ou, para quem só vê, qualquer uma): só para ler. */
function GavetaDaCampanha({ c, loja, aoFechar }: { c: Campanha; loja: string | null; aoFechar: () => void }) {
  return (
    <JanelaModal
      titulo={`Campanha ${c.titulo}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-da-campanha"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Campanha</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{c.titulo}</span>
            <span className="cad-gaveta__sub">{textoDoEnvio(c.enviarEm)}</span>
          </span>
        </>
      }
      rodape={<BotaoFechar />}
    >
      <Situacao c={c} />
      <dl className="cad-gaveta__dados">
        <dt>Texto</dt>
        <dd>{c.texto}</dd>
        <dt>Para quem</dt>
        <dd>{NOME_DO_PUBLICO[c.publico]}</dd>
        {loja && (
          <>
            <dt>Loja</dt>
            <dd>{loja}</dd>
          </>
        )}
        <dt>Quando sai</dt>
        <dd>{textoDoEnvio(c.enviarEm)}</dd>
        <dt>Envio</dt>
        <dd>
          <Desfecho c={c} />
        </dd>
        <dt>Quem criou</dt>
        <dd>{c.criadaPor}</dd>
      </dl>
    </JanelaModal>
  );
}
