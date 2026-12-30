"use client";

/**
 * Painéis, PR 2 (E33, decisão 0081): vendas por canal e por dia da semana, desempenho por atendente, cancelamentos e descontos.
 * Só monta o que o servidor mandou; o que o cargo não vê vem nulo e o bloco nem aparece. Todo número é um botão que abre a
 * lista que o forma (a gaveta da origem), com a mesma permissão e o mesmo instante do painel.
 */
import type { ReactNode } from "react";
import { reais } from "@erp/dominio/caixa";
import { textoDecimos } from "@erp/dominio/relatorio-vendas";
import type { FiltroDosPaineis, GrupoDoPainel, PaineisDeVendas } from "@erp/dominio/paineis";
import { BarrasDoPainel, BlocoDoPainel } from "../../painel/Painel";
import type { NumeroAberto, NumeroEsperado } from "./GavetaDaOrigem";

const numero = (n: number) => n.toLocaleString("pt-BR");
const plural = (n: number, um: string, varios: string) => `${numero(n)} ${n === 1 ? um : varios}`;
const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Só o período atual: a linha da tabela não tem o comparado (a gaveta confere só "Este período"). */
const soAtual = (medida: NumeroEsperado["medida"], v: number | null | undefined): NumeroEsperado => ({ medida, atual: v ?? null, anterior: null });

/** Uma célula que abre a lista do número. */
function Celula({ rotulo, texto, aoAbrir, testid }: { rotulo: string; texto: string; aoAbrir?: () => void; testid?: string }) {
  return (
    <td data-rotulo={rotulo}>
      {aoAbrir ? (
        <button type="button" className="pn-celula" onClick={aoAbrir} aria-haspopup="dialog" data-testid={testid}>
          {texto}
        </button>
      ) : (
        texto
      )}
    </td>
  );
}

function Tabela({ testid, colunas, children }: { testid: string; colunas: string[]; children: ReactNode }) {
  return (
    <div className="pn-tabela__rolagem">
      <table className="pn-tabela pn-tabela--cartoes" data-testid={testid}>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function BlocosDaEquipe({ p, abrir }: { p: PaineisDeVendas; abrir: (n: NumeroAberto) => void }) {
  const emReais = p.porHoraEm === "centavos";
  const naMedida = (v: number) => (emReais ? reais(v) : plural(v, "pedido", "pedidos"));
  const comparacao = maiuscula(p.comparacao);
  const comFiltro = (extra: Partial<FiltroDosPaineis>) => extra;

  return (
    <>
      <div className="pn__meio">
        <BlocoDoPainel id="por-canal" titulo="Vendas por canal">
          {p.porCanal.length === 0 ? (
            <p className="hor-vazio">Sem vendas neste período.</p>
          ) : (
            <BarrasDoPainel
              rotulo="Vendas por canal"
              linhas={p.porCanal.map((c) => {
                const valor = c.valorCentavos ?? c.pedidos ?? 0;
                const partes = [
                  c.valorCentavos !== null && c.pedidos !== null ? plural(c.pedidos, "pedido", "pedidos") : null,
                  c.ticketCentavos !== null ? `tíquete ${reais(c.ticketCentavos)}` : null,
                  c.participacaoDecimos !== null ? `${textoDecimos(c.participacaoDecimos)} das vendas` : null,
                ].filter(Boolean);
                return {
                  chave: c.canal,
                  nome: c.nome,
                  valor,
                  texto: c.valorCentavos !== null ? reais(c.valorCentavos) : plural(c.pedidos ?? 0, "pedido", "pedidos"),
                  apoio: partes.length ? `${maiuscula(partes.join(", "))}.` : undefined,
                  aoAbrir: () =>
                    c.valorCentavos !== null
                      ? abrir({ alvo: "vendas", titulo: `Vendas: ${c.nome}`, filtroExtra: comFiltro({ canal: c.canal }), esperadoDe: (q) => soAtual("centavos", q.porCanal.find((x) => x.canal === c.canal)?.valorCentavos) })
                      : abrir({ alvo: "pedidos", titulo: `Pedidos: ${c.nome}`, filtroExtra: comFiltro({ canal: c.canal }), esperadoDe: (q) => soAtual("pedidos", q.porCanal.find((x) => x.canal === c.canal)?.pedidos) }),
                };
              })}
            />
          )}
        </BlocoDoPainel>
        <BlocoDoPainel id="por-dia" titulo={emReais ? "Vendas por dia da semana" : "Pedidos por dia da semana"}>
          {p.porDiaDaSemana.length === 0 ? (
            <p className="hor-vazio">Sem vendas neste período.</p>
          ) : (
            <BarrasDoPainel
              rotulo="Por dia da semana, somado no período"
              linhas={p.porDiaDaSemana.map((d) => ({
                chave: String(d.dia),
                nome: d.nome,
                valor: d.atual,
                texto: naMedida(d.atual),
                apoio: `${comparacao}: ${naMedida(d.anterior)}.`,
                aoAbrir: () =>
                  abrir({
                    alvo: "diaDaSemana",
                    titulo: d.nome,
                    diaDaSemana: d.dia,
                    esperadoDe: (q) => {
                      const x = q.porDiaDaSemana.find((y) => y.dia === d.dia);
                      return { medida: q.porHoraEm, atual: x?.atual ?? 0, anterior: x?.anterior ?? 0 };
                    },
                  }),
              }))}
            />
          )}
        </BlocoDoPainel>
      </div>

      {p.porAtendente && (
        <BlocoDoPainel id="por-atendente" titulo="Por atendente">
          <p className="pn__nota pn__nota--bloco">Quem lançou os itens. Pedidos do totem e da loja online não têm atendente. Cancelados: os itens que ele lançou e foram cancelados no período.</p>
          {p.porAtendente.length === 0 ? (
            <p className="hor-vazio">Nenhum item lançado pela equipe neste período.</p>
          ) : (
            <Tabela testid="tabela-atendentes" colunas={["Atendente", "Vendas", "Pedidos", "Tíquete médio", "Cancelados"]}>
              {p.porAtendente.map((a) => {
                const filtroExtra = comFiltro({ atendenteId: a.usuarioId });
                const deste = (q: PaineisDeVendas) => q.porAtendente?.find((x) => x.usuarioId === a.usuarioId);
                return (
                  <tr key={a.usuarioId} data-atendente={a.usuarioId}>
                    <th scope="row">{a.nome}</th>
                    <Celula rotulo="Vendas" texto={reais(a.valorCentavos)} aoAbrir={() => abrir({ alvo: "vendas", titulo: `Vendas: ${a.nome}`, filtroExtra, esperadoDe: (q) => soAtual("centavos", deste(q)?.valorCentavos) })} />
                    <Celula rotulo="Pedidos" texto={numero(a.pedidos)} aoAbrir={() => abrir({ alvo: "pedidos", titulo: `Pedidos: ${a.nome}`, filtroExtra, esperadoDe: (q) => soAtual("pedidos", deste(q)?.pedidos) })} />
                    <Celula rotulo="Tíquete médio" texto={reais(a.ticketCentavos)} aoAbrir={() => abrir({ alvo: "ticket", titulo: `Tíquete médio: ${a.nome}`, filtroExtra, esperadoDe: (q) => soAtual("ticket", deste(q)?.ticketCentavos) })} />
                    <Celula
                      rotulo="Cancelados"
                      texto={a.cancelamentos ? `${plural(a.unidadesCanceladas, "un", "un")}, ${reais(a.canceladoCentavos)}` : "nenhum"}
                      aoAbrir={() => abrir({ alvo: "cancelamentos", titulo: `Cancelados: ${a.nome}`, filtroExtra, esperadoDe: (q) => soAtual("centavos", deste(q)?.canceladoCentavos ?? 0) })}
                    />
                  </tr>
                );
              })}
            </Tabela>
          )}
        </BlocoDoPainel>
      )}

      {(p.cancelamentos || p.descontos || p.filtro.categoriaId) && (
        <div className="pn__meio">
          {p.cancelamentos && <BlocoDeCancelamentos p={p} abrir={abrir} />}
          {p.descontos ? (
            <BlocoDeDescontos p={p} abrir={abrir} />
          ) : (
            p.cancelamentos && (
              <BlocoDoPainel id="descontos" titulo="Descontos">
                <p className="hor-vazio">O desconto é do pedido inteiro: tire o filtro de categoria para ver os descontos.</p>
              </BlocoDoPainel>
            )
          )}
        </div>
      )}
    </>
  );
}

/** A medida dos cancelamentos: R$ para quem vê o dinheiro; senão, unidades. */
function BlocoDeCancelamentos({ p, abrir }: { p: PaineisDeVendas; abrir: (n: NumeroAberto) => void }) {
  const c = p.cancelamentos!;
  const emReais = c.centavos !== null;
  const medida: NumeroEsperado["medida"] = emReais ? "centavos" : "quantidade";
  const valorDe = (g: { centavos: number | null; unidades: number | null }) => (emReais ? reais(g.centavos ?? 0) : plural(g.unidades ?? 0, "unidade", "unidades"));
  const total = emReais ? c.centavos! : c.unidades;
  const grupo = (g: GrupoDoPainel, de: "motivo" | "pessoa") => ({
    chave: `${de}-${g.chave}`,
    nome: g.nome,
    valor: (emReais ? g.centavos : g.unidades) ?? 0,
    texto: valorDe(g),
    apoio: `${maiuscula(plural(g.eventos, "cancelamento", "cancelamentos"))}${emReais ? `, ${plural(g.unidades ?? 0, "unidade", "unidades")}` : ""}.`,
    aoAbrir:
      de === "pessoa" && !g.pessoaId
        ? undefined
        : () =>
            abrir({
              alvo: "cancelamentos",
              titulo: `Cancelamentos: ${g.nome}`,
              ...(de === "motivo" ? { motivo: g.chave } : { pessoaId: g.pessoaId! }),
              esperadoDe: (q) => {
                const x = (de === "motivo" ? q.cancelamentos?.porMotivo : q.cancelamentos?.porPessoa)?.find((y) => y.chave === g.chave);
                return soAtual(medida, emReais ? x?.centavos : x?.unidades);
              },
            }),
  });
  return (
    <BlocoDoPainel id="cancelamentos" titulo="Cancelamentos">
      <button
        type="button"
        className="pn-celula pn-celula--total"
        aria-haspopup="dialog"
        data-testid="numero-cancelamentos"
        onClick={() =>
          abrir({
            alvo: "cancelamentos",
            titulo: "Cancelamentos",
            esperadoDe: (q) => (q.cancelamentos ? { medida, atual: emReais ? q.cancelamentos.centavos!.atual : q.cancelamentos.unidades.atual, anterior: emReais ? q.cancelamentos.centavos!.anterior : q.cancelamentos.unidades.anterior } : soAtual(medida, null)),
          })
        }
      >
        <strong>{emReais ? reais(total.atual) : plural(total.atual, "unidade", "unidades")}</strong>
        <span>
          {maiuscula(plural(c.eventos.atual, "cancelamento", "cancelamentos"))}. {maiuscula(p.comparacao)}: {emReais ? reais(total.anterior) : plural(total.anterior, "unidade", "unidades")}.
        </span>
      </button>
      {c.porMotivo.length > 0 && <BarrasDoPainel rotulo="Cancelamentos por motivo" cor="neutra" linhas={c.porMotivo.map((g) => grupo(g, "motivo"))} />}
      {c.porPessoa && c.porPessoa.length > 0 && (
        <>
          <h3 className="pn-bloco__subtitulo">Por quem cancelou</h3>
          <BarrasDoPainel rotulo="Cancelamentos por quem cancelou" cor="neutra" linhas={c.porPessoa.map((g) => grupo(g, "pessoa"))} />
        </>
      )}
    </BlocoDoPainel>
  );
}

function BlocoDeDescontos({ p, abrir }: { p: PaineisDeVendas; abrir: (n: NumeroAberto) => void }) {
  const d = p.descontos!;
  const grupo = (g: GrupoDoPainel, de: "tipo" | "pessoa") => ({
    chave: `${de}-${g.chave}`,
    nome: g.nome,
    valor: g.eventos,
    texto: plural(g.eventos, "desconto", "descontos"),
    // "Sem autorização de outra pessoa" e "Sistema" não têm pessoa: sem lista por pessoa, sem clique (0081, L2 do PR 730).
    aoAbrir:
      de === "pessoa" && !g.pessoaId
        ? undefined
        : () =>
            abrir({
              alvo: "descontos",
              titulo: `Descontos: ${g.nome}`,
              ...(de === "tipo" ? { motivo: g.chave } : { pessoaId: g.pessoaId! }),
              esperadoDe: (q) => soAtual("eventos", (de === "tipo" ? q.descontos?.porTipo : q.descontos?.porPessoa)?.find((y) => y.chave === g.chave)?.eventos),
            }),
  });
  return (
    <BlocoDoPainel id="descontos" titulo="Descontos">
      <button
        type="button"
        className="pn-celula pn-celula--total"
        aria-haspopup="dialog"
        data-testid="numero-descontos"
        onClick={() => abrir({ alvo: "descontos", titulo: "Descontos", esperadoDe: (q) => (q.descontos ? { medida: "eventos", atual: q.descontos.eventos.atual, anterior: q.descontos.eventos.anterior } : soAtual("eventos", null)) })}
      >
        <strong>{plural(d.eventos.atual, "desconto", "descontos")}</strong>
        <span>
          {maiuscula(p.comparacao)}: {plural(d.eventos.anterior, "desconto", "descontos")}. O valor depende da conta de cada pedido e não entra aqui.
        </span>
      </button>
      {d.porTipo.length > 0 && <BarrasDoPainel rotulo="Descontos por tipo" cor="neutra" linhas={d.porTipo.map((g) => grupo(g, "tipo"))} />}
      {d.porPessoa && d.porPessoa.length > 0 && (
        <>
          <h3 className="pn-bloco__subtitulo">Por quem autorizou</h3>
          <BarrasDoPainel rotulo="Descontos por quem autorizou" cor="neutra" linhas={d.porPessoa.map((g) => grupo(g, "pessoa"))} />
        </>
      )}
    </BlocoDoPainel>
  );
}
