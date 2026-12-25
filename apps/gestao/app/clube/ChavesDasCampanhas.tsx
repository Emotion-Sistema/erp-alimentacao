"use client";

/**
 * Aba "Campanhas", em cima: as chaves do Clube (decisão 0072, parte 6b; migração 0108). A chave geral "Campanhas do Clube"
 * nasce DESLIGADA: sem ela, nenhuma campanha sai (o banco recusa o envio e o worker cancela o que não saiu). Só quem tem
 * `clube.enviar_campanhas` (sócios e programador) liga ou desliga, com confirmação e motivo opcional (fica registrado quem e
 * quando). O aviso antes de vencer os pontos aparece travado até a resposta do jurídico (pergunta 15).
 */
import { useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO, type ChavesNaGestao } from "@erp/dominio/clube-campanhas";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { formatarDataHora } from "../formatar";

export const TCH = {
  titulo: "Chave geral: Campanhas do Clube",
  intro:
    "Enquanto a chave estiver desligada, nenhuma campanha sai, nem com \"Enviar agora\". Mandar mensagem aos clientes é decisão dos sócios: ligue só quando quiser mesmo enviar.",
  ligada: "Ligada",
  desligada: "Desligada",
  quem: (por: string, em: string) => `Mudada por ${por} em ${em}.`,
  nunca: "Nunca foi ligada.",
  ligar: "Ligar as campanhas",
  desligar: "Desligar as campanhas",
  confirmarLigar: "Ligar a chave geral? Depois disso, um sócio ainda precisa tocar em \"Enviar agora\" em cada campanha.",
  confirmarDesligar: "Desligar a chave geral? O que ainda não saiu de uma campanha enviada é cancelado.",
  sim: "Sim, mudar",
  voltar: "Voltar",
  motivo: "Motivo (opcional)",
  motivoAjuda: "Até 120 letras. Fica registrado junto com o seu nome e a hora.",
  motivoExemplo: "Campanha de Natal aprovada.",
  mudou: (ligada: boolean) => (ligada ? "Campanhas do Clube ligadas." : "Campanhas do Clube desligadas."),
  vencimento: "Aviso antes de vencer os pontos",
  vencimentoTexto: AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO,
  travado: "Aguarda o jurídico",
};

export function ChavesDasCampanhas({ chaves, podeEnviar, avisar, recarregar }: { chaves: ChavesNaGestao; podeEnviar: boolean; avisar: (t: string) => void; recarregar: () => Promise<void> }) {
  const [confirmando, setConfirmando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const c = chaves.campanhas;

  async function mudar() {
    setGravando(true);
    setErro("");
    const r = await chamar("/api/clube/campanhas/chave", "POST", { chave: "campanhas", ligada: !c.ligada, ...(motivo.trim() ? { motivo: motivo.trim() } : {}) });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    setConfirmando(false);
    setMotivo("");
    avisar(TCH.mudou(!c.ligada));
    await recarregar();
  }

  return (
    <section className="hor-secao" aria-labelledby="chave-campanhas-titulo" data-testid="chave-das-campanhas">
      <header className="hor-cat__cabeca">
        <h2 className="hor-secao__titulo" id="chave-campanhas-titulo">
          {TCH.titulo}
        </h2>
        <SeloDeSituacao situacao={c.ligada ? "ok" : "inativo"} data-testid="situacao-da-chave">
          {c.ligada ? TCH.ligada : TCH.desligada}
        </SeloDeSituacao>
      </header>
      <p className="hor-secao__intro">{TCH.intro}</p>
      <p className="lp-suave" data-testid="quem-mudou-a-chave">
        {c.por && c.em ? TCH.quem(c.por, formatarDataHora(c.em)) : TCH.nunca}
      </p>
      <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      {podeEnviar && !confirmando && (
        <div className="hor-secao__botoes">
          <Botao variante="secundario" onClick={() => setConfirmando(true)}>
            {c.ligada ? TCH.desligar : TCH.ligar}
          </Botao>
        </div>
      )}
      {podeEnviar && confirmando && (
        <div className="hor-form" data-testid="confirmar-chave">
          <p>{c.ligada ? TCH.confirmarDesligar : TCH.confirmarLigar}</p>
          <Campo rotulo={TCH.motivo} explicacao={TCH.motivoAjuda} exemplo={TCH.motivoExemplo} value={motivo} maxLength={120} autoComplete="off" onChange={(e) => setMotivo(e.target.value)} />
          <div className="hor-secao__botoes">
            <Botao variante="secundario" onClick={() => setConfirmando(false)} disabled={gravando}>
              {TCH.voltar}
            </Botao>
            <Botao variante="secundario" onClick={() => void mudar()} disabled={gravando}>
              {TCH.sim}
            </Botao>
          </div>
        </div>
      )}
      <div className="hor-cat__cabeca" data-testid="chave-do-vencimento">
        <h3 className="hor-cat__nome">{TCH.vencimento}</h3>
        <SeloDeSituacao situacao={chaves.avisoVencimento.ligada ? "ok" : "inativo"}>{chaves.avisoVencimento.liberada ? (chaves.avisoVencimento.ligada ? TCH.ligada : TCH.desligada) : TCH.travado}</SeloDeSituacao>
      </div>
      <p className="lp-suave">{TCH.vencimentoTexto}</p>
    </section>
  );
}
