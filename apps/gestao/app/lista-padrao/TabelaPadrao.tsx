"use client";

/**
 * Corpo da LISTA PADRÃO (decisão 0042, parte 4; guia em docs/visual-balcao.md):
 * - `TabelaPadrao`: tabela limpa (cabeçalho em versalete), ordenação por coluna (aria-sort), seleção com caixas
 *   (papel "checkbox", sem <input>), e a linha que abre a gaveta (clique na linha ou o botão do nome, pelo teclado).
 * - `CartoesDaLista`: a mesma lista no celular, em cartões.
 * - `BarraDeSelecao`: "N selecionados: ações… Desfazer".
 * - `Paginacao`, `Interruptor`, `EstadoDaLista` (carregando, erro, vazio) e `BotaoFlutuante` ("+" do celular).
 * Regra nenhuma: a tela diz as colunas, as ações e o que acontece; o servidor confere tudo de novo.
 */
import { type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";

// ---------------------------------------------------------------- colunas e ordem

export type ColunaDaLista<T> = {
  id: string;
  /** Cabeçalho (versalete) e nome no menu "Colunas". */
  titulo: string;
  celula: (linha: T) => ReactNode;
  /** Com ela, a coluna ordena (texto compara sem acento; nulo vai para o fim). */
  ordenar?: (linha: T) => string | number | null;
  alinhar?: "inicio" | "fim" | "centro";
  /** Largura da coluna (CSS), ex.: "8rem". Sem ela, divide o que sobra. */
  largura?: string;
  /** Não pode ser escondida pelo "Colunas". */
  fixa?: boolean;
  /** Começa escondida (a pessoa liga em "Colunas"). */
  escondidaPorPadrao?: boolean;
  /** Cabeçalho só para o leitor de tela (ex.: a coluna do interruptor). */
  tituloOculto?: boolean;
};

export type Ordem = { coluna: string; sentido: "asc" | "desc" } | null;

const comparavel = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

/** Ordena pela coluna (estável: o empate fica na ordem que veio). Sem ordem, a lista como veio. */
export function ordenarLinhas<T>(linhas: readonly T[], colunas: readonly ColunaDaLista<T>[], ordem: Ordem): T[] {
  const col = ordem && colunas.find((c) => c.id === ordem.coluna && c.ordenar);
  if (!col || !ordem) return [...linhas];
  const sinal = ordem.sentido === "asc" ? 1 : -1;
  return linhas
    .map((l, i) => ({ l, i, v: col.ordenar!(l) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : comparavel(String(a.v)).localeCompare(comparavel(String(b.v)), "pt-BR");
      return c * sinal || a.i - b.i;
    })
    .map((x) => x.l);
}

/** Próximo clique no cabeçalho: crescente, decrescente e de volta à ordem padrão. */
export function proximaOrdem(atual: Ordem, coluna: string): Ordem {
  if (atual?.coluna !== coluna) return { coluna, sentido: "asc" };
  return atual.sentido === "asc" ? { coluna, sentido: "desc" } : null;
}

// ---------------------------------------------------------------- caixa de seleção e interruptor

/** Caixa de marcar sem <input> (papel "checkbox"): seleção das linhas. `misto` = alguns marcados. */
export function CaixaDeSelecao({ marcada, misto, rotulo, aoMudar }: { marcada: boolean; misto?: boolean; rotulo: string; aoMudar: (v: boolean) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={misto ? "mixed" : marcada} aria-label={rotulo} className="lp-caixa" onClick={() => aoMudar(!marcada)}>
      <span className="lp-caixa__quadro" aria-hidden="true">
        {misto ? "–" : marcada ? "✓" : ""}
      </span>
    </button>
  );
}

/** Interruptor (papel "switch"). Sem `aoMudar`, só mostra (quem não pode mudar). */
export function Interruptor({ ligado, rotulo, aoMudar, ocupado, testid }: { ligado: boolean; rotulo: string; aoMudar?: (v: boolean) => void; ocupado?: boolean; testid?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      aria-label={rotulo}
      className="lp-interruptor"
      disabled={!aoMudar || ocupado}
      aria-busy={ocupado || undefined}
      data-testid={testid}
      onClick={() => aoMudar?.(!ligado)}
    >
      <span className="lp-interruptor__trilho" aria-hidden="true">
        <span className="lp-interruptor__bolinha" />
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- tabela

type PropsDaLinha = HTMLAttributes<HTMLElement> & { "data-testid"?: string };

export type SelecaoDaLista<T> = {
  selecionados: ReadonlySet<number | string>;
  aoMudar: (chaves: (number | string)[], marcar: boolean) => void;
  rotuloDaLinha: (linha: T) => string;
};

/** Clique que nasceu num botão, link ou interruptor de dentro da linha não abre a gaveta. */
const cliqueEmControle = (e: MouseEvent) => !!(e.target as HTMLElement).closest("button, a, input, select, textarea, [role=switch], [role=checkbox]");

export function TabelaPadrao<T>({
  rotulo,
  id,
  colunas,
  linhas,
  chave,
  ordem,
  aoOrdenar,
  selecao,
  aoAbrir,
  linhaAberta,
  propsDaLinha,
}: {
  rotulo: string;
  id?: string;
  colunas: ColunaDaLista<T>[];
  linhas: T[];
  chave: (linha: T) => number | string;
  ordem: Ordem;
  aoOrdenar: (o: Ordem) => void;
  selecao?: SelecaoDaLista<T>;
  aoAbrir?: (linha: T) => void;
  linhaAberta?: number | string | null;
  propsDaLinha?: (linha: T) => PropsDaLinha;
}) {
  const chaves = linhas.map(chave);
  const marcadas = selecao ? chaves.filter((k) => selecao.selecionados.has(k)).length : 0;
  return (
    <div className="lp-tabela-rolagem">
      <table className="lp-tabela" id={id} aria-label={rotulo}>
        <colgroup>
          {selecao && <col className="lp-tabela__col-caixa" />}
          {colunas.map((c) => (
            <col key={c.id} style={c.largura ? { width: c.largura } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {selecao && (
              <th scope="col" className="lp-tabela__caixa">
                <CaixaDeSelecao
                  marcada={linhas.length > 0 && marcadas === linhas.length}
                  misto={marcadas > 0 && marcadas < linhas.length}
                  rotulo="Selecionar todos desta página"
                  aoMudar={(v) => selecao.aoMudar(chaves, v)}
                />
              </th>
            )}
            {colunas.map((c) => {
              const sentido = ordem?.coluna === c.id ? ordem.sentido : null;
              return (
                <th
                  key={c.id}
                  scope="col"
                  data-alinhar={c.alinhar}
                  aria-sort={c.ordenar ? (sentido === "asc" ? "ascending" : sentido === "desc" ? "descending" : "none") : undefined}
                >
                  {c.ordenar ? (
                    <button type="button" className="lp-tabela__ordenar" onClick={() => aoOrdenar(proximaOrdem(ordem, c.id))}>
                      <span className={c.tituloOculto ? "lp-so-leitor" : undefined}>{c.titulo}</span>
                      <span className="lp-tabela__seta" aria-hidden="true">
                        {sentido === "asc" ? "↑" : sentido === "desc" ? "↓" : "↕"}
                      </span>
                    </button>
                  ) : (
                    <span className={c.tituloOculto ? "lp-so-leitor" : undefined}>{c.titulo}</span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => {
            const k = chave(l);
            const marcada = !!selecao?.selecionados.has(k);
            const extra = propsDaLinha?.(l) ?? {};
            return (
              <tr
                key={k}
                {...extra}
                className={["lp-tabela__linha", aoAbrir && "lp-tabela__linha--abre", extra.className].filter(Boolean).join(" ")}
                data-selecionada={marcada || undefined}
                data-aberta={linhaAberta === k || undefined}
                onClick={aoAbrir ? (e) => !cliqueEmControle(e) && aoAbrir(l) : undefined}
              >
                {selecao && (
                  <td className="lp-tabela__caixa">
                    <CaixaDeSelecao marcada={marcada} rotulo={selecao.rotuloDaLinha(l)} aoMudar={(v) => selecao.aoMudar([k], v)} />
                  </td>
                )}
                {colunas.map((c) => (
                  <td key={c.id} data-alinhar={c.alinhar} data-coluna={c.id}>
                    {c.celula(l)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A lista no celular: um cartão por linha (o conteúdo de cada cartão é da tela). */
export function CartoesDaLista<T>({ rotulo, id, linhas, chave, cartao, propsDaLinha }: { rotulo: string; id?: string; linhas: T[]; chave: (l: T) => number | string; cartao: (l: T) => ReactNode; propsDaLinha?: (linha: T) => PropsDaLinha }) {
  return (
    <ul className="lp-cartoes" id={id} aria-label={rotulo}>
      {linhas.map((l) => {
        const extra = propsDaLinha?.(l) ?? {};
        return (
          <li key={chave(l)} {...extra} className={["lp-cartao", extra.className].filter(Boolean).join(" ")}>
            {cartao(l)}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- seleção

/**
 * Barra que aparece com a seleção: "N selecionados:", as ações (da tela) e, à direita, "Desfazer" (só para a
 * ação em massa que acabou de ser feita). `mensagem` anuncia o resultado (aria-live).
 */
export function BarraDeSelecao({
  quantidade,
  acoes,
  aoLimpar,
  desfazer,
  mensagem,
}: {
  quantidade: number;
  acoes?: ReactNode;
  aoLimpar: () => void;
  desfazer?: { aoDesfazer: () => void; ocupado?: boolean } | null;
  mensagem?: string;
}) {
  return (
    <div className="lp-selecao" role="region" aria-label="Ação em massa" data-testid="barra-de-selecao">
      {quantidade > 0 ? (
        <>
          <CaixaDeSelecao marcada misto={false} rotulo="Limpar a seleção" aoMudar={aoLimpar} />
          <strong className="lp-selecao__quantos">{quantidade === 1 ? "1 selecionado:" : `${quantidade} selecionados:`}</strong>
          <div className="lp-selecao__acoes">{acoes}</div>
        </>
      ) : (
        <button type="button" className="lp-selecao__fechar" onClick={aoLimpar} aria-label="Fechar a barra de ação em massa">
          <Icone nome="fechar" />
        </button>
      )}
      <p className="lp-selecao__mensagem" aria-live="polite">
        {mensagem}
      </p>
      {desfazer && (
        <button type="button" className="lp-selecao__desfazer" onClick={desfazer.aoDesfazer} disabled={desfazer.ocupado}>
          <Icone nome="desfazer" />
          Desfazer
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- paginação

export function Paginacao({ pagina, total, porPagina, nome, aoMudar }: { pagina: number; total: number; porPagina: number; nome: [string, string]; aoMudar: (p: number) => void }) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const de = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const ate = Math.min(total, pagina * porPagina);
  return (
    <nav className="lp-paginacao" aria-label="Páginas da lista">
      <span>{total === 0 ? `Nenhum ${nome[0]}` : `${de}–${ate} de ${total} ${total === 1 ? nome[0] : nome[1]}`}</span>
      {paginas > 1 && (
        <span className="lp-paginacao__botoes">
          <span>
            Página {pagina} de {paginas}
          </span>
          <button type="button" className="lp-paginacao__botao" aria-label="Página anterior" disabled={pagina <= 1} onClick={() => aoMudar(pagina - 1)}>
            ‹
          </button>
          <button type="button" className="lp-paginacao__botao" aria-label="Próxima página" disabled={pagina >= paginas} onClick={() => aoMudar(pagina + 1)}>
            ›
          </button>
        </span>
      )}
    </nav>
  );
}

// ---------------------------------------------------------------- estados

/**
 * Carregando, erro e vazio. Erro tem "Tentar de novo"; vazio diz o próximo passo (`acao`). Fora desses três,
 * mostra `children` (a lista). `id` (opcional) é o mesmo id da lista: fica no aviso quando ele aparece no lugar dela,
 * para o `aria-controls` das visões sempre apontar para algo que existe.
 */
export function EstadoDaLista({
  id,
  carregando,
  erro,
  vazio,
  textoCarregando,
  aoTentarDeNovo,
  acao,
  children,
}: {
  id?: string;
  carregando: boolean;
  erro: string;
  vazio: string | null;
  textoCarregando: string;
  aoTentarDeNovo?: () => void;
  acao?: ReactNode;
  children: ReactNode;
}) {
  if (erro)
    return (
      <div className="lp-estado" data-testid="lista-erro" id={id}>
        <Aviso tipo="perigo">{erro}</Aviso>
        {aoTentarDeNovo && (
          <Botao variante="secundario" onClick={aoTentarDeNovo}>
            Tentar de novo
          </Botao>
        )}
      </div>
    );
  if (carregando)
    return (
      <div className="lp-estado lp-estado--carregando" aria-busy="true" data-testid="lista-carregando" id={id}>
        <p>{textoCarregando}</p>
        <span className="lp-esqueleto" aria-hidden="true" />
        <span className="lp-esqueleto" aria-hidden="true" />
        <span className="lp-esqueleto" aria-hidden="true" />
      </div>
    );
  if (vazio)
    return (
      <div className="hor-vazio lp-estado" data-testid="lista-vazia" id={id}>
        <p>{vazio}</p>
        {acao}
      </div>
    );
  return <>{children}</>;
}

// ---------------------------------------------------------------- nome que abre e cartão do celular (parte 11a)

/**
 * A primeira coluna de uma lista: o nome (botão que abre a gaveta, para o teclado; texto forte para quem só vê), uma
 * linha discreta embaixo (`detalhe`) e, antes, uma miniatura ou as iniciais (`inicio`). `rotulo` é o nome do botão
 * para o leitor de tela (ex.: "Editar Farinha de trigo").
 */
export function NomeQueAbre({ nome, rotulo, aoAbrir, detalhe, inicio }: { nome: ReactNode; rotulo: string; aoAbrir?: () => void; detalhe?: ReactNode; inicio?: ReactNode }) {
  return (
    <span className="lp-nome">
      {inicio}
      <span className="lp-nome__texto">
        {aoAbrir ? (
          <button type="button" className="lp-nome__botao" aria-label={rotulo} onClick={aoAbrir}>
            {nome}
          </button>
        ) : (
          <strong className="lp-nome__botao">{nome}</strong>
        )}
        {detalhe && <span className="lp-nome__detalhe">{detalhe}</span>}
      </span>
    </span>
  );
}

/**
 * Cartão de uma linha no celular (dentro de `CartoesDaLista`): o cartão inteiro abre a gaveta (`aoAbrir`), com o
 * título e as linhas de baixo (`children`); `lado` fica à direita, fora do botão (ex.: um interruptor ou um selo).
 * `depois` fica embaixo, fora do botão (ex.: um botão de ação da linha).
 */
export function CartaoQueAbre({ titulo, rotulo, aoAbrir, lado, depois, children }: { titulo: ReactNode; rotulo: string; aoAbrir?: () => void; lado?: ReactNode; depois?: ReactNode; children?: ReactNode }) {
  const corpo = (
    <span className="lp-cartao-item__texto">
      <strong className="lp-cartao-item__titulo">{titulo}</strong>
      {children}
    </span>
  );
  return (
    <div className="lp-cartao-item">
      <div className="lp-cartao-item__linha">
        {aoAbrir ? (
          <button type="button" className="lp-cartao-item__abrir" aria-label={rotulo} onClick={aoAbrir}>
            {corpo}
          </button>
        ) : (
          <div className="lp-cartao-item__abrir">{corpo}</div>
        )}
        {lado && <span className="lp-cartao-item__lado">{lado}</span>}
      </div>
      {depois && <div className="lp-cartao-item__depois">{depois}</div>}
    </div>
  );
}

/** "+" redondo do celular, acima da barra de baixo. A lista deixa espaço no fim para ele (CSS). */
export function BotaoFlutuante({ rotulo, aoClicar }: { rotulo: string; aoClicar: () => void }) {
  return (
    <button type="button" className="lp-flutuante" aria-label={rotulo} onClick={aoClicar}>
      <Icone nome="mais" />
    </button>
  );
}

// ---------------------------------------------------------------- gaveta

export type AbaDaGaveta = { id: string; nome: string };

/** Abas da gaveta (no cabeçalho dela): setas, Home e End. Os painéis ficam montados (o que foi digitado fica). */
export function AbasDaGaveta({ abas, atual, aoEscolher, prefixo }: { abas: AbaDaGaveta[]; atual: string; aoEscolher: (id: string) => void; prefixo: string }) {
  return (
    <div className="lp-gaveta-abas" role="tablist" aria-label="Partes do cadastro">
      {abas.map((a, i) => (
        <button
          key={a.id}
          id={`${prefixo}-aba-${a.id}`}
          type="button"
          role="tab"
          aria-selected={a.id === atual}
          aria-controls={`${prefixo}-painel-${a.id}`}
          tabIndex={a.id === atual ? 0 : -1}
          className="lp-gaveta-abas__aba"
          onClick={() => aoEscolher(a.id)}
          onKeyDown={(e) => {
            const ir = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: abas.length - 1 }[e.key];
            if (ir === undefined) return;
            e.preventDefault();
            const destino = abas[(ir + abas.length) % abas.length]!;
            aoEscolher(destino.id);
            document.getElementById(`${prefixo}-aba-${destino.id}`)?.focus();
          }}
        >
          {a.nome}
        </button>
      ))}
    </div>
  );
}

export function PainelDaAba({ id, atual, prefixo, children }: { id: string; atual: string; prefixo: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${prefixo}-painel-${id}`} aria-labelledby={`${prefixo}-aba-${id}`} hidden={id !== atual} className="lp-gaveta-painel">
      {children}
    </div>
  );
}
