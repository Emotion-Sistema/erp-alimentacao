"use client";

/**
 * Painel de retirada (T4, decisão 0066): a TV da loja, deitada (1920 x 1080), com duas colunas: "Preparando" e
 * "Pronto". Cada senha pronta diz o que acontece agora, pelo modo (H3): "Comer aqui", o atendente leva até a mesa (H9);
 * "Levar", retire no caixa (pedido do responsável, 26/12/2026). Nenhuma frase manda o cliente ao balcão.
 * O pedido feito pelo app (loja online) leva o símbolo do app no canto do cartão (H96).
 * Só LÊ da fonte (`fonte/painel.ts`): quem decide a etapa, o modo, a origem, quando a senha sai do "Pronto" (tempo ou
 * entrega) e o nome que aparece é a fonte. Nada pisca: a senha que fica pronta entra suave, uma vez.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { escolherFonteDoPainel } from "../../fonte";
import type { FilaDoPainel, FonteDoPainel, LugarNaLoja, ModoDeComer, SenhaNoPainel } from "../../fonte/painel";
import { Icone } from "../icones";
import { horaCurta, nomeDoLugar, primeiroNomeParaMostrar, useLeituraPeriodica } from "../senha-pronta";

/** De quanto em quanto tempo a TV pergunta à fonte. */
export const LEITURA_DO_PAINEL_MS = 3_000;
/** Quantas senhas cabem em cada coluna; o resto vira "e mais N". */
const CABEM_PREPARANDO = 12;
const CABEM_PRONTOS = 8;

/** O que a senha pronta diz, pelo modo (H3/H9) e, no Comer aqui, com a mesa ou a bancada quando houver (H90/H97). */
export function etiquetaDoPronto(modo: ModoDeComer, mesa: LugarNaLoja | null): string {
  if (modo === "levar") return "Retire no caixa";
  return `O atendente leva até ${nomeDoLugar(mesa) ?? "a mesa"}`;
}

/**
 * A unidade do painel. Na fonte fictícia, `?unidade=` (padrão 1). Na real, a unidade vem do aparelho pareado e o
 * servidor ignora o que o endereço disser.
 */
function unidadeDoEndereco(busca: string): number {
  const n = Number(new URLSearchParams(busca).get("unidade"));
  return Number.isInteger(n) && n > 0 ? n : 1;
}

export function PainelDeRetirada() {
  const [fonte, setFonte] = useState<FonteDoPainel | null>(null);
  const [unidade, setUnidade] = useState(1);
  const [fila, setFila] = useState<FilaDoPainel | null>(null);
  const [novas, setNovas] = useState<ReadonlySet<string>>(new Set());
  const [semConexao, setSemConexao] = useState(false);
  const [relogio, setRelogio] = useState<number | null>(null);
  const [escala, setEscala] = useState(1);
  const anterior = useRef<FilaDoPainel | null>(null);

  // A fonte só existe no navegador (a fictícia lê o endereço da página).
  useEffect(() => {
    setFonte(escolherFonteDoPainel(window.location.search));
    setUnidade(unidadeDoEndereco(window.location.search));
  }, []);

  // A tela é desenhada em 1920 x 1080 e encaixada na TV.
  useEffect(() => {
    const ajustar = () => setEscala(Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
    ajustar();
    window.addEventListener("resize", ajustar);
    return () => window.removeEventListener("resize", ajustar);
  }, []);

  const ler = useCallback(async (): Promise<number | null> => {
    if (!fonte) return null;
    setRelogio(Date.now());
    try {
      const f = await fonte.filaDoPainel(unidade);
      const antes = anterior.current;
      // Só anima o que ficou pronto DEPOIS da primeira leitura (ao ligar a TV, nada entra mexendo).
      const jaProntas = new Set(antes?.prontos.map((s) => s.senha) ?? []);
      setNovas(antes ? new Set(f.prontos.map((s) => s.senha).filter((s) => !jaProntas.has(s))) : new Set());
      anterior.current = f;
      setFila(f);
      setSemConexao(false);
    } catch {
      setSemConexao(true);
    }
    return LEITURA_DO_PAINEL_MS;
  }, [fonte, unidade]);

  useLeituraPeriodica(fonte ? ler : null);

  const preparando = fila?.preparando ?? [];
  const prontos = fila?.prontos ?? [];
  return (
    <div className="palco-tv">
      <main className="painel-tv" style={{ ["--escala" as string]: escala }} data-sem-conexao={semConexao ? "" : undefined}>
        <header className="painel-topo">
          <img src="/marca/logo-horizontal.webp" alt="E-MOTION" />
          {semConexao ? (
            // No lugar da chamada: não cobre nenhuma senha.
            <p className="painel-sem-conexao" role="alert">
              <Icone nome="alerta" traco={2.4} />
              <span>
                <b>Sem conexão:</b> se precisar, pergunte no caixa.
              </span>
            </p>
          ) : (
            <p className="painel-chamada">Acompanhe a sua senha</p>
          )}
          {fonte?.ficticia && <span className="painel-exemplo">Dados de exemplo</span>}
          <p className="painel-hora" aria-label="Hora agora">
            {relogio !== null ? horaCurta(relogio) : ""}
          </p>
        </header>

        {!fila ? (
          <p className="painel-carregando">{semConexao ? "O painel está sem conexão. Se precisar, pergunte no caixa." : "Carregando as senhas…"}</p>
        ) : (
          <div className="painel-colunas">
            <section className="coluna coluna--preparando" aria-labelledby="titulo-preparando">
              <h2 id="titulo-preparando">
                <Icone nome="relogio" traco={2.4} />
                <span>Preparando</span>
              </h2>
              {preparando.length === 0 ? (
                <p className="coluna-vazia">Nenhum pedido em preparo agora.</p>
              ) : (
                <ol className="senhas senhas--preparando">
                  {preparando.slice(0, CABEM_PREPARANDO).map((s) => (
                    <Senha key={s.senha} s={s} />
                  ))}
                </ol>
              )}
              {preparando.length > CABEM_PREPARANDO && <p className="coluna-mais">e mais {preparando.length - CABEM_PREPARANDO} em preparo</p>}
            </section>

            <section className="coluna coluna--pronto" aria-labelledby="titulo-pronto">
              <h2 id="titulo-pronto">
                <Icone nome="check" traco={3} />
                <span>Pronto</span>
              </h2>
              {prontos.length === 0 ? (
                <p className="coluna-vazia">As senhas prontas aparecem aqui.</p>
              ) : (
                <ol className={`senhas senhas--pronto${prontos.length <= 4 ? " senhas--poucas" : ""}`} aria-live="polite">
                  {prontos.slice(0, CABEM_PRONTOS).map((s) => (
                    <Senha key={s.senha} s={s} nova={novas.has(s.senha)} comModo />
                  ))}
                </ol>
              )}
              {prontos.length > CABEM_PRONTOS && <p className="coluna-mais">e mais {prontos.length - CABEM_PRONTOS} prontas: pergunte no caixa</p>}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

/** Uma senha. Na coluna "Pronto" (`comModo`), com a etiqueta do modo embaixo. */
function Senha({ s, nova = false, comModo = false }: { s: SenhaNoPainel; nova?: boolean; comModo?: boolean }) {
  const nome = primeiroNomeParaMostrar(s.primeiroNome);
  const etiqueta = etiquetaDoPronto(s.modo, s.mesa);
  const doApp = s.origem === "app";
  const icone = doApp ? <img className="senha-tv-app" src="/marca/icone-192.png" alt="Pedido pelo app" /> : null;
  const rotulo = [`Senha ${s.senha}`, nome, doApp ? "pedido pelo app" : null, comModo ? etiqueta : null].filter(Boolean).join(", ");
  return (
    <li
      className={`senha-tv${nova ? " senha-tv--nova" : ""}`}
      data-senha={s.senha}
      data-modo={comModo ? s.modo : undefined}
      data-origem={s.origem}
      aria-label={rotulo}
    >
      {/* H96: o símbolo do app, pequeno: no canto do cartão pronto; ao lado do nome no Preparando (cartão estreito). */}
      {comModo && icone}
      <div className="senha-tv-linha">
        <b>{s.senha}</b>
        {(nome || (!comModo && icone)) && (
          <span>
            {!comModo && icone}
            {nome}
          </span>
        )}
      </div>
      {comModo && (
        <small className="senha-tv-modo">
          <Icone nome={s.modo === "aqui" ? "aqui" : "levar"} traco={2.4} />
          {etiqueta}
        </small>
      )}
    </li>
  );
}
