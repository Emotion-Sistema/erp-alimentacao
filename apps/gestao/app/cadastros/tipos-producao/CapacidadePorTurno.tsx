"use client";

/**
 * Capacidade por turno (E16, decisão 0037 item 3): cada tipo faz N itens ao mesmo tempo; em cada turno
 * da loja pode valer outro número (ex.: Hambúrgueres 2 no Turno 2). Vazio: vale a do tipo. Quem gerencia os
 * cadastros muda; o servidor confere e registra.
 * Decisão 0065 (resposta do responsável em 15/12/2026): a previsão usa quantas pessoas entraram nos tablets de cada tipo
 * (no mínimo 1). Estes números ficam como reserva, para quando ninguém entrou nos tablets da área. A linha "Agora" e a
 * coluna "Agora" mostram o que vale neste momento e de onde vem.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao, Celula, Tabela } from "@erp/interface";
import type { CapacidadesPorTurno } from "@erp/dominio/estimativa";
import { NOME_DA_AREA_DE_PRODUCAO } from "@erp/dominio/tipos-producao";
import { chamar } from "../../chamar";
import { BotaoExemplos, Campo } from "../../Campo";
import { JanelaModal } from "../../pecas/JanelaModal";

type Tipo = CapacidadesPorTurno["tipos"][number];

export const EXPLICACAO_DA_CAPACIDADE =
  "A previsão de tempo conta quantas pessoas entraram nos tablets de cada tipo (no mínimo 1). Os números de cada turno são a reserva: valem quando ninguém entrou nos tablets da cozinha ou da cafeteria. Em branco vale a capacidade do tipo.";

const NOME_DA_AREA_AGORA = { cozinha: "na cozinha", cafeteria: "na cafeteria" } as const;

/** "Agora: 2 na cozinha (calculado por quem entrou)" ou, sem ninguém nos tablets, a reserva. */
export function textoDoAgora(a: CapacidadesPorTurno["agora"][number]): string {
  if (a.fonte === "quem_entrou") return `Agora: ${a.pessoas} ${NOME_DA_AREA_AGORA[a.area]} (calculado por quem entrou)`;
  return `Agora: ninguém entrou nos tablets ${a.area === "cozinha" ? "da cozinha" : "da cafeteria"} (vale a capacidade do turno, a reserva)`;
}

export function CapacidadePorTurno({ podeGerenciar, versao, aoSalvo, noBloco }: { podeGerenciar: boolean; versao: number; aoSalvo: (texto: string) => void; noBloco?: boolean }) {
  const [dados, setDados] = useState<CapacidadesPorTurno | null>(null);
  const [erro, setErro] = useState("");
  const [editando, setEditando] = useState<Tipo | null>(null);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<CapacidadesPorTurno>("/api/cadastros/tipos-producao/capacidade");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar, versao]);

  const ativos = dados?.tipos.filter((t) => t.ativo) ?? [];
  return (
    <section className={noBloco ? "hor-no-bloco" : "hor-secao"} aria-labelledby={noBloco ? undefined : "tp-turnos"} aria-label={noBloco ? "Capacidade em cada turno" : undefined} data-testid="capacidade-por-turno">
      {!noBloco && (
        <>
          <h2 id="tp-turnos">Capacidade em cada turno</h2>
          <p className="hor-secao__intro">{EXPLICACAO_DA_CAPACIDADE}</p>
        </>
      )}
      {erro && (
        <div className="cfg-erro-leitura" data-testid="erro-da-capacidade">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void recarregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {!dados && !erro && <p className="cfg-carregando">Carregando...</p>}
      {dados && dados.agora.length > 0 && (
        <ul className="tp-agora lista-simples" aria-label="Capacidade de agora" data-testid="capacidade-agora">
          {dados.agora.map((a) => (
            <li key={a.area} data-testid={`agora-${a.area}`}>
              {textoDoAgora(a)}
            </li>
          ))}
        </ul>
      )}
      {dados && dados.turnos.length === 0 && <p className="hor-vazio">Nenhum turno cadastrado nesta unidade. Cadastre os turnos para ajustar a capacidade de cada um.</p>}
      {dados && dados.turnos.length > 0 && ativos.length === 0 && <p className="hor-vazio">Nenhum tipo ativo.</p>}
      {dados && dados.turnos.length > 0 && ativos.length > 0 && (
        <Tabela>
          <thead>
            <tr>
              <th scope="col">Tipo</th>
              <th scope="col">Sempre</th>
              {dados.turnos.map((t) => (
                <th key={t.id} scope="col">
                  {t.nome}
                  {dados.turnoAgora === t.id ? " (agora)" : ""}
                  <br />
                  <small>
                    {t.inicio} às {t.fim}
                  </small>
                </th>
              ))}
              <th scope="col">Agora</th>
              {podeGerenciar && <th scope="col">Ações</th>}
            </tr>
          </thead>
          <tbody>
            {ativos.map((tipo) => (
              <tr key={tipo.id} data-testid={`capacidade-${tipo.id}`}>
                <Celula rotulo="Tipo">
                  {tipo.nome}
                  <br />
                  <small>{NOME_DA_AREA_DE_PRODUCAO[tipo.area]}</small>
                </Celula>
                <Celula rotulo="Sempre">{tipo.capacidade}</Celula>
                {dados.turnos.map((t) => (
                  <Celula key={t.id} rotulo={t.nome}>
                    {tipo.porTurno[t.id] ?? <span className="tp-turno__vazio">igual</span>}
                  </Celula>
                ))}
                <Celula rotulo="Agora">
                  <span data-testid={`agora-tipo-${tipo.id}`}>{tipo.agora.capacidade}</span>
                  <br />
                  <small>{tipo.agora.fonte === "quem_entrou" ? `${tipo.agora.pessoas} no tablet` : "reserva"}</small>
                </Celula>
                {podeGerenciar && (
                  <Celula rotulo="Ações">
                    <Botao variante="secundario" onClick={() => setEditando(tipo)}>
                      Ajustar
                    </Botao>
                  </Celula>
                )}
              </tr>
            ))}
          </tbody>
        </Tabela>
      )}
      {editando && dados && (
        <JanelaDosTurnos
          tipo={editando}
          turnos={dados.turnos}
          aoFechar={() => setEditando(null)}
          aoSalvo={() => {
            setEditando(null);
            void recarregar();
            aoSalvo(`Capacidade de ${editando.nome} em cada turno salva.`);
          }}
        />
      )}
    </section>
  );
}

function JanelaDosTurnos({ tipo, turnos, aoFechar, aoSalvo }: { tipo: Tipo; turnos: CapacidadesPorTurno["turnos"]; aoFechar: () => void; aoSalvo: () => void }) {
  const [sujo, setSujo] = useState(false);
  const [valores, setValores] = useState<Record<number, string>>(() => Object.fromEntries(turnos.map((t) => [t.id, tipo.porTurno[t.id] ? String(tipo.porTurno[t.id]) : ""])));
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const pedidos: { turnoId: number; capacidade: number | null }[] = [];
    for (const t of turnos) {
      const v = (valores[t.id] ?? "").trim();
      if (v !== "" && (!/^\d{1,2}$/.test(v) || Number(v) < 1 || Number(v) > 50)) return setErro(`${t.nome}: de 1 a 50 itens ao mesmo tempo, ou em branco.`);
      const novo = v === "" ? null : Number(v);
      if ((tipo.porTurno[t.id] ?? null) !== novo) pedidos.push({ turnoId: t.id, capacidade: novo });
    }
    setGravando(true);
    for (const p of pedidos) {
      const r = await chamar("/api/cadastros/tipos-producao/capacidade", "POST", { tipoId: tipo.id, ...p });
      if (!r.ok) {
        setGravando(false);
        return setErro(r.mensagem);
      }
    }
    setGravando(false);
    aoSalvo();
  }

  return (
    <JanelaModal titulo={`Capacidade de ${tipo.nome} por turno`} sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-capacidade">
      <BotaoExemplos />
      <form className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
        {turnos.map((t) => (
          <Campo
            key={t.id}
            rotulo={`${t.nome} (${t.inicio} às ${t.fim})`}
            explicacao={`Quantos itens de ${tipo.nome} ao mesmo tempo neste turno. Em branco vale ${tipo.capacidade}, a de sempre.`}
            exemplo="2, quando só uma pessoa fica na chapa à noite."
            value={valores[t.id] ?? ""}
            inputMode="numeric"
            maxLength={2}
            onChange={(e) => setValores((v) => ({ ...v, [t.id]: e.target.value }))}
          />
        ))}
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
        <div className="cadastros__botoes">
          <Botao type="submit" disabled={gravando}>
            Salvar
          </Botao>
          <Botao variante="secundario" onClick={aoFechar}>
            Cancelar
          </Botao>
        </div>
      </form>
    </JanelaModal>
  );
}
