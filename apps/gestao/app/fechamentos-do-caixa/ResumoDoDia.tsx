"use client";

/**
 * Resumo do caixa num dia (E18 parte 4; decisão 0039): recebido por forma, descontos, estornos e diferenças.
 * Layout novo (decisão 0042, parte 7): um bloco embaixo dos caixas abertos; o conteúdo é o mesmo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { NOME_DA_FORMA, reais, type ResumoDoDia as Resumo } from "@erp/dominio/caixa";
import { reaisOu } from "./comum";
import { chamar } from "../chamar";
import { Campo } from "../Campo";

const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export function ResumoDoDia() {
  const [dia, setDia] = useState(hoje);
  const [r, setR] = useState<Resumo | null>(null);
  const [erro, setErro] = useState("");
  const carregar = useCallback(async (d: string) => {
    setErro("");
    const x = await chamar<Resumo>(`/api/caixa/resumo?dia=${d}`);
    if (x.ok && x.dados) setR(x.dados);
    else setErro(x.mensagem);
  }, []);
  useEffect(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) void carregar(dia);
  }, [dia, carregar]);
  return (
    <section className="fc-secao" aria-labelledby="resumo-dia" data-testid="resumo-do-dia">
      <header className="fc-secao__cabeca">
        <h2 id="resumo-dia">Resumo do dia</h2>
      </header>
      {/* O campo de data tem a largura de uma data (não a linha toda); o erro vem com "Tentar de novo". */}
      <div className="fc-dia">
        <Campo rotulo="Dia" explicacao="Escolha o dia do resumo." exemplo="2026-12-05" type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
      </div>
      {erro && (
        <div className="fc-erro" data-testid="resumo-do-dia-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar(dia)}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {r && (
        <dl className="cx-resumo fc-resumo">
          <div>
            <dt>Recebido (já sem os estornos)</dt>
            <dd data-testid="resumo-recebido">{reaisOu(r.recebidoCentavos)}</dd>
          </div>
          {r.recebido.map((x) => (
            <div key={x.forma}>
              <dt>{NOME_DA_FORMA[x.forma]}</dt>
              <dd>{reaisOu(x.centavos)}</dd>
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
              {r.estornos} ({reaisOu(r.estornadoCentavos)})
            </dd>
          </div>
          <div>
            <dt>Fechamentos</dt>
            <dd>
              {r.fechamentos} ({r.diferencaCentavos === null ? "diferença somada depois da recontagem dos envelopes" : `diferença somada ${reais(r.diferencaCentavos)}`})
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
