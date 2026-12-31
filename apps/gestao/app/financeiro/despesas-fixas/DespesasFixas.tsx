"use client";

/**
 * Despesas fixas (E30 PR 7b; decisão 0079, H13 com a resposta R5) na LISTA PADRÃO com gaveta (decisão 0042):
 * - as visões (todas, as que repetem todo mês, as a aprovar e as lançadas à mão), pela regra do domínio
 *   (`naVisaoDaDespesaFixa`);
 * - "Lançar despesa fixa" (os sócios, o administrador e o programador: `podeLancar` do servidor) abre a gaveta do formulário;
 *   a linha abre a gaveta da despesa (dados, rateio, aprovar, mudar, lançar a conta de um mês, as contas e o histórico).
 * O financeiro vê e não lança. O servidor confere a permissão em cada leitura e gravação; a tela só esconde o que a pessoa
 * não pode.
 */
import { useCallback, useEffect, useState } from "react";
import { Botao, Icone } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DA_VISAO_DAS_DESPESAS_FIXAS,
  VISOES_DAS_DESPESAS_FIXAS,
  naVisaoDaDespesaFixa,
  textoDoRateio,
  type DespesaFixaNaLista,
  type VisaoDasDespesasFixas,
} from "@erp/dominio/despesas-fixas";
import { chamar } from "../../chamar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  colunasDaLista,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPagina,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";
import { FormularioDaDespesaFixa } from "./FormularioDaDespesaFixa";
import { GavetaDaDespesaFixa, mesCurto, SeloDaDespesaFixa } from "./GavetaDaDespesaFixa";

const ID_DA_LISTA = "despesas-fixas";
const PADRAO: PreferenciasDaLista<VisaoDasDespesasFixas> = { visao: "todas", escondidas: ["fornecedor"], ordem: null };
const validar = validadorDePreferencias(VISOES_DAS_DESPESAS_FIXAS, PADRAO);
type Lista = { despesas: DespesaFixaNaLista[]; podeLancar: boolean };

export function DespesasFixas({ usuarioId }: { usuarioId: number }) {
  const [dados, setDados] = useState<Lista | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [lancando, setLancando] = useState(false);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`despesas-fixas.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<Lista>("/api/financeiro/despesas-fixas");
    if (!vivo()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);
  const recarregar = () => void carregar();

  const todas = dados?.despesas ?? [];
  const naBusca = (d: DespesaFixaNaLista) => achaNaBusca(busca, d.atual.descricao, d.atual.fornecedor ?? "", d.atual.categoria);
  const naAba = todas.filter((d) => naBusca(d) && naVisaoDaDespesaFixa(d, visao));
  const rotuloDe = (d: DespesaFixaNaLista) => `Abrir a despesa fixa ${d.atual.descricao}`;

  const todasAsColunas: ColunaDaLista<DespesaFixaNaLista>[] = [
    {
      id: "despesa",
      titulo: "Despesa",
      fixa: true,
      celula: (d) => (
        <NomeQueAbre
          nome={d.atual.descricao}
          rotulo={rotuloDe(d)}
          aoAbrir={() => setAberta(d.id)}
          detalhe={<SeloDaDespesaFixa aprovada={d.aprovada} repetir={d.atual.repetir} />}
        />
      ),
      ordenar: (d) => d.atual.descricao,
    },
    { id: "categoria", titulo: "Categoria", celula: (d) => <span>{d.atual.categoria}</span>, ordenar: (d) => d.atual.categoria },
    { id: "fornecedor", titulo: "Fornecedor", escondidaPorPadrao: true, celula: (d) => <span>{d.atual.fornecedor ?? "-"}</span>, ordenar: (d) => d.atual.fornecedor ?? "" },
    { id: "rateio", titulo: "Rateio", celula: (d) => <span>{textoDoRateio(d.atual.rateio)}</span>, ordenar: (d) => d.atual.rateio.length },
    { id: "dia", titulo: "Vence dia", alinhar: "fim", celula: (d) => <span className="lp-numero">{d.atual.diaVencimento}</span>, ordenar: (d) => d.atual.diaVencimento },
    {
      id: "valor",
      titulo: "Por mês",
      alinhar: "fim",
      celula: (d) => <strong className="lp-numero">{reais(d.atual.valorCentavos)}</strong>,
      ordenar: (d) => d.atual.valorCentavos,
    },
    {
      id: "ultimo",
      titulo: "Último mês lançado",
      alinhar: "fim",
      celula: (d) => <span className="lp-numero">{d.ultimoMes ? mesCurto(d.ultimoMes) : "-"}</span>,
      ordenar: (d) => d.ultimoMes ?? "",
    },
  ];
  const { colunas, botaoColunas } = colunasDaLista(todasAsColunas, prefs, setPrefs);
  const linhas = prefs.ordem ? ordenarLinhas(naAba, todasAsColunas, prefs.ordem) : [...naAba].sort((a, b) => a.atual.descricao.localeCompare(b.atual.descricao, "pt-BR"));
  const { daPagina, paginacao } = usarPagina(linhas, `${visao}|${busca}|${JSON.stringify(prefs.ordem)}`, { inteira: celular });
  const podeLancar = dados?.podeLancar ?? false;
  const lancar = () => setLancando(true);
  const vazio = !dados
    ? null
    : todas.length === 0
      ? podeLancar
        ? "Nenhuma despesa fixa ainda. Toque em Lançar despesa fixa para lançar a primeira (o aluguel, a energia, a internet)."
        : "Nenhuma despesa fixa ainda. Os sócios e o administrador lançam."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhuma despesa fixa em "${NOME_DA_VISAO_DAS_DESPESAS_FIXAS[visao]}".`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="despesas-fixas">
      <TopoDaLista
        titulo="Despesas fixas"
        intro="As despesas de todo mês (aluguel, energia, internet), com o rateio entre cozinha, cafeteria e delivery. Com o “repetir todo mês” ligado, a conta de cada mês entra sozinha em Contas a pagar."
        acoes={
          podeLancar &&
          !celular && (
            <Botao onClick={lancar} data-testid="lancar-despesa-fixa" variante={aberta !== null || lancando ? "secundario" : "primario"}>
              <Icone nome="mais" />
              Lançar despesa fixa
            </Botao>
          )
        }
      />
      {dados && (
        <>
          <BarraDaLista direita={!celular && <BotaoColunas {...botaoColunas} />}>
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar despesa fixa" exemplo="Buscar, ex.: aluguel" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões das despesas fixas"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDasDespesasFixas })}
            visoes={VISOES_DAS_DESPESAS_FIXAS.map((v) => ({
              id: v,
              nome: NOME_DA_VISAO_DAS_DESPESAS_FIXAS[v],
              contagem: todas.filter((d) => naBusca(d) && naVisaoDaDespesaFixa(d, v)).length,
            }))}
          />
        </>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!dados && !erro}
        erro={erro}
        textoCarregando="Carregando as despesas fixas…"
        aoTentarDeNovo={recarregar}
        vazio={vazio}
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Despesas fixas"
            id={ID_DA_LISTA}
            linhas={daPagina}
            chave={(d) => d.id}
            propsDaLinha={(d) => ({ "data-testid": `despesa-fixa-${d.id}` })}
            cartao={(d) => (
              <CartaoQueAbre titulo={d.atual.descricao} rotulo={rotuloDe(d)} aoAbrir={() => setAberta(d.id)}>
                <span>
                  <strong>{reais(d.atual.valorCentavos)}</strong> por mês, vence dia {d.atual.diaVencimento}
                </span>
                <span className="lp-suave">{textoDoRateio(d.atual.rateio)}</span>
                <SeloDaDespesaFixa aprovada={d.aprovada} repetir={d.atual.repetir} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Despesas fixas"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(d) => d.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(d) => setAberta(d.id)}
              linhaAberta={aberta}
              propsDaLinha={(d) => ({ "data-testid": `despesa-fixa-${d.id}` })}
            />
            <Paginacao {...paginacao} nome={["despesa fixa", "despesas fixas"]} />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeLancar && <BotaoFlutuante rotulo="Lançar despesa fixa" aoClicar={lancar} />}
      {aberta !== null && <GavetaDaDespesaFixa despesaId={aberta} usuarioId={usuarioId} aoFechar={() => setAberta(null)} aoMudar={recarregar} />}
      {lancando && (
        <FormularioDaDespesaFixa
          usuarioId={usuarioId}
          aoFechar={() => setLancando(false)}
          aoFalhar={recarregar}
          aoGravar={(id) => {
            setLancando(false);
            recarregar();
            setAberta(id);
          }}
        />
      )}
    </div>
  );
}
