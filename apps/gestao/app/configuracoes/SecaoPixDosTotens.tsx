"use client";

/**
 * Seção "Pix dos totens (teste)" (decisão 0066, H310 a H314; revisão do PR 639, M1; skill tela-da-gestao, modelo "configurações
 * num lugar só"), logo abaixo das maquininhas. Só aparece com o Pix de SIMULAÇÃO ligado num ambiente de teste (homologação, treino,
 * desenvolvimento; nunca a produção; o servidor diz):
 * cada Pix de totem esperando o pagamento, com "Simular pagamento (teste)". O botão paga no banco de teste; quem confirma é o
 * sistema (a conferência do worker), e o totem mostra a senha sozinho. Só quem gerencia os totens; o servidor confere de novo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import type { PixDosTotensParaSimular, PixDoTotemParaSimular, SimulacaoDoPixDoTotem } from "@erp/dominio/totem-pix-simulado";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";
import { chamar } from "../chamar";
import { horaNaLoja } from "../formatar";
import { Bloco, ErroDaLeitura } from "./contexto";

export function PixDosTotens() {
  const [dados, setDados] = useState<PixDosTotensParaSimular | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "info" | "perigo"; texto: string } | null>(null);
  const [simulando, setSimulando] = useState<number | null>(null);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    setErroLeitura("");
    const r = await chamar<PixDosTotensParaSimular>("/api/totens/pix");
    if (!vale()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErroLeitura(r.mensagem);
  }, [novaLeitura]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function simular(c: PixDoTotemParaSimular) {
    setMensagem(null);
    setSimulando(c.cobrancaId);
    const r = await chamar<SimulacaoDoPixDoTotem>(`/api/totens/pix/${c.cobrancaId}/simular`, "POST", {});
    setSimulando(null);
    if (!r.ok || !r.dados) setMensagem({ tipo: "perigo", texto: r.mensagem });
    else if (r.dados.estado === "pago") setMensagem({ tipo: "sucesso", texto: `Pago no banco de teste e confirmado pelo sistema. O ${c.totemNome} mostra a senha.` });
    else setMensagem({ tipo: "info", texto: `Pago no banco de teste. A confirmação do sistema ainda não chegou: olhe o ${c.totemNome} em alguns segundos.` });
    await carregar();
  }

  // Sem a simulação (produção, ou outro provedor): a seção nem aparece. Erro de leitura aparece para quem pode ver.
  if (!erroLeitura && (!dados || !dados.simulacao)) return null;
  return (
    <Bloco
      id="pix-dos-totens"
      titulo="Pix dos totens (teste)"
      explicacao="Só nos ambientes de teste: paga no banco de teste o Pix que um totem está mostrando. Quem confirma é o sistema, como num pagamento de verdade."
      largo
    >
      <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
      {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-do-pix-dos-totens" />}
      {dados && dados.cobrancas.length === 0 && (
        <p className="hor-vazio" data-testid="pix-dos-totens-vazio">
          Nenhum totem está esperando um Pix agora. Faça um pedido no totem, toque em Pagar com Pix e toque em Atualizar.
        </p>
      )}
      {dados && dados.cobrancas.length > 0 && (
        <ul className="cfg-linhas cfg-linhas--cartoes" data-testid="lista-do-pix-dos-totens">
          {dados.cobrancas.map((c) => (
            <li key={c.cobrancaId} className="cfg-estacao" data-testid={`pix-do-totem-${c.cobrancaId}`}>
              <p className="cfg-estacao__nome">
                {c.totemNome} <SeloDeSituacao situacao="atencao">Esperando o Pix</SeloDeSituacao>
              </p>
              <p className="cfg-nota">
                {reais(c.valorCentavos)}, gerado às {horaNaLoja(c.criadaEm)}
                {c.venceEm ? `; vence às ${horaNaLoja(c.venceEm)}.` : "."}
              </p>
              <div className="cfg-botoes">
                <Botao variante="secundario" disabled={simulando !== null} onClick={() => void simular(c)} data-testid={`simular-pix-do-totem-${c.cobrancaId}`}>
                  {simulando === c.cobrancaId ? "Pagando no banco de teste..." : "Simular pagamento (teste)"}
                </Botao>
              </div>
            </li>
          ))}
        </ul>
      )}
      {dados && (
        <div className="cfg-botoes">
          <Botao variante="secundario" onClick={() => void carregar()} data-testid="atualizar-pix-dos-totens">
            Atualizar
          </Botao>
        </div>
      )}
    </Bloco>
  );
}
