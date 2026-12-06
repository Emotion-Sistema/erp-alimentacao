"use client";

/**
 * Ajustes da previsão de tempo (E16, decisão 0037 item 10): etapas fixas e quando avisar. Em minutos na
 * tela; o servidor grava por unidade, registra quem mudou e confere a permissão (cadastros.gerenciar).
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import type { ConfigDaEstimativa } from "@erp/dominio/estimativa";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";

const CAMPOS = [
  { chave: "elevadorMin", de: "elevadorS", rotulo: "Conferência e elevador (min)", explicacao: "Tempo entre a cozinha terminar e o pedido chegar ao salão. Soma na previsão da cozinha.", exemplo: "2" },
  { chave: "embalagemMin", de: "embalagemS", rotulo: "Embalagem na retirada (min)", explicacao: "Tempo para embalar um pedido para levar. Soma só na retirada.", exemplo: "2" },
  { chave: "pioraMin", de: "pioraS", rotulo: "Avisar quando a previsão piorar (min)", explicacao: "Se a hora prevista de um pedido passar a ser este tanto mais tarde, avisa quem enviou.", exemplo: "5" },
  { chave: "filaAlertaMin", de: "filaAlertaS", rotulo: "Avisar o gerente com fila de (min)", explicacao: "Fila da cozinha ou da cafeteria acima disso avisa a gerência (sócio gerente e gerente) e o supervisor.", exemplo: "60" },
  { chave: "areaAtrasoMin", de: "areaAtrasoS", rotulo: "Tudo junto: avisar quando uma parte esperar (min)", explicacao: "Uma parte pronta e a outra não: depois deste tempo avisa quem enviou, para perguntar ao cliente se quer a parte pronta.", exemplo: "5" },
] as const;

type Chave = (typeof CAMPOS)[number]["chave"];

export function AjustesDaEstimativa({ podeGerenciar, aoSalvo }: { podeGerenciar: boolean; aoSalvo: (texto: string) => void }) {
  const [valores, setValores] = useState<Record<Chave, string> | null>(null);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<ConfigDaEstimativa>("/api/cadastros/estimativa");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      const c = r.dados;
      setValores(Object.fromEntries(CAMPOS.map((x) => [x.chave, String(Math.round(c[x.de] / 60))])) as Record<Chave, string>);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!valores) return;
    setErro("");
    for (const x of CAMPOS) if (!/^\d{1,3}$/.test(valores[x.chave].trim())) return setErro(`${x.rotulo}: digite um número inteiro de minutos.`);
    setGravando(true);
    const r = await chamar<ConfigDaEstimativa>("/api/cadastros/estimativa", "POST", Object.fromEntries(CAMPOS.map((x) => [x.chave, Number(valores[x.chave].trim())])));
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    await recarregar();
    aoSalvo("Ajustes da previsão de tempo salvos.");
  }

  return (
    <section className="hor-secao" aria-labelledby="tp-previsao" data-testid="ajustes-da-estimativa">
      <h2 id="tp-previsao">Previsão de tempo</h2>
      <p className="hor-secao__intro">Etapas que somam na previsão e quando o sistema avisa. Valem para esta unidade.</p>
      {!valores && !erro && <p>Carregando...</p>}
      {valores && (
        <form className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
          {CAMPOS.map((x) => (
            <Campo
              key={x.chave}
              rotulo={x.rotulo}
              explicacao={x.explicacao}
              exemplo={x.exemplo}
              value={valores[x.chave]}
              inputMode="numeric"
              maxLength={3}
              disabled={!podeGerenciar}
              onChange={(e) => setValores((v) => (v ? { ...v, [x.chave]: e.target.value } : v))}
            />
          ))}
          {podeGerenciar && (
            <div className="cadastros__botoes">
              <Botao type="submit" disabled={gravando}>
                Salvar ajustes
              </Botao>
            </div>
          )}
        </form>
      )}
      <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
    </section>
  );
}
