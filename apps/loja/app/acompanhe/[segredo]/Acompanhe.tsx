"use client";

/**
 * O "Acompanhe" público sem conta (ideia 28, S4; decisão 0076). Só LÊ o que o servidor diz: a senha, a situação, quantos
 * estão na frente e a previsão. Nada de nome, itens ou valores (o servidor nem manda).
 *
 * Atualiza sozinha por LEITURA PERIÓDICA (`proximaLeituraDoAcompanhe`): a cada 10 s na fila ou preparando, 15 s no Pronto;
 * para no Entregue e no Cancelado. Uma leitura por vez; aba escondida não pergunta (volta na hora quando reaparece); "muitas
 * atualizações" espera 1 minuto; link que não vale para de perguntar.
 */
import { useCallback, useEffect, useState } from "react";
import {
  ACOMPANHE_NAO_ENCONTRADO,
  acompanheAindaAvisa,
  NOME_DA_SITUACAO_DO_ACOMPANHE,
  proximaLeituraDoAcompanhe,
  textoDaPosicao,
  TEXTO_DA_SITUACAO_DO_ACOMPANHE,
  type AcompanhePublico,
  type SituacaoDoAcompanhe,
} from "@erp/dominio/acompanhe";
import { marcarLigacaoDaSenhaUsada } from "../../meu-pedido/avisos";
import { AvisarSenha } from "./AvisarSenha";

const ESPERA_DO_LIMITE_MS = 60_000;
const ESPERA_DO_ERRO_MS = 10_000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const horaComSegundos = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** A linha de etapas (o cancelado não tem linha). */
const ETAPAS: SituacaoDoAcompanhe[] = ["na_fila", "preparando", "pronto", "entregue"];

export function Acompanhe({ segredo }: { segredo: string }) {
  const [dados, setDados] = useState<AcompanhePublico | null>(null);
  const [naoAchou, setNaoAchou] = useState(false);
  const [erro, setErro] = useState("");

  /** Lê uma vez. Devolve quanto esperar até a próxima (nulo: não lê mais). */
  const ler = useCallback(async (): Promise<number | null> => {
    try {
      const r = await fetch(`/api/loja/acompanhe/${encodeURIComponent(segredo)}`, { cache: "no-store" });
      if (r.status === 404) {
        setDados(null);
        setNaoAchou(true);
        setErro("");
        return null;
      }
      if (r.status === 429) {
        setErro("Muitas atualizações seguidas. Esperando um minuto…");
        return ESPERA_DO_LIMITE_MS;
      }
      if (!r.ok) {
        setErro("Não deu para atualizar agora. Tentando de novo…");
        return ESPERA_DO_ERRO_MS;
      }
      const d = (await r.json()) as AcompanhePublico;
      setErro("");
      setDados(d);
      return proximaLeituraDoAcompanhe(d.situacao);
    } catch {
      setErro("Sem conexão. Tentando de novo…");
      return ESPERA_DO_ERRO_MS;
    }
  }, [segredo]);

  // Uma leitura por vez: a próxima só é marcada quando a anterior volta. Aba escondida para; ao reaparecer, lê na hora.
  useEffect(() => {
    let parado = false;
    let lendo = false;
    let terminou = false;
    let espera: ReturnType<typeof setTimeout> | undefined;
    const ciclo = async () => {
      if (parado || lendo || terminou || document.visibilityState === "hidden") return;
      lendo = true;
      clearTimeout(espera);
      const proxima = await ler();
      lendo = false;
      if (proxima === null) terminou = true;
      else if (!parado) espera = setTimeout(() => void ciclo(), proxima);
    };
    const aoVoltar = () => {
      if (document.visibilityState === "visible") void ciclo();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    void ciclo();
    return () => {
      parado = true;
      clearTimeout(espera);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [ler]);

  // O aviso da senha é um só (H21): passou da espera (pronto, entregue, cancelado), o aviso já saiu ou não sai mais, e a ligação
  // guardada neste aparelho fica marcada como usada (o toque no aviso ainda abre o Acompanhe). Numa rodada nova (de volta à
  // fila), o cartão oferece "Avisar no celular" de novo, e não "Aviso ligado" (revisão do PR 684, L2).
  const situacao = dados?.situacao;
  useEffect(() => {
    if (situacao && !acompanheAindaAvisa(situacao)) void marcarLigacaoDaSenhaUsada(segredo);
  }, [situacao, segredo]);

  if (naoAchou)
    return (
      <div className="lo">
        <section className="lo-cartao" aria-labelledby="lo-nao-achou">
          <h2 id="lo-nao-achou">Pedido não encontrado</h2>
          <p data-testid="acompanhe-nao-encontrado">{ACOMPANHE_NAO_ENCONTRADO}</p>
        </section>
      </div>
    );
  if (!dados)
    return (
      <div className="lo" aria-live="polite">
        {erro ? <p className="lo-aviso">{erro}</p> : <p className="lo-suave">Carregando o seu pedido…</p>}
      </div>
    );

  const atual = ETAPAS.indexOf(dados.situacao);
  return (
    <div className="lo">
      <section className="lo-cartao lo-acompanhar" aria-labelledby="lo-situacao-titulo" data-etapa={dados.situacao} data-testid="acompanhe">
        <div className="lo-codigo lo-senha" data-testid="acompanhe-senha">
          <p className="lo-suave">Sua senha</p>
          <p className="lo-codigo__numeros" aria-label={`Sua senha: ${dados.senha.split("").join(" ")}`}>
            {dados.senha}
          </p>
        </div>
        <div aria-live="polite" className="lo-acompanhar__agora">
          <p className="lo-suave">Agora</p>
          <h2 id="lo-situacao-titulo" data-testid="acompanhe-situacao">
            {NOME_DA_SITUACAO_DO_ACOMPANHE[dados.situacao]}
          </h2>
          <p>{TEXTO_DA_SITUACAO_DO_ACOMPANHE[dados.situacao]}</p>
          {dados.aFrente !== null && (
            <p className="lo-acompanhe__posicao" data-testid="acompanhe-posicao">
              <strong>{textoDaPosicao(dados.aFrente)}</strong>
              {dados.aFrente > 0 && <span className="lo-suave"> ({dados.aFrente === 1 ? "1 pedido na sua frente" : `${dados.aFrente} pedidos na sua frente`})</span>}
            </p>
          )}
        </div>
        {dados.previsao && (
          <div className="lo-previsao lo-previsao--grande" data-testid="acompanhe-previsao">
            <p>
              Pronto por volta das <strong>{hora(dados.previsao.previstoPara)}</strong> <span className="lo-suave">({dados.previsao.texto})</span>
            </p>
          </div>
        )}
        {atual >= 0 && (
          <ol className="lo-etapas" aria-label="Etapas do pedido">
            {ETAPAS.map((e, n) => (
              <li key={e} data-etapa={e} className={n < atual ? "lo-etapa lo-etapa--feita" : n === atual ? "lo-etapa lo-etapa--atual" : "lo-etapa"} aria-current={n === atual ? "step" : undefined}>
                <span className="lo-etapa__marca" aria-hidden="true">
                  {n < atual ? "✓" : ""}
                </span>
                <span>
                  {NOME_DA_SITUACAO_DO_ACOMPANHE[e]}
                  <span className="lo-oculto">{n < atual ? " (feito)" : n === atual ? " (agora)" : ""}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
        <p className="lo-suave lo-atualizado" data-testid="acompanhe-atualizado">
          {proximaLeituraDoAcompanhe(dados.situacao) === null ? "Atualizado às " : "Atualiza sozinho. Última atualização às "}
          {horaComSegundos(dados.calculadoEm)}.
        </p>
      </section>
      <div aria-live="polite">{erro && <p className="lo-aviso">{erro}</p>}</div>
      {/* O aviso "Senha 047 pronta" (plano da senha, PR 10): só enquanto o pedido espera. */}
      {acompanheAindaAvisa(dados.situacao) && <AvisarSenha segredo={segredo} />}
      <p className="lo-suave">Quando o pedido ficar pronto, chamamos pela sua senha. Este link mostra só a senha e a situação do pedido.</p>
    </div>
  );
}
