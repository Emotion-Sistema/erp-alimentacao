"use client";

/**
 * Tela "Clube E-MOTION": faixa curta, selo Ligado/Desligado e quatro abas (Desconto do app, Pontos
 * e prêmios, Presentes, Campanhas). Lê tudo de GET /api/clube (`clube.ver`); cada aba grava só a
 * sua parte (`clube.gerenciar`). `podeGerenciar` vem da página; sem ele, tudo fica só para ler.
 * O servidor confere a permissão e as regras de novo em cada gravação.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo } from "../Campo";
import { AvisoComDesfazer, type AvisoRapido } from "../pecas/AvisoComDesfazer";
import { AbaCampanhas } from "./AbaCampanhas";
import { AbaDesconto } from "./AbaDesconto";
import { AbaPontos } from "./AbaPontos";
import { AbaPresentes } from "./AbaPresentes";
import type { PainelDoClube } from "./contas";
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

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<PainelDoClube>("/api/clube");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      // Quando a resposta chegou (relógio do aparelho, só para a diferença): a prévia do desconto conta o tempo dali, a
      // partir da hora da loja que o servidor mandou.
      setPainel({ ...r.dados, recebidoEm: Date.now() });
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  // Ao voltar para a tela (celular acordou, aba de volta): lê o painel de novo. Traz a hora da loja do servidor de novo
  // (corrige o relógio do aparelho acertado com a tela fechada) e as regras que outra pessoa mudou. Se a leitura falhar
  // (a internet ainda voltando), fica o painel que já estava, sem trocar a tela por erro (revisão do PR 711).
  useEffect(() => {
    let vivo = true;
    const aoVoltar = async () => {
      if (document.visibilityState !== "visible") return;
      const r = await chamar<PainelDoClube>("/api/clube");
      if (vivo && r.ok && r.dados) setPainel({ ...r.dados, recebidoEm: Date.now() });
    };
    const ouvinte = () => void aoVoltar();
    document.addEventListener("visibilitychange", ouvinte);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", ouvinte);
    };
  }, []);

  const props = { podeGerenciar, avisar, recarregar: () => recarregar(), usuarioId };

  return (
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
  );
}

export type PropsDaAba = { painel: PainelDoClube; podeGerenciar: boolean; avisar: Avisar; recarregar: () => Promise<void>; usuarioId: number };

/**
 * A chave das abas de regras: muda quando muda o que vale agora ou a troca agendada, e a aba recomeça do que vale agora (o
 * formulário nunca fica com os valores de uma troca agendada; revisão do PR 371, item 4).
 */
const chaveDasRegras = (p: PainelDoClube) => `${p.regras.atualizadoEm}|${p.versao?.numero ?? 0}|${p.agendada?.versaoId ?? 0}`;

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
