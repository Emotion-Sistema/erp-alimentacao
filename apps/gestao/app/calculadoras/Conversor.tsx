"use client";

/**
 * Conversor de unidades e embalagens (E32, decisão 0083), na gaveta da tela Calculadoras. As opções vêm do cadastro (as
 * unidades padrão e as embalagens ativas de cada ingrediente); a conta é feita no servidor, exata, e volta no formato comum:
 * o resultado, a conta passo a passo, de onde vieram os números e a marca "Simulação" quando a pessoa digita uma embalagem à
 * mão. Não grava nada.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { BaseDaUnidade, ResultadoDaCalculadora, UnidadeDoConversor } from "@erp/dominio/calculadoras";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo, Selecao } from "../Campo";
import { formatarDataHora } from "../formatar";
import { EstadoDaLista } from "../lista-padrao";
import { JanelaModal } from "../pecas/JanelaModal";
import { LinhaDoDetalhe, TopoDaGaveta } from "../painel/Painel";

type Ingrediente = { id: number; nome: string; base: BaseDaUnidade; embalagens: { codigo: string; nome: string; quantidadeBase: string }[] };
type Opcoes = { unidades: UnidadeDoConversor[]; ingredientes: Ingrediente[] };
type Opcao = { valor: string; texto: string; base: BaseDaUnidade | null };

const SIMULADA = "simulada";
const NOME_DA_FAMILIA: Record<BaseDaUnidade, string> = { g: "peso", ml: "volume", un: "unidades" };

export function Conversor({ aoFechar }: { aoFechar: () => void }) {
  const [opcoes, setOpcoes] = useState<Opcoes | null>(null);
  const [erroAoCarregar, setErroAoCarregar] = useState("");
  const [ingredienteId, setIngredienteId] = useState("");
  const [quantidade, setQuantidade] = useState("1");
  const [de, setDe] = useState("kg");
  const [para, setPara] = useState("g");
  const [simNome, setSimNome] = useState("");
  const [simQuantidade, setSimQuantidade] = useState("");
  const [simUnidade, setSimUnidade] = useState("un");
  const [resultado, setResultado] = useState<ResultadoDaCalculadora | null>(null);
  const [erro, setErro] = useState("");
  const [calculando, setCalculando] = useState(false);
  // Número do último pedido de conta: a resposta de um pedido antigo (feito antes de mudar um campo) é descartada.
  const pedido = useRef(0);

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
  const padrao = opcoes?.unidades ?? [];
  const baseDaSimulada = padrao.find((u) => u.codigo === simUnidade)?.base ?? null;
  // As unidades que valem: sem ingrediente, as padrão; com ingrediente, as da medida dele e as embalagens dele.
  const unidades: Opcao[] = useMemo(() => {
    const lista: Opcao[] = padrao.filter((u) => !ingrediente || u.base === ingrediente.base).map((u) => ({ valor: u.codigo, texto: u.nome, base: u.base }));
    for (const e of ingrediente?.embalagens ?? []) lista.push({ valor: e.codigo, texto: `${e.nome} (embalagem)`, base: ingrediente!.base });
    lista.push({ valor: SIMULADA, texto: "Embalagem simulada (digitar)", base: ingrediente?.base ?? baseDaSimulada });
    return lista;
  }, [padrao, ingrediente, baseDaSimulada]);
  const baseDe = unidades.find((u) => u.valor === de)?.base ?? null;
  // "Para" só mostra a mesma medida de "De" (quilo não vira litro).
  const unidadesPara = unidades.filter((u) => u.valor !== de && (baseDe === null || u.base === null || u.base === baseDe));
  // Se a medida de "De" mudou (outra unidade da embalagem simulada), "Para" volta para a primeira da mesma medida.
  const paraValido = unidadesPara.some((u) => u.valor === para) ? para : (unidadesPara[0]?.valor ?? para);
  const comSimulada = de === SIMULADA || paraValido === SIMULADA;
  const unidadesDaSimulada = padrao.filter((u) => !ingrediente || u.base === ingrediente.base).map((u) => ({ valor: u.codigo, texto: u.nome }));

  const mudou = () => {
    pedido.current++;
    setCalculando(false);
    setResultado(null);
    setErro("");
  };
  const escolherIngrediente = (id: string) => {
    setIngredienteId(id);
    const ing = opcoes?.ingredientes.find((i) => String(i.id) === id) ?? null;
    // Começa pela embalagem do ingrediente (o caso mais comum: "quanto dá 2 caixas?"), na unidade de medida dele.
    const primeira = ing?.embalagens[0]?.codigo;
    const daBase = padrao.filter((u) => !ing || u.base === ing.base);
    setDe(primeira ?? daBase[0]?.codigo ?? "kg");
    setPara(primeira ? (daBase[0]?.codigo ?? "g") : (daBase[1]?.codigo ?? "g"));
    if (ing && !daBase.some((u) => u.codigo === simUnidade)) setSimUnidade(daBase[0]?.codigo ?? "un");
    mudou();
  };
  const escolherDe = (v: string) => {
    setDe(v);
    const base = unidades.find((u) => u.valor === v)?.base ?? null;
    const atual = unidades.find((u) => u.valor === para);
    if (para === v || (base && atual?.base && atual.base !== base)) setPara(unidades.find((u) => u.valor !== v && u.base === base)?.valor ?? para);
    mudou();
  };

  const calcular = async (e?: FormEvent) => {
    e?.preventDefault();
    const este = ++pedido.current;
    setCalculando(true);
    setErro("");
    const r = await chamar<ResultadoDaCalculadora>("/api/calculadoras/conversor", "POST", {
      ingredienteId: ingrediente ? ingrediente.id : null,
      quantidade,
      de,
      para: paraValido,
      simulada: comSimulada ? { nome: simNome, quantidade: simQuantidade, unidade: simUnidade } : null,
    });
    if (este !== pedido.current) return;
    setCalculando(false);
    if (r.ok && r.dados) setResultado(r.dados);
    else {
      setResultado(null);
      setErro(r.mensagem);
    }
  };

  return (
    <JanelaModal
      titulo="Conversor de unidades e embalagens"
      tituloVisivel={<TopoDaGaveta olho="Calculadoras, Cozinha" titulo="Conversor de unidades e embalagens" />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="calculadora-aberta-conversor"
      rodape={
        <Botao type="submit" form="form-conversor" disabled={!opcoes || calculando}>
          {calculando ? "Calculando..." : "Calcular"}
        </Botao>
      }
    >
      {!opcoes ? (
        <EstadoDaLista carregando={!erroAoCarregar} erro={erroAoCarregar} vazio={null} textoCarregando="Carregando as unidades e as embalagens..." aoTentarDeNovo={() => void carregar()}>
          {null}
        </EstadoDaLista>
      ) : (
        <form id="form-conversor" className="pn-detalhe" onSubmit={(e) => void calcular(e)} noValidate>
          <p>Quanto dá uma quantidade em outra unidade, pelas conversões do cadastro. Escolha um ingrediente para usar as embalagens dele (caixa, saco, fardo).</p>
          <BotaoExemplos />
          <Selecao
            rotulo="Ingrediente (opcional)"
            explicacao="Sem ingrediente, só as unidades padrão. Com ingrediente, também as embalagens dele."
            exemplo="Leite integral: 1 caixa = 12 L"
            value={ingredienteId}
            onChange={(e) => escolherIngrediente(e.target.value)}
            opcoes={[{ valor: "", texto: "Nenhum: só as unidades padrão" }, ...opcoes.ingredientes.map((i) => ({ valor: String(i.id), texto: `${i.nome} (${NOME_DA_FAMILIA[i.base]})` }))]}
            data-testid="conversor-ingrediente"
          />
          <Campo
            rotulo="Quantidade"
            explicacao="Quanto você tem ou quer converter. Use vírgula para os decimais."
            exemplo="2,5"
            inputMode="decimal"
            autoComplete="off"
            value={quantidade}
            onChange={(e) => {
              setQuantidade(e.target.value);
              mudou();
            }}
            data-testid="conversor-quantidade"
          />
          <Selecao
            rotulo="De"
            explicacao="A unidade da quantidade acima."
            exemplo="caixa (embalagem)"
            value={de}
            onChange={(e) => escolherDe(e.target.value)}
            opcoes={unidades.map(({ valor, texto }) => ({ valor, texto }))}
            data-testid="conversor-de"
          />
          <Selecao
            rotulo="Para"
            explicacao="A unidade do resultado. Só aparecem as da mesma medida (peso, volume ou unidades)."
            exemplo="L"
            value={paraValido}
            onChange={(e) => {
              setPara(e.target.value);
              mudou();
            }}
            opcoes={unidadesPara.map(({ valor, texto }) => ({ valor, texto }))}
            data-testid="conversor-para"
          />
          {comSimulada && (
            <div className="pn-detalhe__parte">
              <h3>Embalagem simulada</h3>
              <p>Uma embalagem digitada à mão, só para esta conta: o cadastro não muda e o resultado sai marcado como simulação.</p>
              <Campo
                rotulo="Nome da embalagem"
                explicacao="Como você chama a embalagem."
                exemplo="caixa grande"
                maxLength={40}
                value={simNome}
                onChange={(e) => {
                  setSimNome(e.target.value);
                  mudou();
                }}
                data-testid="conversor-simulada-nome"
              />
              <Campo
                rotulo="Quanto vem nela"
                explicacao="A quantidade dentro de 1 embalagem, na unidade ao lado."
                exemplo="10"
                inputMode="decimal"
                autoComplete="off"
                value={simQuantidade}
                onChange={(e) => {
                  setSimQuantidade(e.target.value);
                  mudou();
                }}
                data-testid="conversor-simulada-quantidade"
              />
              <Selecao
                rotulo="Unidade do que vem nela"
                explicacao="Em que medida está a quantidade da embalagem."
                exemplo="L"
                value={simUnidade}
                onChange={(e) => {
                  setSimUnidade(e.target.value);
                  mudou();
                }}
                opcoes={unidadesDaSimulada}
                data-testid="conversor-simulada-unidade"
              />
            </div>
          )}
          {erro && (
            <Aviso tipo="perigo">
              {erro}
            </Aviso>
          )}
          {resultado && <ResultadoNaTela r={resultado} />}
        </form>
      )}
    </JanelaModal>
  );
}

/** O resultado no formato comum (decisão 0083): o valor, a conta, de onde vieram os números, quando e se é simulação. */
export function ResultadoNaTela({ r }: { r: ResultadoDaCalculadora }) {
  return (
    <section className="pn-detalhe__parte calc-conta" aria-live="polite" data-testid="resultado-da-calculadora" data-simulacao={r.simulacao ? "sim" : "nao"}>
      <h3>Resultado</h3>
      <div className="calc-resultado__selos">
        {r.simulacao ? <SeloDeSituacao situacao="atencao">Simulação</SeloDeSituacao> : <SeloDeSituacao situacao="ok">Números do sistema</SeloDeSituacao>}
      </div>
      <p className="pn-detalhe__valor" data-testid="resultado-valor">
        {r.valor}
      </p>
      <p>{r.frase}</p>
      <div>
        <h3>A conta</h3>
        {r.conta.map((p, i) => (
          <LinhaDoDetalhe key={i} nome={p.simulado ? `${p.texto} (simulação)` : p.texto} valor={p.valor} />
        ))}
      </div>
      <div>
        <h3>De onde vieram os números</h3>
        <ul className="calc-fontes">
          {r.fontes.map((f, i) => (
            <li key={i}>
              {f.nome}: {f.origem}
              {f.quando ? `, gravado em ${formatarDataHora(f.quando)}` : ""}
            </li>
          ))}
          {r.simulacao && r.numerosTrocados.map((t, i) => <li key={`t${i}`}>Trocado à mão: {t}</li>)}
        </ul>
      </div>
      {r.avisos.map((a, i) => (
        <Aviso key={i} tipo="atencao">
          {a}
        </Aviso>
      ))}
      <p>Calculado em {formatarDataHora(r.calculadoEm)}.</p>
    </section>
  );
}
