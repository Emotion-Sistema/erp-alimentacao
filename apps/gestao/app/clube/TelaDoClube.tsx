"use client";

/**
 * Tela "Clube E-MOTION": faixa curta, selo Ligado/Desligado e quatro abas (Desconto do app, Pontos
 * e prêmios, Presentes, Campanhas). Lê tudo de GET /api/clube (`clube.ver`); cada aba grava só a
 * sua parte (`clube.gerenciar`). `podeGerenciar` vem da página; sem ele, tudo fica só para ler.
 * O servidor confere a permissão e as regras de novo em cada gravação.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo } from "../Campo";
import { AvisoComDesfazer, type AvisoRapido } from "../pecas/AvisoComDesfazer";
import { AbaCampanhas } from "./AbaCampanhas";
import { AbaDesconto } from "./AbaDesconto";
import { AbaPontos } from "./AbaPontos";
import { AbaPresentes } from "./AbaPresentes";
import type { PainelDoClube } from "./contas";
import { ContextoDoMexido, usarMexido, type InformarMexido } from "./mexido";
import { TC } from "./textos";
import { EstadoDaLista } from "../lista-padrao";
import { formatarDataHora } from "../formatar";

let numeroDoAviso = 0;

const ABAS = ["desconto", "pontos", "presentes", "campanhas"] as const;
type Aba = (typeof ABAS)[number];

export type Avisar = (texto: string, extra?: Partial<AvisoRapido>) => void;

export function TelaDoClube({ podeGerenciar, usuarioId }: { podeGerenciar: boolean; usuarioId: number }) {
  const base = useId();
  const [painel, setPainel] = useState<PainelDoClube | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<Aba>("desconto");
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const avisar = useCallback<Avisar>((texto, extra = {}) => setAviso({ id: ++numeroDoAviso, texto, ...extra }), []);

  // As leituras do painel (a primeira, a depois de salvar e a ao voltar para a tela) não têm ordem entre si: cada uma
  // leva um número e uma resposta atrasada nunca cobre a de uma leitura mais nova já aplicada (revisão do PR 711, L4).
  const pedidas = useRef(0);
  const aplicada = useRef(0);
  const painelAtual = useRef<PainelDoClube | null>(null);
  // Quem tem algo digitado e não salvo (`usarMexido`), e se as regras mudaram fora enquanto isso (L2).
  const mexidos = useRef(new Set<string>());
  const mudouForaAgora = useRef(false);
  const [mudouFora, setMudouFora] = useState(false);

  const aplicar = useCallback((dados: PainelDoClube) => {
    // Quando a resposta chegou (relógio do aparelho, só para a diferença): a prévia do desconto conta o tempo dali, a
    // partir da hora da loja que o servidor mandou.
    const novo = { ...dados, recebidoEm: Date.now() };
    painelAtual.current = novo;
    mudouForaAgora.current = false;
    setMudouFora(false);
    setPainel(novo);
    setErro("");
  }, []);

  const ler = useCallback(
    async (aoVoltar: boolean, vivo: () => boolean = () => true) => {
      const n = ++pedidas.current;
      const r = await chamar<PainelDoClube>("/api/clube");
      if (!vivo() || n < aplicada.current) return;
      if (!r.ok || !r.dados) {
        // Ao voltar, a internet pode estar voltando ainda: fica o painel que já estava, sem trocar a tela por erro.
        if (!aoVoltar) setErro(r.mensagem);
        return;
      }
      aplicada.current = n;
      const atual = painelAtual.current;
      if (aoVoltar && atual && mexidos.current.size > 0 && oQueRecomeca(atual) !== oQueRecomeca(r.dados)) {
        // Há algo digitado e as regras mudaram fora: não troca (as abas recomeçariam e apagariam o digitado). Só renova a
        // hora da loja (a prévia) e avisa; ao salvar, ao descartar ou no botão do aviso, a tela lê de novo.
        const comAHora = { ...atual, agoraNaLoja: r.dados.agoraNaLoja, recebidoEm: Date.now() };
        painelAtual.current = comAHora;
        mudouForaAgora.current = true;
        setMudouFora(true);
        setPainel(comAHora);
        setErro("");
        return;
      }
      aplicar(r.dados);
    },
    [aplicar],
  );
  const recarregar = useCallback((vivo?: () => boolean) => ler(false, vivo), [ler]);

  const informarMexido = useCallback<InformarMexido>(
    (quem, mexido) => {
      if (mexido) return void mexidos.current.add(quem);
      mexidos.current.delete(quem);
      // Descartou (ou fechou a janela) depois de as regras mudarem fora: mostra as novas.
      if (mexidos.current.size === 0 && mudouForaAgora.current) {
        mudouForaAgora.current = false;
        void recarregar();
      }
    },
    [recarregar],
  );

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  // Ao voltar para a tela (celular acordou, aba de volta): lê o painel de novo. Traz a hora da loja do servidor de novo
  // (corrige o relógio do aparelho acertado com a tela fechada) e as regras que outra pessoa mudou (sem apagar o que
  // está digitado: veja `ler`). Se a leitura falhar, fica o painel que já estava (revisão do PR 711).
  useEffect(() => {
    let vivo = true;
    const ouvinte = () => {
      if (document.visibilityState === "visible") void ler(true, () => vivo);
    };
    document.addEventListener("visibilitychange", ouvinte);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", ouvinte);
    };
  }, [ler]);

  const props = { podeGerenciar, avisar, recarregar: () => recarregar(), usuarioId };

  return (
    <ContextoDoMexido.Provider value={informarMexido}>
      <div className="hor-tela clube">
        <header className="hor-tela__cabeca">
          <div className="clube__titulo">
            <h1>{TC.pagina.titulo}</h1>
            {painel && (
              <SeloDeSituacao situacao={painel.regras.ligado ? "ok" : "inativo"} data-testid="selo-do-clube">
                {painel.regras.ligado ? TC.pagina.ligado : TC.pagina.desligado}
              </SeloDeSituacao>
            )}
          </div>
          <p className="hor-tela__intro">{TC.pagina.intro}</p>
        </header>
        <p className="clube__faixa" data-testid="faixa-do-clube">
          {TC.pagina.faixa}
        </p>
        {painel?.versao && (
          <p className="clube__versao" data-testid="versao-do-clube">
            {TC.pagina.versao(
              painel.versao.numero,
              formatarDataHora(painel.versao.valeDesde),
              painel.membros ?? 0,
            )}
          </p>
        )}
        {painel?.agendada && (
          <TrocaAgendada agendada={painel.agendada} podeGerenciar={podeGerenciar} avisar={avisar} recarregar={() => recarregar()} />
        )}
        {/* Antes de ler: carregando, ou o erro com "Tentar de novo" (lista padrão, decisão 0042, parte 11b). Depois, um erro de
            uma nova leitura aparece em cima das abas, sem esconder o que já está na tela. */}
        {!painel && <EstadoDaLista carregando={!erro} erro={erro} vazio={null} textoCarregando={TC.pagina.carregando} aoTentarDeNovo={() => void recarregar()}>{null}</EstadoDaLista>}
        {painel && erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {painel && mudouFora && (
          <div className="clube__mudou-fora" data-testid="regras-mudaram">
            <Aviso tipo="atencao">{TC.pagina.mudouFora}</Aviso>
            <Botao variante="secundario" onClick={() => void recarregar()}>
              {TC.pagina.verAsNovas}
            </Botao>
          </div>
        )}
        {painel && (
          <>
            {!podeGerenciar && (
              <Aviso tipo="info" data-testid="so-ler">
                {TC.pagina.soLer}
              </Aviso>
            )}
            <div className="hor-abas">
              <div role="tablist" aria-label={TC.pagina.abas} className="hor-abas__lista clube__abas">
                {ABAS.map((a, i) => (
                  <button
                    key={a}
                    type="button"
                    role="tab"
                    id={`${base}-aba-${a}`}
                    aria-selected={aba === a}
                    aria-controls={`${base}-painel`}
                    tabIndex={aba === a ? 0 : -1}
                    className="hor-abas__aba"
                    onClick={() => setAba(a)}
                    onKeyDown={(e) => {
                      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                      const outra = ABAS[(i + (e.key === "ArrowRight" ? 1 : ABAS.length - 1)) % ABAS.length]!;
                      setAba(outra);
                      document.getElementById(`${base}-aba-${outra}`)?.focus();
                    }}
                  >
                    {TC.abas[a]}
                  </button>
                ))}
              </div>
              <div role="tabpanel" id={`${base}-painel`} aria-labelledby={`${base}-aba-${aba}`} className="hor-abas__painel clube__painel">
                <BotaoExemplos />
                {aba === "desconto" && <AbaDesconto key={chaveDasRegras(painel)} painel={painel} {...props} />}
                {aba === "pontos" && <AbaPontos key={chaveDasRegras(painel)} painel={painel} {...props} />}
                {aba === "presentes" && <AbaPresentes painel={painel} {...props} />}
                {aba === "campanhas" && <AbaCampanhas key={painel.regras.atualizadoEm} painel={painel} {...props} />}
              </div>
            </div>
          </>
        )}
        <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
      </div>
    </ContextoDoMexido.Provider>
  );
}

export type PropsDaAba = { painel: PainelDoClube; podeGerenciar: boolean; avisar: Avisar; recarregar: () => Promise<void>; usuarioId: number };

/**
 * A chave das abas de regras: muda quando muda o que vale agora ou a troca agendada, e a aba recomeça do que vale agora (o
 * formulário nunca fica com os valores de uma troca agendada; revisão do PR 371, item 4).
 */
const chaveDasRegras = (p: PainelDoClube) => `${p.regras.atualizadoEm}|${p.versao?.numero ?? 0}|${p.agendada?.versaoId ?? 0}`;

/**
 * O que, quando muda, faz as abas recomeçarem (as `key`: as regras, a versão, a troca agendada e cada cartão de presente).
 * O resto (listas, membros, a hora da loja) troca sem apagar nada do que está digitado.
 */
const oQueRecomeca = (p: PainelDoClube) => JSON.stringify([chaveDasRegras(p), p.presentes]);

/** A troca das regras agendada para depois (decisão 0072, parte 2): o aviso e, para quem muda o Clube, o cancelar com motivo. */
function TrocaAgendada({ agendada, podeGerenciar, avisar, recarregar }: {
  agendada: NonNullable<PainelDoClube["agendada"]>;
  podeGerenciar: boolean;
  avisar: Avisar;
  recarregar: () => Promise<void>;
}) {
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  usarMexido(motivo.trim() !== "");
  async function cancelar() {
    setErro("");
    setGravando(true);
    const r = await chamar("/api/clube/regras/cancelar", "POST", { versaoId: agendada.versaoId, motivo });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    setMotivo("");
    avisar(TC.pagina.agendadaCancelada);
    await recarregar();
  }
  return (
    <div className="clube__agendada" data-testid="troca-agendada">
      <Aviso tipo="atencao">{TC.pagina.agendada(agendada.numero, formatarDataHora(agendada.valeDesde))}</Aviso>
      <p className="clube__versao" data-testid="regras-da-agendada">
        {TC.pagina.regrasDaAgendada(agendada.regras)}
      </p>
      {podeGerenciar && (
        <div className="clube__agendada-cancelar">
          <Campo
            rotulo={TC.pagina.motivoDoCancelamento}
            explicacao={TC.pagina.motivoDoCancelamentoAjuda}
            exemplo={TC.pagina.motivoDoCancelamentoExemplo}
            value={motivo}
            maxLength={200}
            onChange={(e) => setMotivo(e.target.value)}
          />
          <Botao variante="secundario" onClick={() => void cancelar()} disabled={gravando || motivo.trim().length < 3}>
            {TC.pagina.cancelarAgendada}
          </Botao>
          <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
        </div>
      )}
    </div>
  );
}
