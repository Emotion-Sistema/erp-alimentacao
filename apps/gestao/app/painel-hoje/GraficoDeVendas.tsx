import { reais } from "@erp/dominio/caixa";
import type { PainelDeHoje } from "@erp/dominio/painel";

/** Topo "redondo" do eixo (1, 2 ou 5 vezes uma potência de 10), em reais. */
function topoDoEixo(maxCentavos: number): number {
  const reaisMax = Math.max(1, Math.ceil(maxCentavos / 100));
  const passo = 10 ** Math.floor(Math.log10(reaisMax / 4));
  for (const m of [1, 2, 2.5, 5, 10]) if (passo * m * 4 >= reaisMax) return passo * m * 4 * 100;
  return passo * 40 * 100;
}
const reaisDoEixo = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 });

/**
 * Vendas por hora (Hoje, Ontem) ou por dia (7 dias, Mês), contra o período anterior equivalente
 * (decisão 0042, parte 2). Barras simples em CSS, só com as variáveis do tema; a tabela ao lado é a
 * versão para leitor de tela e cada grupo de barras tem o valor ao passar o mouse.
 */
export function GraficoDeVendas({
  grafico,
  nomeAtual,
  nomeAnterior,
  rodape,
}: {
  grafico: NonNullable<PainelDeHoje["grafico"]>;
  nomeAtual: string;
  nomeAnterior: string;
  rodape: string;
}) {
  const { barras } = grafico;
  const maior = Math.max(0, ...barras.flatMap((b) => [b.atual ?? 0, b.anterior]));
  const topo = topoDoEixo(maior);
  const marcas = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(topo * f));
  const cada = barras.length > 14 ? Math.ceil(barras.length / 10) : 1;
  const altura = (v: number) => `${Math.max(0, Math.min(100, (v / topo) * 100))}%`;
  const vazio = maior === 0;
  const titulo = grafico.tipo === "hora" ? "Vendas por hora" : "Vendas por dia";
  return (
    <section className="hoje-bloco hoje-grafico" aria-labelledby="hoje-grafico" data-testid="grafico-de-vendas">
      <h2 id="hoje-grafico" className="hoje-bloco__titulo">
        {titulo}
      </h2>
      <p className="hoje-grafico__legenda" aria-hidden="true">
        <span className="hoje-grafico__chave hoje-grafico__chave--atual" />
        {nomeAtual}
        <span className="hoje-grafico__chave hoje-grafico__chave--anterior" />
        {nomeAnterior}
      </p>
      {vazio ? (
        <p className="hor-vazio">Sem vendas neste período nem no período de comparação.</p>
      ) : (
        <div className="hoje-grafico__area" aria-hidden="true">
          <span className="hoje-grafico__unidade">R$</span>
          <div className="hoje-grafico__eixo">
            {marcas.map((m) => (
              <span key={m} style={{ bottom: altura(m) }}>
                {reaisDoEixo(m)}
              </span>
            ))}
          </div>
          <div className="hoje-grafico__plot">
            {marcas.map((m) => (
              <span key={m} className="hoje-grafico__linha" style={{ bottom: altura(m) }} />
            ))}
            {barras.map((b) => (
              <div
                key={b.rotulo}
                className="hoje-grafico__grupo"
                title={`${b.rotulo}: ${nomeAtual} ${b.atual === null ? "ainda não chegou" : reais(b.atual)}; ${nomeAnterior} ${reais(b.anterior)}`}
              >
                <span className="hoje-grafico__barra hoje-grafico__barra--anterior" style={{ height: altura(b.anterior) }} />
                {b.atual !== null && <span className="hoje-grafico__barra hoje-grafico__barra--atual" style={{ height: altura(b.atual) }} />}
              </div>
            ))}
          </div>
          <div className="hoje-grafico__rotulos">
            {barras.map((b, k) => (
              <span key={b.rotulo}>{k % cada === 0 ? b.rotulo : ""}</span>
            ))}
          </div>
        </div>
      )}
      <p className="hoje-grafico__rodape">{rodape}</p>
      <table className="hoje-so-leitor">
        <caption>
          {titulo}: {nomeAtual} e {nomeAnterior}
        </caption>
        <thead>
          <tr>
            <th scope="col">{grafico.tipo === "hora" ? "Hora" : "Dia"}</th>
            <th scope="col">{nomeAtual}</th>
            <th scope="col">{nomeAnterior}</th>
          </tr>
        </thead>
        <tbody>
          {barras.map((b) => (
            <tr key={b.rotulo}>
              <th scope="row">{b.rotulo}</th>
              <td>{b.atual === null ? "ainda não chegou" : reais(b.atual)}</td>
              <td>{reais(b.anterior)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
