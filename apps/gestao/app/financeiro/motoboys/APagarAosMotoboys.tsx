"use client";

/**
 * A pagar aos motoboys (E29 parte 3, decisão 0073), no modelo Painel (decisão 0042): vem sozinho das prestações de contas
 * fechadas no caixa (nada é digitado aqui). O total por motoboy e cada prestação, com a regra que valeu, a diferença e a
 * justificativa, quem fechou e quando. As prestações "a definir" (a regra ainda não foi definida pelos sócios) aparecem à
 * parte e não entram no total. Pagar o motoboy ainda é fora do sistema (contas a pagar é uma etapa futura do financeiro).
 * O servidor confere financeiro.ver em cada leitura.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import type { APagarAosMotoboys as Dados } from "@erp/dominio/entregas-prestacao";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import { EstadoDaLista } from "../../lista-padrao";
import { BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";

const PERIODOS = [7, 30, 90] as const;
const valorOuADefinir = (c: number | null) => (c === null ? "A definir" : reais(c));

export function APagarAosMotoboys() {
  const [dias, setDias] = useState<(typeof PERIODOS)[number]>(30);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");

  const carregar = useCallback(async (d: number) => {
    setErro("");
    const r = await chamar<Dados>(`/api/financeiro/motoboys?dias=${d}`);
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar(dias);
  }, [carregar, dias]);

  const vazio = dados !== null && dados.prestacoes.length === 0;
  return (
    <div className="hor-tela pn" data-testid="a-pagar-aos-motoboys">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>A pagar aos motoboys</h1>
          <p className="hor-tela__intro">
            Vem sozinho das prestações de contas fechadas no caixa, pela regra que os sócios cadastraram. Só para conferir: o pagamento ao motoboy ainda é feito fora do
            sistema.
          </p>
        </div>
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel atual={String(dias)} opcoes={PERIODOS.map((d) => ({ id: String(d), texto: `${d} dias`, aoEscolher: () => setDias(d) }))} />
      </div>
      {(!dados || erro) && (
        <EstadoDaLista carregando={!dados && !erro} erro={erro} vazio={null} textoCarregando="Carregando o que a casa deve aos motoboys..." aoTentarDeNovo={() => void carregar(dias)}>
          {null}
        </EstadoDaLista>
      )}
      {dados && (
        <NumerosDoPainel rotulo="Números do período">
          <NumeroDoPainel id="total" rotulo="Devido no período" icone="moto" valor={reais(dados.totalCentavos)} />
          <NumeroDoPainel id="a-definir" rotulo="Prestações a definir" icone="moto" valor={String(dados.aDefinir)} />
        </NumerosDoPainel>
      )}
      {dados && dados.aDefinir > 0 && (
        <Aviso tipo="atencao">
          {dados.aDefinir === 1 ? "1 prestação foi fechada" : `${dados.aDefinir} prestações foram fechadas`} com o valor a definir: a regra de quanto o motoboy recebe ainda não
          tinha sido definida pelos sócios (Configurações, seção Motoboys). Esse valor não entra no total.
        </Aviso>
      )}
      {vazio && (
        <p className="hor-vazio" data-testid="vazio">
          Nenhuma prestação de contas fechada neste período. Ela aparece aqui quando o caixa fecha a prestação do motoboy.
        </p>
      )}
      {dados && !vazio && (
        <>
          <BlocoDoPainel id="por-motoboy" titulo="Por motoboy">
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="por-motoboy">
                <thead>
                  <tr>
                    <th scope="col">Motoboy</th>
                    <th scope="col">Prestações</th>
                    <th scope="col">A definir</th>
                    <th scope="col">Com diferença</th>
                    <th scope="col">Devido</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.motoboys.map((m) => (
                    <tr key={m.motoboyId}>
                      <th scope="row">{m.nome}</th>
                      <td data-rotulo="Prestações">{m.prestacoes}</td>
                      <td data-rotulo="A definir">{m.aDefinir}</td>
                      <td data-rotulo="Com diferença">{m.comDiferenca}</td>
                      <td data-rotulo="Devido">{reais(m.devidoCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td data-rotulo="Prestações">{dados.prestacoes.length}</td>
                    <td data-rotulo="A definir">{dados.aDefinir}</td>
                    <td data-rotulo="Com diferença">{dados.motoboys.reduce((s, m) => s + m.comDiferenca, 0)}</td>
                    <td data-rotulo="Devido">{reais(dados.totalCentavos)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </BlocoDoPainel>
          <BlocoDoPainel id="prestacoes" titulo="Prestações fechadas">
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="prestacoes">
                <thead>
                  <tr>
                    <th scope="col">Fechada</th>
                    <th scope="col">Motoboy</th>
                    <th scope="col">Entregas</th>
                    <th scope="col">Regra</th>
                    <th scope="col">Pela regra</th>
                    <th scope="col">Diferença</th>
                    <th scope="col">Devido</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.prestacoes.map((p) => (
                    <tr key={p.prestacaoId}>
                      <th scope="row">
                        {formatarDataHora(p.fechadaEm)}
                        <span className="lp-suave">{` por ${p.fechadaPor}`}</span>
                      </th>
                      <td data-rotulo="Motoboy">{p.motoboy}</td>
                      <td data-rotulo="Entregas">{`${p.entregas} (${p.entregues} ${p.entregues === 1 ? "entregue" : "entregues"})`}</td>
                      <td data-rotulo="Regra">{p.regra}</td>
                      <td data-rotulo="Pela regra">{valorOuADefinir(p.pelaRegraCentavos)}</td>
                      <td data-rotulo="Diferença">{p.diferencaCentavos === 0 ? reais(0) : `${reais(p.diferencaCentavos)}: ${p.justificativa ?? ""}`}</td>
                      <td data-rotulo="Devido">{p.devidoCentavos === null ? <SeloDeSituacao situacao="atencao">A definir</SeloDeSituacao> : reais(p.devidoCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </BlocoDoPainel>
        </>
      )}
    </div>
  );
}
