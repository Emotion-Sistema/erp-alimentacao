"use client";

/**
 * Contas (E21 parte 1; RC-13 §3a; RC-15 "valores a receber"; decisão 0044) na LISTA PADRÃO com gaveta (decisão 0042):
 * por enquanto, as contas a receber dos funcionários (as contas a pagar chegam numa próxima parte do financeiro).
 * - Só leitura da conta do funcionário da E17 (a mesma fonte: o saldo é o mesmo do caixa e de Minha conta).
 * - Visões: Devem (saldo aberto), Desligados com saldo (em destaque: o financeiro cobra na rescisão), Acima do aviso
 *   (passou do limite que o gerente define) e Todos.
 * - Fechamento do mês (chip Mês): saldo no início, o que comprou, o que pagou e o que ficou em aberto no fim do mês.
 * - A linha abre a gaveta com o extrato (compras com itens e desconto, e pagamentos).
 * O servidor confere financeiro.ver em cada leitura (gerente que não é sócio, caixa e supervisor: recusados).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais, type ExtratoDoFuncionario } from "@erp/dominio/caixa";
import { nomeDoMes, type ContaAReceber, type ContasAReceber as Dados } from "@erp/dominio/financeiro";
import { ExtratoDaConta } from "../caixa/funcionario/ExtratoDaConta";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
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
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { NumeroDoPainel, NumerosDoPainel } from "../painel/Painel";

const ID_DA_LISTA = "contas-a-receber";
const VISOES = ["devem", "desligados", "acima", "todos"] as const;
type VisaoDasContas = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDasContas, string> = { devem: "Devem", desligados: "Desligados com saldo", acima: "Acima do aviso", todos: "Todos" };
const PADRAO: PreferenciasDaLista<VisaoDasContas> = { visao: "devem", escondidas: ["ultima"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (c: ContaAReceber, v: VisaoDasContas) =>
  v === "todos" || (v === "devem" && c.saldoCentavos > 0) || (v === "desligados" && c.desligado && c.saldoCentavos > 0) || (v === "acima" && c.acimaDoAviso);

const mesAtual = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
}
/** Os últimos 12 meses para o chip (o atual é o "todos" do chip). */
const MESES = () => Array.from({ length: 11 }, (_, i) => somarMeses(mesAtual(), -(i + 1)));

function Selos({ c }: { c: ContaAReceber }) {
  return (
    <span className="ct-selos">
      {c.desligado && <SeloDeSituacao situacao={c.saldoCentavos > 0 ? "urgente" : "inativo"}>Desligado</SeloDeSituacao>}
      {c.acimaDoAviso && <SeloDeSituacao situacao="atencao">Acima do aviso</SeloDeSituacao>}
    </span>
  );
}

export function ContasAReceber({ usuarioId }: { usuarioId: number }) {
  const [mes, setMes] = useState("");
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<ContaAReceber | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`contas-a-receber.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (m: string, vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<Dados>(`/api/financeiro/funcionarios${m ? `?mes=${encodeURIComponent(m)}` : ""}`);
    if (!vivo()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(mes, () => vivo);
    return () => {
      vivo = false;
    };
  }, [mes, carregar]);

  const todas = dados?.contas ?? [];
  const filtradas = todas.filter((c) => achaNaBusca(busca, c.nome, c.login));
  const naAba = filtradas.filter((c) => naVisao(c, visao));
  const nomeDoMesEscolhido = dados ? nomeDoMes(dados.mes) : "";
  const fimTitulo = dados?.mesAberto ? "Até agora" : "Ficou em aberto";
  const abrir = (c: ContaAReceber) => setAberto(c);
  const rotuloDe = (c: ContaAReceber) => `Ver o extrato de ${c.nome}`;

  const todasAsColunas: ColunaDaLista<ContaAReceber>[] = [
    {
      id: "funcionario",
      titulo: "Funcionário",
      fixa: true,
      celula: (c) => <NomeQueAbre nome={c.nome} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)} detalhe={<Selos c={c} />} />,
      ordenar: (c) => c.nome,
    },
    { id: "saldo", titulo: "Deve hoje", alinhar: "fim", celula: (c) => <strong className="lp-numero">{reais(c.saldoCentavos)}</strong>, ordenar: (c) => c.saldoCentavos },
    { id: "inicio", titulo: "Início do mês", alinhar: "fim", celula: (c) => <span className="lp-numero">{reais(c.inicioDoMesCentavos)}</span>, ordenar: (c) => c.inicioDoMesCentavos },
    { id: "compras", titulo: "Comprou no mês", alinhar: "fim", celula: (c) => <span className="lp-numero">{reais(c.comprasNoMesCentavos)}</span>, ordenar: (c) => c.comprasNoMesCentavos },
    { id: "pagou", titulo: "Pagou no mês", alinhar: "fim", celula: (c) => <span className="lp-numero">{reais(c.pagouNoMesCentavos)}</span>, ordenar: (c) => c.pagouNoMesCentavos },
    { id: "fim", titulo: fimTitulo, alinhar: "fim", celula: (c) => <span className="lp-numero">{reais(c.fimDoMesCentavos)}</span>, ordenar: (c) => c.fimDoMesCentavos },
    {
      id: "ultima",
      titulo: "Última compra",
      escondidaPorPadrao: true,
      celula: (c) => <span className="lp-numero lp-suave">{c.ultimaCompraEm ? formatarDataHora(c.ultimaCompraEm) : "-"}</span>,
      ordenar: (c) => c.ultimaCompraEm,
    },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const soma = (f: (c: ContaAReceber) => number) => todas.reduce((t, c) => t + f(c), 0);
  const desligadosComSaldo = todas.filter((c) => c.desligado && c.saldoCentavos > 0);

  const vazio = !dados
    ? null
    : todas.length === 0
      ? "Nenhum funcionário comprou na conta ainda. Quando o caixa lançar uma compra na conta do funcionário, ela aparece aqui sozinha."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : visao === "devem"
            ? "Ninguém deve nada hoje. Toque em Todos para ver o histórico."
            : `Ninguém em "${NOME_DA_VISAO[visao]}". Toque em Todos para ver os outros.`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="contas-a-receber">
      <TopoDaLista
        titulo="Contas"
        intro="A receber dos funcionários: quanto cada um deve, o fechamento do mês e o extrato. Vem sozinho da conta do funcionário no caixa. As contas a pagar chegam numa próxima parte do financeiro."
      />
      {dados && todas.length > 0 && (
        <NumerosDoPainel rotulo="Resumo das contas">
          <NumeroDoPainel id="a-receber" rotulo="A receber hoje" icone="moeda" valor={reais(soma((c) => c.saldoCentavos))} apoio={`${todas.filter((c) => c.saldoCentavos > 0).length} com saldo aberto`} />
          <NumeroDoPainel
            id="fim-do-mes"
            rotulo={dados.mesAberto ? `Em aberto em ${nomeDoMesEscolhido}, até agora` : `Ficou em aberto em ${nomeDoMesEscolhido}`}
            icone="calendario"
            valor={reais(soma((c) => c.fimDoMesCentavos))}
            apoio={`comprou ${reais(soma((c) => c.comprasNoMesCentavos))}, pagou ${reais(soma((c) => c.pagouNoMesCentavos))}`}
          />
          <NumeroDoPainel
            id="desligados"
            rotulo="Desligados com saldo"
            icone="pessoas"
            valor={reais(desligadosComSaldo.reduce((t, c) => t + c.saldoCentavos, 0))}
            apoio={desligadosComSaldo.length === 1 ? "1 pessoa" : `${desligadosComSaldo.length} pessoas`}
          />
        </NumerosDoPainel>
      )}
      {dados && desligadosComSaldo.length > 0 && (
        <Aviso tipo="atencao" data-testid="aviso-desligados">
          {desligadosComSaldo.length === 1 ? "1 funcionário desligado ainda deve" : `${desligadosComSaldo.length} funcionários desligados ainda devem`}: {desligadosComSaldo.map((c) => `${c.nome} (${reais(c.saldoCentavos)})`).join(", ")}.
        </Aviso>
      )}
      {dados && todas.length > 0 && (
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar funcionário" exemplo="Buscar, ex.: Ana" />
            <ChipDeFiltro rotulo="Mês" todosTexto={`Este mês (${nomeDoMes(mesAtual())})`} opcoes={MESES().map((m) => ({ valor: m, texto: nomeDoMes(m) }))} valor={mes} aoMudar={setMes} />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões das contas"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDasContas })}
            visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtradas.filter((c) => naVisao(c, v)).length }))}
          />
          <p className="lp-suave ct-resumo">
            Os sócios, o administrador e o financeiro recebem um aviso quando a conta passa de {reais(dados.limiteDoAvisoCentavos)} (os sócios mudam o valor em Configurações, Caixa). Mês: {nomeDoMesEscolhido}.
          </p>
        </>
      )}
      <EstadoDaLista id={ID_DA_LISTA} carregando={!dados && !erro} erro={dados ? "" : erro} textoCarregando="Carregando as contas…" aoTentarDeNovo={() => void carregar(mes)} vazio={vazio}>
        {dados && erro && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void carregar(mes)}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo="Contas a receber dos funcionários"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(c) => c.funcionarioId}
            propsDaLinha={(c) => ({ "data-testid": `conta-${c.funcionarioId}` })}
            cartao={(c) => (
              <CartaoQueAbre titulo={c.nome} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)}>
                <span>
                  Deve hoje: <strong>{reais(c.saldoCentavos)}</strong>
                </span>
                <span className="lp-suave">
                  {nomeDoMesEscolhido}: comprou {reais(c.comprasNoMesCentavos)}, pagou {reais(c.pagouNoMesCentavos)}. {fimTitulo}: {reais(c.fimDoMesCentavos)}.
                </span>
                <Selos c={c} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Contas a receber dos funcionários"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(c) => c.funcionarioId}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto?.funcionarioId ?? null}
              propsDaLinha={(c) => ({ "data-testid": `conta-${c.funcionarioId}` })}
            />
          </div>
        )}
      </EstadoDaLista>
      {aberto && <GavetaDoExtrato conta={aberto} aoFechar={() => setAberto(null)} />}
    </div>
  );
}

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

function GavetaDoExtrato({ conta, aoFechar }: { conta: ContaAReceber; aoFechar: () => void }) {
  const [e, setE] = useState<ExtratoDoFuncionario | null>(null);
  const [erro, setErro] = useState("");
  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<ExtratoDoFuncionario>(`/api/financeiro/funcionarios/extrato?id=${conta.funcionarioId}`);
    if (r.ok && r.dados) setE(r.dados);
    else setErro(r.mensagem);
  }, [conta.funcionarioId]);
  useEffect(() => {
    void ler();
  }, [ler]);
  return (
    <JanelaModal
      titulo={`Extrato de ${conta.nome}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-extrato"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Conta do funcionário</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{conta.nome}</span>
            <span className="cad-gaveta__sub">Deve hoje: {reais(conta.saldoCentavos)}</span>
          </span>
        </>
      }
      rodape={<Fechar />}
    >
      <div className="pn-detalhe">
        <Selos c={conta} />
        {conta.desligado && conta.saldoCentavos > 0 && (
          <Aviso tipo="atencao">Desligado{conta.desligadoEm ? ` em ${formatarDataHora(conta.desligadoEm)}` : ""} com saldo aberto: combine o acerto (o desconto em folha só com o contador).</Aviso>
        )}
        {!e && !erro && <p className="hor-vazio">Carregando o extrato…</p>}
        {erro && (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void ler()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {e && <ExtratoDaConta extrato={e} />}
      </div>
    </JanelaModal>
  );
}
