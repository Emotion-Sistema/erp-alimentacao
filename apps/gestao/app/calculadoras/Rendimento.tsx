"use client";

/**
 * Rendimento (E32 PR 2, decisão 0083, H4), na gaveta da tela Calculadoras: fator de correção (peso bruto ÷ peso limpo) e de
 * cocção (peso cru ÷ peso pronto), com os pesos que a cozinha mediu, e o custo real do ingrediente limpo e pronto. Os R$ só
 * aparecem para quem vê custos (`comValores`; o servidor nem lê o custo para os outros). Só calcula: o cadastro não muda.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { baseDoCustoDoRendimento, type BaseDaUnidade, type UnidadeDoConversor } from "@erp/dominio/calculadoras";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo, Selecao } from "../Campo";
import { EstadoDaLista } from "../lista-padrao";
import { JanelaModal } from "../pecas/JanelaModal";
import { TopoDaGaveta } from "../painel/Painel";
import { ResultadoNaTela } from "./ResultadoNaTela";
import { usarConta } from "./usarConta";

type Ingrediente = { id: number; nome: string; base: BaseDaUnidade };
type Opcoes = { unidades: UnidadeDoConversor[]; ingredientes: Ingrediente[] };
type Peso = "bruto" | "limpo" | "cru" | "pronto";
const PESOS: { id: Peso; rotulo: string; explicacao: string; exemplo: string }[] = [
  { id: "bruto", rotulo: "Peso bruto", explicacao: "Como o ingrediente chega, antes de limpar (com casca, osso, talo).", exemplo: "1 kg" },
  { id: "limpo", rotulo: "Peso limpo", explicacao: "O que sobrou pronto para usar, depois de limpar.", exemplo: "800 g" },
  { id: "cru", rotulo: "Peso cru", explicacao: "Antes de cozinhar (normalmente o limpo).", exemplo: "500 g" },
  { id: "pronto", rotulo: "Peso pronto", explicacao: "Depois de cozinhar, assar ou fritar.", exemplo: "1,25 kg" },
];
const NOME_DA_FAMILIA: Record<BaseDaUnidade, string> = { g: "peso", ml: "volume", un: "unidades" };
const REFERENCIA: Record<BaseDaUnidade, string> = { g: "kg", ml: "L", un: "un" };

export function Rendimento({ aoFechar, comValores }: { aoFechar: () => void; comValores: boolean }) {
  const [opcoes, setOpcoes] = useState<Opcoes | null>(null);
  const [erroAoCarregar, setErroAoCarregar] = useState("");
  const [ingredienteId, setIngredienteId] = useState("");
  const [valores, setValores] = useState<Record<Peso, string>>({ bruto: "", limpo: "", cru: "", pronto: "" });
  const [unidades, setUnidades] = useState<Record<Peso, string>>({ bruto: "kg", limpo: "g", cru: "g", pronto: "g" });
  const [custo, setCusto] = useState("");
  const conta = usarConta("/api/calculadoras/rendimento");

  const carregar = async () => {
    setErroAoCarregar("");
    const r = await chamar<Opcoes>("/api/calculadoras/conversor");
    if (r.ok && r.dados) setOpcoes(r.dados);
    else setErroAoCarregar(r.mensagem);
  };
  useEffect(() => {
    void carregar();
  }, []);

  const ingrediente = opcoes?.ingredientes.find((i) => String(i.id) === ingredienteId) ?? null;
  const daMedida = (opcoes?.unidades ?? []).filter((u) => !ingrediente || u.base === ingrediente.base);
  // A mesma regra do servidor (PR 718, L2): a medida do ingrediente ou a do primeiro peso preenchido.
  const pesosNaOrdem = (["bruto", "limpo", "cru", "pronto"] as const).map((p) => ({ quantidade: valores[p], unidade: unidades[p] }));
  const baseDoCusto: BaseDaUnidade = baseDoCustoDoRendimento(ingrediente?.base ?? null, pesosNaOrdem);
  const escolherIngrediente = (id: string) => {
    setIngredienteId(id);
    const ing = opcoes?.ingredientes.find((i) => String(i.id) === id);
    // A unidade de cada peso passa para a medida do ingrediente (kg e g para peso, L e ml para volume, un para unidades).
    if (ing) {
      const lista = (opcoes?.unidades ?? []).filter((u) => u.base === ing.base);
      const maior = lista[0]?.codigo ?? "un";
      const menor = lista[1]?.codigo ?? maior;
      setUnidades({ bruto: maior, limpo: menor, cru: menor, pronto: menor });
    }
    conta.mudou();
  };
  const calcular = (e: FormEvent) => {
    e.preventDefault();
    const peso = (p: Peso) => (valores[p].trim() ? { quantidade: valores[p], unidade: unidades[p] } : null);
    void conta.calcular({
      ingredienteId: ingrediente ? ingrediente.id : null,
      bruto: peso("bruto"),
      limpo: peso("limpo"),
      cru: peso("cru"),
      pronto: peso("pronto"),
      custoSimulado: comValores && custo.trim() ? custo : null,
    });
  };

  const campoDoPeso = (p: (typeof PESOS)[number]) => (
    <div key={p.id} className="calc-peso">
      <Campo
        rotulo={p.rotulo}
        explicacao={p.explicacao}
        exemplo={p.exemplo}
        inputMode="decimal"
        autoComplete="off"
        value={valores[p.id]}
        onChange={(e) => {
          setValores({ ...valores, [p.id]: e.target.value });
          conta.mudou();
        }}
        data-testid={`rendimento-${p.id}`}
      />
      <Selecao
        rotulo={`Unidade do ${p.rotulo.toLowerCase()}`}
        explicacao="A unidade em que você pesou."
        exemplo="kg"
        value={unidades[p.id]}
        onChange={(e) => {
          setUnidades({ ...unidades, [p.id]: e.target.value });
          conta.mudou();
        }}
        opcoes={daMedida.map((u) => ({ valor: u.codigo, texto: u.nome }))}
        data-testid={`rendimento-${p.id}-unidade`}
      />
    </div>
  );

  return (
    <JanelaModal
      titulo="Rendimento (fator de correção e de cocção)"
      tituloVisivel={<TopoDaGaveta olho="Calculadoras, Cozinha" titulo="Rendimento" />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="calculadora-aberta-rendimento"
      rodape={
        <Botao type="submit" form="form-rendimento" disabled={!opcoes || conta.calculando}>
          {conta.calculando ? "Calculando..." : "Calcular"}
        </Botao>
      }
    >
      {!opcoes ? (
        <EstadoDaLista carregando={!erroAoCarregar} erro={erroAoCarregar} vazio={null} textoCarregando="Carregando os ingredientes..." aoTentarDeNovo={() => void carregar()}>
          {null}
        </EstadoDaLista>
      ) : (
        <form id="form-rendimento" className="pn-detalhe" onSubmit={calcular} noValidate>
          <p>Quanto sobra depois de limpar e de cozinhar, pelos pesos que a cozinha mediu. Preencha a limpeza, o cozimento ou os dois. Só calcula: o cadastro não muda.</p>
          <BotaoExemplos />
          <Selecao
            rotulo="Ingrediente (opcional)"
            explicacao={comValores ? "Com o ingrediente, a conta mostra também o custo real dele, limpo e pronto." : "O ingrediente que você pesou (para conferir a medida)."}
            exemplo="Batata"
            value={ingredienteId}
            onChange={(e) => escolherIngrediente(e.target.value)}
            opcoes={[{ valor: "", texto: "Nenhum" }, ...opcoes.ingredientes.map((i) => ({ valor: String(i.id), texto: `${i.nome} (${NOME_DA_FAMILIA[i.base]})` }))]}
            data-testid="rendimento-ingrediente"
          />
          <div className="pn-detalhe__parte">
            <h3>Limpeza (fator de correção)</h3>
            {PESOS.slice(0, 2).map(campoDoPeso)}
          </div>
          <div className="pn-detalhe__parte">
            <h3>Cozimento (fator de cocção)</h3>
            {PESOS.slice(2).map(campoDoPeso)}
          </div>
          {comValores && (
            <div className="pn-detalhe__parte">
              <h3>Custo para simular (opcional)</h3>
              <Campo
                rotulo={`Custo comprado (R$ por ${REFERENCIA[baseDoCusto]})`}
                explicacao="Deixe vazio para usar o custo de referência do cadastro. Com um valor, a conta vira simulação."
                exemplo="12,50"
                inputMode="decimal"
                autoComplete="off"
                prefixo="R$"
                value={custo}
                onChange={(e) => {
                  setCusto(e.target.value);
                  conta.mudou();
                }}
                data-testid="rendimento-custo"
              />
            </div>
          )}
          {conta.erro && <Aviso tipo="perigo">{conta.erro}</Aviso>}
          {conta.resultado && <ResultadoNaTela r={conta.resultado} />}
        </form>
      )}
    </JanelaModal>
  );
}
