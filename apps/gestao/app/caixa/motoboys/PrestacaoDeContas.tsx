"use client";

/**
 * Prestação de contas do motoboy (E29 parte 3, decisão 0073; RC-14), na tela Motoboys do caixa.
 *
 * - Quem voltou com entregas terminadas aparece aqui: por saída (a saída inteira terminou) ou no fim do turno (tudo o que
 *   ele terminou e ainda não prestou). A prévia mostra cada entrega (entregue, não entregue, cancelada com ele na rua), o
 *   valor dela pela regra dos sócios e o total; a regra "a definir" mostra as entregas e o valor "a definir".
 * - A conferência pode registrar uma diferença (a mais ou a menos), só com justificativa. "Fechar a prestação" grava tudo
 *   com quem e quando; o toque repetido (a mesma chave) devolve a mesma prestação.
 * - O caixa não paga da gaveta nem vê o financeiro: o devido vai para "A pagar aos motoboys", de quem tem o financeiro.
 *   Nada aqui marca Pago (pagar na entrega está desligado).
 * - Quem decide tudo é o servidor (permissão, entregas, regra, soma, dois caixas ao mesmo tempo).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  JUSTIFICATIVA_MINIMA,
  NOME_DO_RESULTADO,
  type ModoDaPrestacao,
  type MotoboyParaPrestar,
  type PreviaDaPrestacao,
  type ResultadoDoFechamento,
  type TelaDaPrestacao,
} from "@erp/dominio/entregas-prestacao";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { Campo, Marcador, Selecao } from "../../Campo";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";

const A_CADA_MS = 10_000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const valorOuADefinir = (c: number | null) => (c === null ? "A definir" : reais(c));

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

  return (
    <section className="mb-prestacao" aria-label="Prestação de contas" data-testid="prestacao-de-contas">
      <h2 className="mb-titulo">Prestação de contas</h2>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {dados && (
        <p className="mb-prestacao__regra" data-testid="prestacao-regra">
          <SeloDeSituacao situacao={dados.regra.formato === "a_definir" ? "atencao" : "info"}>{dados.regra.formato === "a_definir" ? "A definir" : "Regra"}</SeloDeSituacao>{" "}
          {dados.regra.formato === "a_definir" ? "Quanto o motoboy recebe ainda não foi definido pelos sócios: a prestação confere as entregas e o valor fica a definir." : dados.regra.descricao}
        </p>
      )}
      {!dados && !erro && <p className="lp-suave">Carregando a prestação de contas...</p>}
      {dados && dados.motoboys.length === 0 && <p className="lp-suave">Nenhum motoboy com entrega para prestar. Quando ele voltar, as entregas terminadas aparecem aqui.</p>}
      <ul className="mb-prestacao__lista">
        {dados?.motoboys.map((m) => (
          <li key={m.motoboyId} className="mb-prestacao__motoboy" data-testid={`prestar-${m.motoboyId}`}>
            <span className="mb-prestacao__nome">
              <strong>{m.nome}</strong>
              <span className="lp-suave">
                {` ${m.paraPrestar} ${m.paraPrestar === 1 ? "entrega para prestar" : "entregas para prestar"}`}
                {m.naRua ? `, ${m.naRua} na rua` : ""}
              </span>
            </span>
            <span className="mb-prestacao__botoes">
              {m.saidas.map((s) => (
                <Botao key={s.saidaId} variante="secundario" onClick={() => setAberta({ motoboy: m, modo: "saida", saidaId: s.saidaId })} aria-label={`Prestar a saída das ${hora(s.criadaEm)} de ${m.nome}`}>
                  {`Saída das ${hora(s.criadaEm)}`}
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
                {`: ${f.modo === "saida" ? "saída" : "fim do turno"}, ${f.entregas} ${f.entregas === 1 ? "entrega" : "entregas"} (${f.entregues} ${f.entregues === 1 ? "entregue" : "entregues"}), devido ${valorOuADefinir(f.devidoCentavos)}`}
                <span className="lp-suave">{` (fechada por ${f.fechadaPor} às ${hora(f.fechadaEm)})`}</span>
                {f.diferencaCentavos !== 0 && <span className="lp-suave">{` Diferença de ${reais(f.diferencaCentavos)}: ${f.justificativa}`}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {aberta && (
        <GavetaDaPrestacao
          {...aberta}
          aoFechar={() => setAberta(null)}
          aoFechada={(r, nome) => {
            setAberta(null);
            setOk(
              r.devidoCentavos === null
                ? `Prestação de ${nome} fechada. O valor fica a definir (a regra ainda não foi definida pelos sócios).`
                : `Prestação de ${nome} fechada: ${reais(r.devidoCentavos)} devidos a ele (vai para o financeiro; não sai da gaveta).`,
            );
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

/** A gaveta da prestação: a prévia do servidor, a conferência (diferença só com justificativa) e o fechamento. */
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
  aoFechada: (r: ResultadoDoFechamento, nome: string) => void;
}) {
  const [previa, setPrevia] = useState<PreviaDaPrestacao | null>(null);
  const [erro, setErro] = useState("");
  const [sujo, setSujo] = useState(false);
  const [comDiferenca, setComDiferenca] = useState(false);
  const [sinal, setSinal] = useState<"mais" | "menos">("mais");
  const [diferenca, setDiferenca] = useState("");
  const [justificativa, setJustificativa] = useState("");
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

  const diferencaCentavos = (() => {
    if (!comDiferenca) return 0;
    const c = centavosDoTexto(diferenca.trim());
    return c === null ? null : sinal === "menos" ? -c : c;
  })();
  const devido = previa?.pelaRegraCentavos == null || diferencaCentavos === null ? null : previa.pelaRegraCentavos + diferencaCentavos;

  async function fechar(e: FormEvent) {
    e.preventDefault();
    if (!previa) return;
    setErro("");
    if (comDiferenca && (diferencaCentavos === null || diferencaCentavos === 0)) return setErro("Digite a diferença em reais, como 5,00.");
    if (comDiferenca && justificativa.trim().length < JUSTIFICATIVA_MINIMA) return setErro(`A diferença precisa de justificativa (ao menos ${JUSTIFICATIVA_MINIMA} letras).`);
    setGravando(true);
    const r = await chamar<ResultadoDoFechamento>("/api/caixa/prestacao/fechar", "POST", {
      chave,
      motoboyId: previa.motoboyId,
      modo: previa.modo,
      saidaId: previa.saidaId,
      entregaIds: previa.entregas.map((x) => x.entregaId),
      regraVersaoId: previa.regra.versaoId,
      pelaRegraVistaCentavos: previa.pelaRegraCentavos,
      diferencaCentavos: diferencaCentavos ?? 0,
      ...(justificativa.trim() ? { justificativa: justificativa.trim() } : {}),
    });
    setGravando(false);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      // A prestação mudou (outra entrega terminou, a regra mudou, outro caixa fechou): a prévia de novo.
      if (r.status === 409) void carregar();
      return;
    }
    aoFechada(r.dados, previa.motoboy);
  }

  const titulo = `Prestação de ${motoboy.nome}: ${modo === "saida" ? "por saída" : "fim do turno"}`;
  return (
    <JanelaModal
      titulo={titulo}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-prestacao"
      rodape={
        <>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando || !previa}>
            Fechar a prestação
          </Botao>
        </>
      }
    >
      <form id={idDoForm} className="hor-form" onSubmit={(e) => void fechar(e)} noValidate>
        {!previa && !erro && <p className="lp-suave">Carregando as entregas...</p>}
        {previa && (
          <>
            <p className="lp-suave" data-testid="prestacao-regra-da-previa">
              Regra: {previa.regra.descricao}.
            </p>
            <ul className="mb-prestacao__entregas" data-testid="prestacao-entregas">
              {previa.entregas.map((x) => (
                <li key={x.entregaId}>
                  <span>
                    <strong>{x.rotulo}</strong>
                    <span className="lp-suave">{` ${x.bairro}, ${NOME_DO_RESULTADO[x.resultado]}${x.motivo ? ` (${x.motivo})` : ""}`}</span>
                  </span>
                  <span className="lp-numero">{valorOuADefinir(x.valorCentavos)}</span>
                </li>
              ))}
              {previa.diarias.map((x) => (
                <li key={x.dia}>
                  <span>
                    <strong>Diária</strong>
                    <span className="lp-suave">{` ${x.dia.split("-").reverse().join("/")}`}</span>
                  </span>
                  <span className="lp-numero">{reais(x.valorCentavos)}</span>
                </li>
              ))}
            </ul>
            {previa.naRua > 0 && (
              <Aviso tipo="info">{`${previa.naRua} ${previa.naRua === 1 ? "entrega ainda está" : "entregas ainda estão"} na rua: ${modo === "saida" ? "esta saída fecha quando ele voltar" : "ficam para a próxima prestação"}.`}</Aviso>
            )}
            <p className="mb-prestacao__total" data-testid="prestacao-pela-regra">
              Pela regra: <strong>{valorOuADefinir(previa.pelaRegraCentavos)}</strong>
            </p>
            {previa.motivoADefinir && <Aviso tipo="info">{previa.motivoADefinir} Nada vai para o financeiro.</Aviso>}
            <p className="lp-suave" data-testid="prestacao-dinheiro">
              Dinheiro com o motoboy: {reais(previa.dinheiro.aReceberCentavos)} (pagar na entrega está desligado; os pedidos já vieram pagos).
            </p>
            {previa.pelaRegraCentavos !== null && (
              <>
                <Marcador
                  rotulo="O valor não bate: registrar uma diferença"
                  explicacao="Só se foi combinado algo diferente da regra. Fica registrada com a justificativa, com o seu nome e a hora."
                  exemplo="Uma entrega a mais combinada com o gerente."
                  checked={comDiferenca}
                  onChange={(e) => setComDiferenca(e.target.checked)}
                  data-testid="prestacao-com-diferenca"
                />
                {comDiferenca && (
                  <div className="cfg-fiscal__par">
                    <Selecao
                      rotulo="A diferença é"
                      explicacao="A mais: a casa deve mais que a regra. A menos: deve menos."
                      exemplo="A mais"
                      opcoes={[
                        { valor: "mais", texto: "A mais" },
                        { valor: "menos", texto: "A menos" },
                      ]}
                      value={sinal}
                      onChange={(e) => setSinal(e.target.value as "mais" | "menos")}
                      data-testid="prestacao-sinal"
                    />
                    <Campo
                      rotulo="Diferença (R$)"
                      explicacao="Quanto a mais ou a menos que a regra."
                      exemplo="5,00"
                      inputMode="decimal"
                      prefixo="R$"
                      value={diferenca}
                      onChange={(e) => setDiferenca(e.target.value)}
                      data-testid="prestacao-diferenca"
                    />
                    <Campo
                      rotulo="Justificativa"
                      explicacao={`Por que o valor é diferente (ao menos ${JUSTIFICATIVA_MINIMA} letras).`}
                      exemplo="Chuva forte: combinado com o gerente"
                      maxLength={300}
                      value={justificativa}
                      onChange={(e) => setJustificativa(e.target.value)}
                      data-testid="prestacao-justificativa"
                    />
                  </div>
                )}
                <p className="mb-prestacao__total" data-testid="prestacao-devido">
                  Devido ao motoboy: <strong>{devido === null ? "confira a diferença" : reais(devido)}</strong>
                </p>
              </>
            )}
          </>
        )}
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      </form>
    </JanelaModal>
  );
}
