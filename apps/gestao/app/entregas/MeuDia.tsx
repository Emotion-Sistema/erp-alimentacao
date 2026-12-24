"use client";

/**
 * "Meu dia" do motoboy (E29 parte 4, decisão 0073; RC-14): as entregas do dia da loja e o tempo médio do Saí ao Entregue, pela
 * hora do servidor. Sem valores (a prestação de contas é no caixa).
 */
import { useCallback, useEffect, useState } from "react";
import { SeloDeSituacao } from "@erp/interface";
import type { MeuDia as Dados } from "@erp/dominio/entregas";
import { chamar } from "../chamar";

const A_CADA_MS = 60_000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** `versao` muda a cada toque do motoboy (lê de novo na hora). */
export function MeuDia({ versao }: { versao: number }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const ler = useCallback(async () => {
    const r = await chamar<Dados>("/api/entregas/meu-dia");
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void ler();
    const t = setInterval(() => void ler(), A_CADA_MS);
    return () => clearInterval(t);
  }, [ler, versao]);

  return (
    <section className="en-feitas en-dia" aria-labelledby="en-dia-titulo" data-testid="meu-dia">
      <h2 id="en-dia-titulo">Meu dia</h2>
      {erro && !dados && <p className="en-suave">{erro}</p>}
      {!dados && !erro && <p className="en-suave">Carregando o seu dia...</p>}
      {dados && (
        <>
          <dl className="en-dia__numeros">
            <div>
              <dt>Entregas feitas</dt>
              <dd data-testid="dia-entregues">{dados.entregues}</dd>
            </div>
            <div>
              <dt>Tempo médio</dt>
              <dd data-testid="dia-tempo-medio">{dados.tempoMedioMin === null ? "—" : `${dados.tempoMedioMin} min`}</dd>
            </div>
            <div>
              <dt>Não entregues</dt>
              <dd data-testid="dia-nao-entregues">{dados.naoEntregues}</dd>
            </div>
            <div>
              <dt>Saídas</dt>
              <dd>{dados.saidas}</dd>
            </div>
          </dl>
          <p className="en-suave">Tempo médio: do Saí até o Entregue, pela hora do sistema. Valores a receber: na prestação de contas, no caixa.</p>
          {dados.entregas.length > 0 && (
            <ol className="en-dia__lista" aria-label="Entregas de hoje">
              {dados.entregas.map((e) => (
                <li key={e.entregaId}>
                  <span>
                    {hora(e.fimEm)}, {e.bairro}
                  </span>
                  <span className="en-dia__fim">
                    {e.minutos !== null && <span className="en-suave">{e.minutos} min</span>}
                    <SeloDeSituacao situacao={e.situacao === "entregue" ? "ok" : "urgente"}>{e.situacao === "entregue" ? "Entregue" : "Não entregue"}</SeloDeSituacao>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
