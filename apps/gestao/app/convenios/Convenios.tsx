"use client";

/**
 * Convênios de empresas (E21 parte 4, S9, decisão 0047) na LISTA PADRÃO com gaveta (decisão 0042).
 * - Uma linha por empresa, com a situação de hoje (Vigente, Suspenso, Começa depois, Encerrado), o desconto, quem paga, a
 *   identificação no caixa, o limite e quantas pessoas estão na lista.
 * - Visões: Vigentes, Fora de uso (suspensos, encerrados e os que começam depois) e Todos.
 * - A linha abre a gaveta com as 6 escolhas do acordo, a lista de pessoas e o histórico; "Novo convênio" abre a gaveta vazia.
 * O servidor confere convenios.gerenciar em cada leitura e gravação (gerente que não é sócio, financeiro e caixa: recusados).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  NOME_DA_IDENTIFICACAO,
  NOME_DA_SITUACAO_DO_CONVENIO,
  textoDoDesconto,
  textoDoLimite,
  type ConvenioNaLista,
  type SituacaoDoConvenio,
} from "@erp/dominio/convenios";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { GavetaDoConvenio } from "./GavetaDoConvenio";
import { PedidosDeVinculo } from "./PedidosDeVinculo";

const ID_DA_LISTA = "convenios";
const VISOES = ["vigentes", "fora", "todos"] as const;
type VisaoDosConvenios = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDosConvenios, string> = { vigentes: "Vigentes", fora: "Fora de uso", todos: "Todos" };
const PADRAO: PreferenciasDaLista<VisaoDosConvenios> = { visao: "vigentes", escondidas: ["atualizado"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (c: ConvenioNaLista, v: VisaoDosConvenios) => v === "todos" || (v === "vigentes" ? c.situacao === "vigente" : c.situacao !== "vigente");
const SELO: Record<SituacaoDoConvenio, "ok" | "atencao" | "inativo" | "info"> = { vigente: "ok", suspenso: "atencao", futuro: "info", encerrado: "inativo" };

export function SeloDoConvenio({ situacao }: { situacao: SituacaoDoConvenio }) {
  return <SeloDeSituacao situacao={SELO[situacao]}>{NOME_DA_SITUACAO_DO_CONVENIO[situacao]}</SeloDeSituacao>;
}

export function Convenios({ usuarioId }: { usuarioId: number }) {
  const [lista, setLista] = useState<ConvenioNaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<{ id: number | null } | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`convenios.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<ConvenioNaLista[]>("/api/convenios");
    if (!vivo()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const todas = lista ?? [];
  const filtradas = todas.filter((c) => achaNaBusca(busca, c.empresa, c.cnpj ?? ""));
  const naAba = filtradas.filter((c) => naVisao(c, visao));
  const abrir = (c: ConvenioNaLista) => setAberto({ id: c.id });
  const novo = () => setAberto({ id: null });
  const rotuloDe = (c: ConvenioNaLista) => `Abrir o convênio de ${c.empresa}`;

  const todasAsColunas: ColunaDaLista<ConvenioNaLista>[] = [
    {
      id: "empresa",
      titulo: "Empresa",
      fixa: true,
      celula: (c) => <NomeQueAbre nome={c.empresa} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)} detalhe={<SeloDoConvenio situacao={c.situacao} />} />,
      ordenar: (c) => c.empresa,
    },
    { id: "desconto", titulo: "Desconto", celula: (c) => textoDoDesconto(c.desconto), ordenar: (c) => (c.desconto.tipo === "porcento" ? c.desconto.porcento : c.desconto.valorCentavos) },
    { id: "paga", titulo: "Quem paga", celula: (c) => (c.quemPaga === "empresa" ? "A empresa (fatura)" : "A pessoa, na hora"), ordenar: (c) => c.quemPaga },
    { id: "identificacao", titulo: "Identificação", celula: (c) => NOME_DA_IDENTIFICACAO[c.identificacao], ordenar: (c) => c.identificacao },
    { id: "limite", titulo: "Limite", celula: (c) => textoDoLimite(c.limite), ordenar: (c) => c.limite?.valor ?? 0 },
    { id: "pessoas", titulo: "Pessoas", alinhar: "fim", celula: (c) => <span className="lp-numero">{c.pessoasAtivas}</span>, ordenar: (c) => c.pessoasAtivas },
    {
      id: "atualizado",
      titulo: "Mudou por último",
      escondidaPorPadrao: true,
      celula: (c) => (
        <span className="lp-suave">
          {formatarDataHora(c.atualizadoEm)}, {c.atualizadoPor} (versão {c.versao})
        </span>
      ),
      ordenar: (c) => c.atualizadoEm,
    },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);

  const vazio = !lista
    ? null
    : todas.length === 0
      ? "Nenhum convênio ainda. Toque em Novo convênio e escolha as regras do acordo com a empresa (desconto, o que vale, identificação, quem paga, limite e canais)."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhum convênio em "${NOME_DA_VISAO[visao]}". Toque em Todos para ver os outros.`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="convenios">
      <TopoDaLista
        titulo="Convênios de empresas"
        intro="O acordo de almoço com cada empresa: desconto, o que vale, como a pessoa se identifica no caixa, quem paga, o limite e os canais. Cada mudança fica no histórico; o pedido antigo guarda a regra que valeu."
        acoes={
          <Botao variante={aberto ? "secundario" : "primario"} onClick={novo} data-testid="novo-convenio">
            <Icone nome="mais" />
            Novo convênio
          </Botao>
        }
      />
      {aviso && (
        <Aviso tipo="sucesso">
          <span role="status">{aviso}</span>
        </Aviso>
      )}
      {lista && todas.length > 0 && (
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar empresa" exemplo="Buscar, ex.: Construtora" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões dos convênios"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDosConvenios })}
            visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtradas.filter((c) => naVisao(c, v)).length }))}
          />
        </>
      )}
      <EstadoDaLista id={ID_DA_LISTA} carregando={!lista && !erro} erro={lista ? "" : erro} textoCarregando="Carregando os convênios…" aoTentarDeNovo={() => void carregar()} vazio={vazio}>
        {celular ? (
          <CartoesDaLista
            rotulo="Convênios de empresas"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(c) => c.id}
            propsDaLinha={(c) => ({ "data-testid": `convenio-${c.id}` })}
            cartao={(c) => (
              <CartaoQueAbre titulo={c.empresa} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)}>
                <span>
                  {textoDoDesconto(c.desconto)}; {c.quemPaga === "empresa" ? "a empresa paga na fatura" : "a pessoa paga na hora"}
                </span>
                <span className="lp-suave">
                  {NOME_DA_IDENTIFICACAO[c.identificacao]}; {textoDoLimite(c.limite)}; {c.pessoasAtivas} {c.pessoasAtivas === 1 ? "pessoa" : "pessoas"}
                </span>
                <SeloDoConvenio situacao={c.situacao} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Convênios de empresas"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(c) => c.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto?.id ?? null}
              propsDaLinha={(c) => ({ "data-testid": `convenio-${c.id}` })}
            />
          </div>
        )}
      </EstadoDaLista>
      <PedidosDeVinculo />
      {celular && !aberto && <BotaoFlutuante rotulo="Novo convênio" aoClicar={novo} />}
      {aberto && (
        <GavetaDoConvenio
          key={aberto.id ?? "novo"}
          convenioId={aberto.id}
          aoFechar={() => setAberto(null)}
          aoSalvo={(c, texto) => {
            setAviso(texto);
            setAberto({ id: c.id });
            void carregar();
          }}
          aoMudarPessoas={() => void carregar()}
        />
      )}
    </div>
  );
}
