"use client";

/**
 * Gaveta (lista padrão, decisão 0042, parte 11b) "Agendar campanha" (ou editar uma agendada, com "Cancelar esta campanha"
 * e o motivo, que antes ficava no cartão): título (até 50), texto (até 180, com
 * contador), público, loja (escondida quando só há uma) e dia e hora (`datetime-local`, valor
 * "AAAA-MM-DDTHH:MM" enviado como `enviarEm`, na hora local da loja). Mostra como a notificação
 * aparece no celular. Grava em POST /api/clube/campanhas; casa aberta, prazo e limite da semana
 * quem confere é o servidor, e a mensagem dele aparece aqui.
 */
import { useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { NOME_DO_PUBLICO, PUBLICOS, type Campanha, type Publico } from "@erp/dominio/clube";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import type { PainelDoClube } from "./contas";
import type { DisparoDaCampanha } from "@erp/dominio/clube-campanhas";
import { EnvioDaCampanha } from "./EnvioDaCampanha";
import { TC, textoDoEnvio } from "./textos";

const TITULO_MAXIMO = 50;
const TEXTO_MAXIMO = 180;

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      {TC.campanha.cancelar}
    </Botao>
  );
}

export function JanelaDaCampanha({
  campanha,
  unidades,
  aoFechar,
  aoSalvo,
  aoCancelada,
  podeEnviar,
  aoEnviada,
}: {
  campanha?: Campanha;
  unidades: PainelDoClube["unidades"];
  aoFechar: () => void;
  aoSalvo: (c: Campanha, criada: boolean) => void;
  /** Cancelar a campanha agendada (com motivo): só quando ela está sendo editada. */
  aoCancelada?: (c: Campanha) => void;
  /** "Enviar agora" (decisão 0072, parte 6b): só para quem tem clube.enviar_campanhas e só na agendada. */
  podeEnviar?: boolean;
  aoEnviada?: (c: Campanha, d: DisparoDaCampanha) => void;
}) {
  const [sujo, setSujo] = useState(false);
  const [titulo, setTitulo] = useState(campanha?.titulo ?? "");
  const [texto, setTexto] = useState(campanha?.texto ?? "");
  const [publico, setPublico] = useState<Publico>(campanha?.publico ?? "todos");
  const [unidade, setUnidade] = useState(String(campanha?.unidadeId ?? unidades[0]?.id ?? ""));
  const [quando, setQuando] = useState(campanha?.enviarEm ?? "");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erroCancelar, setErroCancelar] = useState("");
  const [gravandoCancelamento, setGravandoCancelamento] = useState(false);
  const idDoForm = useId();

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (titulo.trim().length < 2) return setErro(TC.campanha.erroTitulo);
    if (texto.trim().length < 2) return setErro(TC.campanha.erroTexto);
    if (!quando) return setErro(TC.campanha.erroQuando);
    setGravando(true);
    const r = await chamar<Campanha>("/api/clube/campanhas", "POST", {
      ...(campanha ? { id: campanha.id } : {}),
      unidadeId: Number(unidade),
      titulo: titulo.trim(),
      texto: texto.trim(),
      publico,
      enviarEm: quando.slice(0, 16),
    });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoSalvo(r.dados, !campanha);
  }

  async function cancelar() {
    // Trava enquanto grava: dois cliques não mandam dois pedidos.
    if (!campanha || gravandoCancelamento) return;
    setErroCancelar("");
    if (motivo.trim().length < 2) return setErroCancelar(TC.campanhas.erroMotivo);
    setGravandoCancelamento(true);
    const r = await chamar<Campanha>("/api/clube/campanhas/cancelar", "POST", { id: campanha.id, motivo: motivo.trim() });
    setGravandoCancelamento(false);
    if (!r.ok) return setErroCancelar(r.mensagem);
    aoCancelada?.(campanha);
  }

  return (
    <JanelaModal
      titulo={campanha ? TC.campanha.editar(campanha.titulo) : TC.campanha.nova}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{campanha ? "Editar campanha" : TC.campanha.nova}</span>
          {campanha && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{campanha.titulo}</span>
              <span className="cad-gaveta__sub">{textoDoEnvio(campanha.enviarEm)}</span>
            </span>
          )}
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-campanha"
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando}>
            <Icone nome="ok" />
            {campanha ? TC.campanha.salvar : TC.campanha.agendar}
          </Botao>
        </>
      }
    >
      <BotaoExemplos />
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
          <div className="clube__com-contador">
            <Campo rotulo={TC.campanha.titulo} explicacao={TC.campanha.tituloAjuda} exemplo={TC.campanha.tituloExemplo} value={titulo} maxLength={TITULO_MAXIMO} autoComplete="off" required onChange={(e) => setTitulo(e.target.value)} />
            <p className="clube__contador">{TC.campanha.contador(titulo.length, TITULO_MAXIMO)}</p>
          </div>
          <div className="clube__com-contador">
            <AreaDeTexto rotulo={TC.campanha.texto} explicacao={TC.campanha.textoAjuda} exemplo={TC.campanha.textoExemplo} value={texto} maxLength={TEXTO_MAXIMO} rows={3} onChange={(e) => setTexto(e.target.value)} />
            <p className="clube__contador" aria-live="polite" data-testid="contador-do-texto">
              {TC.campanha.contador(texto.length, TEXTO_MAXIMO)}
            </p>
          </div>
          <Selecao
            rotulo={TC.campanha.publico}
            explicacao={TC.campanha.publicoAjuda}
            exemplo={TC.campanha.publicoExemplo}
            opcoes={PUBLICOS.map((p) => ({ valor: p, texto: NOME_DO_PUBLICO[p] }))}
            value={publico}
            onChange={(e) => setPublico(e.target.value as Publico)}
          />
          {unidades.length > 1 && (
            <Selecao
              rotulo={TC.campanha.unidade}
              explicacao={TC.campanha.unidadeAjuda}
              exemplo={TC.campanha.unidadeExemplo}
              opcoes={unidades.map((u) => ({ valor: String(u.id), texto: u.nome }))}
              value={unidade}
              onChange={(e) => setUnidade(e.target.value)}
            />
          )}
          <Campo rotulo={TC.campanha.quando} explicacao={TC.campanha.quandoAjuda} exemplo={TC.campanha.quandoExemplo} type="datetime-local" value={quando} step={60} onChange={(e) => setQuando(e.target.value)} />
          <figure className="clube__celular" aria-label={TC.campanha.previa} data-testid="previa-da-notificacao">
            <figcaption className="clube__celular-legenda">{TC.campanha.previa}</figcaption>
            <div className="clube__notificacao">
              <p className="clube__notificacao-app">
                <span>{TC.campanha.app}</span>
                <span>{TC.campanha.agora}</span>
              </p>
              <p className="clube__notificacao-titulo">{titulo.trim() || TC.campanha.previaTitulo}</p>
              <p className="clube__notificacao-texto">{texto.trim() || TC.campanha.previaTexto}</p>
            </div>
          </figure>
        </form>
        {campanha && podeEnviar && aoEnviada && campanha.situacao === "agendada" && (
          <div className="cad-gaveta__bloco">
            <EnvioDaCampanha campanhaId={campanha.id} aoEnviada={(d) => aoEnviada(campanha, d)} />
          </div>
        )}
        {campanha && aoCancelada && (
          <div className="cad-gaveta__bloco">
            {!cancelando ? (
              <>
                <p className="lp-suave">{TC.campanhas.cancelarExplicacao}</p>
                <Botao
                  variante="secundario"
                  className="clube__cancelar"
                  aria-label={TC.campanhas.cancelar(campanha.titulo)}
                  onClick={() => {
                    setCancelando(true);
                    setMotivo("");
                    setErroCancelar("");
                  }}
                >
                  Cancelar esta campanha
                </Botao>
              </>
            ) : (
              <div className="hor-confirmar" role="group" aria-label={TC.campanhas.cancelarPergunta(campanha.titulo)} data-testid="cancelar-campanha">
                <p>{TC.campanhas.cancelarPergunta(campanha.titulo)}</p>
                <span>{TC.campanhas.cancelarExplicacao}</span>
                <Campo
                  rotulo={TC.campanhas.motivoCampo}
                  explicacao={TC.campanhas.motivoAjuda}
                  exemplo={TC.campanhas.motivoExemplo}
                  value={motivo}
                  maxLength={120}
                  autoComplete="off"
                  autoFocus
                  onChange={(e) => setMotivo(e.target.value)}
                />
                <div aria-live="polite">{erroCancelar && <Aviso tipo="perigo">{erroCancelar}</Aviso>}</div>
                <div className="cadastros__botoes">
                  <Botao variante="perigo" onClick={() => void cancelar()} disabled={gravandoCancelamento} aria-busy={gravandoCancelamento}>
                    {TC.campanhas.confirmarCancelar}
                  </Botao>
                  <Botao variante="secundario" onClick={() => setCancelando(false)}>
                    {TC.campanhas.voltar}
                  </Botao>
                </div>
              </div>
            )}
          </div>
        )}
      </AjudaRecolhida>
    </JanelaModal>
  );
}
