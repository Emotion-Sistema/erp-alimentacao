"use client";

/**
 * Peças do modelo PAINEL (decisão 0042, parte 10): números do período com a comparação (tocar abre o
 * detalhe), filtro rápido de período, linha simples em SVG e barras deitadas em CSS. Nenhuma tem regra:
 * os números vêm prontos do servidor. Só variáveis do tema (`--grafico-atual` e `--grafico-anterior`),
 * sempre com legenda, valor ao passar o mouse e uma tabela para o leitor de tela.
 * Exemplos: Relatório de vendas (`relatorios/vendas`), Custos do estoque e Consumo dos funcionários.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { SeloDeSituacao } from "@erp/interface";
import type { IconeDoMenu } from "@erp/dominio";
import { ICONES_DO_MENU } from "../icones-do-menu";
import "./painel.css";

export function DesenhoDoPainel({ icone }: { icone: IconeDoMenu }) {
  return (
    <svg className="pn-icone" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONES_DO_MENU[icone]} />
    </svg>
  );
}

/** Uma opção do filtro rápido de período: um link (o servidor monta o período) ou um botão. */
export type OpcaoDePeriodo = { id: string; texto: string; href?: string; aoEscolher?: () => void; icone?: IconeDoMenu };

/** Filtro rápido de período, em pílulas (no celular rola para o lado). */
export function PeriodosDoPainel({ opcoes, atual, rotulo = "Período" }: { opcoes: OpcaoDePeriodo[]; atual: string; rotulo?: string }) {
  return (
    <nav className="pn-periodos" aria-label={rotulo}>
      {opcoes.map((o) => {
        const corpo = (
          <>
            {o.icone && <DesenhoDoPainel icone={o.icone} />}
            {o.texto}
          </>
        );
        const comum = { className: "pn-periodo", "data-periodo": o.id, "aria-current": o.id === atual ? ("page" as const) : undefined };
        return o.href ? (
          <Link key={o.id} href={o.href} {...comum}>
            {corpo}
          </Link>
        ) : (
          <button key={o.id} type="button" onClick={o.aoEscolher} {...comum}>
            {corpo}
          </button>
        );
      })}
    </nav>
  );
}

/** A variação de um número: "+6,2%" verde quando é bom, âmbar quando não é, azul quando não é bom nem ruim; sem base, só o texto. */
export type Variacao = { texto: string; bom: boolean | "neutro" } | { texto: string; bom: null };

export function NumerosDoPainel({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <ul className="pn-numeros" aria-label={rotulo}>
      {children}
    </ul>
  );
}

/** Um número do período. Com `aoAbrir`, o cartão inteiro é um botão que abre o detalhe. */
export function NumeroDoPainel({
  id,
  rotulo,
  icone,
  valor,
  variacao,
  comparacao,
  apoio,
  aoAbrir,
}: {
  id: string;
  rotulo: string;
  icone: IconeDoMenu;
  valor: string;
  variacao?: Variacao | null;
  /** "vs. período anterior". */
  comparacao?: string;
  apoio?: string;
  aoAbrir?: () => void;
}) {
  const corpo = (
    <>
      <span className="pn-numero__rotulo">
        <DesenhoDoPainel icone={icone} />
        {rotulo}
        {aoAbrir && (
          <svg className="pn-icone pn-numero__seta" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="m9 6 6 6-6 6" />
          </svg>
        )}
      </span>
      <strong className="pn-numero__valor" data-testid={`numero-${id}`}>
        {valor}
      </strong>
      {variacao && (
        <span className="pn-numero__comparacao">
          {variacao.bom === null ? (
            variacao.texto
          ) : (
            <>
              <SeloDeSituacao situacao={variacao.bom === "neutro" ? "info" : variacao.bom ? "ok" : "atencao"}>{variacao.texto}</SeloDeSituacao>
              {comparacao}
            </>
          )}
        </span>
      )}
      {apoio && <span className="pn-numero__apoio">{apoio}</span>}
    </>
  );
  return (
    <li className="pn-numero" data-numero={id}>
      {aoAbrir ? (
        <button type="button" className="pn-numero__botao" onClick={aoAbrir} aria-haspopup="dialog">
          {corpo}
        </button>
      ) : (
        <div className="pn-numero__corpo">{corpo}</div>
      )}
    </li>
  );
}

/** Um bloco do painel (cartão com título; `acao` à direita do título, ex.: "Ver todos"). */
export function BlocoDoPainel({ id, titulo, acao, children, className, testid }: { id: string; titulo: string; acao?: ReactNode; children: ReactNode; className?: string; testid?: string }) {
  return (
    <section className={`pn-bloco ${className ?? ""}`} aria-labelledby={`pn-${id}`} data-testid={testid ?? `bloco-${id}`}>
      <h2 id={`pn-${id}`} className="pn-bloco__titulo">
        <span>{titulo}</span>
        {acao}
      </h2>
      {children}
    </section>
  );
}

/** Topo "redondo" do eixo (1, 2, 2,5 ou 5 vezes uma potência de 10). */
function topoDoEixo(max: number): number {
  const m = Math.max(1, max);
  const passo = 10 ** Math.floor(Math.log10(m / 3));
  for (const k of [1, 2, 2.5, 5, 10]) if (passo * k * 3 >= m) return passo * k * 3;
  return passo * 30;
}

export type PontoDaLinha = { rotulo: string; atual: number | null; anterior?: number };

/**
 * Linha simples (o período e, tracejada, o anterior), em SVG que estica com a largura; os textos (eixo,
 * dias) ficam em HTML para não deformar. Cada ponto tem o valor ao passar o mouse; a tabela é a versão do
 * leitor de tela.
 */
export function GraficoDeLinha({
  id,
  pontos,
  nomeAtual,
  nomeAnterior,
  comparar,
  formatar,
  formatarEixo,
  vazio,
  titulo,
}: {
  id: string;
  pontos: PontoDaLinha[];
  nomeAtual: string;
  nomeAnterior?: string;
  comparar: boolean;
  formatar: (v: number) => string;
  formatarEixo: (v: number) => string;
  vazio: string;
  titulo: string;
}) {
  const comAnterior = comparar && !!nomeAnterior;
  const maior = Math.max(0, ...pontos.flatMap((p) => [p.atual ?? 0, comAnterior ? (p.anterior ?? 0) : 0]));
  const topo = topoDoEixo(maior);
  const marcas = [0, 1 / 3, 2 / 3, 1].map((f) => topo * f);
  const n = pontos.length;
  const x = (k: number) => (n <= 1 ? 50 : (k / (n - 1)) * 100);
  const y = (v: number) => 100 - Math.max(0, Math.min(100, (v / topo) * 100));
  const caminho = (valores: (number | null)[]) =>
    valores
      .map((v, k) => (v === null ? null : `${x(k).toFixed(3)},${y(v).toFixed(3)}`))
      .filter(Boolean)
      .join(" ");
  const cada = n > 8 ? Math.ceil(n / 7) : 1;
  return (
    <div className="pn-linha" data-testid={`grafico-${id}`}>
      <p className="pn-legenda" aria-hidden="true">
        <span className="pn-legenda__chave pn-legenda__chave--atual" />
        {nomeAtual}
        {comAnterior && (
          <>
            <span className="pn-legenda__chave pn-legenda__chave--anterior" />
            {nomeAnterior}
          </>
        )}
      </p>
      {maior === 0 ? (
        <p className="hor-vazio">{vazio}</p>
      ) : (
        <div className="pn-linha__area" aria-hidden="true">
          <div className="pn-linha__eixo">
            {marcas.map((m) => (
              <span key={m} style={{ top: `${y(m)}%` }}>
                {formatarEixo(m)}
              </span>
            ))}
          </div>
          <div className="pn-linha__plot">
            {marcas.map((m) => (
              <span key={m} className="pn-linha__grade" style={{ top: `${y(m)}%` }} />
            ))}
            <svg className="pn-linha__svg" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
              {comAnterior && <polyline className="pn-linha__anterior" points={caminho(pontos.map((p) => p.anterior ?? 0))} vectorEffect="non-scaling-stroke" />}
              <polyline className="pn-linha__atual" points={caminho(pontos.map((p) => p.atual))} vectorEffect="non-scaling-stroke" />
            </svg>
            {n <= 31 &&
              pontos.map((p, k) =>
                p.atual === null ? null : <span key={p.rotulo} className="pn-linha__ponto" style={{ left: `${x(k)}%`, top: `${y(p.atual)}%` }} />,
              )}
            <div className="pn-linha__alvos">
              {pontos.map((p) => (
                <span
                  key={p.rotulo}
                  title={`${p.rotulo}: ${nomeAtual} ${p.atual === null ? "ainda não chegou" : formatar(p.atual)}${comAnterior ? `; ${nomeAnterior} ${formatar(p.anterior ?? 0)}` : ""}`}
                />
              ))}
            </div>
          </div>
          <div className="pn-linha__rotulos">
            {pontos.map((p, k) => (
              <span key={p.rotulo} style={{ left: `${x(k)}%` }} data-ultimo={k === n - 1 || undefined}>
                {k % cada === 0 || k === n - 1 ? (k !== n - 1 && n - 1 - k < cada / 2 ? "" : p.rotulo) : ""}
              </span>
            ))}
          </div>
        </div>
      )}
      <table className="pn-so-leitor">
        <caption>
          {titulo}: {nomeAtual}
          {comAnterior ? ` e ${nomeAnterior}` : ""}
        </caption>
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">{nomeAtual}</th>
            {comAnterior && <th scope="col">{nomeAnterior}</th>}
          </tr>
        </thead>
        <tbody>
          {pontos.map((p) => (
            <tr key={p.rotulo}>
              <th scope="row">{p.rotulo}</th>
              <td>{p.atual === null ? "ainda não chegou" : formatar(p.atual)}</td>
              {comAnterior && <td>{formatar(p.anterior ?? 0)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Barras deitadas (mais vendidos, perdas por motivo...): nome, valor à direita e a barra embaixo. Com `aoAbrir`, a linha
 * inteira é um botão que abre o detalhe (nos Painéis, a lista que forma o número; decisão 0081).
 */
export function BarrasDoPainel({
  rotulo,
  linhas,
  cor = "atual",
}: {
  rotulo: string;
  linhas: { chave: string; nome: string; valor: number; texto: string; apoio?: string; aoAbrir?: () => void }[];
  cor?: "atual" | "neutra";
}) {
  const maior = Math.max(1, ...linhas.map((l) => l.valor));
  return (
    <ul className="pn-barras" aria-label={rotulo}>
      {linhas.map((l) => {
        const corpo = (
          <>
            <span className="pn-barras__nome">{l.nome}</span>
            <strong className="pn-barras__valor">{l.texto}</strong>
            <span className="pn-barras__trilho" aria-hidden="true">
              <span className={`pn-barras__barra pn-barras__barra--${cor}`} style={{ width: `${Math.max(0, Math.min(100, (l.valor / maior) * 100))}%` }} />
            </span>
            {l.apoio && <span className="pn-barras__apoio">{l.apoio}</span>}
          </>
        );
        return l.aoAbrir ? (
          <li key={l.chave} data-chave={l.chave}>
            <button type="button" className="pn-barras__linha pn-barras__botao" onClick={l.aoAbrir} aria-haspopup="dialog">
              {corpo}
            </button>
          </li>
        ) : (
          <li key={l.chave} className="pn-barras__linha" data-chave={l.chave}>
            {corpo}
          </li>
        );
      })}
    </ul>
  );
}

/** Uma linha "nome ........ valor" do detalhe (gaveta). */
export function LinhaDoDetalhe({ nome, valor, forte }: { nome: ReactNode; valor: ReactNode; forte?: boolean }) {
  return (
    <div className={`pn-detalhe__linha${forte ? " pn-detalhe__linha--forte" : ""}`}>
      <span>{nome}</span>
      <strong>{valor}</strong>
    </div>
  );
}

/** O alto da gaveta do detalhe: de onde vem (pequeno) e o título. */
export function TopoDaGaveta({ olho, titulo }: { olho: string; titulo: string }) {
  return (
    <>
      <span className="pn-gaveta__olho">{olho}</span>
      <span className="pn-gaveta__titulo">{titulo}</span>
    </>
  );
}
