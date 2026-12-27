"use client";

/**
 * "Acompanhe pelo celular", sem app (T4, decisão 0066). Só LÊ da fonte (`fonte/painel.ts`): a senha, o modo, a etapa
 * (Recebido · Preparando · Pronto) e a previsão. Nenhum dado pessoal (nem o primeiro nome), nenhum valor, nada interno.
 *
 * O "Pronto" segue o modo (H3/H9, pedido do responsável em 26/12/2026): "Comer aqui", o atendente leva até a mesa;
 * "Levar", retire no caixa. Nenhuma frase manda o cliente ao balcão.
 *
 * Atualiza sozinha a cada 5 s; sem conexão, tenta de novo em 10 s sem apagar o que já mostrou. Para de atualizar quando o
 * pedido foi retirado ou o código não existe. Aba escondida não pergunta (volta na hora quando reaparece).
 */
import { useCallback, useEffect, useState } from "react";
import { escolherFonteDoAcompanhe } from "../../../fonte";
import { ETAPAS_DA_SENHA, NOME_DA_ETAPA_DA_SENHA, type AcompanhamentoDaSenha, type EtapaDaSenha, type FonteDoPainel, type LugarNaLoja, type ModoDeComer } from "../../../fonte/painel";
import { Icone } from "../../icones";
import { horaCurta, nomeDoLugar, useLeituraPeriodica } from "../../senha-pronta";

export const LEITURA_DO_ACOMPANHE_MS = 5_000;
const ESPERA_DO_ERRO_MS = 10_000;

const TEXTO_DA_ETAPA: Record<Exclude<EtapaDaSenha, "pronto">, string> = {
  recebido: "Recebemos o seu pedido. Ele já está com a cozinha.",
  preparando: "O seu pedido está sendo preparado.",
};

/** O "Pronto" e o "entregue", pelo modo (H3/H9) e, no Comer aqui, com a mesa ou a bancada quando houver (H90/H97). */
function textosDoModo(modo: ModoDeComer, mesa: LugarNaLoja | null): { pronto: string; prontoApoio: string; entregue: string } {
  if (modo === "levar") return { pronto: "Pronto! Retire no caixa.", prontoApoio: "Mostre a sua senha no caixa.", entregue: "Pedido retirado" };
  return {
    pronto: `Pronto! O atendente já vai levar até ${nomeDoLugar(mesa) ?? "a sua mesa"}.`,
    prontoApoio: mesa === "bancada" ? "É só aguardar na bancada." : "É só aguardar na sua mesa.",
    entregue: "Pedido entregue",
  };
}

const horaComSegundos = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function Acompanhe({ codigo }: { codigo: string }) {
  const [fonte, setFonte] = useState<FonteDoPainel | null>(null);
  const [dados, setDados] = useState<AcompanhamentoDaSenha | null>(null);
  const [semConexao, setSemConexao] = useState(false);

  useEffect(() => setFonte(escolherFonteDoAcompanhe(window.location.search)), []);

  const ler = useCallback(async (): Promise<number | null> => {
    if (!fonte) return null;
    try {
      const d = await fonte.acompanharPedido(codigo);
      setDados(d);
      setSemConexao(false);
      return !d.encontrado || d.retirado ? null : LEITURA_DO_ACOMPANHE_MS;
    } catch {
      setSemConexao(true);
      return ESPERA_DO_ERRO_MS;
    }
  }, [fonte, codigo]);

  useLeituraPeriodica(fonte ? ler : null);

  return (
    <main className="ac">
      <header className="ac-topo">
        <img src="/marca/logo-horizontal.webp" alt="E-MOTION" />
        {fonte?.ficticia && <span className="ac-exemplo">Dados de exemplo</span>}
      </header>

      {semConexao && (
        <p className="ac-aviso" role="alert">
          <Icone nome="alerta" />
          <span>Sem conexão. Tentando de novo…</span>
        </p>
      )}

      {!dados ? (
        !semConexao && <p className="ac-suave" aria-busy="true">Carregando a sua senha…</p>
      ) : !dados.encontrado ? (
        <section className="ac-cartao" data-testid="nao-encontrado">
          <h1>Não encontramos este pedido</h1>
          <p>Confira o QR Code do comprovante ou fale com a nossa equipe.</p>
        </section>
      ) : (
        <Senha d={dados} />
      )}
    </main>
  );
}

function Senha({ d }: { d: Extract<AcompanhamentoDaSenha, { encontrado: true }> }) {
  const atual = ETAPAS_DA_SENHA.indexOf(d.etapa);
  const pronto = d.etapa === "pronto" && !d.retirado;
  const textos = textosDoModo(d.modo, d.mesa);
  return (
    <>
      <div className="ac-senha" aria-label={`Senha ${d.senha}`}>
        <span>Sua senha</span>
        <b>{d.senha}</b>
      </div>

      <section className={`ac-cartao ac-situacao${pronto ? " ac-situacao--pronto" : ""}${d.retirado ? " ac-situacao--retirado" : ""}`} aria-live="polite" data-etapa={d.retirado ? "retirado" : d.etapa} data-modo={d.modo}>
        {d.retirado ? (
          <>
            <h1>{textos.entregue}</h1>
            <p>Bom apetite!</p>
          </>
        ) : pronto ? (
          <>
            <div className="ac-check" aria-hidden="true">
              <Icone nome="check" traco={3} />
            </div>
            <h1>{textos.pronto}</h1>
            <p>{textos.prontoApoio}</p>
          </>
        ) : (
          <>
            <h1>{NOME_DA_ETAPA_DA_SENHA[d.etapa]}</h1>
            <p>{TEXTO_DA_ETAPA[d.etapa as Exclude<EtapaDaSenha, "pronto">]}</p>
          </>
        )}

        <ol className="ac-etapas" aria-label="Etapas do pedido">
          {ETAPAS_DA_SENHA.map((e, i) => {
            const feita = d.retirado || i < atual || (i === atual && e === "pronto");
            const agora = !d.retirado && i === atual;
            return (
              <li key={e} className={`ac-etapa${feita ? " ac-etapa--feita" : ""}${agora ? " ac-etapa--agora" : ""}`} aria-current={agora ? "step" : undefined}>
                <i aria-hidden="true">{feita ? <Icone nome="check" traco={3} /> : i + 1}</i>
                <span>{NOME_DA_ETAPA_DA_SENHA[e]}</span>
              </li>
            );
          })}
        </ol>

        {d.previsao && !d.retirado && (
          <div className="ac-previsao">
            <Icone nome="relogio" />
            <p>
              Fica pronto por volta de <b>{horaCurta(d.previsao.prontoPorVolta)}</b> <span className="ac-suave ac-faixa">({d.previsao.faixa})</span>
            </p>
          </div>
        )}
      </section>

      <p className="ac-suave ac-rodape">
        {d.retirado ? "Esta página não atualiza mais." : <>Atualizado às {horaComSegundos(d.lidoEm)}. A página se atualiza sozinha.</>}
      </p>
    </>
  );
}
