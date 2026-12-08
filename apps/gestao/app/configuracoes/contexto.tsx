"use client";

/**
 * Peças da tela de Configurações (decisão 0042, parte 8): o bloco (título e explicação à esquerda, o campo à
 * direita), o lugar de cada bloco (seção e tela antiga) e as **alterações pendentes**, que a barra "Alterações não
 * salvas" junta. Nenhuma regra aqui: cada bloco grava pela rota de sempre, que confere a permissão no servidor.
 *
 * - `usarPendencia`: o bloco diz se mudou e como salvar e descartar. Dentro de Configurações, ele entra na barra e
 *   devolve `true` (o bloco esconde o próprio botão de salvar). Fora dela (ex.: a grade de horário da categoria, na
 *   tela de Categorias), devolve `false` e nada muda.
 * - `salvar` devolve `true` se gravou; se não, o próprio bloco mostra o erro do servidor (classe `cfg-bloco--erro`).
 */
import { createContext, useCallback, useContext, useEffect, useId, useRef, type ReactNode } from "react";
import { Aviso, Botao } from "@erp/interface";
import { blocoCombina, type CodigoDaSecao, type CodigoDaTela } from "@erp/dominio/configuracoes";

export type Pendencia = { id: string; secao: CodigoDaSecao; titulo: string; salvar: () => Promise<boolean>; descartar: () => void };
export type InfoDoBloco = { secao: CodigoDaSecao; tela: CodigoDaTela; titulo: string; explicacao: string };

/** Aviso que some sozinho (com "Desfazer" quando dá): um só na tela, para todas as seções. */
export type AvisoDaTela = { texto: string; desfazer?: () => void; focar?: boolean };

type ContextoDaTela = {
  busca: string;
  avisar: (a: AvisoDaTela) => void;
  marcarPendencia: (id: string, p: Pendencia | null) => void;
  registrarBloco: (id: string, info: InfoDoBloco | null) => void;
};

export const ContextoDasConfiguracoes = createContext<ContextoDaTela | null>(null);

type Lugar = { secao: CodigoDaSecao; tela: CodigoDaTela; nivel: 3 | 4 };
export const ContextoDoLugar = createContext<Lugar | null>(null);

/** O aviso rápido da tela (o "Salvo", o "desativado" com Desfazer). Fora de Configurações, não faz nada. */
export function usarAvisoRapido(): (texto: string, extra?: Omit<AvisoDaTela, "texto">) => void {
  const avisar = useContext(ContextoDasConfiguracoes)?.avisar;
  return useCallback((texto, extra) => avisar?.({ texto, ...extra }), [avisar]);
}

/** O bloco entra na barra "Alterações não salvas" enquanto `mudou` for verdadeiro. */
export function usarPendencia(id: string, titulo: string, mudou: boolean, salvar: () => Promise<boolean>, descartar: () => void): boolean {
  const ctx = useContext(ContextoDasConfiguracoes);
  const lugar = useContext(ContextoDoLugar);
  const atual = useRef({ salvar, descartar });
  atual.current = { salvar, descartar };
  const marcar = ctx?.marcarPendencia;
  const secao = lugar?.secao;
  useEffect(() => {
    if (!marcar || !secao) return;
    marcar(id, mudou ? { id, secao, titulo, salvar: () => atual.current.salvar(), descartar: () => atual.current.descartar() } : null);
    return () => marcar(id, null);
  }, [marcar, secao, id, titulo, mudou]);
  return !!ctx && !!lugar;
}

/**
 * Um bloco: título e explicação à esquerda, o campo à direita (no celular, um embaixo do outro). `largo`: o
 * conteúdo ocupa a largura toda, embaixo do título (listas e grades). Some quando a busca não acha o título nem a
 * explicação. `erro`: o erro do servidor, no próprio bloco.
 */
export function Bloco({
  id,
  titulo,
  explicacao,
  children,
  largo,
  erro,
  acao,
  testid,
}: {
  id: string;
  titulo: string;
  explicacao: string;
  children: ReactNode;
  largo?: boolean;
  erro?: string;
  /** Botão ao lado do título (ex.: "Novo tipo"). */
  acao?: ReactNode;
  testid?: string;
}) {
  const ctx = useContext(ContextoDasConfiguracoes);
  const lugar = useContext(ContextoDoLugar);
  const idTitulo = useId();
  const registrar = ctx?.registrarBloco;
  useEffect(() => {
    if (!registrar || !lugar) return;
    registrar(id, { secao: lugar.secao, tela: lugar.tela, titulo, explicacao });
    return () => registrar(id, null);
  }, [registrar, lugar, id, titulo, explicacao]);
  const visivel = !ctx || blocoCombina(ctx.busca, titulo, explicacao);
  const Titulo = lugar?.nivel === 4 ? "h4" : "h3";
  return (
    <section
      id={`bloco-${id}`}
      className={["cfg-bloco", largo && "cfg-bloco--largo", erro && "cfg-bloco--erro"].filter(Boolean).join(" ")}
      aria-labelledby={idTitulo}
      hidden={!visivel}
      data-testid={testid ?? `bloco-${id}`}
      tabIndex={-1}
    >
      <div className="cfg-bloco__texto">
        <div className="cfg-bloco__cabeca">
          <Titulo id={idTitulo} className="cfg-bloco__titulo">
            {titulo}
          </Titulo>
          {acao}
        </div>
        <p className="cfg-bloco__explicacao">{explicacao}</p>
      </div>
      <div className="cfg-bloco__campo">
        {children}
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      </div>
    </section>
  );
}

/**
 * A leitura de um bloco (ou de uma seção inteira) falhou: o erro do servidor e "Tentar de novo", que lê de novo pela
 * mesma rota (conferência final da decisão 0042: antes o erro ficava sem saída, e em Estações junto de um "Carregando..."
 * eterno).
 */
export function ErroDaLeitura({ mensagem, aoTentarDeNovo, testid }: { mensagem: string; aoTentarDeNovo: () => void; testid?: string }) {
  return (
    <div className="cfg-erro-leitura" data-testid={testid ?? "erro-de-leitura"}>
      <Aviso tipo="perigo">{mensagem}</Aviso>
      <Botao variante="secundario" onClick={aoTentarDeNovo}>
        Tentar de novo
      </Botao>
    </div>
  );
}

/** Junta nomes numa frase: "A", "A e B", "A, B e C". */
export function emFrase(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}
