"use client";

/**
 * Contas a pagar (E30 PR 5; RC-15; decisão 0079) na LISTA PADRÃO com gaveta (decisão 0042):
 * - a agenda em visões (a pagar, atrasadas, vence hoje, próximos 7 dias, a aprovar, pagas e canceladas), pela regra do
 *   domínio (`naVisaoDaContaAPagar`), com o dia da loja;
 * - os números do topo: atrasado, vence hoje, próximos 7 dias e a aprovar (cada um abre a visão dele);
 * - "Lançar conta" (quem tem financeiro.gerenciar) abre a gaveta do formulário; a linha abre a gaveta da conta (dados,
 *   pagamentos, anexos e histórico, com aprovar, pagar, mudar e cancelar).
 * Duas leituras: tudo que falta pagar (até 500, a situação separada no servidor antes do limite: nada em aberto some) e as
 * 200 contas mais novas (para Pagas e Canceladas).
 * O servidor confere a permissão em cada leitura e gravação; a tela só esconde o que a pessoa não pode.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DA_SITUACAO_DA_CONTA_A_PAGAR,
  NOME_DA_VISAO_DAS_CONTAS_A_PAGAR,
  VISOES_DAS_CONTAS_A_PAGAR,
  naVisaoDaContaAPagar,
  somarDias,
  type ContaAPagarNaLista,
  type SituacaoDaContaAPagar,
  type VisaoDasContasAPagar,
} from "@erp/dominio/contas-a-pagar";
import { chamar } from "../../chamar";
import { hojeNaLoja } from "../../formatar";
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
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";
import { NumeroDoPainel, NumerosDoPainel } from "../../painel/Painel";
import { FormularioDaConta } from "./FormularioDaConta";
import { GavetaDaConta } from "./GavetaDaConta";

const ID_DA_LISTA = "contas-a-pagar";
const PADRAO: PreferenciasDaLista<VisaoDasContasAPagar> = { visao: "a_pagar", escondidas: ["competencia", "anexos"], ordem: null };
const validar = validadorDePreferencias(VISOES_DAS_CONTAS_A_PAGAR, PADRAO);

/** A cor de cada situação, sempre com a palavra (decisão 0042). */
export const SITUACAO_DO_SELO: Readonly<Record<SituacaoDaContaAPagar, "ok" | "atencao" | "urgente" | "info" | "inativo">> = {
  a_aprovar: "atencao",
  aprovada: "info",
  paga_em_parte: "atencao",
  paga: "ok",
  cancelada: "inativo",
};
export const dataCurta = (dia: string) => dia.split("-").reverse().join("/");

export function SeloDaConta({ situacao, atrasada }: { situacao: SituacaoDaContaAPagar; atrasada?: boolean }) {
  return (
    <span className="ct-selos">
      <SeloDeSituacao situacao={SITUACAO_DO_SELO[situacao]}>{NOME_DA_SITUACAO_DA_CONTA_A_PAGAR[situacao]}</SeloDeSituacao>
      {atrasada && <SeloDeSituacao situacao="urgente">Atrasada</SeloDeSituacao>}
    </span>
  );
}

type Lista = { contas: ContaAPagarNaLista[]; podeMudar: boolean };

export function ContasAPagar({ usuarioId }: { usuarioId: number }) {
  const [dados, setDados] = useState<Lista | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [lancando, setLancando] = useState(false);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`contas-a-pagar.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;
  const hoje = hojeNaLoja();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const [abertas, recentes] = await Promise.all([
      chamar<Lista>("/api/financeiro/contas-a-pagar?situacao=em_aberto&limite=500"),
      chamar<Lista>("/api/financeiro/contas-a-pagar?limite=200"),
    ]);
    if (!vivo()) return;
    if (abertas.ok && abertas.dados && recentes.ok && recentes.dados) {
      const porId = new Map<number, ContaAPagarNaLista>();
      for (const c of [...recentes.dados.contas, ...abertas.dados.contas]) porId.set(c.id, c);
      setDados({ contas: [...porId.values()], podeMudar: abertas.dados.podeMudar });
    } else setErro(abertas.ok ? recentes.mensagem : abertas.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const todas = dados?.contas ?? [];
  const filtradas = todas.filter((c) => achaNaBusca(busca, c.descricao, c.fornecedor ?? "", c.categoria));
  const naAba = filtradas.filter((c) => naVisaoDaContaAPagar(c, visao, hoje));
  const atrasada = (c: ContaAPagarNaLista) => naVisaoDaContaAPagar(c, "atrasadas", hoje);
  const rotuloDe = (c: ContaAPagarNaLista) => `Abrir a conta ${c.descricao}`;

  const todasAsColunas: ColunaDaLista<ContaAPagarNaLista>[] = [
    {
      id: "conta",
      titulo: "Conta",
      fixa: true,
      celula: (c) => <NomeQueAbre nome={c.descricao} rotulo={rotuloDe(c)} aoAbrir={() => setAberta(c.id)} detalhe={<SeloDaConta situacao={c.situacao} atrasada={atrasada(c)} />} />,
      ordenar: (c) => c.descricao,
    },
    { id: "fornecedor", titulo: "Fornecedor", celula: (c) => <span>{c.fornecedor ?? "-"}</span>, ordenar: (c) => c.fornecedor ?? "" },
    { id: "categoria", titulo: "Categoria", celula: (c) => <span>{c.categoria}</span>, ordenar: (c) => c.categoria },
    {
      id: "vencimento",
      titulo: "Próximo vencimento",
      celula: (c) => <span className="lp-numero">{c.proximoVencimento ? dataCurta(c.proximoVencimento) : "-"}</span>,
      ordenar: (c) => c.proximoVencimento ?? "9999",
    },
    { id: "valor", titulo: "Valor", alinhar: "fim", celula: (c) => <span className="lp-numero">{reais(c.valorCentavos)}</span>, ordenar: (c) => c.valorCentavos },
    { id: "falta", titulo: "Falta pagar", alinhar: "fim", celula: (c) => <strong className="lp-numero">{reais(c.faltaCentavos)}</strong>, ordenar: (c) => c.faltaCentavos },
    { id: "parcelas", titulo: "Parcelas", alinhar: "fim", celula: (c) => <span className="lp-numero">{c.parcelas}</span>, ordenar: (c) => c.parcelas },
    { id: "competencia", titulo: "Mês", escondidaPorPadrao: true, celula: (c) => <span className="lp-numero">{c.competencia.split("-").reverse().join("/")}</span>, ordenar: (c) => c.competencia },
    { id: "anexos", titulo: "Anexos", alinhar: "fim", escondidaPorPadrao: true, celula: (c) => <span className="lp-numero">{c.anexos}</span>, ordenar: (c) => c.anexos },
  ];
  const { colunas, botaoColunas } = colunasDaLista(todasAsColunas, prefs, setPrefs);
  // Sem ordem escolhida, a agenda vai pelo vencimento (o mais antigo primeiro); pagas e canceladas, a mais nova primeiro.
  const pelaAgenda = (a: ContaAPagarNaLista, b: ContaAPagarNaLista) => (a.proximoVencimento ?? "9999").localeCompare(b.proximoVencimento ?? "9999") || a.id - b.id;
  const linhas = prefs.ordem ? ordenarLinhas(naAba, todasAsColunas, prefs.ordem) : [...naAba].sort(visao === "pagas" || visao === "canceladas" ? (a, b) => b.id - a.id : pelaAgenda);
  const daVisao = (v: VisaoDasContasAPagar) => todas.filter((c) => naVisaoDaContaAPagar(c, v, hoje));
  const somaFalta = (v: VisaoDasContasAPagar) => daVisao(v).reduce((t, c) => t + c.faltaCentavos, 0);
  const quantas = (v: VisaoDasContasAPagar) => {
    const n = daVisao(v).length;
    return `${n} ${n === 1 ? "conta" : "contas"}`;
  };
  const podeLancar = dados?.podeMudar ?? false;
  const lancar = () => setLancando(true);
  const irPara = (v: VisaoDasContasAPagar) => setPrefs({ ...prefs, visao: v });

  const vazio = !dados
    ? null
    : todas.length === 0
      ? podeLancar
        ? "Nenhuma conta a pagar lançada ainda. Toque em Lançar conta para lançar a primeira (o boleto, a nota ou a conta de energia)."
        : "Nenhuma conta a pagar lançada ainda."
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
            <Botao onClick={lancar} data-testid="lancar-conta">
              <Icone nome="mais" />
              Lançar conta
            </Botao>
          )
        }
      />
      {dados && todas.length > 0 && (
        <NumerosDoPainel rotulo="Resumo das contas a pagar">
          <NumeroDoPainel id="atrasado" rotulo="Atrasado" icone="sino" valor={reais(somaFalta("atrasadas"))} apoio={quantas("atrasadas")} aoAbrir={() => irPara("atrasadas")} />
          <NumeroDoPainel id="hoje" rotulo="Vence hoje" icone="calendario" valor={reais(somaFalta("hoje"))} apoio={quantas("hoje")} aoAbrir={() => irPara("hoje")} />
          <NumeroDoPainel id="semana" rotulo="Próximos 7 dias" icone="dinheiro" valor={reais(somaFalta("semana"))} apoio={`até ${dataCurta(somarDias(hoje, 6))}`} aoAbrir={() => irPara("semana")} />
          <NumeroDoPainel id="a-aprovar" rotulo="A aprovar" icone="escudo" valor={String(daVisao("a_aprovar").length)} apoio="esperando um sócio" aoAbrir={() => irPara("a_aprovar")} />
        </NumerosDoPainel>
      )}
      {dados && todas.length > 0 && (
        <>
          <BarraDaLista direita={!celular && <BotaoColunas {...botaoColunas} />}>
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar conta" exemplo="Buscar, ex.: energia" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões das contas a pagar"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => irPara(v as VisaoDasContasAPagar)}
            visoes={VISOES_DAS_CONTAS_A_PAGAR.map((v) => ({ id: v, nome: NOME_DA_VISAO_DAS_CONTAS_A_PAGAR[v], contagem: filtradas.filter((c) => naVisaoDaContaAPagar(c, v, hoje)).length }))}
          />
        </>
      )}
      <EstadoDaLista id={ID_DA_LISTA} carregando={!dados && !erro} erro={dados ? "" : erro} textoCarregando="Carregando as contas a pagar…" aoTentarDeNovo={() => void carregar()} vazio={vazio}>
        {dados && erro && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void carregar()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo="Contas a pagar"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(c) => c.id}
            propsDaLinha={(c) => ({ "data-testid": `conta-a-pagar-${c.id}` })}
            cartao={(c) => (
              <CartaoQueAbre titulo={c.descricao} rotulo={rotuloDe(c)} aoAbrir={() => setAberta(c.id)}>
                <span>
                  Falta pagar: <strong>{reais(c.faltaCentavos)}</strong>
                  {c.proximoVencimento ? `, vence ${dataCurta(c.proximoVencimento)}` : ""}
                </span>
                <span className="lp-suave">
                  {c.fornecedor ? `${c.fornecedor}, ` : ""}
                  {c.categoria}
                </span>
                <SeloDaConta situacao={c.situacao} atrasada={atrasada(c)} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Contas a pagar"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(c) => c.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(c) => setAberta(c.id)}
              linhaAberta={aberta}
              propsDaLinha={(c) => ({ "data-testid": `conta-a-pagar-${c.id}` })}
            />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeLancar && <BotaoFlutuante rotulo="Lançar conta" aoClicar={lancar} />}
      {aberta !== null && <GavetaDaConta contaId={aberta} podeGerenciar={podeLancar} aoFechar={() => setAberta(null)} aoMudar={() => void carregar()} />}
      {lancando && (
        <FormularioDaConta
          aoFechar={() => setLancando(false)}
          aoGravar={(id) => {
            setLancando(false);
            void carregar();
            setAberta(id);
          }}
        />
      )}
    </div>
  );
}
