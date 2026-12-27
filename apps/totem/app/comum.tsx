"use client";

import type { ReactNode } from "react";
import type { AlergenosDoProduto, LinhaRevisada, ProdutoDoTotem, RevisaoDoPedido } from "../fonte/tipos";
import { useTotem, type Tela } from "./contexto";
import { Icone } from "./icones";

/** "R$ 1.234,56" a partir de centavos inteiros (nunca float). */
export function reais(centavos: number): string {
  const neg = centavos < 0;
  const c = Math.abs(Math.trunc(centavos));
  const inteiro = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}R$ ${inteiro},${String(c % 100).padStart(2, "0")}`;
}

/** Hora prevista "12:35" daqui a N minutos (minutos arredondados para baixo, de 5 em 5), como no protótipo. */
export function horaDaqui(minutos: number, agora = Date.now()): string {
  const d = new Date(agora + minutos * 60_000);
  return `${d.getHours()}:${String(d.getMinutes() - (d.getMinutes() % 5)).padStart(2, "0")}`;
}

export const itensTexto = (n: number) => `${n} ${n === 1 ? "item" : "itens"}`;

/** "1 ponto", "320 pontos", "1.250 pontos" (inteiros). */
export const pontosTexto = (n: number, curto = false) =>
  `${String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ${curto ? "pts" : Math.trunc(n) === 1 ? "ponto" : "pontos"}`;

export function Foto({ src, alt, selo = true }: { src: string | null; alt: string; selo?: boolean }) {
  if (!src)
    return (
      <div className="sem-foto">
        <img src="/marca/simbolo.webp" alt="" />
      </div>
    );
  return (
    <>
      <img src={src} alt={alt} />
      {selo && <span className="selo selo--foto">Imagem ilustrativa</span>}
    </>
  );
}

/**
 * Teclas do topo: modo, conta do app (PR T3b: "Tenho o app" ou o primeiro nome com os pontos, que abre o "Sair"),
 * acessibilidade (H27), chamar atendente (H25) e recomeçar. No início, sem conta, o QR já está no cartão "Tem o app?".
 */
export function Topo({ comModo = true }: { comModo?: boolean }) {
  const { modo, trocarModo, cobranca, abrirJanela, chamarAtendente, cancelarPedido, conta, pedirQrDaConta } = useTotem();
  return (
    <header className="topo">
      <img src="/marca/logo-horizontal.webp" alt="E-MOTION" />
      <span className="espaco" />
      {comModo && (
        // Com um Pix aberto, só mostra: o pedido já foi gravado assim.
        <button
          type="button"
          className="tecla-topo tecla-topo--ouro"
          disabled={cobranca !== null}
          onClick={trocarModo}
          aria-label={`${modo === "aqui" ? "Comer aqui" : "Levar"}${cobranca ? "" : ": toque para trocar"}`}
        >
          <Icone nome={modo === "aqui" ? "aqui" : "levar"} />
          {modo === "aqui" ? "Comer aqui" : "Levar"}
          {cobranca ? "" : " ▾"}
        </button>
      )}
      {conta ? (
        <button type="button" className="tecla-topo tecla-topo--conta" onClick={() => abrirJanela("sair")} aria-label={`Conta de ${conta.primeiroNome || "quem está pedindo"}: toque para sair`}>
          <Icone nome="conta" />
          {conta.primeiroNome}
          {conta.pontos !== null && ` · ${pontosTexto(conta.pontos, true)}`}
        </button>
      ) : (
        comModo && (
          <button type="button" className="tecla-topo" onClick={pedirQrDaConta}>
            <Icone nome="app" />
            Tenho o app
          </button>
        )
      )}
      <button type="button" className="tecla-topo" onClick={() => abrirJanela("acess")}>
        <Icone nome="acess" />
        Acessibilidade
      </button>
      <button type="button" className="tecla-topo tecla-topo--chamar" onClick={chamarAtendente}>
        <Icone nome="chamar" />
        Chamar atendente
      </button>
      <button type="button" className="tecla-topo" onClick={cancelarPedido}>
        <Icone nome="recomecar" />
        Recomeçar
      </button>
    </header>
  );
}

/** Fora do topo (produto, telas de problema, confirmado): acessibilidade e chamar atendente no canto de cima. */
export function AjudaNoCanto() {
  const { abrirJanela, chamarAtendente } = useTotem();
  return (
    <div className="ajuda-canto">
      <button type="button" className="chip" onClick={() => abrirJanela("acess")} aria-label="Acessibilidade">
        <Icone nome="acess" />
      </button>
      <button type="button" className="chip chip--chamar" onClick={chamarAtendente}>
        <Icone nome="chamar" />
        Chamar atendente
      </button>
    </div>
  );
}

const PASSO: Partial<Record<Tela, number>> = { pedido: 0, nome: 1, confirmarMesa: 1, pagamento: 1, pix: 1, cartao: 1 };

/** Etapas: Pedido · Pagamento · Pronto (a atual em destaque, as feitas com ✓). */
export function Etapas() {
  const { tela } = useTotem();
  const n = PASSO[tela] ?? 0;
  const nomes = ["Pedido", "Pagamento", "Pronto"];
  return (
    <ol className="etapas" aria-label="Etapas do pedido">
      {nomes.map((nome, i) => (
        <li key={nome} style={{ display: "contents" }}>
          {i > 0 && <span className="traco" aria-hidden="true" />}
          <span className={`etapa ${i < n ? "feita" : i === n ? "atual" : ""}`} aria-current={i === n ? "step" : undefined}>
            <i aria-hidden="true">{i < n ? "✓" : i + 1}</i>
            {nome}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function FaixaCozinhaCheia() {
  const { situacao } = useTotem();
  if (!situacao?.cozinhaCheia) return null;
  return (
    <div className="faixa-cheia" role="status">
      <Icone nome="alerta" />
      <span>
        {/* Antes da primeira previsão do servidor (a fonte real só sabe a faixa depois de revisar um pedido), sem o número. */}
        {situacao.previsao.faixa ? (
          <>
            Cozinha cheia agora: pedidos levando <b>{situacao.previsao.faixa}</b>
          </>
        ) : (
          "Cozinha cheia agora: os pedidos estão levando mais tempo"
        )}
      </span>
    </div>
  );
}

/**
 * Os alérgenos que dependem da escolha: "Contém glúten se pedir nhoque." quando a fonte diz qual; senão, "Pode conter leite
 * ou glúten, conforme a escolha."
 */
export function textoDosOpcionais(opcionais: AlergenosDoProduto["opcionais"]): string {
  const semDizerQual = opcionais.filter((o) => !o.itens.length).map((o) => o.nome.toLocaleLowerCase("pt-BR"));
  const ultimo = semDizerQual.at(-1);
  return [
    ...opcionais.filter((o) => o.itens.length).map((o) => `Contém ${o.nome} se pedir ${o.itens.join(" ou ").toLowerCase()}.`),
    ...(ultimo ? [`Pode conter ${semDizerQual.length > 1 ? `${semDizerQual.slice(0, -1).join(", ")} ou ` : ""}${ultimo}, conforme a escolha.`] : []),
  ].join(" ");
}

/** Alérgenos (H34): logo abaixo da descrição, antes de adicionar. Mesma regra do site: na dúvida, "em conferência". */
export function Alergenos({ a, curto = false }: { a: AlergenosDoProduto; curto?: boolean }) {
  const selos: ReactNode[] = [];
  if (!a.conferido)
    selos.push(
      <li key="conf" className="alergeno alergeno--conferindo">
        Alérgenos em conferência
      </li>,
    );
  else if (a.contem.length + a.tracos.length + a.opcionais.length === 0)
    selos.push(
      <li key="nenhum" className="alergeno">
        Nenhum dos alérgenos principais
      </li>,
    );
  else {
    for (const x of a.contem)
      selos.push(
        <li key={`c-${x}`} className="alergeno">
          Contém {x}
        </li>,
      );
    for (const x of a.tracos)
      selos.push(
        <li key={`t-${x}`} className="alergeno">
          Pode conter traços de {x}
        </li>,
      );
    if (a.contem.length + a.tracos.length === 0 && a.opcionais.length)
      selos.push(
        <li key="varia" className="alergeno">
          Varia com o que você escolher
        </li>,
      );
    // Na folha "Combina com" não há a frase de baixo: os que dependem da escolha vão aqui, para ninguém ficar sem saber.
    if (curto && a.opcionais.length)
      selos.push(
        <li key="opcionais" className="alergeno">
          {textoDosOpcionais(a.opcionais).replace(/\.$/, "")}
        </li>,
      );
  }
  if (a.vegetariano)
    selos.push(
      <li key="veg" className="alergeno alergeno--veg">
        Vegetariano
      </li>,
    );
  const nota = a.conferido
    ? textoDosOpcionais(a.opcionais)
    : "A cozinha ainda está conferindo os alérgenos deste prato.";
  return (
    <>
      <ul className="alergenos" aria-label="Alérgenos">
        {selos}
      </ul>
      {!curto && (
        <p className="alergenos-fonte">
          Informação cadastrada pela cozinha.{nota ? ` ${nota}` : ""} Tem alergia? Chame a equipe antes de pedir.
        </p>
      )}
    </>
  );
}

/** A revisão falhou: o cliente sabe que o pedido está guardado e o que esperar. */
export function AvisoDaRevisao() {
  const { avisoDaRevisao } = useTotem();
  if (!avisoDaRevisao) return null;
  return (
    <div className="aviso aviso--alerta" role="alert">
      <Icone nome="alerta" />
      <span>{avisoDaRevisao}</span>
    </div>
  );
}

export function SeloDemora({ p }: { p: ProdutoDoTotem }) {
  return p.demoraMais ? <span className="selo selo--demora">Demora mais agora</span> : null;
}

export function Quantidade({
  valor,
  menos,
  mais,
  podeMenos,
  rotulo,
  iconeDeTirar = false,
}: {
  valor: number;
  menos: () => void;
  mais: () => void;
  podeMenos: boolean;
  rotulo: string;
  iconeDeTirar?: boolean;
}) {
  return (
    <div className="qtd" role="group" aria-label={`Quantidade de ${rotulo}`}>
      <button type="button" onClick={menos} disabled={!podeMenos} aria-label={iconeDeTirar ? `Tirar ${rotulo}` : "Menos"}>
        {iconeDeTirar ? <Icone nome="lixeira" /> : "−"}
      </button>
      <output aria-live="polite">{valor}</output>
      <button type="button" onClick={mais} aria-label="Mais">
        +
      </button>
    </div>
  );
}

/** Resumo curto (nome e confirmado): no máximo `max` linhas, o resto como "+ N itens". */
export function ResumoMini({ revisao, max, talheres, extra }: { revisao: RevisaoDoPedido; max?: number; talheres: boolean; extra?: ReactNode }) {
  const linhas: LinhaRevisada[] = max && revisao.linhas.length > max ? revisao.linhas.slice(0, max - 1) : revisao.linhas;
  const resto = revisao.linhas.slice(linhas.length).reduce((s, l) => s + l.quantidade, 0);
  return (
    <div className="resumo-mini">
      {linhas.map((l, i) => (
        <div key={i}>
          <span>
            {l.quantidade}× {l.nome}
          </span>
          <span>{reais(l.totalCentavos)}</span>
        </div>
      ))}
      {resto > 0 && (
        <div>
          <span>+ {itensTexto(resto)}</span>
          <span />
        </div>
      )}
      {talheres && (
        <div>
          <span>Com talheres e guardanapo</span>
          <span />
        </div>
      )}
      <div className="resumo-total">
        <b>Total</b>
        <b>{reais(revisao.totalCentavos)}</b>
      </div>
      {extra}
    </div>
  );
}

/**
 * QR Code: a imagem pronta que a fonte mandar ou, sem ela (fonte fictícia), um DESENHO com cara de QR que não lê nada.
 */
export function Qr({ imagem, semente, rotulo }: { imagem: string | null; semente: number; rotulo: string }) {
  if (imagem)
    return (
      <div className="qr">
        <img src={imagem} alt={rotulo} />
      </div>
    );
  return (
    <div className="qr" role="img" aria-label={`${rotulo} (exemplo, não funciona)`} data-qr-exemplo="">
      <DesenhoDeQr n={25} semente={semente} />
    </div>
  );
}

function DesenhoDeQr({ n, semente }: { n: number; semente: number }) {
  let x = semente || 7;
  const rnd = () => (x = (x * 9301 + 49297) % 233280) / 233280;
  let d = "";
  const ocupado = (r: number, c: number) => (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!ocupado(r, c) && rnd() > 0.52) d += `M${c} ${r}h1v1h-1z`;
  for (const [r0, c0] of [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ] as const)
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) {
        const borda = i === 0 || i === 6 || j === 0 || j === 6;
        const meio = i >= 2 && i <= 4 && j >= 2 && j <= 4;
        if (borda || meio) d += `M${c0 + j} ${r0 + i}h1v1h-1z`;
      }
  const meio = Math.floor(n / 2) - 2;
  return (
    <svg viewBox={`-1 -1 ${n + 2} ${n + 2}`} shapeRendering="crispEdges" aria-hidden="true">
      <path d={d} fill="currentColor" />
      <rect x={meio - 0.5} y={meio - 0.5} width="5" height="5" rx="1" fill="var(--cartao)" />
      <image href="/marca/simbolo.webp" x={meio} y={meio} width="4" height="4" />
    </svg>
  );
}
