"use client";

/**
 * Prestação de contas do motoboy (E29 parte 3, decisão 0073; RC-14), na tela Motoboys do caixa.
 *
 * - Quem voltou com entregas terminadas aparece aqui: por saída (a saída inteira terminou) ou no fim do turno (tudo o que ele
 *   terminou e ainda não prestou, de qualquer data; as de mais de 30 dias aparecem em destaque).
 * - O caixa confere e fecha as ENTREGAS (quantas, quais, entregues e não entregues), SEM valores (RC-12: o caixa não vê nem
 *   lança dinheiro; revisão do PR 409, M1). O valor de cada entrega é gravado pelo sistema, pela regra dos sócios, e fica com
 *   quem cuida do financeiro ("A pagar aos motoboys"), que também registra qualquer diferença em dinheiro.
 * - Bairro sem valor na regra por bairro: a prestação não fecha ("peça a um sócio"); os sócios são avisados.
 * - O toque repetido (a mesma chave enquanto a gaveta está aberta) devolve a mesma prestação. Fechar não marca Pago.
 * - Pagar na entrega (parte 5): o dinheiro dos clientes que o motoboy trouxe (DinheiroDosClientes.tsx): o caixa recebe e
 *   marca Pago cada pedido (ou registra a falta) antes de fechar a prestação. Separado do que a casa deve ao motoboy.
 * - Quem decide tudo é o servidor (permissão, entregas, a própria prestação, dois caixas ao mesmo tempo).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { NOME_DO_RESULTADO, type ModoDaPrestacao, type MotoboyParaPrestar, type PreviaDaPrestacao, type ResultadoDoFechamento, type TelaDaPrestacao } from "@erp/dominio/entregas-prestacao";
import { chamar } from "../../chamar";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { DinheiroDosClientes, LinhaDoRecebimento } from "./DinheiroDosClientes";

const A_CADA_MS = 10_000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const diaEHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function PrestacaoDeContas() {
  const [dados, setDados] = useState<TelaDaPrestacao | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [aberta, setAberta] = useState<{ motoboy: MotoboyParaPrestar; modo: ModoDaPrestacao; saidaId: number | null } | null>(null);

  const recarregar = useCallback(async () => {
    const r = await chamar<TelaDaPrestacao>("/api/caixa/prestacao");
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void recarregar();
    const t = setInterval(() => void recarregar(), A_CADA_MS);
    return () => clearInterval(t);
  }, [recarregar]);

  const antigas = dados?.motoboys.reduce((s, m) => s + m.antigas, 0) ?? 0;
  return (
    <section className="mb-prestacao" aria-label="Prestação de contas" data-testid="prestacao-de-contas">
      <h2 className="mb-titulo">Prestação de contas</h2>
      <p className="lp-suave mb-prestacao__regra">Confira as entregas com o motoboy e feche. O valor de cada entrega vai sozinho, pela regra dos sócios, para quem cuida do financeiro.</p>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {antigas > 0 && (
        <Aviso tipo="atencao">
          <span data-testid="prestacao-antigas">{`${plural(antigas, "entrega de mais de 30 dias está", "entregas de mais de 30 dias estão")} sem prestação: use Fim do turno do motoboy marcado.`}</span>
        </Aviso>
      )}
      <DinheiroDosClientes aoMudar={() => void recarregar()} />
      {!dados && !erro && <p className="lp-suave">Carregando a prestação de contas...</p>}
      {dados && dados.motoboys.length === 0 && <p className="lp-suave">Nenhum motoboy com entrega para prestar. Quando ele voltar, as entregas terminadas aparecem aqui.</p>}
      <ul className="mb-prestacao__lista">
        {dados?.motoboys.map((m) => (
          <li key={m.motoboyId} className="mb-prestacao__motoboy" data-testid={`prestar-${m.motoboyId}`}>
            <span className="mb-prestacao__nome">
              <strong>{m.nome}</strong>
              <span className="lp-suave">
                {` ${plural(m.paraPrestar, "entrega para prestar", "entregas para prestar")}`}
                {m.naRua ? `, ${m.naRua} na rua` : ""}
              </span>
              {m.antigas > 0 && <SeloDeSituacao situacao="atencao">{plural(m.antigas, "antiga", "antigas")}</SeloDeSituacao>}
            </span>
            <span className="mb-prestacao__botoes">
              {m.saidas.map((s) => (
                <Botao key={s.saidaId} variante="secundario" onClick={() => setAberta({ motoboy: m, modo: "saida", saidaId: s.saidaId })} aria-label={`Prestar a saída de ${diaEHora(s.criadaEm)} de ${m.nome}`}>
                  {`Saída de ${diaEHora(s.criadaEm)}`}
                </Botao>
              ))}
              <Botao variante="secundario" onClick={() => setAberta({ motoboy: m, modo: "turno", saidaId: null })} aria-label={`Prestar o fim do turno de ${m.nome}`}>
                Fim do turno
              </Botao>
            </span>
          </li>
        ))}
      </ul>
      {dados && dados.fechadas.length > 0 && (
        <>
          <h3 className="mb-subtitulo">Fechadas nas últimas 24 horas</h3>
          <ul className="mb-prestacao__fechadas" data-testid="prestacoes-fechadas">
            {dados.fechadas.map((f) => (
              <li key={f.prestacaoId}>
                <strong>{f.motoboy}</strong>
                {`: ${f.modo === "saida" ? "saída" : "fim do turno"}, ${plural(f.entregas, "entrega", "entregas")} (${plural(f.entregues, "entregue", "entregues")})`}
                <span className="lp-suave">{` (fechada por ${f.fechadaPor} às ${hora(f.fechadaEm)})`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {aberta && (
        <GavetaDaPrestacao
          {...aberta}
          aoFechar={() => setAberta(null)}
          aoFechada={(nome, n) => {
            setAberta(null);
            setOk(`Prestação de ${nome} fechada: ${plural(n, "entrega conferida", "entregas conferidas")}. O valor vai para o financeiro.`);
            void recarregar();
          }}
        />
      )}
    </section>
  );
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** A gaveta da prestação: as entregas da prévia (sem valores) e o fechamento. */
function GavetaDaPrestacao({
  motoboy,
  modo,
  saidaId,
  aoFechar,
  aoFechada,
}: {
  motoboy: MotoboyParaPrestar;
  modo: ModoDaPrestacao;
  saidaId: number | null;
  aoFechar: () => void;
  aoFechada: (nome: string, entregas: number) => void;
}) {
  const [previa, setPrevia] = useState<PreviaDaPrestacao | null>(null);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  // A mesma chave enquanto a gaveta está aberta: o toque repetido (ou reenviado) devolve a mesma prestação.
  const [chave] = useState(() => crypto.randomUUID());
  const idDoForm = useId();

  const carregar = useCallback(async () => {
    setErro("");
    const r = await chamar<PreviaDaPrestacao>("/api/caixa/prestacao/previa", "POST", { motoboyId: motoboy.motoboyId, modo, saidaId });
    if (r.ok && r.dados) setPrevia(r.dados);
    else setErro(r.mensagem);
  }, [motoboy.motoboyId, modo, saidaId]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function fechar(e: FormEvent) {
    e.preventDefault();
    if (!previa) return;
    setErro("");
    setGravando(true);
    const r = await chamar<ResultadoDoFechamento>("/api/caixa/prestacao/fechar", "POST", {
      chave,
      motoboyId: previa.motoboyId,
      modo: previa.modo,
      saidaId: previa.saidaId,
      entregaIds: previa.entregas.map((x) => x.entregaId),
    });
    setGravando(false);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      // A prestação mudou (outra entrega terminou, outro caixa fechou): a prévia de novo.
      if (r.status === 409) void carregar();
      return;
    }
    aoFechada(previa.motoboy, previa.entregas.length);
  }

  return (
    <JanelaModal
      titulo={`Prestação de ${motoboy.nome}: ${modo === "saida" ? "por saída" : "fim do turno"}`}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-prestacao"
      rodape={
        <>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando || !previa || !!previa.impedimento}>
            Fechar a prestação
          </Botao>
        </>
      }
    >
      <form id={idDoForm} className="hor-form" onSubmit={(e) => void fechar(e)} noValidate>
        {!previa && !erro && <p className="lp-suave">Carregando as entregas...</p>}
        {previa && (
          <>
            <p className="mb-prestacao__total" data-testid="prestacao-resumo">
              {`${plural(previa.entregas.length, "entrega", "entregas")}: ${plural(previa.entregues, "entregue", "entregues")}, ${plural(previa.naoEntregues, "não entregue", "não entregues")}`}
              {previa.canceladas ? `, ${plural(previa.canceladas, "cancelada na rua", "canceladas na rua")}` : ""}
            </p>
            <ul className="mb-prestacao__entregas" data-testid="prestacao-entregas">
              {previa.entregas.map((x) => (
                <li key={x.entregaId}>
                  <span>
                    <strong>{x.rotulo}</strong>
                    <span className="lp-suave">{` ${x.bairro}, ${diaEHora(x.saiuEm)}`}</span>
                  </span>
                  <span>{`${NOME_DO_RESULTADO[x.resultado]}${x.motivo ? ` (${x.motivo})` : ""}`}</span>
                </li>
              ))}
            </ul>
            {previa.naRua > 0 && (
              <Aviso tipo="info">{`${plural(previa.naRua, "entrega ainda está", "entregas ainda estão")} na rua: ${modo === "saida" ? "esta saída fecha quando ele voltar" : "ficam para a próxima prestação"}.`}</Aviso>
            )}
            {previa.impedimento && (
              <Aviso tipo="perigo">
                <span data-testid="prestacao-impedimento">{previa.impedimento}</span>
              </Aviso>
            )}
            {previa.dinheiro.recebimentos.length > 0 ? (
              <div className="mb-dinheiro" data-testid="prestacao-dinheiro">
                <h3 className="mb-subtitulo">Dinheiro dos clientes (pagar na entrega)</h3>
                <p className="lp-suave">{`Falta receber: ${reais(previa.dinheiro.aReceberCentavos)}. O que a casa deve ao motoboy fica com o financeiro.`}</p>
                <ul className="mb-dinheiro__lista">
                  {previa.dinheiro.recebimentos.map((r) => (
                    <LinhaDoRecebimento key={r.entregaId} r={r} aoMudar={() => void carregar()} />
                  ))}
                </ul>
              </div>
            ) : (
              <p className="lp-suave" data-testid="prestacao-dinheiro">
                Nenhum dinheiro de cliente com o motoboy nestas entregas (todas vieram pagas online ou na fatura).
              </p>
            )}
          </>
        )}
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      </form>
    </JanelaModal>
  );
}
