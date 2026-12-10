"use client";

/**
 * Pedidos de vínculo da loja online (E26 parte 2, decisão 0053). Um cliente que pede, na loja online, o vínculo com o
 * convênio da empresa (pelo CPF ou pelo código da lista) fica PENDENTE aqui: o desconto só vale depois de alguém com
 * convenios.gerenciar aprovar. Para aprovar, digite o código que a pessoa da lista informou (ele aparece só na conta de
 * quem pediu, na loja online): quem só sabe o CPF de alguém não tem esse código. Um vínculo indevido pode ser desfeito a
 * qualquer hora. Tudo com autor e hora; nada se apaga.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Campo, Dado, FichaDeDados, SeloDeSituacao } from "@erp/interface";
import type { PedidoDeVinculo } from "@erp/dominio";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";

const SELO: Record<PedidoDeVinculo["situacao"], { situacao: "ok" | "atencao" | "inativo" | "info"; texto: string }> = {
  pendente: { situacao: "atencao", texto: "Aguardando" },
  ligado: { situacao: "ok", texto: "Ligado" },
  recusado: { situacao: "inativo", texto: "Recusado" },
  desfeito: { situacao: "inativo", texto: "Desfeito" },
  desligado_pelo_cliente: { situacao: "inativo", texto: "Desligado pelo cliente" },
};

export function PedidosDeVinculo() {
  const [lista, setLista] = useState<PedidoDeVinculo[] | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [codigos, setCodigos] = useState<Record<number, string>>({});

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<PedidoDeVinculo[]>("/api/convenios/vinculos");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  async function agir(url: string, corpo: unknown, texto: string) {
    setOcupado(true);
    setErro("");
    setAviso("");
    const r = await chamar<PedidoDeVinculo[]>(url, "POST", corpo);
    setOcupado(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setLista(r.dados);
    setAviso(texto);
  }

  const pendentes = lista?.filter((p) => p.situacao === "pendente").length ?? 0;
  return (
    <section className="cv-vinculos" aria-labelledby="cv-vinculos-titulo" data-testid="pedidos-de-vinculo">
      <h2 id="cv-vinculos-titulo" className="cv-vinculos__titulo">
        Pedidos de vínculo da loja online {pendentes > 0 && <SeloDeSituacao situacao="atencao">{pendentes === 1 ? "1 aguardando" : `${pendentes} aguardando`}</SeloDeSituacao>}
      </h2>
      <p className="lp-suave">
        Quem pede o desconto do convênio na loja online fica aguardando aqui. Para aprovar, peça à pessoa da lista o código que aparece na conta dela, na
        loja online, e digite-o. Vínculo indevido: Desfazer.
      </p>
      <div aria-live="polite">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {aviso && (
          <Aviso tipo="sucesso">
            <span role="status">{aviso}</span>
          </Aviso>
        )}
      </div>
      {!lista && !erro && <p className="lp-suave">Carregando os pedidos…</p>}
      {lista && lista.length === 0 && <p className="hor-vazio">Nenhum pedido da loja online.</p>}
      {lista && lista.length > 0 && (
        <ul className="cv-vinculos__lista" aria-label="Pedidos de vínculo">
          {lista.map((p) => (
            <li key={p.id} className="cv-vinculo" data-testid={`vinculo-${p.id}`}>
              <div className="cv-vinculo__texto">
                <strong>{p.pessoa}</strong>
                <FichaDeDados compacta>
                  <Dado rotulo="Empresa">{p.empresa}</Dado>
                  <Dado rotulo="E-mail da conta">{p.emailMascarado}</Dado>
                  <Dado rotulo="Pedido em">{formatarDataHora(p.pedidoEm)}</Dado>
                </FichaDeDados>
                {p.decisao && (
                  <span className="lp-suave">
                    {p.decisao.aprovado ? "Aprovado" : "Recusado"} por {p.decisao.por} em {formatarDataHora(p.decisao.em)}
                    {p.fim ? `; ${p.fim.por ? `desfeito por ${p.fim.por}` : "desligado pelo cliente"} em ${formatarDataHora(p.fim.em)}` : ""}.
                  </span>
                )}
                {p.situacao === "pendente" && p.outraLigada && <span className="lp-suave">Outra conta já está ligada a esta pessoa: desfaça aquele vínculo antes de aprovar este.</span>}
              </div>
              <SeloDeSituacao situacao={SELO[p.situacao].situacao}>{SELO[p.situacao].texto}</SeloDeSituacao>
              <div className="cv-vinculo__botoes">
                {p.situacao === "pendente" && (
                  <>
                    <Campo
                      rotulo={`Código que ${p.pessoa} informou`}
                      autoComplete="off"
                      maxLength={10}
                      value={codigos[p.id] ?? ""}
                      onChange={(e) => setCodigos((c) => ({ ...c, [p.id]: e.target.value }))}
                      data-testid={`codigo-vinculo-${p.id}`}
                    />
                    <Botao
                      variante="secundario"
                      disabled={ocupado || !(codigos[p.id] ?? "").trim()}
                      aria-label={`Aprovar o vínculo de ${p.pessoa} (${p.empresa})`}
                      onClick={() => void agir("/api/convenios/vinculos/decidir", { pedidoId: p.id, aprovar: true, codigo: codigos[p.id] ?? "" }, `Vínculo de ${p.pessoa} aprovado.`)}
                    >
                      Aprovar
                    </Botao>
                    <Botao variante="secundario" disabled={ocupado} aria-label={`Recusar o vínculo de ${p.pessoa} (${p.empresa})`} onClick={() => void agir("/api/convenios/vinculos/decidir", { pedidoId: p.id, aprovar: false }, `Vínculo de ${p.pessoa} recusado.`)}>
                      Recusar
                    </Botao>
                  </>
                )}
                {p.situacao === "ligado" && (
                  <Botao variante="secundario" disabled={ocupado} aria-label={`Desfazer o vínculo de ${p.pessoa} (${p.empresa})`} onClick={() => void agir("/api/convenios/vinculos/desfazer", { pedidoId: p.id }, `Vínculo de ${p.pessoa} desfeito.`)}>
                    Desfazer
                  </Botao>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
