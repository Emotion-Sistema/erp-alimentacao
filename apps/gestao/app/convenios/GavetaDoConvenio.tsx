"use client";

/**
 * Gaveta do convênio (E21 parte 4, decisão 0047): as 6 escolhas do acordo com a empresa, a lista de pessoas e o histórico.
 * Abas: Acordo (empresa e vigência), Regras (1 desconto, 2 o que vale, 6 canais), Caixa e pagamento (3 identificação,
 * 4 quem paga, 5 limite), Pessoas e Histórico. Salvar passa por "Revisar" (o resumo da versão nova e, na mudança, o
 * motivo, que fica no histórico). A lista de pessoas grava na hora, pessoa por pessoa ou colada. CPF e código nunca voltam
 * inteiros: a tela mostra só o final. O servidor confere tudo de novo.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  CANAIS_DO_CONVENIO,
  convenioForaDaLojaOnline,
  DIAS_CURTOS,
  DIAS_DA_SEMANA,
  IDENTIFICACOES,
  NOME_DA_IDENTIFICACAO,
  NOME_DE_QUEM_PAGA,
  NOME_DO_CANAL_DO_CONVENIO,
  QUEM_PAGA,
  resumoDasRegras,
  UNIDADES_ONLINE_MAXIMO,
  type CanalDoConvenio,
  type DetalheDoConvenio,
  type IdentificacaoDoConvenio,
  type PessoaDoConvenio,
  type QuemPaga,
  type RegrasDoConvenio,
} from "@erp/dominio/convenios";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { reais } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto, Campo, Grupo, Marcador, OpcaoDoGrupo, Selecao } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { formatarDataHora } from "../formatar";
import { AbasDaGaveta, PainelDaAba } from "../lista-padrao";
import { SeloDoConvenio } from "./Convenios";

type Aba = "acordo" | "regras" | "caixa" | "pessoas" | "historico";
type Categoria = { id: number; nome: string; ativo: boolean };

const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const emTexto = (c: number) => reais(c).replace("R$ ", "");

type Formulario = {
  empresa: string;
  cnpj: string;
  contato: string;
  ativo: boolean;
  vigenciaInicio: string;
  vigenciaFim: string;
  descontoTipo: "porcento" | "valor";
  porcento: string;
  valor: string;
  todos: boolean;
  categorias: number[];
  dias: number[];
  comHorario: boolean;
  inicio: string;
  fim: string;
  identificacao: IdentificacaoDoConvenio;
  quemPaga: QuemPaga;
  comLimite: boolean;
  limitePeriodo: "dia" | "mes";
  limiteTipo: "valor" | "quantidade";
  limiteValor: string;
  canais: CanalDoConvenio[];
  /** Unidades com convênio por pedido online (H13 da 0059). */
  unidadesOnline: string;
};

const VAZIO: Formulario = {
  empresa: "",
  cnpj: "",
  contato: "",
  ativo: true,
  vigenciaInicio: hoje(),
  vigenciaFim: "",
  descontoTipo: "porcento",
  porcento: "",
  valor: "",
  todos: true,
  categorias: [],
  dias: [1, 2, 3, 4, 5],
  comHorario: false,
  inicio: "11:00",
  fim: "15:00",
  identificacao: "cpf",
  quemPaga: "pessoa",
  comLimite: false,
  limitePeriodo: "dia",
  limiteTipo: "valor",
  limiteValor: "",
  canais: ["salao", "balcao", "retirada"],
  unidadesOnline: "1",
};

function doConvenio(c: DetalheDoConvenio): Formulario {
  return {
    empresa: c.empresa,
    cnpj: c.cnpj ?? "",
    contato: c.contato ?? "",
    ativo: c.ativo,
    vigenciaInicio: c.vigenciaInicio,
    vigenciaFim: c.vigenciaFim ?? "",
    descontoTipo: c.desconto.tipo,
    porcento: c.desconto.tipo === "porcento" ? String(c.desconto.porcento) : "",
    valor: c.desconto.tipo === "valor" ? emTexto(c.desconto.valorCentavos) : "",
    todos: c.categorias === null,
    categorias: c.categorias ?? [],
    dias: c.dias,
    comHorario: c.horario !== null,
    inicio: c.horario?.inicio ?? "11:00",
    fim: c.horario?.fim ?? "15:00",
    identificacao: c.identificacao,
    quemPaga: c.quemPaga,
    comLimite: c.limite !== null,
    limitePeriodo: c.limite?.periodo ?? "dia",
    limiteTipo: c.limite?.tipo ?? "valor",
    limiteValor: c.limite ? (c.limite.tipo === "valor" ? emTexto(c.limite.valor) : String(c.limite.valor)) : "",
    canais: c.canais,
    unidadesOnline: String(c.unidadesOnline),
  };
}

/** As regras do formulário, como o servidor recebe; ou o erro em texto e a aba onde ele está. */
function regrasDoFormulario(f: Formulario): { regras: RegrasDoConvenio } | { erro: string; aba: Aba } {
  if (f.empresa.trim().length < 2) return { erro: "Digite o nome da empresa.", aba: "acordo" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.vigenciaInicio)) return { erro: "Escolha a data de início do convênio.", aba: "acordo" };
  let desconto: RegrasDoConvenio["desconto"];
  if (f.descontoTipo === "porcento") {
    const p = Number(f.porcento.trim());
    if (!/^\d{1,3}$/.test(f.porcento.trim()) || p < 1 || p > 100) return { erro: "Percentual do desconto: um número inteiro de 1 a 100.", aba: "regras" };
    desconto = { tipo: "porcento", porcento: p };
  } else {
    const v = centavosDoTexto(f.valor);
    if (!v) return { erro: "Digite o valor do desconto em reais, como 5,00.", aba: "regras" };
    desconto = { tipo: "valor", valorCentavos: v };
  }
  if (!f.todos && f.categorias.length === 0) return { erro: "Escolha as categorias que valem (ou todos os produtos).", aba: "regras" };
  if (f.dias.length === 0) return { erro: "Escolha pelo menos um dia da semana.", aba: "regras" };
  if (f.comHorario && !(f.inicio < f.fim)) return { erro: "O horário termina depois de começar.", aba: "regras" };
  if (f.canais.length === 0) return { erro: "Escolha pelo menos um canal.", aba: "regras" };
  let limite: RegrasDoConvenio["limite"] = null;
  if (f.comLimite) {
    const v = f.limiteTipo === "valor" ? centavosDoTexto(f.limiteValor) : /^\d{1,6}$/.test(f.limiteValor.trim()) ? Number(f.limiteValor.trim()) : null;
    if (!v) return { erro: f.limiteTipo === "valor" ? "Digite o limite em reais, como 30,00." : "Digite quantas compras valem no limite.", aba: "caixa" };
    limite = { periodo: f.limitePeriodo, tipo: f.limiteTipo, valor: v };
  }
  const unidadesOnline = /^\d{1,2}$/.test(f.unidadesOnline.trim()) ? Number(f.unidadesOnline.trim()) : 0;
  if (unidadesOnline < 1 || unidadesOnline > UNIDADES_ONLINE_MAXIMO) return { erro: `Unidades por pedido online: de 1 a ${UNIDADES_ONLINE_MAXIMO}.`, aba: "caixa" };
  return {
    regras: {
      empresa: f.empresa.trim(),
      cnpj: f.cnpj.trim() || null,
      contato: f.contato.trim() || null,
      ativo: f.ativo,
      vigenciaInicio: f.vigenciaInicio,
      vigenciaFim: f.vigenciaFim || null,
      desconto,
      categorias: f.todos ? null : [...f.categorias].sort((a, b) => a - b),
      dias: [...f.dias].sort((a, b) => a - b),
      horario: f.comHorario ? { inicio: f.inicio, fim: f.fim } : null,
      identificacao: f.identificacao,
      quemPaga: f.quemPaga,
      limite,
      canais: CANAIS_DO_CONVENIO.filter((c) => f.canais.includes(c)),
      unidadesOnline,
    },
  };
}

const alternar = <T,>(lista: T[], v: T, marcado: boolean) => (marcado ? [...new Set([...lista, v])] : lista.filter((x) => x !== v));

function BotaoCancelar({ texto = "Cancelar" }: { texto?: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      {texto}
    </Botao>
  );
}

export function GavetaDoConvenio({
  convenioId,
  aoFechar,
  aoSalvo,
  aoMudarPessoas,
}: {
  convenioId: number | null;
  aoFechar: () => void;
  aoSalvo: (c: DetalheDoConvenio, texto: string) => void;
  aoMudarPessoas: () => void;
}) {
  const prefixo = useId().replace(/:/g, "");
  const idDoForm = `${prefixo}-form`;
  const [aba, setAba] = useState<Aba>("acordo");
  const [detalhe, setDetalhe] = useState<DetalheDoConvenio | null>(null);
  const [f, setF] = useState<Formulario>(VAZIO);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [erro, setErro] = useState("");
  const [erroAoLer, setErroAoLer] = useState("");
  const [sujo, setSujo] = useState(false);
  const [revisando, setRevisando] = useState<RegrasDoConvenio | null>(null);
  const [motivo, setMotivo] = useState("");
  const [gravando, setGravando] = useState(false);

  const ler = useCallback(async () => {
    setErroAoLer("");
    const [c, cats] = await Promise.all([convenioId ? chamar<DetalheDoConvenio>(`/api/convenios/convenio?id=${convenioId}`) : Promise.resolve(null), chamar<Categoria[]>("/api/cadastros/categorias")]);
    if (cats.ok && cats.dados) setCategorias(cats.dados);
    if (c) {
      if (c.ok && c.dados) {
        setDetalhe(c.dados);
        setF(doConvenio(c.dados));
      } else setErroAoLer(c.mensagem);
    }
  }, [convenioId]);
  useEffect(() => {
    void ler();
  }, [ler]);

  const mudar = (p: Partial<Formulario>) => {
    setF((x) => ({ ...x, ...p }));
    setSujo(true);
  };

  function revisar(e?: FormEvent) {
    e?.preventDefault();
    setErro("");
    const r = regrasDoFormulario(f);
    if ("erro" in r) {
      setAba(r.aba);
      return setErro(r.erro);
    }
    setMotivo("");
    setRevisando(r.regras);
  }

  async function salvar() {
    if (!revisando) return;
    setErro("");
    if (detalhe && motivo.trim().length < 3) return setErro("Escreva o motivo da mudança (fica no histórico).");
    setGravando(true);
    const r = await chamar<DetalheDoConvenio>("/api/convenios", "POST", { ...(detalhe ? { id: detalhe.id, motivo: motivo.trim() } : {}), regras: revisando });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setSujo(false);
    setRevisando(null);
    setDetalhe(r.dados);
    setF(doConvenio(r.dados));
    aoSalvo(r.dados, detalhe ? (r.dados.versao === detalhe.versao ? "Nada mudou." : `Convênio de ${r.dados.empresa} atualizado (versão ${r.dados.versao}).`) : `Convênio de ${r.dados.empresa} criado. Agora cadastre as pessoas na aba Pessoas.`);
  }

  const nomesDasCategorias = categorias.filter((c) => revisando?.categorias?.includes(c.id)).map((c) => c.nome);
  const abas: { id: Aba; nome: string }[] = [
    { id: "acordo", nome: "Acordo" },
    { id: "regras", nome: "Regras" },
    { id: "caixa", nome: "Caixa e pagamento" },
    ...(detalhe
      ? [
          { id: "pessoas" as const, nome: `Pessoas (${detalhe.pessoasAtivas})` },
          { id: "historico" as const, nome: "Histórico" },
        ]
      : []),
  ];
  const editavel = aba === "acordo" || aba === "regras" || aba === "caixa";

  return (
    <JanelaModal
      titulo={detalhe ? `Convênio de ${detalhe.empresa}` : "Novo convênio"}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{detalhe ? "Convênio" : "Novo convênio"}</span>
          {detalhe && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{detalhe.empresa}</span>
              <span className="cad-gaveta__sub">
                Versão {detalhe.versao} <SeloDoConvenio situacao={detalhe.situacao} />
              </span>
            </span>
          )}
        </>
      }
      topo={revisando ? undefined : <AbasDaGaveta abas={abas} atual={aba} aoEscolher={(a) => (setErro(""), setAba(a as Aba))} prefixo={prefixo} />}
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          {revisando ? (
            <>
              <Botao variante="secundario" onClick={() => (setErro(""), setRevisando(null))}>
                Voltar
              </Botao>
              <Botao onClick={() => void salvar()} disabled={gravando} data-testid="confirmar-convenio">
                <Icone nome="ok" />
                {gravando ? "Salvando..." : detalhe ? "Salvar a versão nova" : "Criar o convênio"}
              </Botao>
            </>
          ) : (
            <>
              <BotaoCancelar texto={editavel ? "Cancelar" : "Fechar"} />
              {editavel && (
                <Botao type="submit" form={idDoForm} data-testid="revisar-convenio">
                  Revisar e salvar
                </Botao>
              )}
            </>
          )}
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-convenio"
    >
      {erroAoLer && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erroAoLer}</Aviso>
          <Botao variante="secundario" onClick={() => void ler()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {convenioId && !detalhe && !erroAoLer && <p className="hor-vazio">Carregando o convênio…</p>}
      {revisando ? (
        <div className="cv-form" data-testid="revisao-do-convenio">
          <p className="hor-secao__intro">{detalhe ? "Confira a versão nova. Ela vale a partir de agora; os pedidos antigos continuam com a regra deles." : "Confira o convênio antes de criar."}</p>
          <ul className="cv-resumo">
            <li>
              <strong>{revisando.empresa}</strong>
              {revisando.cnpj ? `, CNPJ ${revisando.cnpj}` : ""}
            </li>
            {resumoDasRegras(revisando, nomesDasCategorias)
              .split("; ")
              .map((t) => (
                <li key={t}>{t}</li>
              ))}
            <li>
              Vigência: desde {revisando.vigenciaInicio.split("-").reverse().join("/")}
              {revisando.vigenciaFim ? ` até ${revisando.vigenciaFim.split("-").reverse().join("/")}` : ", sem data para acabar"}
            </li>
          </ul>
          {detalhe && (
            <AjudaRecolhida>
              <Campo
                rotulo="Motivo da mudança"
                explicacao="Fica no histórico do convênio, com o seu nome e a hora."
                exemplo="Renegociado com a empresa em dezembro."
                maxLength={200}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                data-testid="motivo-convenio"
              />
            </AjudaRecolhida>
          )}
        </div>
      ) : (
        (!convenioId || detalhe) && (
          <form id={idDoForm} className="hor-form" onSubmit={revisar} noValidate>
            <AjudaRecolhida>
              <PainelDaAba id="acordo" atual={aba} prefixo={prefixo}>
                <div className="cv-form">
                  <Campo rotulo="Empresa" explicacao="O nome da empresa conveniada, como aparece no caixa e na fatura." exemplo="Construtora Horizonte" maxLength={80} value={f.empresa} onChange={(e) => mudar({ empresa: e.target.value })} data-testid="empresa" />
                  <div className="cv-dupla">
                    <Campo rotulo="CNPJ (opcional)" explicacao="Para a fatura. O sistema confere os dígitos." exemplo="11.222.333/0001-81" inputMode="numeric" maxLength={18} value={f.cnpj} onChange={(e) => mudar({ cnpj: e.target.value })} />
                    <Campo rotulo="Contato (opcional)" explicacao="Quem cuida do convênio na empresa (nome e telefone ou e-mail)." exemplo="Paula, RH, (32) 99999-0000" maxLength={120} value={f.contato} onChange={(e) => mudar({ contato: e.target.value })} />
                  </div>
                  <div className="cv-dupla">
                    <Campo rotulo="Começa em" explicacao="Primeiro dia em que o convênio vale." exemplo="01/12/2026" type="date" value={f.vigenciaInicio} onChange={(e) => mudar({ vigenciaInicio: e.target.value })} />
                    <Campo rotulo="Termina em (opcional)" explicacao="Último dia do acordo. Vazio: sem data para acabar." exemplo="31/12/2027" type="date" value={f.vigenciaFim} onChange={(e) => mudar({ vigenciaFim: e.target.value })} />
                  </div>
                  <Marcador rotulo="Convênio ativo" explicacao="Desmarque para suspender sem apagar (o histórico fica)." exemplo="A empresa atrasou a fatura." checked={f.ativo} onChange={(e) => mudar({ ativo: e.target.checked })} />
                </div>
              </PainelDaAba>
              <PainelDaAba id="regras" atual={aba} prefixo={prefixo}>
                <div className="cv-form">
                  <Grupo legenda="1. Desconto" explicacao="Percentual sobre os itens que valem, ou um valor fixo por compra." exemplo="10% ou R$ 5,00 por almoço.">
                    <div className="cv-opcoes">
                      <OpcaoDoGrupo tipo="radio" name={`${prefixo}-desc`} rotulo="Percentual" checked={f.descontoTipo === "porcento"} onChange={() => mudar({ descontoTipo: "porcento" })} />
                      <OpcaoDoGrupo tipo="radio" name={`${prefixo}-desc`} rotulo="Valor fixo" checked={f.descontoTipo === "valor"} onChange={() => mudar({ descontoTipo: "valor" })} />
                    </div>
                  </Grupo>
                  {f.descontoTipo === "porcento" ? (
                    <Campo rotulo="Percentual (%)" explicacao="Inteiro, de 1 a 100." exemplo="10" inputMode="numeric" maxLength={3} sufixo="%" value={f.porcento} onChange={(e) => mudar({ porcento: e.target.value })} data-testid="porcento" />
                  ) : (
                    <Campo rotulo="Valor do desconto (R$)" explicacao="Sai de cada compra, até o valor dos itens que valem." exemplo="5,00" inputMode="decimal" prefixo="R$" value={f.valor} onChange={(e) => mudar({ valor: e.target.value })} data-testid="valor-desconto" />
                  )}
                  <Grupo legenda="2. O que vale" explicacao="Todos os produtos ou só algumas categorias do cardápio." exemplo="Só Almoço e Bebidas.">
                    <div className="cv-opcoes">
                      <OpcaoDoGrupo tipo="radio" name={`${prefixo}-oque`} rotulo="Todos os produtos" checked={f.todos} onChange={() => mudar({ todos: true })} />
                      <OpcaoDoGrupo tipo="radio" name={`${prefixo}-oque`} rotulo="Só algumas categorias" checked={!f.todos} onChange={() => mudar({ todos: false })} />
                    </div>
                    {!f.todos && (
                      <div className="cv-opcoes" data-testid="categorias">
                        {categorias
                          .filter((c) => c.ativo || f.categorias.includes(c.id))
                          .map((c) => (
                            <OpcaoDoGrupo key={c.id} rotulo={c.nome} checked={f.categorias.includes(c.id)} onChange={(e) => mudar({ categorias: alternar(f.categorias, c.id, e.target.checked) })} />
                          ))}
                      </div>
                    )}
                  </Grupo>
                  <Grupo legenda="Dias da semana" explicacao="Os dias em que o convênio vale." exemplo="De segunda a sexta.">
                    <div className="cv-opcoes">
                      {DIAS_DA_SEMANA.map((nome, d) => (
                        <OpcaoDoGrupo key={nome} rotulo={DIAS_CURTOS[d]!} aria-label={nome} checked={f.dias.includes(d)} onChange={(e) => mudar({ dias: alternar(f.dias, d, e.target.checked) })} />
                      ))}
                    </div>
                  </Grupo>
                  <Marcador rotulo="Só num horário" explicacao="Sem marcar, vale o dia todo. O fim não entra." exemplo="Das 11:00 às 15:00." checked={f.comHorario} onChange={(e) => mudar({ comHorario: e.target.checked })} />
                  {f.comHorario && (
                    <div className="cv-dupla">
                      <Campo rotulo="Das" explicacao="Hora em que começa a valer." exemplo="11:00" type="time" value={f.inicio} onChange={(e) => mudar({ inicio: e.target.value })} />
                      <Campo rotulo="Às" explicacao="Hora em que deixa de valer." exemplo="15:00" type="time" value={f.fim} onChange={(e) => mudar({ fim: e.target.value })} />
                    </div>
                  )}
                  <Grupo legenda="6. Canais" explicacao="Onde vale. O delivery fica gravado e começa a funcionar com a loja online." exemplo="Salão e balcão.">
                    <div className="cv-opcoes">
                      {CANAIS_DO_CONVENIO.map((c) => (
                        <OpcaoDoGrupo key={c} rotulo={c === "delivery" ? "Delivery (com a loja online)" : NOME_DO_CANAL_DO_CONVENIO[c]} checked={f.canais.includes(c)} onChange={(e) => mudar({ canais: alternar(f.canais, c, e.target.checked) })} />
                      ))}
                    </div>
                  </Grupo>
                </div>
              </PainelDaAba>
              <PainelDaAba id="caixa" atual={aba} prefixo={prefixo}>
                <div className="cv-form">
                  <Selecao
                    rotulo="3. Como a pessoa se identifica no caixa"
                    explicacao="CPF e código ficam guardados só em resumo; o nome é procurado inteiro, sem mostrar a lista ao caixa."
                    exemplo="CPF."
                    opcoes={IDENTIFICACOES.map((i) => ({ valor: i, texto: NOME_DA_IDENTIFICACAO[i] }))}
                    value={f.identificacao}
                    onChange={(e) => mudar({ identificacao: e.target.value as IdentificacaoDoConvenio })}
                    data-testid="identificacao"
                  />
                  <Grupo legenda="4. Quem paga" explicacao="A empresa paga no fim do mês: o consumo vai para a fatura dela, no Financeiro." exemplo="A empresa, na fatura do mês.">
                    <div className="cv-opcoes">
                      {QUEM_PAGA.map((q) => (
                        <OpcaoDoGrupo key={q} tipo="radio" name={`${prefixo}-paga`} rotulo={NOME_DE_QUEM_PAGA[q]} checked={f.quemPaga === q} onChange={() => mudar({ quemPaga: q })} />
                      ))}
                    </div>
                  </Grupo>
                  <Marcador rotulo="5. Com limite por pessoa" explicacao="Sem marcar, não há limite." exemplo="Até R$ 30,00 por dia." checked={f.comLimite} onChange={(e) => mudar({ comLimite: e.target.checked })} />
                  {f.comLimite && (
                    <div className="cv-dupla">
                      <Selecao
                        rotulo="Limite"
                        explicacao="Por dia ou por mês; em valor da compra no convênio (já com o desconto) ou em quantidade de compras."
                        exemplo="Por dia, em valor."
                        opcoes={[
                          { valor: "dia-valor", texto: "Valor por dia" },
                          { valor: "mes-valor", texto: "Valor por mês" },
                          { valor: "dia-quantidade", texto: "Compras por dia" },
                          { valor: "mes-quantidade", texto: "Compras por mês" },
                        ]}
                        value={`${f.limitePeriodo}-${f.limiteTipo}`}
                        onChange={(e) => {
                          const [p, t] = e.target.value.split("-") as ["dia" | "mes", "valor" | "quantidade"];
                          mudar({ limitePeriodo: p, limiteTipo: t });
                        }}
                        data-testid="tipo-limite"
                      />
                      <Campo
                        rotulo={f.limiteTipo === "valor" ? "Até (R$)" : "Até (compras)"}
                        explicacao="O caixa avisa e não dá o desconto quando passa."
                        exemplo={f.limiteTipo === "valor" ? "30,00" : "1"}
                        inputMode={f.limiteTipo === "valor" ? "decimal" : "numeric"}
                        value={f.limiteValor}
                        onChange={(e) => mudar({ limiteValor: e.target.value })}
                        data-testid="valor-limite"
                      />
                    </div>
                  )}
                  {f.canais.includes("delivery") && (
                    <>
                      <Campo
                        rotulo="Unidades com convênio por pedido da loja online"
                        explicacao="Pela loja ninguém marca os itens da pessoa: o convênio vale para esta quantidade de unidades (as de maior preço). O resto do pedido vai com o preço normal."
                        exemplo="1"
                        inputMode="numeric"
                        value={f.unidadesOnline}
                        onChange={(e) => mudar({ unidadesOnline: e.target.value })}
                        data-testid="unidades-online"
                      />
                      {convenioForaDaLojaOnline({ quemPaga: f.quemPaga, limite: f.comLimite ? { periodo: f.limitePeriodo, tipo: f.limiteTipo, valor: 1 } : null, canais: f.canais }) && (
                        <Aviso tipo="atencao" data-testid="aviso-sem-limite-online">
                          {convenioForaDaLojaOnline({ quemPaga: f.quemPaga, limite: null, canais: f.canais })}
                        </Aviso>
                      )}
                    </>
                  )}
                </div>
              </PainelDaAba>
            </AjudaRecolhida>
          </form>
        )
      )}
      {detalhe && !revisando && (
        <>
          <PainelDaAba id="pessoas" atual={aba} prefixo={prefixo}>
            <Pessoas
              detalhe={detalhe}
              aoMudar={(p) => {
                setDetalhe({ ...detalhe, pessoas: p, pessoasAtivas: p.filter((x) => x.ativa).length });
                aoMudarPessoas();
              }}
            />
          </PainelDaAba>
          <PainelDaAba id="historico" atual={aba} prefixo={prefixo}>
            <ul className="cv-historico" data-testid="historico-do-convenio">
              {detalhe.historico.map((h) => (
                <li key={h.versao}>
                  <strong>Versão {h.versao}</strong> <small>{formatarDataHora(h.em)}, {h.por}</small>
                  {h.motivo && <div>Motivo: {h.motivo}</div>}
                  <div>{h.resumo}</div>
                </li>
              ))}
            </ul>
          </PainelDaAba>
        </>
      )}
    </JanelaModal>
  );
}

const textoDoDocumento = (p: PessoaDoConvenio) => [p.cpfFinal ? `CPF final ${p.cpfFinal}` : "", p.codigoFinal ? `código final ${p.codigoFinal}` : ""].filter(Boolean).join(", ");

/** A lista de pessoas da empresa: grava na hora (uma por vez ou colada), sem nunca mostrar o documento inteiro. */
function Pessoas({ detalhe, aoMudar }: { detalhe: DetalheDoConvenio; aoMudar: (p: PessoaDoConvenio[]) => void }) {
  const modo = detalhe.identificacao;
  const [editando, setEditando] = useState<PessoaDoConvenio | null>(null);
  const [nome, setNome] = useState("");
  const [documento, setDocumento] = useState("");
  const [colada, setColada] = useState("");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [gravando, setGravando] = useState(false);
  const rotuloDoc = modo === "codigo" ? "Código ou crachá" : "CPF";

  async function gravar(corpo: Record<string, unknown>, texto: string, url = "/api/convenios/pessoa") {
    setErro("");
    setAviso("");
    setGravando(true);
    const r = await chamar<PessoaDoConvenio[]>(url, "POST", { convenioId: detalhe.id, ...corpo });
    setGravando(false);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    aoMudar(r.dados);
    setAviso(texto);
    return true;
  }

  async function salvarPessoa(e: FormEvent) {
    e.preventDefault();
    if (nome.trim().length < 3) return setErro("Digite o nome completo da pessoa.");
    if (modo !== "lista" && !editando && !documento.trim()) return setErro(`Digite o ${rotuloDoc.toLowerCase()} da pessoa.`);
    const doc = documento.trim() ? { [modo === "codigo" ? "codigo" : "cpf"]: documento.trim() } : {};
    const ok = await gravar({ ...(editando ? { pessoaId: editando.id, ativa: editando.ativa } : {}), nome: nome.trim(), ...doc }, editando ? `${nome.trim()}: dados salvos.` : `${nome.trim()} entrou na lista.`);
    if (ok) {
      setEditando(null);
      setNome("");
      setDocumento("");
    }
  }

  async function colar() {
    const linhas = colada
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (linhas.length === 0) return setErro("Cole uma pessoa por linha.");
    const pessoas = linhas.map((l) => {
      const [n, d] = l.split(/[;\t]/).map((x) => x.trim());
      return { nome: n ?? "", ...(d ? { [modo === "codigo" ? "codigo" : "cpf"]: d } : {}) };
    });
    if (await gravar({ pessoas }, `${pessoas.length} ${pessoas.length === 1 ? "pessoa entrou" : "pessoas entraram"} na lista.`, "/api/convenios/pessoas")) setColada("");
  }

  return (
    <div className="cv-form" data-testid="pessoas-do-convenio">
      <p className="cv-nota">
        Dados pessoais mínimos (LGPD): {modo === "lista" ? "só o nome." : `o nome e o ${rotuloDoc.toLowerCase()}, que fica guardado em resumo: depois de salvo, aparece só o final.`} Ver esta lista fica
        registrado na auditoria; o caixa nunca vê a lista.
      </p>
      {aviso && (
        <Aviso tipo="sucesso">
          <span role="status">{aviso}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <form className="hor-form cv-form" onSubmit={(e) => void salvarPessoa(e)} onInput={(e) => e.stopPropagation()} onChange={(e) => e.stopPropagation()} noValidate>
        <AjudaRecolhida>
          <Campo rotulo={editando ? `Nome (mudando ${editando.nome})` : "Nome completo"} explicacao="Como no documento. No modo nome na lista, o caixa digita este nome inteiro." exemplo="Maria Aparecida Souza" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} data-testid="nome-pessoa" />
          {modo !== "lista" && (
            <Campo
              rotulo={editando ? `${rotuloDoc} novo (vazio: fica o atual)` : rotuloDoc}
              explicacao={modo === "cpf" ? "Os 11 números; o sistema confere." : "O código do crachá da empresa (letras e números)."}
              exemplo={modo === "cpf" ? "529.982.247-25" : "CR-0042"}
              inputMode={modo === "cpf" ? "numeric" : "text"}
              autoComplete="off"
              maxLength={30}
              value={documento}
              onChange={(e) => setDocumento(e.target.value)}
              data-testid="documento-pessoa"
            />
          )}
        </AjudaRecolhida>
        <div className="cv-acoes">
          <Botao type="submit" variante="secundario" disabled={gravando} data-testid="salvar-pessoa">
            {editando ? "Salvar a pessoa" : "Pôr na lista"}
          </Botao>
          {editando && (
            <Botao variante="secundario" onClick={() => (setEditando(null), setNome(""), setDocumento(""))}>
              Desistir de mudar
            </Botao>
          )}
        </div>
      </form>
      <ul className="cv-pessoas" data-testid="lista-de-pessoas">
        {detalhe.pessoas.length === 0 && <li className="hor-vazio">Ninguém na lista ainda. Ponha uma pessoa acima ou cole a lista da empresa abaixo.</li>}
        {detalhe.pessoas.map((p) => (
          <li key={p.id}>
            <span className="cv-pessoas__nome">
              <span>
                {p.nome} {!p.ativa && <SeloDeSituacao situacao="inativo">Saiu da lista</SeloDeSituacao>}
              </span>
              <small>{textoDoDocumento(p) || "Sem documento"}</small>
            </span>
            <span className="cv-acoes">
              <Botao variante="secundario" aria-label={`Mudar ${p.nome}`} onClick={() => (setEditando(p), setNome(p.nome), setDocumento(""))}>
                Mudar
              </Botao>
              <Botao
                variante="secundario"
                aria-label={p.ativa ? `Tirar ${p.nome} da lista` : `Voltar ${p.nome} para a lista`}
                disabled={gravando}
                onClick={() => void gravar({ pessoaId: p.id, nome: p.nome, ativa: !p.ativa }, p.ativa ? `${p.nome} saiu da lista (fica registrado).` : `${p.nome} voltou para a lista.`)}
              >
                {p.ativa ? "Tirar" : "Voltar"}
              </Botao>
            </span>
          </li>
        ))}
      </ul>
      <div className="cad-gaveta__bloco" onInput={(e) => e.stopPropagation()} onChange={(e) => e.stopPropagation()}>
        <AjudaRecolhida>
          <AreaDeTexto
            rotulo="Colar a lista da empresa"
            explicacao={`Uma pessoa por linha${modo === "lista" ? "." : `: nome; ${rotuloDoc.toLowerCase()}.`} Tudo ou nada: um erro diz a linha e nada é gravado.`}
            exemplo={modo === "lista" ? "Maria Souza" : `Maria Souza; ${modo === "cpf" ? "529.982.247-25" : "CR-0042"}`}
            rows={4}
            value={colada}
            onChange={(e) => setColada(e.target.value)}
            data-testid="lista-colada"
          />
        </AjudaRecolhida>
        <div className="cv-acoes">
          <Botao variante="secundario" disabled={gravando} onClick={() => void colar()} data-testid="colar-pessoas">
            Pôr todos na lista
          </Botao>
        </div>
      </div>
    </div>
  );
}
