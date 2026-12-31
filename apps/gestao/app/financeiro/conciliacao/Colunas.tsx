"use client";

/**
 * As duas colunas da conciliação (E30 PR 15): à esquerda o EXTRATO (as linhas que valem, `fin_extrato_linha_valida`), à direita
 * o SISTEMA (os pagamentos que saíram da conta, os valores a receber do cartão e do vale, os aportes dos sócios, só para quem vê
 * o movimento dos sócios, as outras pontas das transferências e os depósitos do cofre do período, com o total). A linha abre a
 * gaveta (sugestões, conciliar, desfazer). No celular, uma coluna embaixo da outra. Nenhuma conta aqui: os valores vêm prontos
 * do servidor.
 */
import { SeloDeSituacao } from "@erp/interface";
import { NOME_DA_MAQUININHA } from "@erp/dominio/valores-a-receber";
import type { LinhaParaConciliar, VisaoDaConciliacao } from "@erp/dominio/conciliacao";
import { BlocoDoPainel } from "../../painel/Painel";
import { SeloDaConciliacao } from "./GavetaDaLinha";
import { dataCurta, nomeDaForma, reais, valorComSinal } from "./comum";

function SeloDoItem({ conciliado }: { conciliado: boolean }) {
  return conciliado ? <SeloDeSituacao situacao="ok">Conciliado</SeloDeSituacao> : <SeloDeSituacao situacao="atencao">Sem par</SeloDeSituacao>;
}

export function ColunaDoExtrato({ v, aoAbrir }: { v: VisaoDaConciliacao; aoAbrir: (l: LinhaParaConciliar) => void }) {
  const porLinha = new Map<number, number>();
  for (const s of v.sugestoes) porLinha.set(s.linhaId, (porLinha.get(s.linhaId) ?? 0) + 1);
  const confirmavel = new Set(v.sugestoes.filter((s) => s.confirmavel).map((s) => s.linhaId));
  return (
    <BlocoDoPainel id="coluna-extrato" titulo={`Extrato (${v.linhas.length})`} testid="coluna-extrato">
      {v.linhas.length === 0 ? (
        <p className="hor-vazio" data-testid="extrato-vazio">
          Nenhuma linha de extrato de {dataCurta(v.de)} a {dataCurta(v.ate)}. Importe o extrato desta conta na aba Extratos importados.
        </p>
      ) : (
        <ul className="cc-lista" aria-label="Linhas do extrato">
          {v.linhas.map((l) => {
            const c = l.conciliacaoId === null ? null : (v.conciliacoes.find((x) => x.id === l.conciliacaoId) ?? null);
            const n = porLinha.get(l.id) ?? 0;
            return (
              <li key={l.id} data-testid={`linha-${l.id}`}>
                <button type="button" className="cc-linha" onClick={() => aoAbrir(l)} aria-haspopup="dialog" aria-label={`Abrir a linha de ${dataCurta(l.dia)}: ${l.descricao}, ${valorComSinal(l.valorCentavos)}`}>
                  <span className="cc-linha__texto">
                    <span className="cc-linha__nome">{l.descricao}</span>
                    <span className="cc-linha__apoio">
                      {dataCurta(l.dia)}
                      {l.conciliacaoId === null && n > 0 ? `, ${n} sugest${n === 1 ? "ão" : "ões"}` : ""}
                    </span>
                  </span>
                  <span className="cc-linha__lado">
                    <strong className="lp-numero">{valorComSinal(l.valorCentavos)}</strong>
                    {confirmavel.has(l.id) && l.conciliacaoId === null ? <SeloDeSituacao situacao="info">Exata</SeloDeSituacao> : <SeloDaConciliacao c={c} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </BlocoDoPainel>
  );
}

export function ColunaDoSistema({ v }: { v: VisaoDaConciliacao }) {
  const grupos: { id: string; titulo: string; itens: { chave: string; nome: string; apoio: string; valor: number; conciliado: boolean }[] }[] = [
    {
      id: "pagamentos",
      titulo: "Pagamentos de contas a pagar",
      itens: v.pagamentos.map((p) => ({
        chave: `b${p.baixaId}`,
        nome: `${p.descricao}${p.fornecedor ? ` (${p.fornecedor})` : ""}`,
        apoio: `Pago em ${dataCurta(p.dia)}, parcela ${p.parcela}`,
        valor: p.valorCentavos,
        conciliado: p.conciliacaoId !== null,
      })),
    },
    {
      id: "recebiveis",
      titulo: "Valores a receber do cartão e do vale",
      itens: v.recebiveis.map((r) => ({
        chave: `r${r.recebivelId}`,
        nome: `${NOME_DA_MAQUININHA[r.maquininha]}, ${nomeDaForma(r.forma).toLowerCase()}${r.bandeira ? ` ${r.bandeira}` : ""}`,
        apoio: r.dataPrevista
          ? `Venda de ${dataCurta(r.diaDaVenda)}, cai em ${dataCurta(r.dataPrevista)} (bruto ${reais(r.brutoCentavos)})`
          : `Venda de ${dataCurta(r.diaDaVenda)}: taxa não cadastrada (o valor é o bruto)`,
        valor: r.liquidoCentavos ?? r.brutoCentavos,
        conciliado: r.conciliacaoId !== null,
      })),
    },
    ...(v.veSocios
      ? [
          {
            id: "aportes",
            titulo: "Aportes dos sócios nesta conta",
            itens: v.aportes.map((a) => ({ chave: `a${a.socioMovimentoId}`, nome: `Aporte de ${a.socio}`, apoio: `${dataCurta(a.dia)}: ${a.descricao}`, valor: a.valorCentavos, conciliado: a.conciliacaoId !== null })),
          },
        ]
      : []),
    {
      id: "transferencias",
      titulo: "Transferências (a outra ponta, noutra conta)",
      itens: v.outrasLinhas.map((o) => ({ chave: `l${o.id}`, nome: `${o.conta}: ${o.descricao}`, apoio: dataCurta(o.dia), valor: o.valorCentavos, conciliado: false })),
    },
  ];
  return (
    <BlocoDoPainel id="coluna-sistema" titulo="Sistema" testid="coluna-sistema">
      {grupos.map((g) => (
        <section key={g.id} className="cc-grupo" aria-label={g.titulo} data-testid={`sistema-${g.id}`}>
          <h3 className="cc-titulo">
            {g.titulo} ({g.itens.length})
          </h3>
          {g.itens.length === 0 ? (
            <p className="lp-suave">Nada no período.</p>
          ) : (
            <ul className="cc-lista cc-lista--fixa">
              {g.itens.map((i) => (
                <li key={i.chave} className="cc-linha cc-linha--fixa" data-testid={`sistema-${i.chave}`}>
                  <span className="cc-linha__texto">
                    <span className="cc-linha__nome">{i.nome}</span>
                    <span className="cc-linha__apoio">{i.apoio}</span>
                  </span>
                  <span className="cc-linha__lado">
                    <strong className="lp-numero">{valorComSinal(i.valor)}</strong>
                    {g.id !== "transferencias" && <SeloDoItem conciliado={i.conciliado} />}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <section className="cc-grupo" aria-label="Depósitos do cofre do período" data-testid="depositos-do-cofre">
        <h3 className="cc-titulo">Depósitos do cofre do período (todas as contas)</h3>
        {v.depositosDoCofre.lista.length === 0 ? (
          <p className="lp-suave">Nenhum depósito do cofre conciliado no período. O depósito é marcado na própria linha de entrada do extrato.</p>
        ) : (
          <ul className="cc-lista cc-lista--fixa">
            {v.depositosDoCofre.lista.map((d) => (
              <li key={d.conciliacaoId} className="cc-linha cc-linha--fixa" data-testid={`deposito-${d.conciliacaoId}`}>
                <span className="cc-linha__texto">
                  <span className="cc-linha__nome">
                    {d.conta}, {dataCurta(d.dia)}
                  </span>
                  <span className="cc-linha__apoio">{d.observacao}</span>
                </span>
                <span className="cc-linha__lado">
                  <strong className="lp-numero">{valorComSinal(d.valorCentavos)}</strong>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="cc-total" data-testid="total-dos-depositos">
          Total depositado: <strong>{reais(v.depositosDoCofre.totalCentavos)}</strong>
        </p>
      </section>
    </BlocoDoPainel>
  );
}
