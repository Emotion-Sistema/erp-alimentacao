"use client";

/**
 * Contas a pagar (E30 PR 5; RC-15; decisão 0079) na LISTA PADRÃO com gaveta (decisão 0042):
 * - a agenda em visões (a pagar, atrasadas, vence hoje, próximos 7 dias, a aprovar, pagas e canceladas), pela regra do
 *   domínio (`naVisaoDaContaAPagar`), com o dia da loja;
 * - os números do topo: atrasado, vence hoje, próximos 7 dias e a aprovar (cada um abre a visão dele);
 * - "Lançar conta" (quem tem financeiro.gerenciar) abre a gaveta do formulário; a linha abre a gaveta da conta (dados,
 *   pagamentos, anexos e histórico, com aprovar, pagar, mudar e cancelar).
 * Leituras (revisão do PR 748, L2): ao abrir, tudo que falta pagar (até 500; com mais, o servidor corta as MAIS NOVAS e a
 * tela avisa); Pagas e Canceladas fazem a própria leitura (as 200 mais novas) quando a pessoa abre a visão.
 * A agenda é por parcela em aberto (B2): a conta aparece em toda visão em que tiver parcela, e o número de cada visão soma só
 * as parcelas dela (`faltaNaVisao`). A busca aceita o número da conta (L5). 50 linhas por página (L7).
 * O servidor confere a permissão em cada leitura e gravação; a tela só esconde o que a pessoa não pode.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DA_SITUACAO_DA_CONTA_A_PAGAR,
  NOME_DA_VISAO_DAS_CONTAS_A_PAGAR,
  VISOES_DAS_CONTAS_A_PAGAR,
  faltaNaVisao,
  naVisaoDaContaAPagar,
  somarDias,
  textoDaPagaPeloSocio,
  type ContaAPagarNaLista,
  type SituacaoDaContaAPagar,
  type VisaoDasContasAPagar,
} from "@erp/dominio/contas-a-pagar";
import { chamar } from "../../chamar";
import { horaNaLoja, hojeNaLoja } from "../../formatar";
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
import { NumeroDoPainel, NumerosDoPainel } from "../../painel/Painel";
import { FormularioDaConta } from "./FormularioDaConta";
import { alvoDeLancar, pendenciasDasContas } from "./pendencias-das-contas";
import { GavetaDaConta } from "./GavetaDaConta";

const ID_DA_LISTA = "contas-a-pagar";
const PADRAO: PreferenciasDaLista<VisaoDasContasAPagar> = {
  visao: "a_pagar",
  escondidas: ["competencia", "anexos"],
  ordem: null,
};
const validar = validadorDePreferencias(VISOES_DAS_CONTAS_A_PAGAR, PADRAO);

/** A cor de cada situação, sempre com a palavra (decisão 0042). */
export const SITUACAO_DO_SELO: Readonly<
  Record<
    SituacaoDaContaAPagar,
    "ok" | "atencao" | "urgente" | "info" | "inativo"
  >
> = {
  a_aprovar: "atencao",
  aprovada: "info",
  paga_em_parte: "atencao",
  paga: "ok",
  cancelada: "inativo",
};
export const dataCurta = (dia: string) => dia.split("-").reverse().join("/");

export function SeloDaConta({
  situacao,
  atrasada,
}: {
  situacao: SituacaoDaContaAPagar;
  atrasada?: boolean;
}) {
  return (
    <span className="ct-selos">
      <SeloDeSituacao situacao={SITUACAO_DO_SELO[situacao]}>
        {NOME_DA_SITUACAO_DA_CONTA_A_PAGAR[situacao]}
      </SeloDeSituacao>
      {atrasada && <SeloDeSituacao situacao="urgente">Atrasada</SeloDeSituacao>}
    </span>
  );
}

type Lista = {
  contas: ContaAPagarNaLista[];
  podeMudar: boolean;
  maisContas: boolean;
};
const LEITURA: Record<"abertas" | "pagas" | "canceladas", string> = {
  abertas: "situacao=em_aberto&limite=500",
  pagas: "situacao=paga&limite=200",
  canceladas: "situacao=cancelada&limite=200",
};
const leituraDaVisao = (v: VisaoDasContasAPagar): keyof typeof LEITURA =>
  v === "pagas" ? "pagas" : v === "canceladas" ? "canceladas" : "abertas";

export function ContasAPagar({ usuarioId, podeVerSocios = false }: { usuarioId: number; podeVerSocios?: boolean }) {
  const [lidas, setLidas] = useState<
    Partial<Record<keyof typeof LEITURA, Lista>>
  >({});
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [lancando, setLancando] = useState(false);
  const [prefs, setPrefs] = usarPreferenciaDaLista(
    `contas-a-pagar.${usuarioId}`,
    PADRAO,
    validar,
  );
  const celular = usarCelular();
  const visao = prefs.visao;
  const hoje = hojeNaLoja();
  const leitura = leituraDaVisao(visao);
  const dados = lidas[leitura] ?? null;

  /** Lê a leitura da visão (e, de novo, as em aberto: os números do topo vêm delas). */
  const carregar = useCallback(
    async (qual: keyof typeof LEITURA, vivo: () => boolean = () => true) => {
      setErro("");
      const quais =
        qual === "abertas"
          ? (["abertas"] as const)
          : ([qual, "abertas"] as const);
      const respostas = await Promise.all(
        quais.map((q) =>
          chamar<Lista>(`/api/financeiro/contas-a-pagar?${LEITURA[q]}`),
        ),
      );
      if (!vivo()) return;
      const falha = respostas.find((x) => !x.ok || !x.dados);
      if (falha) return setErro(falha.mensagem);
      setLidas((antes) => ({
        ...antes,
        ...Object.fromEntries(quais.map((q, i) => [q, respostas[i]!.dados!])),
      }));
    },
    [],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(leitura, () => vivo);
    return () => {
      vivo = false;
    };
  }, [leitura, carregar]);
  const recarregar = () => void carregar(leitura);
  // O link de outra tela ("A pagar aos motoboys", E30 PR 8): `?conta=N` abre a gaveta daquela conta.
  useEffect(() => {
    const n = Number(new URL(window.location.href).searchParams.get("conta"));
    if (Number.isInteger(n) && n > 0) setAberta(n);
  }, []);

  const todas = dados?.contas ?? [];
  const abertas = lidas.abertas?.contas ?? [];
  // A busca aceita o número da conta ("12" ou "nº 12"; L5).
  const numeroBuscado = busca.trim().replace(/^n[ºo°.]?\s*/i, "");
  const naBusca = (c: ContaAPagarNaLista) =>
    achaNaBusca(busca, c.descricao, c.fornecedor ?? "", c.categoria) ||
    (/^\d+$/.test(numeroBuscado) && String(c.id) === numeroBuscado);
  const filtradas = todas.filter(naBusca);
  const naAba = filtradas.filter((c) => naVisaoDaContaAPagar(c, visao, hoje));
  const atrasada = (c: ContaAPagarNaLista) =>
    naVisaoDaContaAPagar(c, "atrasadas", hoje);
  const rotuloDe = (c: ContaAPagarNaLista) => `Abrir a conta ${c.descricao}`;

  const todasAsColunas: ColunaDaLista<ContaAPagarNaLista>[] = [
    {
      id: "conta",
      titulo: "Conta",
      fixa: true,
      celula: (c) => (
        <NomeQueAbre
          nome={c.descricao}
          rotulo={rotuloDe(c)}
          aoAbrir={() => setAberta(c.id)}
          detalhe={
            <>
              <span className="lp-suave">Nº {c.id}</span>{" "}
              <SeloDaConta situacao={c.situacao} atrasada={atrasada(c)} />
              {c.pagaPeloSocio && (
                <span className="mb-ajuste lp-suave" data-testid={`paga-pelo-socio-${c.id}`}>
                  {textoDaPagaPeloSocio(c.pagaPeloSocio)}
                </span>
              )}
            </>
          }
        />
      ),
      ordenar: (c) => c.descricao,
    },
    {
      id: "fornecedor",
      titulo: "Fornecedor",
      celula: (c) => <span>{c.fornecedor ?? "-"}</span>,
      ordenar: (c) => c.fornecedor ?? "",
    },
    {
      id: "categoria",
      titulo: "Categoria",
      celula: (c) => <span>{c.categoria}</span>,
      ordenar: (c) => c.categoria,
    },
    {
      id: "vencimento",
      titulo: "Próximo vencimento",
      celula: (c) => (
        <span className="lp-numero">
          {c.proximoVencimento ? dataCurta(c.proximoVencimento) : "-"}
        </span>
      ),
      ordenar: (c) => c.proximoVencimento ?? "9999",
    },
    {
      id: "valor",
      titulo: "Valor",
      alinhar: "fim",
      celula: (c) => (
        <span className="lp-numero">{reais(c.valorCentavos)}</span>
      ),
      ordenar: (c) => c.valorCentavos,
    },
    {
      id: "falta",
      titulo: "Falta pagar",
      alinhar: "fim",
      celula: (c) => (
        <strong className="lp-numero">{reais(c.faltaCentavos)}</strong>
      ),
      ordenar: (c) => c.faltaCentavos,
    },
    {
      id: "parcelas",
      titulo: "Parcelas",
      alinhar: "fim",
      celula: (c) => <span className="lp-numero">{c.parcelas}</span>,
      ordenar: (c) => c.parcelas,
    },
    {
      id: "competencia",
      titulo: "Mês",
      escondidaPorPadrao: true,
      celula: (c) => (
        <span className="lp-numero">
          {c.competencia.split("-").reverse().join("/")}
        </span>
      ),
      ordenar: (c) => c.competencia,
    },
    {
      id: "anexos",
      titulo: "Anexos",
      alinhar: "fim",
      escondidaPorPadrao: true,
      celula: (c) => <span className="lp-numero">{c.anexos}</span>,
      ordenar: (c) => c.anexos,
    },
  ];
  const { colunas, botaoColunas } = colunasDaLista(
    todasAsColunas,
    prefs,
    setPrefs,
  );
  // Sem ordem escolhida, a agenda vai pelo vencimento (o mais antigo primeiro); pagas e canceladas, a mais nova primeiro.
  const pelaAgenda = (a: ContaAPagarNaLista, b: ContaAPagarNaLista) =>
    (a.proximoVencimento ?? "9999").localeCompare(
      b.proximoVencimento ?? "9999",
    ) || a.id - b.id;
  const linhas = prefs.ordem
    ? ordenarLinhas(naAba, todasAsColunas, prefs.ordem)
    : [...naAba].sort(
        visao === "pagas" || visao === "canceladas"
          ? (a, b) => b.id - a.id
          : pelaAgenda,
      );
  const { daPagina, paginacao } = usarPagina(
    linhas,
    `${visao}|${busca}|${JSON.stringify(prefs.ordem)}`,
    { inteira: celular },
  );
  // Os números do topo vêm das em aberto e somam só as parcelas de cada visão (B2).
  const daVisao = (v: VisaoDasContasAPagar) =>
    abertas.filter((c) => naVisaoDaContaAPagar(c, v, hoje));
  const somaFalta = (v: VisaoDasContasAPagar) =>
    abertas.reduce((t, c) => t + faltaNaVisao(c, v, hoje), 0);
  const quantas = (v: VisaoDasContasAPagar) => {
    const n = daVisao(v).length;
    return `${n} ${n === 1 ? "conta" : "contas"}`;
  };
  const podeLancar = (lidas.abertas ?? dados)?.podeMudar ?? false;
  const lancar = () => setLancando(true);
  // Um lançamento que pode ter entrado (revisão do PR 748, B1): a gaveta de lançar volta com ele; aqui, só o aviso.
  const lancamentoPendente = lancando
    ? null
    : pendenciasDasContas.ler(usuarioId, alvoDeLancar);
  const irPara = (v: VisaoDasContasAPagar) => setPrefs({ ...prefs, visao: v });

  const vazio = !dados
    ? null
    : todas.length === 0
      ? leitura !== "abertas"
        ? `Nenhuma conta em "${NOME_DA_VISAO_DAS_CONTAS_A_PAGAR[visao]}".`
        : podeLancar
          ? "Nenhuma conta a pagar em aberto. Toque em Lançar conta para lançar uma (o boleto, a nota ou a conta de energia)."
          : "Nenhuma conta a pagar em aberto."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhuma conta em "${NOME_DA_VISAO_DAS_CONTAS_A_PAGAR[visao]}".`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="contas-a-pagar">
      <TopoDaLista
        titulo="Contas a pagar"
        intro="A agenda das contas da casa: o que vence, o que está atrasado e o que falta aprovar. O pagamento é feito no aplicativo do banco; aqui ele é registrado."
        acoes={
          podeLancar &&
          !celular && (
            <Botao
              onClick={lancar}
              data-testid="lancar-conta"
              variante={aberta !== null || lancando ? "secundario" : "primario"}
            >
              <Icone nome="mais" />
              Lançar conta
            </Botao>
          )
        }
      />
      {lidas.abertas && abertas.length > 0 && (
        <NumerosDoPainel rotulo="Resumo das contas a pagar">
          <NumeroDoPainel
            id="atrasado"
            rotulo="Atrasado"
            icone="sino"
            valor={reais(somaFalta("atrasadas"))}
            apoio={quantas("atrasadas")}
            aoAbrir={() => irPara("atrasadas")}
          />
          <NumeroDoPainel
            id="hoje"
            rotulo="Vence hoje"
            icone="calendario"
            valor={reais(somaFalta("hoje"))}
            apoio={quantas("hoje")}
            aoAbrir={() => irPara("hoje")}
          />
          <NumeroDoPainel
            id="semana"
            rotulo="Próximos 7 dias"
            icone="dinheiro"
            valor={reais(somaFalta("semana"))}
            apoio={`até ${dataCurta(somarDias(hoje, 6))}`}
            aoAbrir={() => irPara("semana")}
          />
          <NumeroDoPainel
            id="a-aprovar"
            rotulo="A aprovar"
            icone="escudo"
            valor={String(daVisao("a_aprovar").length)}
            apoio="esperando um sócio"
            aoAbrir={() => irPara("a_aprovar")}
          />
        </NumerosDoPainel>
      )}
      {lancamentoPendente && podeLancar && (
        <Aviso tipo="atencao" data-testid="aviso-lancamento-pendente">
          Um lançamento enviado às {horaNaLoja(new Date(lancamentoPendente.em))}{" "}
          pode ter entrado. Tocar em Conferir o lançamento confere sem gravar de
          novo.{" "}
          <Botao
            variante="secundario"
            onClick={lancar}
            data-testid="conferir-lancamento"
          >
            Conferir o lançamento
          </Botao>
        </Aviso>
      )}
      {lidas.abertas?.maisContas && leitura === "abertas" && (
        <Aviso tipo="atencao" data-testid="aviso-limite">
          Há mais de 500 contas em aberto: a lista mostra as 500 mais antigas
          (as mais atrasadas primeiro). Pague ou cancele as que já foram
          resolvidas para ver as outras.
        </Aviso>
      )}
      {dados?.maisContas && leitura !== "abertas" && (
        <Aviso tipo="info" data-testid="aviso-limite">
          A lista mostra as 200 mais novas de{" "}
          {NOME_DA_VISAO_DAS_CONTAS_A_PAGAR[visao]}.
        </Aviso>
      )}
      {(dados || lidas.abertas) && (
        <>
          <BarraDaLista
            direita={!celular && <BotaoColunas {...botaoColunas} />}
          >
            <BuscaDaLista
              valor={busca}
              aoMudar={setBusca}
              rotulo="Buscar conta"
              exemplo="Buscar, ex.: energia ou 12"
            />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões das contas a pagar"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => irPara(v as VisaoDasContasAPagar)}
            visoes={VISOES_DAS_CONTAS_A_PAGAR.map((v) => {
              const lista = lidas[leituraDaVisao(v)]?.contas;
              return {
                id: v,
                nome: NOME_DA_VISAO_DAS_CONTAS_A_PAGAR[v],
                contagem: lista
                  ? lista.filter(
                      (c) => naBusca(c) && naVisaoDaContaAPagar(c, v, hoje),
                    ).length
                  : undefined,
              };
            })}
          />
        </>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!dados && !erro}
        erro={dados ? "" : erro}
        textoCarregando="Carregando as contas a pagar…"
        aoTentarDeNovo={recarregar}
        vazio={vazio}
      >
        {dados && erro && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={recarregar}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo="Contas a pagar"
            id={ID_DA_LISTA}
            linhas={daPagina}
            chave={(c) => c.id}
            propsDaLinha={(c) => ({ "data-testid": `conta-a-pagar-${c.id}` })}
            cartao={(c) => (
              <CartaoQueAbre
                titulo={`${c.descricao} (nº ${c.id})`}
                rotulo={rotuloDe(c)}
                aoAbrir={() => setAberta(c.id)}
              >
                <span>
                  Falta pagar: <strong>{reais(c.faltaCentavos)}</strong>
                  {c.proximoVencimento
                    ? `, vence ${dataCurta(c.proximoVencimento)}`
                    : ""}
                </span>
                <span className="lp-suave">
                  {c.fornecedor ? `${c.fornecedor}, ` : ""}
                  {c.categoria}
                </span>
                <SeloDaConta situacao={c.situacao} atrasada={atrasada(c)} />
                {c.pagaPeloSocio && <span className="lp-suave">{textoDaPagaPeloSocio(c.pagaPeloSocio)}</span>}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Contas a pagar"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(c) => c.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(c) => setAberta(c.id)}
              linhaAberta={aberta}
              propsDaLinha={(c) => ({ "data-testid": `conta-a-pagar-${c.id}` })}
            />
            <Paginacao {...paginacao} nome={["conta", "contas"]} />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeLancar && (
        <BotaoFlutuante rotulo="Lançar conta" aoClicar={lancar} />
      )}
      {aberta !== null && (
        <GavetaDaConta
          contaId={aberta}
          usuarioId={usuarioId}
          podeGerenciar={podeLancar}
          podeVerSocios={podeVerSocios}
          aoFechar={() => setAberta(null)}
          aoMudar={recarregar}
        />
      )}
      {lancando && (
        <FormularioDaConta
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
