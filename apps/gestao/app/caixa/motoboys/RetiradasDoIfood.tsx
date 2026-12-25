"use client";

/**
 * Motoboys do iFood (E29 parte 4, decisão 0073; RC-14): eles não usam o aplicativo. O caixa registra a retirada (o código do
 * pedido no iFood, quem retirou e a hora, a do sistema). Só o registro: não há integração com o iFood. Registrado por engano:
 * "Anular", com o motivo (fica no registro; nada se apaga).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { RetiradaDoIfood } from "@erp/dominio/entregas";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const chaveNova = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0").slice(-12));

export function RetiradasDoIfood() {
  const [lista, setLista] = useState<RetiradaDoIfood[] | null>(null);
  const [codigo, setCodigo] = useState("");
  const [entregador, setEntregador] = useState("");
  const [chave, setChave] = useState(chaveNova);
  const [anulando, setAnulando] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [ok, setOk] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(async () => {
    const r = await chamar<{ retiradas: RetiradaDoIfood[] }>("/api/caixa/ifood");
    if (r.ok && r.dados) setLista(r.dados.retiradas);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);

  async function registrar() {
    setOk("");
    setErro("");
    setOcupado(true);
    const r = await chamar("/api/caixa/ifood", "POST", { codigo, entregador, chave });
    setOcupado(false);
    if (!r.ok) return setErro(r.mensagem);
    setOk(`Retirada do pedido ${codigo.trim()} registrada.`);
    setCodigo("");
    setEntregador("");
    setChave(chaveNova());
    await ler();
  }
  async function anular(id: number) {
    setOk("");
    setErro("");
    setOcupado(true);
    const r = await chamar("/api/caixa/ifood/anular", "POST", { retiradaId: id, motivo });
    setOcupado(false);
    if (!r.ok) return setErro(r.mensagem);
    setAnulando(null);
    setMotivo("");
    setOk("Registro anulado (fica no histórico com o motivo).");
    await ler();
  }

  return (
    <section className="mb-ifood" aria-labelledby="mb-ifood-titulo" data-testid="retiradas-ifood">
      <h2 id="mb-ifood-titulo" className="mb-titulo">
        Motoboys do iFood
      </h2>
      <p className="lp-suave">Quando o entregador do iFood levar um pedido, registre aqui. Só o registro: o pedido do iFood continua sendo lançado à mão.</p>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <form
        className="mb-ifood__form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void registrar();
        }}
      >
        {/* O "Mostrar todos os exemplos" da tela fica em Montar a saída (um só por tela). */}
        <Campo rotulo="Código do pedido no iFood" explicacao="O código que aparece no pedido do iFood (letras e números)." exemplo="4821" value={codigo} onChange={(ev) => setCodigo(ev.target.value)} maxLength={30} autoComplete="off" />
        <Campo rotulo="Quem retirou" explicacao="O nome do entregador do iFood, como ele disse." exemplo="Marcos" value={entregador} onChange={(ev) => setEntregador(ev.target.value)} maxLength={60} autoComplete="off" />
        <Botao type="submit" variante="secundario" disabled={ocupado || codigo.trim().length < 2 || entregador.trim().length < 2}>
          Registrar a retirada
        </Botao>
      </form>
      {lista && lista.length === 0 && <p className="lp-suave">Nenhuma retirada do iFood hoje.</p>}
      {lista && lista.length > 0 && (
        <ul className="mb-ifood__lista" aria-label="Retiradas do iFood de hoje">
          {lista.map((x) => (
            <li key={x.id} className="mb-ifood__item" data-testid={`ifood-${x.id}`}>
              <span>
                <strong>{x.codigo}</strong>, {x.entregador}, às {hora(x.em)} <span className="lp-suave">(por {x.por})</span>
                {x.anulada && <span className="lp-suave">. Anulado: {x.anulada.motivo}</span>}
              </span>
              {x.anulada ? (
                <SeloDeSituacao situacao="inativo">Anulado</SeloDeSituacao>
              ) : anulando === x.id ? (
                <span className="mb-confirma">
                  <Campo rotulo="Motivo" explicacao="Por que o registro está errado." exemplo="Registrei o código errado" value={motivo} onChange={(ev) => setMotivo(ev.target.value)} maxLength={200} />
                  <Botao variante="secundario" disabled={ocupado || motivo.trim().length < 3} onClick={() => void anular(x.id)}>
                    Confirmar
                  </Botao>
                  <Botao variante="secundario" onClick={() => setAnulando(null)}>
                    Não
                  </Botao>
                </span>
              ) : (
                <Botao variante="secundario" onClick={() => (setAnulando(x.id), setMotivo(""))} aria-label={`Anular a retirada ${x.codigo}`}>
                  Anular
                </Botao>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
