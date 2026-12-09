"use client";

/**
 * Fechamento da sorveteria 60 Sabores (E21 parte 3; RC-11 caminho 5; decisão 0046), no modelo Configurações: o dia, a
 * situação (quem lançou, quando e a origem), os números do fechamento da franquia e, na correção, o motivo. O que é
 * dinheiro passa pela revisão antes de gravar (decisão 0042, parte 5). Os valores já lançados só aparecem para quem vê
 * o faturamento (o servidor nem manda para os outros): quem só lança corrige digitando de novo todos os números.
 * Nada aqui escreve no sistema da franquia.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DA_FORMA, reais } from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import {
  DIAS_PARA_LANCAR,
  FORMAS_DA_SORVETERIA,
  gramasDoTexto,
  somaDasFormas,
  textoDoPeso,
  type FormaDaSorveteria,
  type ResultadoDoLancamentoDaSorveteria,
  type TelaDoDiaDaSorveteria,
  type ValoresDoDiaDaSorveteria,
} from "@erp/dominio/sorveteria";
import { AreaDeTexto, BotaoExemplos, Campo } from "../../../Campo";
import { chamar } from "../../../chamar";
import { Bloco, ErroDaLeitura } from "../../../configuracoes/contexto";
import { TopoDaLista } from "../../../lista-padrao";

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
/** "08/12" */
const curta = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "segunda, 08/12" */
const comSemana = (dia: string) => `${DIAS_DA_SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${curta(dia)}`;
/** 123456 -> "1234,56" (para o campo). */
const paraCampo = (centavos: number) => `${Math.floor(centavos / 100)},${String(centavos % 100).padStart(2, "0")}`;
const pesoParaCampo = (g: number | null) => (g === null ? "" : `${Math.floor(g / 1000)},${String(g % 1000).padStart(3, "0")}`);

type Campos = { total: string; atendimentos: string; peso: string } & Record<FormaDaSorveteria, string>;
const VAZIO: Campos = { total: "", atendimentos: "", peso: "", dinheiro: "", pix: "", debito: "", credito: "", vale_refeicao: "", vale_alimentacao: "" };
const camposDe = (v: ValoresDoDiaDaSorveteria): Campos => ({
  total: paraCampo(v.totalCentavos),
  atendimentos: String(v.atendimentos),
  peso: pesoParaCampo(v.pesoGramas),
  ...(Object.fromEntries(FORMAS_DA_SORVETERIA.map((f) => [f, paraCampo(v.formas[f])])) as Record<FormaDaSorveteria, string>),
});

type Lido = { ok: true; valores: ValoresDoDiaDaSorveteria } | { ok: false; erros: Partial<Record<keyof Campos, string>> };

/** Lê os campos em centavos e gramas (forma vazia = R$ 0,00). Os erros por campo; a soma, à parte. */
function lerCampos(c: Campos): Lido {
  const erros: Partial<Record<keyof Campos, string>> = {};
  const total = c.total.trim() === "" ? null : centavosDoTexto(c.total);
  if (total === null) erros.total = c.total.trim() === "" ? "Digite o total vendido." : "Valor em reais, como 1.234,56.";
  const formas = {} as Record<FormaDaSorveteria, number>;
  for (const f of FORMAS_DA_SORVETERIA) {
    const v = c[f].trim() === "" ? 0 : centavosDoTexto(c[f]);
    if (v === null) erros[f] = "Valor em reais, como 234,50.";
    else formas[f] = v;
  }
  const atend = c.atendimentos.trim();
  if (!/^\d{1,6}$/.test(atend)) erros.atendimentos = atend === "" ? "Digite quantos atendimentos o fechamento mostra." : "Só números inteiros.";
  const peso = gramasDoTexto(c.peso);
  if (peso === undefined) erros.peso = "Peso em quilos, como 12,345 (ou deixe vazio).";
  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return { ok: true, valores: { totalCentavos: total!, atendimentos: Number(atend), formas, pesoGramas: peso ?? null } };
}

/** Situação da soma das formas contra o total, com palavra. */
function seloDaSoma(c: Campos): { situacao: "ok" | "atencao"; texto: string } | null {
  const total = centavosDoTexto(c.total);
  if (total === null) return null;
  const formas = Object.fromEntries(FORMAS_DA_SORVETERIA.map((f) => [f, c[f].trim() === "" ? 0 : (centavosDoTexto(c[f]) ?? NaN)])) as Record<FormaDaSorveteria, number>;
  const soma = somaDasFormas(formas);
  if (Number.isNaN(soma)) return null;
  if (soma === total) return { situacao: "ok", texto: `Soma das formas: ${reais(soma)}. Bate com o total` };
  return soma < total
    ? { situacao: "atencao", texto: `Soma das formas: ${reais(soma)}. Faltam ${reais(total - soma)} para o total` }
    : { situacao: "atencao", texto: `Soma das formas: ${reais(soma)}. Passa ${reais(soma - total)} do total` };
}

export function FechamentoDaSorveteria({ diaInicial }: { diaInicial?: string }) {
  const [tela, setTela] = useState<TelaDoDiaDaSorveteria | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [dia, setDia] = useState<string | undefined>(diaInicial);
  const [campos, setCampos] = useState<Campos>(VAZIO);
  const [motivo, setMotivo] = useState("");
  const [erros, setErros] = useState<Partial<Record<keyof Campos | "motivo", string>>>({});
  const [revisando, setRevisando] = useState<ValoresDoDiaDaSorveteria | null>(null);
  const [gravando, setGravando] = useState(false);
  const [erroGravar, setErroGravar] = useState("");
  const [conflito, setConflito] = useState(false);
  const [feito, setFeito] = useState<{ tipo: "sucesso" | "info"; texto: string } | null>(null);

  const ler = useCallback(async (d: string | undefined, vivo: () => boolean = () => true) => {
    setErroLeitura("");
    const r = await chamar<TelaDoDiaDaSorveteria>(`/api/sorveteria/dia${d ? `?dia=${encodeURIComponent(d)}` : ""}`);
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setTela(r.dados);
      setCampos(r.dados.atual?.valores ? camposDe(r.dados.atual.valores) : VAZIO);
      setMotivo("");
      setErros({});
      setRevisando(null);
      setErroGravar("");
      setConflito(false);
    } else setErroLeitura(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    setTela(null);
    void ler(dia, () => vivo);
    return () => {
      vivo = false;
    };
  }, [dia, ler]);

  const escolherDia = (d: string) => {
    setFeito(null);
    setDia(d);
  };
  const mudar = (campo: keyof Campos, valor: string) => {
    setCampos((c) => ({ ...c, [campo]: valor }));
    setErros((e) => ({ ...e, [campo]: undefined }));
    setFeito(null);
  };
  const soma = useMemo(() => seloDaSoma(campos), [campos]);
  const corrigindo = !!tela?.atual;

  function revisar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeito(null);
    setErroGravar("");
    const lido = lerCampos(campos);
    const novos: typeof erros = lido.ok ? {} : { ...lido.erros };
    if (corrigindo && motivo.trim().length < 5) novos.motivo = "Diga por que está corrigindo (pelo menos 5 letras).";
    if (lido.ok && somaDasFormas(lido.valores.formas) !== lido.valores.totalCentavos) novos.total = "A soma das formas de pagamento tem de dar o total vendido.";
    setErros(novos);
    if (!lido.ok || Object.keys(novos).length > 0) return;
    setRevisando(lido.valores);
  }

  async function gravar() {
    if (!tela || !revisando) return;
    setGravando(true);
    setErroGravar("");
    const r = await chamar<ResultadoDoLancamentoDaSorveteria>("/api/sorveteria/dia", "POST", {
      dia: tela.dia,
      totalCentavos: revisando.totalCentavos,
      atendimentos: revisando.atendimentos,
      formas: revisando.formas,
      pesoGramas: revisando.pesoGramas,
      versaoVista: tela.atual?.versao ?? 0,
      ...(corrigindo ? { motivo: motivo.trim() } : {}),
    });
    setGravando(false);
    if (!r.ok || !r.dados) {
      setErroGravar(r.mensagem);
      setConflito(r.status === 409);
      return;
    }
    const x = r.dados;
    setFeito(
      x.repetido
        ? { tipo: "info", texto: `O fechamento de ${curta(x.dia)} já estava lançado com estes números. Nada mudou.` }
        : {
            tipo: "sucesso",
            texto: `${x.versao === 1 ? `Fechamento de ${curta(x.dia)} lançado` : `Correção do fechamento de ${curta(x.dia)} gravada`} (versão ${x.versao}). ${x.origem.charAt(0).toUpperCase()}${x.origem.slice(1)}.`,
          },
    );
    await ler(tela.dia);
  }

  return (
    <div className="hor-tela sd" data-testid="fechamento-sorveteria">
      <TopoDaLista
        titulo="Fechamento da sorveteria"
        intro="Copie aqui os números do fechamento do dia que o sistema da franquia 60 Sabores mostra. Nada é escrito no sistema da franquia."
      />
      <BotaoExemplos />
      <div aria-live="polite">
        {feito && (
          <Aviso tipo={feito.tipo} data-testid="resultado-sorveteria">
            {feito.texto}
          </Aviso>
        )}
      </div>

      {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void ler(dia)} testid="erro-sorveteria" />}
      {!tela && !erroLeitura && (
        <p className="cfg-carregando" data-testid="carregando-sorveteria">
          Carregando o dia...
        </p>
      )}

      {tela && (
        <section className="cfg-cartao sd-cartao" aria-label="Fechamento do dia">
          <Bloco id="dia" titulo="Dia" explicacao={`O dia do fechamento. Dá para lançar ou corrigir de hoje até ${DIAS_PARA_LANCAR} dias atrás.`}>
            <ul className="sd-dias" aria-label="Últimos dias" data-testid="dias-recentes">
              {tela.recentes.map((r) => (
                <li key={r.dia}>
                  <button
                    type="button"
                    className="sd-dia"
                    aria-pressed={r.dia === tela.dia}
                    onClick={() => escolherDia(r.dia)}
                    data-dia={r.dia}
                    aria-label={`${r.dia === tela.hoje ? "Hoje" : comSemana(r.dia)}: ${r.versao ? "lançado" : r.dia === tela.hoje ? "ainda não lançado" : "falta lançar"}`}
                  >
                    <span className="sd-dia__nome">{r.dia === tela.hoje ? "Hoje" : comSemana(r.dia)}</span>
                    {r.versao ? (
                      <SeloDeSituacao situacao="ok">Lançado</SeloDeSituacao>
                    ) : r.dia === tela.hoje ? (
                      <SeloDeSituacao situacao="info">Ainda não</SeloDeSituacao>
                    ) : (
                      <SeloDeSituacao situacao="atencao">Falta</SeloDeSituacao>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <div className="sd-outro">
              <Campo
                rotulo="Outro dia"
                explicacao={`Para um dia que não está na lista (até ${DIAS_PARA_LANCAR} dias atrás).`}
                exemplo="2026-12-01"
                type="date"
                min={tela.diaMinimo}
                max={tela.hoje}
                value={tela.dia}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v >= tela.diaMinimo && v <= tela.hoje) escolherDia(v);
                }}
              />
            </div>
          </Bloco>

          <Bloco id="situacao" titulo={`Situação de ${comSemana(tela.dia)}`} explicacao="Quem lançou, quando e de onde veio. Corrigir grava uma versão nova; a anterior fica guardada." testid="situacao-do-dia">
            {tela.atual ? (
              <div className="sd-situacao">
                <p className="sd-situacao__linha">
                  <SeloDeSituacao situacao="ok">Lançado</SeloDeSituacao>
                  <span data-testid="origem-do-dia">
                    {tela.atual.origem.charAt(0).toUpperCase() + tela.atual.origem.slice(1)}, às {tela.atual.emTexto.slice(-5)}.
                  </span>
                </p>
                <p className="sd-apoio">
                  Versão {tela.atual.versao}
                  {tela.versoes.length > 1
                    ? ` (${tela.versoes.length - 1 === 1 ? "1 correção" : `${tela.versoes.length - 1} correções`}${tela.atual.motivo ? `; a última: ${tela.atual.motivo}` : ""})`
                    : ""}
                  .
                </p>
                {tela.atual.valores ? (
                  <dl className="sd-valores" data-testid="valores-lancados">
                    <div className="sd-valores__par">
                      <dt>Total vendido</dt>
                      <dd>{reais(tela.atual.valores.totalCentavos)}</dd>
                    </div>
                    <div className="sd-valores__par">
                      <dt>Atendimentos</dt>
                      <dd>{tela.atual.valores.atendimentos}</dd>
                    </div>
                    {FORMAS_DA_SORVETERIA.filter((f) => tela.atual!.valores!.formas[f] > 0).map((f) => (
                      <div key={f} className="sd-valores__par">
                        <dt>{NOME_DA_FORMA[f]}</dt>
                        <dd>{reais(tela.atual!.valores!.formas[f])}</dd>
                      </div>
                    ))}
                    {tela.atual.valores.pesoGramas !== null && (
                      <div className="sd-valores__par">
                        <dt>Peso</dt>
                        <dd>{textoDoPeso(tela.atual.valores.pesoGramas)}</dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  <p className="sd-apoio" data-testid="sem-valores">
                    Os valores lançados só aparecem para os sócios e o financeiro. Para corrigir, digite de novo todos os números do fechamento.
                  </p>
                )}
              </div>
            ) : (
              <p className="sd-situacao__linha" data-testid="dia-vazio">
                {tela.dia === tela.hoje ? <SeloDeSituacao situacao="info">Ainda não lançado</SeloDeSituacao> : <SeloDeSituacao situacao="atencao">Falta lançar</SeloDeSituacao>}
                <span>Nenhum fechamento lançado para este dia. Preencha os números abaixo.</span>
              </p>
            )}
          </Bloco>

          {!revisando ? (
            <form onSubmit={revisar} noValidate data-testid="form-sorveteria">
              <Bloco
                id="numeros"
                titulo={corrigindo ? "Números corrigidos" : "Números do fechamento"}
                explicacao="Os mesmos do fechamento da franquia, em reais. Forma sem venda pode ficar vazia. A soma das formas tem de dar o total vendido."
                largo
              >
                <div className="sd-grade">
                  <Campo
                    rotulo="Total vendido (R$)"
                    explicacao="O valor total vendido no dia, como no fechamento da franquia."
                    exemplo="1.234,56"
                    prefixo="R$"
                    inputMode="decimal"
                    autoComplete="off"
                    value={campos.total}
                    onChange={(e) => mudar("total", e.target.value)}
                    aria-invalid={!!erros.total}
                  />
                  <Campo
                    rotulo="Atendimentos"
                    explicacao="Quantos atendimentos (vendas) o fechamento mostra."
                    exemplo="87"
                    inputMode="numeric"
                    autoComplete="off"
                    value={campos.atendimentos}
                    onChange={(e) => mudar("atendimentos", e.target.value.replace(/\D/g, ""))}
                    aria-invalid={!!erros.atendimentos}
                  />
                  {FORMAS_DA_SORVETERIA.map((f) => (
                    <Campo
                      key={f}
                      rotulo={`${NOME_DA_FORMA[f]} (R$)`}
                      explicacao={`O que entrou em ${NOME_DA_FORMA[f].toLowerCase()} no dia. Sem venda nesta forma: deixe vazio.`}
                      exemplo="234,50"
                      prefixo="R$"
                      inputMode="decimal"
                      autoComplete="off"
                      value={campos[f]}
                      onChange={(e) => mudar(f, e.target.value)}
                      aria-invalid={!!erros[f]}
                    />
                  ))}
                  <Campo
                    rotulo="Peso vendido (kg), se houver"
                    explicacao="Só se o fechamento da franquia mostrar o peso. Pode ficar vazio."
                    exemplo="12,345"
                    sufixo="kg"
                    inputMode="decimal"
                    autoComplete="off"
                    value={campos.peso}
                    onChange={(e) => mudar("peso", e.target.value)}
                    aria-invalid={!!erros.peso}
                  />
                </div>
                <div className="sd-soma" aria-live="polite" data-testid="soma-das-formas">
                  {soma && <SeloDeSituacao situacao={soma.situacao}>{soma.texto}</SeloDeSituacao>}
                </div>
                {Object.values(erros).some(Boolean) && (
                  <Aviso tipo="perigo">
                    <ul className="sd-erros" data-testid="erros-do-form">
                      {Object.entries(erros)
                        .filter(([, v]) => v)
                        .map(([k, v]) => (
                          <li key={k}>{v}</li>
                        ))}
                    </ul>
                  </Aviso>
                )}
              </Bloco>
              {corrigindo && (
                <Bloco
                  id="motivo"
                  titulo="Motivo da correção"
                  explicacao="Obrigatório: fica guardado junto com a versão nova (quem, quando e por quê). Não escreva valores no motivo: diga só o que aconteceu."
                >
                  <AreaDeTexto
                    rotulo="Por que está corrigindo"
                    explicacao="O que aconteceu, sem valores (não escreva números em reais). Ex.: digitei o Pix errado; a franquia reabriu o fechamento."
                    exemplo="Digitei o débito no lugar do crédito."
                    maxLength={200}
                    rows={2}
                    value={motivo}
                    onChange={(e) => {
                      setMotivo(e.target.value);
                      setErros((x) => ({ ...x, motivo: undefined }));
                    }}
                    aria-invalid={!!erros.motivo}
                  />
                </Bloco>
              )}
              <div className="cfg-botoes sd-botoes">
                <Botao type="submit">{corrigindo ? "Revisar a correção" : "Revisar e lançar"}</Botao>
              </div>
            </form>
          ) : (
            <Revisao
              dia={tela.dia}
              valores={revisando}
              antes={tela.atual?.valores ?? null}
              corrigindo={corrigindo}
              motivo={motivo.trim()}
              gravando={gravando}
              erro={erroGravar}
              conflito={conflito}
              aoAlterar={() => {
                setRevisando(null);
                setErroGravar("");
              }}
              aoGravar={() => void gravar()}
              aoAbrirDeNovo={() => void ler(tela.dia)}
            />
          )}
        </section>
      )}
    </div>
  );
}

/** Passo 2: confira antes de gravar. Na correção, com o valor de antes (só para quem vê o faturamento). */
function Revisao({
  dia,
  valores,
  antes,
  corrigindo,
  motivo,
  gravando,
  erro,
  conflito,
  aoAlterar,
  aoGravar,
  aoAbrirDeNovo,
}: {
  dia: string;
  valores: ValoresDoDiaDaSorveteria;
  antes: ValoresDoDiaDaSorveteria | null;
  corrigindo: boolean;
  motivo: string;
  gravando: boolean;
  erro: string;
  conflito: boolean;
  aoAlterar: () => void;
  aoGravar: () => void;
  aoAbrirDeNovo: () => void;
}) {
  const era = (agora: number, antes: number | undefined, f: (n: number) => string) => (antes !== undefined && antes !== agora ? ` (era ${f(antes)})` : "");
  const linhas: { nome: string; valor: string }[] = [
    { nome: "Total vendido", valor: reais(valores.totalCentavos) + era(valores.totalCentavos, antes?.totalCentavos, reais) },
    { nome: "Atendimentos", valor: String(valores.atendimentos) + era(valores.atendimentos, antes?.atendimentos, String) },
    ...FORMAS_DA_SORVETERIA.filter((f) => valores.formas[f] > 0 || (antes?.formas[f] ?? 0) > 0).map((f) => ({
      nome: NOME_DA_FORMA[f],
      valor: reais(valores.formas[f]) + era(valores.formas[f], antes?.formas[f], reais),
    })),
    ...(valores.pesoGramas !== null || (antes?.pesoGramas ?? null) !== null
      ? [{ nome: "Peso", valor: (valores.pesoGramas === null ? "sem peso" : textoDoPeso(valores.pesoGramas)) + (antes && antes.pesoGramas !== valores.pesoGramas ? ` (era ${antes.pesoGramas === null ? "sem peso" : textoDoPeso(antes.pesoGramas)})` : "") }]
      : []),
  ];
  return (
    <Bloco id="revisao" titulo={corrigindo ? "Confira a correção" : "Confira antes de lançar"} explicacao={`Fechamento da sorveteria de ${comSemana(dia)}. ${corrigindo ? "A versão anterior fica guardada; no financeiro entra só a diferença." : "Entra no financeiro como linha própria da sorveteria."}`} largo testid="revisao">
      <dl className="sd-revisao">
        {linhas.map((l) => (
          <div key={l.nome} className="sd-revisao__linha">
            <dt>{l.nome}</dt>
            <dd>{l.valor}</dd>
          </div>
        ))}
        {corrigindo && (
          <div className="sd-revisao__linha">
            <dt>Motivo</dt>
            <dd>{motivo}</dd>
          </div>
        )}
      </dl>
      <div aria-live="polite">
        {erro && (
          <div className="cfg-erro-leitura" data-testid="erro-ao-gravar">
            <Aviso tipo="perigo">{erro}</Aviso>
            {conflito && (
              <Botao variante="secundario" onClick={aoAbrirDeNovo}>
                Abrir o dia de novo
              </Botao>
            )}
          </div>
        )}
      </div>
      <div className="cfg-botoes sd-botoes">
        <Botao variante="secundario" onClick={aoAlterar} disabled={gravando}>
          Alterar
        </Botao>
        <Botao onClick={aoGravar} disabled={gravando} data-testid="gravar-sorveteria">
          {gravando ? "Gravando..." : corrigindo ? "Gravar a correção" : "Lançar o fechamento"}
        </Botao>
      </div>
    </Bloco>
  );
}
