"use client";

/**
 * A chave "Desconto de funcionário: sim / não" no cadastro da pessoa (decisão 0062). Vale para o caixa e para a loja
 * online. Só os sócios e o administrador mudam (`funcionarios.desconto`, conferido de novo na API); para os outros, só
 * leitura. Desligar vale na hora, inclusive na conta da loja já ligada (que continua ligada, sem o desconto).
 * O contador externo (quem tem o cargo de contador, mesmo com outro cargo) nunca tem o desconto (migração 0084): a chave
 * aparece em "Não", desabilitada, com a explicação; a API e o banco também recusam ligar.
 */
import { useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { quemPode } from "@erp/dominio/configuracoes";
import { chamar } from "../chamar";
import { Interruptor } from "../lista-padrao";

export type ChaveDoDescontoNaTela = {
  ligado: boolean;
  origem: "migracao" | "cadastro" | "gerencia" | null;
  mudadoEm: string | null;
  mudadoPor: string | null;
  /** Tem o cargo de contador (com ou sem outro cargo): sempre "não" e a chave não se liga. */
  contadorExterno: boolean;
};

/** A explicação do contador externo, na gaveta. */
export const EXPLICACAO_DO_CONTADOR =
  'O contador externo não tem desconto de funcionário, mesmo com outro cargo: ele é terceirizado, não é da empresa. Por isso a chave fica em "não" e não pode ser ligada.';

const quando = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** De onde veio o valor de agora, numa frase. */
function origemDoValor(c: ChaveDoDescontoNaTela): string | null {
  if (c.origem === "gerencia" && c.mudadoEm) return `${c.ligado ? "Ligado" : "Desligado"} por ${c.mudadoPor ?? "alguém da gerência"} em ${quando(c.mudadoEm)}.`;
  if (c.origem === "cadastro") return "Valor do cadastro: sim para todos, menos o contador externo.";
  if (c.origem === "migracao") return "Valor inicial: sim para quem estava ativo, menos o contador externo.";
  return null;
}

/** O selo da lista e da gaveta: a palavra sempre junto da cor. */
export function SeloDoDesconto({ ligado }: { ligado: boolean }) {
  return ligado ? <SeloDeSituacao situacao="ok">Com desconto</SeloDeSituacao> : <SeloDeSituacao situacao="inativo">Sem desconto</SeloDeSituacao>;
}

export function ChaveDoDesconto({
  usuarioId,
  nome,
  chave,
  podeMudar,
  propria,
  ativo,
  aoMudar,
}: {
  usuarioId: number;
  nome: string;
  chave: ChaveDoDescontoNaTela;
  /** O cargo ativo tem `funcionarios.desconto` (a tela só esconde; a API confere de novo). */
  podeMudar: boolean;
  propria: boolean;
  ativo: boolean;
  aoMudar: () => Promise<void>;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const contador = chave.contadorExterno;
  const muda = podeMudar && !propria && ativo;

  async function mudar(ligado: boolean) {
    setOcupado(true);
    setMensagem(null);
    const r = await chamar(`/api/usuarios/${usuarioId}/desconto`, "POST", { ligado });
    if (r.ok) await aoMudar();
    setOcupado(false);
    setMensagem(
      r.ok
        ? { tipo: "sucesso", texto: ligado ? `Desconto de funcionário ligado para ${nome}.` : `Desconto de funcionário desligado para ${nome}. Vale na hora, no caixa e na loja online.` }
        : { tipo: "perigo", texto: r.mensagem },
    );
  }

  const porQue = contador
    ? EXPLICACAO_DO_CONTADOR
    : !podeMudar
      ? `Só leitura: quem muda é ${quemPode("funcionarios.desconto")}.`
      : propria
        ? "Ninguém muda o próprio desconto. Peça a outro sócio ou ao administrador."
        : !ativo
          ? "Pessoa desligada: o desconto não vale."
          : null;
  // Para o contador, a origem da chave gravada confundiria ("Ligado por..."): vale a explicação.
  const origem = contador ? null : origemDoValor(chave);

  return (
    <div className="fun-desconto" data-testid="chave-do-desconto">
      <h3 className="fun-gaveta__secao">Desconto de funcionário</h3>
      <p className="fun-linha-do-selo">
        {muda ? (
          <span className="fun-desconto__chave">
            <Interruptor
              ligado={chave.ligado}
              rotulo={`Desconto de funcionário de ${nome}`}
              aoMudar={contador ? undefined : (v) => void mudar(v)}
              ocupado={ocupado}
              testid="interruptor-do-desconto"
            />
            <span aria-hidden="true">{chave.ligado ? "Sim" : "Não"}</span>
          </span>
        ) : (
          <SeloDoDesconto ligado={chave.ligado} />
        )}
        <span className="fun-suave">Vale no caixa e na loja online.</span>
      </p>
      {origem && (
        <p className="fun-nota" data-testid="origem-do-desconto">
          {origem}
        </p>
      )}
      {porQue && (
        <p className="fun-nota" data-testid={contador ? "desconto-do-contador" : undefined}>
          {porQue}
        </p>
      )}
      <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
    </div>
  );
}
