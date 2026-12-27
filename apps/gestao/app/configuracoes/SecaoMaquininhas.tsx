"use client";

/**
 * Seção "Maquininhas dos totens" (decisão 0066, Totem T5-2b, H291 a H295; skill tela-da-gestao, modelo "configurações num lugar
 * só" com gaveta), logo abaixo dos totens. Só chega aqui quem gerencia os totens (`totens.gerenciar`, H35); o servidor confere
 * de novo em cada rota.
 * - Cada totem pareado: a maquininha ligada agora (o número do terminal no Mercado Pago Point) com a palavra (Ligada / Sem
 *   maquininha), quem ligou e quando; "Ligar maquininha" (ou "Trocar") abre a gaveta com o número; "Desligar" pergunta antes.
 * - "Histórico": todas as ligações, com quem ligou, quem desligou e quando (nada se apaga).
 * - Sem o pagamento com cartão ligado neste servidor: o histórico aparece, mas ligar fica desligado, com o porquê.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  EXEMPLO_DE_MAQUININHA,
  MAQUININHA_INVALIDA,
  maquininhaNormalizada,
  maquininhaValida,
  type MaquininhaDoTotem,
  type MaquininhasDosTotens,
} from "@erp/dominio/totem-maquininha";
import { JanelaModal, usarPedirFechar } from "../pecas/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, BotaoExemplos, Campo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { Bloco, ErroDaLeitura } from "./contexto";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

export function Maquininhas() {
  const [dados, setDados] = useState<MaquininhasDosTotens | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const [desligando, setDesligando] = useState<number | null>(null);
  const [gravando, setGravando] = useState(false);
  const [gaveta, setGaveta] = useState<MaquininhaDoTotem | null>(null);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    setErroLeitura("");
    const r = await chamar<MaquininhasDosTotens>("/api/totens/maquininhas");
    if (!vale()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErroLeitura(r.mensagem);
  }, [novaLeitura]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function desligar(t: MaquininhaDoTotem) {
    setMensagem(null);
    setGravando(true);
    const r = await chamar(`/api/totens/${t.totemId}/maquininha/desligar`, "POST", {});
    setGravando(false);
    setDesligando(null);
    if (r.ok) setMensagem({ tipo: "sucesso", texto: `A maquininha de ${t.totemNome} foi desligada. O totem fica só com o Pix.` });
    else setMensagem({ tipo: "perigo", texto: r.mensagem });
    await carregar();
  }

  return (
    <>
      <Bloco
        id="maquininhas"
        titulo="Maquininhas dos totens"
        explicacao="A maquininha de cartão que fica ao lado de cada totem. Ligue pelo número do terminal que o painel do Mercado Pago mostra. Sem maquininha, o totem aceita só Pix."
        largo
      >
        <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
        {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-das-maquininhas" />}
        {dados && !dados.cartaoLigado && (
          <Aviso tipo="info" data-testid="cartao-desligado">
            O pagamento com cartão no totem não está ligado neste servidor. Dá para ver o histórico, mas não para ligar uma maquininha.
          </Aviso>
        )}
        {!dados ? (
          !erroLeitura && <p className="cfg-carregando">Carregando...</p>
        ) : dados.totens.length === 0 ? (
          <p className="hor-vazio" data-testid="maquininhas-vazio">
            Nenhum totem pareado ainda. Pareie um totem acima e depois ligue a maquininha dele aqui.
          </p>
        ) : (
          <ul className="cfg-linhas cfg-linhas--cartoes" data-testid="lista-de-maquininhas">
            {dados.totens.map((t) => (
              <li key={t.totemId} className="cfg-estacao" data-testid={`maquininha-${t.totemId}`}>
                <p className="cfg-estacao__nome">
                  {t.totemNome}{" "}
                  {t.agora ? <SeloDeSituacao situacao="ok">Maquininha ligada</SeloDeSituacao> : <SeloDeSituacao situacao="info">Sem maquininha</SeloDeSituacao>}
                </p>
                {t.agora ? (
                  <p className="cfg-nota" data-testid={`maquininha-agora-${t.totemId}`}>
                    Maquininha <span className="cfg-maquininha__numero">{t.agora.terminal}</span>, ligada por {t.agora.ligadaPor} em {formatarDataHora(t.agora.ligadaEm)}.
                  </p>
                ) : (
                  <p className="cfg-nota">Este totem aceita só Pix.</p>
                )}
                {desligando === t.totemId ? (
                  <Aviso tipo="atencao">
                    <p>Desligar a maquininha de {t.totemNome}? O totem passa a aceitar só Pix. Se houver um pagamento esperando nela, o sistema não deixa.</p>
                    <div className="cfg-botoes">
                      <Botao variante="perigo" disabled={gravando} onClick={() => void desligar(t)} data-testid="confirmar-desligar-maquininha">
                        {gravando ? "Desligando..." : "Sim, desligar"}
                      </Botao>
                      <Botao variante="secundario" onClick={() => setDesligando(null)}>
                        Cancelar
                      </Botao>
                    </div>
                  </Aviso>
                ) : (
                  <div className="cfg-botoes">
                    <Botao
                      variante="secundario"
                      disabled={!dados.cartaoLigado}
                      onClick={() => (setMensagem(null), setGaveta(t))}
                      data-testid={`ligar-maquininha-${t.totemId}`}
                    >
                      <Icone nome="mais" />
                      {t.agora ? "Trocar maquininha" : "Ligar maquininha"}
                    </Botao>
                    {t.agora && (
                      <Botao variante="secundario" onClick={() => (setMensagem(null), setDesligando(t.totemId))} data-testid={`desligar-maquininha-${t.totemId}`}>
                        Desligar
                      </Botao>
                    )}
                  </div>
                )}
                {t.historico.length > 0 && (
                  <details className="cfg-totens-revogados" data-testid={`historico-maquininha-${t.totemId}`}>
                    <summary>Histórico da maquininha ({t.historico.length})</summary>
                    <ul className="cfg-linhas">
                      {t.historico.map((l) => (
                        <li key={l.id} className="cfg-nota">
                          <span className="cfg-maquininha__numero">{l.terminal}</span>: ligada por {l.ligadaPor} em {formatarDataHora(l.ligadaEm)}
                          {l.desligadaEm ? `; desligada por ${l.desligadaPor} em ${formatarDataHora(l.desligadaEm)}.` : "; ligada agora."}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Bloco>
      {gaveta && (
        <GavetaDaMaquininha
          totem={gaveta}
          aoLigar={(texto) => setMensagem({ tipo: "sucesso", texto })}
          aoFechar={() => {
            setGaveta(null);
            void carregar();
          }}
        />
      )}
    </>
  );
}

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar} data-testid="cancelar-gaveta-maquininha">
      Cancelar
    </Botao>
  );
}

function GavetaDaMaquininha({ totem, aoLigar, aoFechar }: { totem: MaquininhaDoTotem; aoLigar: (texto: string) => void; aoFechar: () => void }) {
  const idDoForm = useId();
  const [numero, setNumero] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  async function ligar(e: React.FormEvent) {
    e.preventDefault();
    const terminal = maquininhaNormalizada(numero);
    // A mesma regra do servidor (H291), para o aviso sair antes de mandar; o servidor confere de novo.
    if (!maquininhaValida(terminal)) return setErro(MAQUININHA_INVALIDA);
    setErro("");
    setGravando(true);
    const r = await chamar(`/api/totens/${totem.totemId}/maquininha`, "POST", { terminal });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    aoLigar(`A maquininha ${terminal} foi ligada a ${totem.totemNome}.`);
    aoFechar();
  }

  return (
    <JanelaModal
      titulo={totem.agora ? "Trocar maquininha" : "Ligar maquininha"}
      className="lp-gaveta"
      sujo={numero.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-maquininha"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{totem.agora ? "Trocar maquininha" : "Ligar maquininha"}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{totem.totemNome}</span>
            <span className="cad-gaveta__sub">{totem.agora ? `Hoje: ${totem.agora.terminal}` : "Sem maquininha"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Cancelar />
          <Botao type="submit" form={`${idDoForm}-maquininha`} disabled={gravando} data-testid="salvar-maquininha">
            {gravando ? "Ligando..." : "Ligar"}
          </Botao>
        </>
      }
    >
      <BotaoExemplos />
      <AjudaRecolhida>
        <form id={`${idDoForm}-maquininha`} className="hor-form" noValidate onSubmit={(e) => void ligar(e)}>
          <Campo
            rotulo="Número da maquininha"
            explicacao="O número do terminal como aparece na lista de terminais da conta do Mercado Pago: o tipo do aparelho, dois sublinhados e o número de série. Uma maquininha fica ligada a um totem só por vez."
            exemplo={EXEMPLO_DE_MAQUININHA}
            name="terminal"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            required
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            data-testid="numero-da-maquininha"
          />
          {totem.agora && <p className="cfg-nota">A maquininha de agora ({totem.agora.terminal}) é desligada deste totem ao ligar a nova.</p>}
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
