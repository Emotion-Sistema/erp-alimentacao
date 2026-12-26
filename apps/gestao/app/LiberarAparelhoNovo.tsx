"use client";

/**
 * "Liberar um aparelho novo" (decisão 0075, seção 4, item 1): quem tem `aparelhos.liberar` (sócios, administrador e
 * programador) dá o nome do aparelho e vê o QR de 2 minutos, com o código em texto (para o computador sem câmera) e a
 * contagem. O código aparece só aqui; fechou, some (o banco guarda só o resumo). "Gerar outro" troca o QR; "Cancelar QR"
 * encerra o que está aberto. Usado em Configurações, Aparelhos, e em Minha conta.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import type { QrDoAparelhoGerado, SituacaoDoQr } from "@erp/dominio/aparelhos";
import { JanelaModal, usarPedirFechar } from "./pecas/JanelaModal";
import { chamar } from "./chamar";
import { AjudaRecolhida, BotaoExemplos, Campo } from "./Campo";
import "./cadastros/cadastros-lista.css";
import "./liberar-aparelho/liberar-aparelho.css";

type QrComDesenho = QrDoAparelhoGerado & { qrSvg: string; endereco: string };

/** Segundos que faltam, pelo relógio do servidor (a diferença entre o relógio dele e o deste aparelho fica guardada). */
function usarSegundosQueFaltam(qr: QrComDesenho | null): number | null {
  const diferenca = useRef(0);
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    if (!qr) return;
    diferenca.current = new Date(qr.agora).getTime() - Date.now();
    setAgora(Date.now());
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [qr]);
  if (!qr) return null;
  return Math.max(0, Math.ceil((new Date(qr.expiraEm).getTime() - (agora + diferenca.current)) / 1000));
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** O botão que abre a gaveta. `forte`: o laranja da tela (um só por tela). */
export function BotaoLiberarAparelhoNovo({ forte = true, aoFechar }: { forte?: boolean; aoFechar?: () => void }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <Botao variante={forte && !aberta ? "primario" : "secundario"} onClick={() => setAberta(true)} data-testid="liberar-aparelho-novo">
        <Icone nome="mais" />
        Liberar um aparelho novo
      </Botao>
      {aberta && (
        <GavetaDoQr
          aoFechar={() => {
            setAberta(false);
            aoFechar?.();
          }}
        />
      )}
    </>
  );
}

function Fechar({ texto }: { texto: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar} data-testid="fechar-gaveta-qr">
      {texto}
    </Botao>
  );
}

function GavetaDoQr({ aoFechar }: { aoFechar: () => void }) {
  const idDoForm = useId();
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState("");
  const [gerando, setGerando] = useState(false);
  const [qr, setQr] = useState<QrComDesenho | null>(null);
  const [cancelado, setCancelado] = useState(false);
  // O aparelho que leu o QR (revisão do PR 616, L2): a gaveta pergunta ao servidor e mostra "Lido".
  const [lidoPor, setLidoPor] = useState<string | null>(null);
  const faltam = usarSegundosQueFaltam(qr);
  const aberto = !!qr && !cancelado && !lidoPor && faltam !== 0;

  // Enquanto o QR vale, pergunta a cada 2 segundos se o aparelho já leu.
  useEffect(() => {
    if (!qr || !aberto) return;
    const t = window.setInterval(async () => {
      const r = await chamar<SituacaoDoQr>(`/api/aparelhos/qr/${qr.id}`);
      if (!r.ok || !r.dados) return;
      if (r.dados.situacao === "usado") setLidoPor(r.dados.aparelho ?? qr.nome);
      else if (r.dados.situacao === "cancelado" || r.dados.situacao === "substituido") setCancelado(true);
    }, 2000);
    return () => window.clearInterval(t);
  }, [qr, aberto]);

  /** Fechar a gaveta com o QR aberto e não lido cancela o QR no servidor (ele não fica valendo sem ninguém olhando). */
  function fechar() {
    if (qr && aberto) void chamar(`/api/aparelhos/qr/${qr.id}/cancelar`, "POST", {}, { manterAoSair: true });
    aoFechar();
  }

  async function gerar() {
    if (nome.trim().length < 2) return setErro("Dê um nome ao aparelho, com pelo menos 2 letras (ex.: Tablet do caixa).");
    setErro("");
    setGerando(true);
    setCancelado(false);
    setLidoPor(null);
    const r = await chamar<QrComDesenho>("/api/aparelhos/qr", "POST", { nome: nome.trim() });
    setGerando(false);
    if (r.ok && r.dados) setQr(r.dados);
    else setErro(r.mensagem);
  }

  async function cancelar() {
    if (!qr) return;
    setErro("");
    const r = await chamar(`/api/aparelhos/qr/${qr.id}/cancelar`, "POST", {});
    if (r.ok) setCancelado(true);
    else setErro(r.mensagem);
  }

  const vencido = faltam === 0;
  return (
    <JanelaModal
      titulo="Liberar um aparelho novo"
      className="lp-gaveta"
      sujo={!qr && nome.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={fechar}
      data-testid="gaveta-qr"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Liberar um aparelho novo</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{qr?.nome || nome.trim() || "Aparelho novo"}</span>
            <span className="cad-gaveta__sub">{qr ? "Leia o QR com o aparelho novo" : "Primeiro, o nome do aparelho"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          {qr ? (
            <>
              {aberto && (
                <Botao type="button" variante="secundario" onClick={() => void cancelar()} data-testid="cancelar-qr">
                  Cancelar QR
                </Botao>
              )}
              <Botao type="button" variante="secundario" disabled={gerando} onClick={() => void gerar()} data-testid="gerar-outro-qr">
                {gerando ? "Gerando..." : "Gerar outro"}
              </Botao>
              <Fechar texto="Pronto" />
            </>
          ) : (
            <>
              <Fechar texto="Cancelar" />
              <Botao type="submit" form={`${idDoForm}-qr`} disabled={gerando} data-testid="gerar-qr">
                {gerando ? "Gerando..." : "Mostrar o QR"}
              </Botao>
            </>
          )}
        </>
      }
    >
      {!qr && (
        <>
          <BotaoExemplos />
          <AjudaRecolhida>
            <form
              id={`${idDoForm}-qr`}
              className="hor-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void gerar();
              }}
            >
              <Campo
                rotulo="Nome do aparelho"
                explicacao="O nome que aparece na lista de aparelhos e nos avisos. Use algo que diga de quem é ou onde fica."
                exemplo="Tablet do caixa, Celular da Ana, Computador do escritório."
                name="nome"
                autoComplete="off"
                maxLength={40}
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                data-testid="nome-do-aparelho"
              />
            </form>
          </AjudaRecolhida>
          <p className="cfg-nota">Mostre o QR só para o aparelho que está na sua frente. Nunca mande foto do QR para ninguém.</p>
        </>
      )}
      {qr && (
        <section className="cad-gaveta__bloco apl-qr" aria-label="QR de liberação" data-testid="qr-de-liberacao">
          {lidoPor ? (
            <Aviso tipo="sucesso" data-testid="qr-lido">
              Lido: aparelho liberado como &quot;{lidoPor}&quot;. Já pode entrar nele com o usuário e a senha de cada pessoa.
            </Aviso>
          ) : cancelado ? (
            <Aviso tipo="info">Este QR foi cancelado e não serve mais. Toque em Gerar outro se precisar.</Aviso>
          ) : vencido ? (
            <Aviso tipo="atencao">Este QR venceu (vale 2 minutos). Toque em Gerar outro.</Aviso>
          ) : (
            <>
              <p>Com o aparelho novo, abra a câmera e leia este QR:</p>
              {/* O desenho vem do nosso servidor (biblioteca qrcode), só com o endereço da gestão e o código. */}
              <div className="apl-qr__desenho" dangerouslySetInnerHTML={{ __html: qr.qrSvg }} data-testid="qr-desenho" />
              <p className="cfg-nota" data-testid="qr-prazo" aria-live="off">
                Vale mais {mmss(faltam ?? 0)} e serve uma vez só, para um aparelho.
              </p>
              <p>Sem câmera (o computador do caixa): na tela de entrada dele, toque em &quot;Tenho um código de liberação&quot; e digite:</p>
              <p className="cfg-totem-codigo__codigo" data-testid="qr-codigo-texto">
                {qr.codigoNaTela}
              </p>
              <p className="cfg-nota">O código não tem 0, O, 1, I nem L. O hífen do meio não precisa ser digitado.</p>
            </>
          )}
        </section>
      )}
    </JanelaModal>
  );
}
