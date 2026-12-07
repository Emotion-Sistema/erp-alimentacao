"use client";

/**
 * Resumo do caixa num dia (E18 parte 4; decisão 0039): recebido por forma, descontos, estornos e diferenças.
 * Layout novo (decisão 0042, parte 7): um bloco embaixo dos caixas abertos; o conteúdo é o mesmo.
 */
import { useEffect, useState } from "react";
import { Aviso } from "@erp/interface";
import { NOME_DA_FORMA, reais, type ResumoDoDia as Resumo } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { Campo } from "../Campo";

const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export function ResumoDoDia() {
  const [dia, setDia] = useState(hoje);
  const [r, setR] = useState<Resumo | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
    void chamar<Resumo>(`/api/caixa/resumo?dia=${dia}`).then((x) => {
      if (x.ok && x.dados) {
        setR(x.dados);
        setErro("");
      } else setErro(x.mensagem);
    });
  }, [dia]);
  return (
    <section className="fc-secao" aria-labelledby="resumo-dia" data-testid="resumo-do-dia">
      <header className="fc-secao__cabeca">
        <h2 id="resumo-dia">Resumo do dia</h2>
      </header>
      <Campo rotulo="Dia" explicacao="Escolha o dia do resumo." exemplo="2026-12-05" type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {r && (
        <dl className="cx-resumo fc-resumo">
          <div>
            <dt>Recebido (já sem os estornos)</dt>
            <dd data-testid="resumo-recebido">{reais(r.recebidoCentavos)}</dd>
          </div>
          {r.recebido.map((x) => (
            <div key={x.forma}>
              <dt>{NOME_DA_FORMA[x.forma]}</dt>
              <dd>{reais(x.centavos)}</dd>
            </div>
          ))}
          <div>
            <dt>Na conta do funcionário</dt>
            <dd>{reais(r.naContaDoFuncionarioCentavos)}</dd>
          </div>
          <div>
            <dt>Descontos</dt>
            <dd>{r.descontos}</dd>
          </div>
          <div>
            <dt>Estornos</dt>
            <dd>
              {r.estornos} ({reais(r.estornadoCentavos)})
            </dd>
          </div>
          <div>
            <dt>Fechamentos</dt>
            <dd>
              {r.fechamentos} (diferença somada {reais(r.diferencaCentavos)})
            </dd>
          </div>
          <div>
            <dt>Para conferir</dt>
            <dd>{r.paraConferir}</dd>
          </div>
          <div>
            <dt>Envelopes para recontar</dt>
            <dd>{r.envelopesParaRecontar}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
