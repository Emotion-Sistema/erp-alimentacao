"use client";

/**
 * Clientes que marcam pelo QR da mesa (E13 parte 3; RC-20; decisão 0034), na comanda do atendente.
 * Cada celular é uma linha: marcando ou "quer confirmar" (o cliente tocou "Confirmar com o atendente", antes "Encerrei"),
 * o chamado (com "Atendi"), Conferir (os itens dele em letra grande para ler em voz alta), Voltar ao cardápio (destrava o
 * cliente) e Tirar da mesa.
 *
 * Clube E-MOTION pelo QR (decisão 0072, parte 5e): o celular ligado ao Clube mostra o primeiro nome do membro, o alerta de
 * alergia (só os nomes) e, na 3ª comanda do dia, que esta não ganha pontos. Na conferência, o alerta em destaque e "É para
 * outra pessoa" em cada item ainda não enviado. Nada aqui recebe nem marca pagamento.
 */
import { useState } from "react";
import type { MembroNaMesa } from "@erp/dominio";
import { Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DO_CHAMADO, type ClienteNaMesa, type ItemDaComanda } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { RodapeDaJanela } from "./RodapeDaJanela";

export function ClientesDaMesa({
  pedidoId,
  clientes,
  membros = [],
  itens,
  ocupado,
  aoConferir,
  aoMudar,
}: {
  pedidoId: number;
  clientes: ClienteNaMesa[];
  /** O membro do Clube de cada celular ligado (parte 5e). */
  membros?: MembroNaMesa[];
  itens: ItemDaComanda[];
  ocupado: boolean;
  aoConferir: (sessaoId: number) => void;
  aoMudar: () => void;
}) {
  const [erro, setErro] = useState("");
  const [mexendo, setMexendo] = useState(false);
  const [tirando, setTirando] = useState<number | null>(null);

  async function cuidar(caminho: "voltar" | "atendido" | "tirar", sessaoId: number) {
    setMexendo(true);
    setErro("");
    const r = await chamar(`/api/pedidos/clientes/${caminho}`, "POST", { pedidoId, sessaoId });
    setMexendo(false);
    setTirando(null);
    if (!r.ok) setErro(r.mensagem);
    aoMudar();
  }

  return (
    <section className="np-clientes" aria-label="Clientes pelo celular" data-testid="clientes-da-mesa">
      <h2 className="np-rodada__titulo">
        {clientes.length === 1 ? "1 celular na mesa" : `${clientes.length} celulares na mesa`}
      </h2>
      {erro && (
        <p className="np-erro" role="alert">
          {erro}
        </p>
      )}
      {clientes.map((c) => {
        const deles = itens.filter((i) => i.sessaoId === c.sessaoId);
        const qtd = deles.reduce((s, i) => s + i.quantidade, 0);
        const m = membros.find((x) => x.sessaoId === c.sessaoId);
        return (
          <div key={c.sessaoId} className="np-cliente" data-testid="cliente-da-mesa">
            <div className="np-cliente__linha">
              <b>{c.rotulo}</b>
              <SeloDeSituacao situacao={c.encerrou ? "atencao" : "info"}>{c.encerrou ? "Quer confirmar" : "Marcando"}</SeloDeSituacao>
              {m && (
                <SeloDeSituacao situacao="ok" data-testid="cliente-do-clube">
                  {m.saiu ? "Saiu do Clube" : `Clube E-MOTION${m.nome ? `: ${m.nome}` : ""}`}
                </SeloDeSituacao>
              )}
              <span className="np-item__cada">{qtd === 1 ? "1 item" : `${qtd} itens`}</span>
            </div>
            {m?.alerta && (
              <p className="np-clube__alerta" role="note" data-testid="alerta-do-celular">
                {m.alerta}
              </p>
            )}
            {m && !m.saiu && m.ganhaPontos === false && <p className="np-item__cada">Esta comanda não ganha pontos para este membro (já ganhou em 2 comandas hoje).</p>}
            {m?.funcionario && <p className="np-item__cada">Conta do Clube de alguém da equipe (fora do serviço).</p>}
            {c.chamou && (
              <p className="np-cliente__chamado" role="status">
                Chamou: {NOME_DO_CHAMADO[c.chamou]}
                <Botao variante="secundario" disabled={mexendo} onClick={() => void cuidar("atendido", c.sessaoId)}>
                  Atendi
                </Botao>
              </p>
            )}
            <span className="np-item__acoes">
              {deles.length > 0 && (
                <button type="button" className="np-item__link" disabled={ocupado} onClick={() => aoConferir(c.sessaoId)}>
                  Conferir
                </button>
              )}
              {c.encerrou && (
                <button type="button" className="np-item__link" disabled={mexendo} onClick={() => void cuidar("voltar", c.sessaoId)}>
                  Voltar ao cardápio
                </button>
              )}
              {tirando === c.sessaoId ? (
                <>
                  <span>Tirar {c.rotulo}? Os itens não enviados dele saem da comanda.</span>
                  <button type="button" className="np-item__link" disabled={mexendo} onClick={() => void cuidar("tirar", c.sessaoId)}>
                    Sim, tirar
                  </button>
                  <button type="button" className="np-item__link" onClick={() => setTirando(null)}>
                    Não
                  </button>
                </>
              ) : (
                <button type="button" className="np-item__link" onClick={() => setTirando(c.sessaoId)}>
                  Tirar da mesa
                </button>
              )}
            </span>
          </div>
        );
      })}
    </section>
  );
}

/** Conferência com o cliente: os itens dele em letra grande; envia só os dele ou tudo junto. */
export function ConferirCliente({
  cliente,
  pedidoId,
  membro = null,
  aoMudar,
  itens,
  comOutros,
  outrosComProblema,
  ocupado,
  erro,
  aoEnviarDele,
  aoEnviarTudo,
  aoFechar,
}: {
  cliente: ClienteNaMesa;
  pedidoId?: number;
  /** O membro do Clube deste celular (parte 5e), ou nulo. */
  membro?: MembroNaMesa | null;
  aoMudar?: () => void;
  itens: ItemDaComanda[];
  /** Quantos outros itens já estão marcados para ir (caixa "Enviar agora"). */
  comOutros: number;
  /** Algum dos outros marcados tem problema (acabou, fora do horário): não vai junto. */
  outrosComProblema: boolean;
  ocupado: boolean;
  erro: string;
  aoEnviarDele: (ids: number[]) => void;
  aoEnviarTudo: (ids: number[]) => void;
  aoFechar: () => void;
}) {
  const total = itens.reduce((s, i) => s + (i.totalCentavos ?? 0), 0);
  const problema = itens.find((i) => i.problema);
  const [marcando, setMarcando] = useState(false);
  const [erroDoClube, setErroDoClube] = useState("");
  async function paraOutra(itemId: number) {
    if (!pedidoId) return;
    setMarcando(true);
    setErroDoClube("");
    const r = await chamar("/api/pedidos/clube/para-outra", "POST", { pedidoId, itemId });
    setMarcando(false);
    if (!r.ok) setErroDoClube(r.mensagem);
    aoMudar?.();
  }
  return (
    <JanelaModal
      titulo={`Conferir com ${cliente.rotulo}`}
      className="lp-gaveta np-gaveta"
      sujo={false}
      aoMexer={() => {}}
      aoFechar={aoFechar}
      data-testid="janela-conferir"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Conferir com o cliente</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{cliente.rotulo}</span>
            <span className="cad-gaveta__sub">Total {textoDosCentavos(total)}</span>
          </span>
        </>
      }
      rodape={
        <RodapeDaJanela erro={erro}>
          {comOutros > 0 && (
            <Botao type="button" variante="secundario" disabled={ocupado || !!problema || outrosComProblema} onClick={() => aoEnviarTudo(itens.map((i) => i.id))}>
              Enviar junto com os outros marcados ({comOutros})
            </Botao>
          )}
          <Botao type="button" disabled={ocupado || !!problema || itens.length === 0} onClick={() => aoEnviarDele(itens.map((i) => i.id))} data-testid="enviar-do-cliente">
            Enviar os de {cliente.rotulo}
          </Botao>
        </RodapeDaJanela>
      }
    >
      <div className="np-escolher">
        <p className="np-alterar__texto">Leia em voz alta e confirme com o cliente.</p>
        {membro && !membro.saiu && (
          <p className="np-item__cada" data-testid="conferir-clube">
            Cliente do Clube E-MOTION{membro.nome ? `: ${membro.nome}` : ""} (pedido pelo app: o desconto do Clube entra nos itens dele no envio).
          </p>
        )}
        {membro?.alerta && (
          <p className="np-clube__alerta" role="note" data-testid="conferir-alerta">
            {membro.alerta}. Confirme com o cliente os itens que são para outra pessoa.
          </p>
        )}
        {erroDoClube && (
          <p className="np-erro" role="alert">
            {erroDoClube}
          </p>
        )}
        <ul className="np-conferir">
          {itens.map((i) => (
            <li key={i.id}>
              <b>
                {i.quantidade}x {i.nome}
              </b>
              {(i.detalhe.length > 0 || i.observacao) && <span>{[...i.detalhe, i.observacao ? `Obs.: ${i.observacao}` : null].filter(Boolean).join(". ")}</span>}
              {i.problema && <span className="np-item__aviso">{i.problema}</span>}
              {membro?.alerta &&
                (membro.itensParaOutra.includes(i.id) ? (
                  <span className="np-item__cada">Para outra pessoa (sem o alerta na cozinha)</span>
                ) : (
                  <button type="button" className="np-item__link" disabled={marcando || ocupado} onClick={() => void paraOutra(i.id)} data-testid="conferir-para-outra">
                    É para outra pessoa
                  </button>
                ))}
            </li>
          ))}
        </ul>
        <p className="np-conferir__total">Total de {cliente.rotulo}: {textoDosCentavos(total)}</p>
      </div>
    </JanelaModal>
  );
}
