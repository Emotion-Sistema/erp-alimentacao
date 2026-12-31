"use client";

/**
 * Valores a receber (E30 PR 12; decisão 0079, adendo do PR 11, D71 a D85; H16 com a resposta R4; H25): duas abas, no visual
 * Balcão (decisão 0042):
 * - **Agenda** (painel): o que cai em cada dia e em cada forma (bruto, taxa e líquido), o que está sem taxa à parte e em
 *   destaque, o que o sistema ainda está calculando, e as faturas das empresas e a conta dos funcionários;
 * - **Taxas do cartão** (lista padrão com gaveta): o cadastro manual das taxas, em versões (nada se apaga).
 * Ver com `financeiro.ver`; cadastrar e mudar com `financeiro.gerenciar` (`podeGerenciar` do servidor). `?aba=taxas` abre na aba
 * das taxas. O servidor confere a permissão em cada leitura e gravação; a tela só esconde o que a pessoa não pode.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import type { CadastroDasTaxas, TaxaCadastrada, ValoresAReceber as Leitura } from "@erp/dominio/valores-a-receber";
import { chamar } from "../../chamar";
import { hojeNaLoja, horaNaLoja } from "../../formatar";
import { EstadoDaLista, TopoDaLista, usarCelular, BotaoFlutuante } from "../../lista-padrao";
import { Abas } from "../../pecas/Abas";
import { Agenda, datasDoPeriodo, type Periodo } from "./Agenda";
import { FormularioDaTaxa, type RegraInicial } from "./FormularioDaTaxa";
import { GavetaDaTaxa } from "./GavetaDaTaxa";
import { ListaDasTaxas } from "./ListaDasTaxas";

type Aba = "agenda" | "taxas";

export function ValoresAReceber({ usuarioId }: { usuarioId: number }) {
  const [aba, setAba] = useState<Aba>("agenda");
  const [periodo, setPeriodo] = useState<Periodo>("proximos45");
  const [dados, setDados] = useState<Leitura | null>(null);
  const [erro, setErro] = useState("");
  const [cadastro, setCadastro] = useState<CadastroDasTaxas | null>(null);
  const [erroDasTaxas, setErroDasTaxas] = useState("");
  const [taxaAberta, setTaxaAberta] = useState<number | null>(null);
  /** O formulário de cadastrar aberto, com a regra já escolhida (o que está sem taxa) ou não. */
  const [cadastrando, setCadastrando] = useState<{ inicial: RegraInicial | null } | null>(null);
  const celular = usarCelular();
  /** Só a leitura mais nova vale (trocar de período depressa não deixa a resposta velha por cima); o mesmo nas taxas (L4). */
  const leitura = useRef(0);
  const leituraDasTaxas = useRef(0);
  /** A hora da última leitura que deu certo (com a falha da seguinte, os números na tela são dela; revisão do PR 792, M2). */
  const [lidoEm, setLidoEm] = useState<Date | null>(null);

  const lerValores = useCallback(async (p: Periodo) => {
    const n = ++leitura.current;
    setErro("");
    const { de, ate } = datasDoPeriodo(p, hojeNaLoja());
    const r = await chamar<Leitura>(`/api/financeiro/valores-a-receber?de=${de}&ate=${ate}`);
    if (n !== leitura.current) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setLidoEm(new Date());
    } else setErro(r.mensagem);
  }, []);
  const lerTaxas = useCallback(async () => {
    const n = ++leituraDasTaxas.current;
    setErroDasTaxas("");
    const r = await chamar<CadastroDasTaxas>("/api/financeiro/taxas");
    // A resposta atrasada de uma leitura anterior não passa por cima da mais nova (revisão do PR 792, L4).
    if (n !== leituraDasTaxas.current) return;
    if (r.ok && r.dados) setCadastro(r.dados);
    else setErroDasTaxas(r.mensagem);
  }, []);
  useEffect(() => {
    if (new URL(window.location.href).searchParams.get("aba") === "taxas") setAba("taxas");
    void lerTaxas();
  }, [lerTaxas]);
  useEffect(() => {
    void lerValores(periodo);
    return () => {
      leitura.current++;
    };
  }, [lerValores, periodo]);
  /** Depois de gravar ou de uma falha: as taxas e a agenda lidas de novo (o calculando aparece na hora). */
  const lerTudo = () => {
    void lerTaxas();
    void lerValores(periodo);
  };
  const trocarAba = (a: Aba) => {
    setAba(a);
    window.history.replaceState(null, "", a === "taxas" ? "?aba=taxas" : window.location.pathname);
  };

  const podeGerenciar = cadastro?.podeGerenciar ?? false;
  const taxas = cadastro?.taxas ?? [];
  const taxa = taxas.find((t) => t.id === taxaAberta) ?? null;
  const cadastrar = (inicial: RegraInicial | null = null) => setCadastrando({ inicial });
  const abrirTaxa = (id: number) => {
    setCadastrando(null);
    setTaxaAberta(id);
  };
  const aoGravarTaxa = (t: TaxaCadastrada) => {
    setCadastro((c) => (c ? { ...c, taxas: c.taxas.some((x) => x.id === t.id) ? c.taxas.map((x) => (x.id === t.id ? t : x)) : [...c.taxas, t] } : c));
    lerTudo();
  };

  return (
    <div className="hor-tela" data-testid="valores-a-receber">
      <TopoDaLista
        titulo="Valores a receber"
        intro="O que vai cair de cada venda no cartão (bruto, taxa e líquido), pela taxa cadastrada à mão, e as faturas das empresas e a conta dos funcionários."
        acoes={
          podeGerenciar &&
          !celular && (
            <Botao onClick={() => cadastrar()} data-testid="cadastrar-taxa" variante={taxaAberta !== null || cadastrando ? "secundario" : "primario"}>
              <Icone nome="mais" />
              Cadastrar taxa
            </Botao>
          )
        }
      />
      <Abas
        rotulo="Partes da tela Valores a receber"
        abas={[
          { valor: "agenda", texto: "Agenda" },
          { valor: "taxas", texto: `Taxas do cartão${cadastro ? ` (${taxas.length})` : ""}` },
        ]}
        atual={aba}
        aoTrocar={trocarAba}
      >
        {aba === "agenda" ? (
          dados && cadastro ? (
            <>
            {(erro || erroDasTaxas) && (
              <Aviso tipo="perigo" data-testid="erro-com-dados-anteriores">
                Não deu para ler de novo: {erro || erroDasTaxas} Os números abaixo são da leitura anterior
                {lidoEm ? `, das ${horaNaLoja(lidoEm)}` : ""}, e podem estar desatualizados.{" "}
                <Botao variante="secundario" onClick={lerTudo} data-testid="tentar-de-novo">
                  Tentar de novo
                </Botao>
              </Aviso>
            )}
            <Agenda
              dados={dados}
              taxas={taxas}
              periodo={periodo}
              podeGerenciar={podeGerenciar}
              aoEscolherPeriodo={setPeriodo}
              aoCadastrar={cadastrar}
              aoAbrirTaxa={abrirTaxa}
              aoLerDeNovo={lerTudo}
            />
            </>
          ) : (
            <EstadoDaLista carregando={!erro && !erroDasTaxas} erro={erro || erroDasTaxas} vazio={null} textoCarregando="Carregando os valores a receber…" aoTentarDeNovo={lerTudo}>
              {null}
            </EstadoDaLista>
          )
        ) : (
          <ListaDasTaxas
            usuarioId={usuarioId}
            taxas={cadastro?.taxas ?? null}
            erro={erroDasTaxas}
            podeGerenciar={podeGerenciar}
            formularioAberto={cadastrando !== null}
            aberta={taxaAberta}
            aoAbrir={abrirTaxa}
            aoConferirCadastro={() => cadastrar()}
            aoTentarDeNovo={() => void lerTaxas()}
          />
        )}
      </Abas>
      {celular && podeGerenciar && <BotaoFlutuante rotulo="Cadastrar taxa" aoClicar={() => cadastrar()} />}
      {taxa && (
        <GavetaDaTaxa
          key={taxa.id}
          taxa={taxa}
          usuarioId={usuarioId}
          podeGerenciar={podeGerenciar}
          aoFechar={() => setTaxaAberta(null)}
          aoMudar={(t) => (t ? aoGravarTaxa(t) : lerTudo())}
        />
      )}
      {cadastrando && (
        <FormularioDaTaxa
          usuarioId={usuarioId}
          inicial={cadastrando.inicial}
          aoFechar={() => setCadastrando(null)}
          aoFalhar={lerTudo}
          aoAbrirTaxa={abrirTaxa}
          aoGravar={(t) => {
            setCadastrando(null);
            aoGravarTaxa(t);
            setTaxaAberta(t.id);
          }}
        />
      )}
    </div>
  );
}
