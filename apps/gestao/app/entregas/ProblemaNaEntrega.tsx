"use client";

/**
 * "Problema na entrega" (E29 parte 4, decisão 0073; RC-14): o motoboy escolhe o problema e o caixa e o supervisor recebem um
 * aviso urgente na hora. Cada toque leva uma chave sorteada: o mesmo toque repetido (sem sinal, dois toques) avisa uma vez.
 */
import { useState } from "react";
import { Botao } from "@erp/interface";
import { MOTIVOS_DO_PROBLEMA, NOME_DO_PROBLEMA, type MotivoDoProblema } from "@erp/dominio/entregas";
import { chamar } from "../chamar";
import { AreaDeTexto, BotaoExemplos, Selecao } from "../Campo";

function chaveNova(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function ProblemaNaEntrega({ entregaId, cliente, aoTerminar }: { entregaId: number; cliente: string; aoTerminar: (ok: string, erro: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState<MotivoDoProblema | "">("");
  const [observacao, setObservacao] = useState("");
  const [ocupado, setOcupado] = useState(false);
  // A mesma chave enquanto o motoboy não muda o que escolheu: tocar de novo depois de um erro de rede não avisa duas vezes. Mudou
  // o problema ou o texto: é outro toque, chave nova (revisão do PR 415, B3; o servidor recusa a mesma chave com outro motivo).
  const [chave, setChave] = useState(chaveNova);

  async function avisar() {
    if (!motivo) return;
    setOcupado(true);
    const r = await chamar<{ avisou: boolean }>("/api/entregas/problema", "POST", { entregaId, motivo, chave, ...(observacao.trim() ? { observacao } : {}) });
    setOcupado(false);
    if (!r.ok) return aoTerminar("", r.mensagem);
    setAberto(false);
    setMotivo("");
    setObservacao("");
    setChave(chaveNova());
    aoTerminar(r.dados?.avisou ? "Avisamos o caixa e o supervisor. Aguarde a ligação ou ligue para o caixa." : "O caixa já recebeu este aviso há instantes.", "");
  }

  if (!aberto)
    return (
      <Botao variante="secundario" onClick={() => setAberto(true)} aria-label={`Problema na entrega de ${cliente}`}>
        Problema na entrega
      </Botao>
    );
  return (
    <form
      className="en-motivo"
      aria-label={`Problema na entrega de ${cliente}`}
      onSubmit={(ev) => {
        ev.preventDefault();
        void avisar();
      }}
    >
      <BotaoExemplos />
      <Selecao
        rotulo="Qual o problema"
        explicacao="O caixa e o supervisor recebem um aviso urgente na hora."
        exemplo="Não acho o endereço"
        value={motivo}
        onChange={(ev) => (setMotivo(ev.target.value as MotivoDoProblema | ""), setChave(chaveNova()))}
        opcoes={[{ valor: "", texto: "Escolha o problema" }, ...MOTIVOS_DO_PROBLEMA.map((m) => ({ valor: m, texto: NOME_DO_PROBLEMA[m] }))]}
      />
      {motivo === "outro" && (
        <AreaDeTexto rotulo="O que aconteceu" explicacao="Curto, até 200 letras. Sem dados do cliente." exemplo="A rua está fechada para obras" value={observacao} onChange={(ev) => (setObservacao(ev.target.value), setChave(chaveNova()))} maxLength={200} />
      )}
      <div className="en-acoes">
        <Botao type="submit" disabled={ocupado || !motivo || (motivo === "outro" && !observacao.trim())}>
          Avisar o caixa
        </Botao>
        <Botao variante="secundario" type="button" onClick={() => setAberto(false)}>
          Voltar
        </Botao>
      </div>
    </form>
  );
}
