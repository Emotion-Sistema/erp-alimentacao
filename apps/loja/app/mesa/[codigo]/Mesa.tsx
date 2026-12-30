"use client";

/**
 * Comanda pela mesa (E13 parte 3; RC-20; decisão 0034), no celular do cliente, sem instalar nada.
 * Mesa sem comanda: o cardápio para ver e "Chamar o atendente". Com comanda: entra (nome opcional),
 * marca itens, muda e tira os seus, toca "Confirmar com o atendente" (antes "Encerrei"; responsável, 25/12/2026); o
 * atendente confere em voz alta e envia. Depois de enviado, só chamando o atendente. Atualiza a cada 2 s (o que o atendente
 * lança aparece aqui); o cardápio, a cada 30 s.
 *
 * Clube E-MOTION (decisão 0072, parte 5e): com a conta da loja logada neste celular, o pedido pela mesa é pedido pelo app: o
 * desconto do Clube nos itens que a pessoa marca (o que vale é o do envio para a cozinha), os pontos quando o caixa marca a
 * conta paga, a troca de pontos por prêmio e "É para outra pessoa" nos itens (alergias). Sem conta, pede como sempre.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { EstadoDaMesa, MesaPublica } from "@erp/dominio";
import { precoDoCartao, vendavel, type EscolhaNaTela, type ItemDoCardapioNaMesa } from "@erp/dominio/cardapio";
import { NOME_DO_CHAMADO, type MotivoDoChamado } from "@erp/dominio/pedidos";
import { textoDosPontos } from "@erp/dominio/clube-pontos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { PRESENTE_NA_MESA_COMO, PRESENTE_NA_MESA_SEM_VALER } from "@erp/dominio/clube-presentes";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";
import { usarEscolhaDoItem } from "../../usar-escolha-do-item";

const ATUALIZAR_MS = 2_000;
/**
 * O cardápio inteiro só ao abrir e a cada 30 s, como a tela do atendente (Portão 3, G2 no 5x); nas outras leituras de 2 s,
 * só o estado da mesa (`?cardapio=0`). Marcar confere no servidor o que impede a venda (item que acabou, pausa, fora do
 * horário) e recusa com a frase; o saldo do estoque não: quem decide é o envio do atendente, na transação (RC-01). Depois
 * de um toque recusado a página pede o cardápio de novo, que vem da memória do servidor (até LOJA_CACHE_SEGUNDOS, 5 s):
 * por esse tempo o item recusado ainda pode aparecer como disponível.
 */
const ATUALIZAR_CARDAPIO_MS = 30_000;
type Resposta<T> = { ok: boolean; status: number; dados?: T; mensagem: string };

async function chamar<T>(url: string, corpo?: unknown): Promise<Resposta<T>> {
  // Sem resposta (internet caiu): repete a MESMA chamada; o servidor grava uma vez (chave).
  for (let tentativa = 0; tentativa < (corpo === undefined ? 1 : 3); tentativa++) {
    try {
      const r = await fetch(url, corpo === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
      const j = (await r.json().catch(() => ({}))) as { mensagem?: string };
      return { ok: r.ok, status: r.status, dados: r.ok ? (j as T) : undefined, mensagem: r.ok ? "" : (j.mensagem ?? "Algo deu errado. Tente de novo.") };
    } catch {
      /* tenta de novo */
    }
  }
  return { ok: false, status: 0, mensagem: "Sem conexão. Confira a internet e tente de novo." };
}

const novaChave = () => `m-${crypto.randomUUID()}`;

/**
 * O estado de verdade do chamado (regra 7 do responsável, 29/12/2026): o que aconteceu, sem prometer quando o atendente chega.
 * A situação, a hora e os motivos são sempre do mesmo chamado (revisão do PR 735, L1).
 */
function textoDoChamado(c: NonNullable<NonNullable<EstadoDaMesa["eu"]>["chamado"]>): string {
  const motivos = c.motivos.map((m) => NOME_DO_CHAMADO[m].toLocaleLowerCase("pt-BR")).join(" + ");
  if (c.situacao === "registrado") return `Chamado registrado às ${c.as} (${motivos}).`;
  if (c.situacao === "visto") return `A equipe viu seu chamado (${motivos}).`;
  if (c.situacao === "reforcado") return `A casa está cheia, reforçamos seu chamado (${motivos}).`;
  return `Chamado enviado às ${c.as} (${motivos}).`;
}
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function Mesa({ codigo }: { codigo: string }) {
  const base = `/api/mesa/${encodeURIComponent(codigo)}`;
  const [mesa, setMesa] = useState<EstadoDaMesa | null>(null);
  const [cardapio, setCardapio] = useState<MesaPublica["cardapio"] | null>(null);
  /** Quando o cardápio chegou (0: pedir o inteiro na próxima leitura). */
  const cardapioEm = useRef(0);
  const [erroGeral, setErroGeral] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [nome, setNome] = useState("");
  const [categoria, setCategoria] = useState<number | "todas">("todas");
  const [busca, setBusca] = useState("");
  const [escolhendo, setEscolhendo] = useState<ItemDoCardapioNaMesa | null>(null);
  const [chamando, setChamando] = useState(false);
  const vivo = useRef(true);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    const comCardapio = Date.now() - cardapioEm.current >= ATUALIZAR_CARDAPIO_MS;
    const r = await chamar<EstadoDaMesa & { cardapio?: MesaPublica["cardapio"] }>(comCardapio ? base : `${base}?cardapio=0`);
    // Sem conexão não é resposta: não muda a tela nem invalida uma leitura anterior que ainda chegue.
    if (!vivo.current || r.status === 0) return;
    // A leitura feita antes de um toque pode chegar depois dele: apagaria o que o cliente marcou, e ele marcaria de novo.
    if (!vale()) return;
    if (r.ok && r.dados) {
      const { cardapio: novo, ...estado } = r.dados;
      setMesa(estado);
      if (novo) {
        setCardapio(novo);
        cardapioEm.current = Date.now();
      }
      setErroGeral("");
    } else setErroGeral(r.mensagem);
  }, [base, novaLeitura]);

  useEffect(() => {
    vivo.current = true;
    void carregar();
    const relogio = setInterval(() => void carregar(), ATUALIZAR_MS);
    return () => {
      vivo.current = false;
      clearInterval(relogio);
    };
  }, [carregar]);

  async function fazer(caminho: string, corpo: unknown, sucesso = "", url?: string) {
    if (ocupado) return false;
    setOcupado(true);
    setErro("");
    setOk("");
    try {
      const r = await chamar(url ?? `${base}${caminho}`, corpo ?? {});
      // Toque recusado (por exemplo, o item acabou): a leitura logo depois pede o cardápio de novo (o do servidor, até 5 s).
      if (!r.ok) cardapioEm.current = 0;
      await carregar();
      if (!r.ok) setErro(r.mensagem);
      else if (sucesso) setOk(sucesso);
      return r.ok;
    } finally {
      setOcupado(false);
    }
  }

  if (!mesa || !cardapio)
    return (
      <main className="mq">
        {erroGeral ? (
          <section className="mq-cartao" role="alert">
            <h1>Mesa</h1>
            <p>{erroGeral}</p>
          </section>
        ) : (
          <p className="mq-suave">Carregando a mesa…</p>
        )}
      </main>
    );

  const eu = mesa.eu;
  const travado = !!eu?.encerrou;
  const meus = mesa.naComanda.filter((i) => i.meu);
  const categorias = cardapio.map((p) => p.categoria).filter((c, i, l) => l.findIndex((x) => x.id === c.id) === i);
  const termo = semAcento(busca.trim());
  const vistos = cardapio.filter((p) => (categoria === "todas" || p.categoria.id === categoria) && (!termo || semAcento(p.nome).includes(termo)));
  const podeMarcar = !!eu && !travado;
  const clube = mesa.clube;
  const membro = clube?.situacao === "ligado" ? clube : null;
  const volta = `/entrar?volta=${encodeURIComponent(`/mesa/${codigo}`)}`;

  return (
    <main className="mq">
      <header className="mq-topo">
        <div>
          <h1>{mesa.mesa}</h1>
          {eu && <p className="mq-suave">Você é {eu.rotulo}</p>}
        </div>
        <button type="button" className="mq-botao mq-botao--secundario" onClick={() => setChamando((c) => !c)} aria-expanded={chamando}>
          Chamar o atendente
        </button>
      </header>
      {chamando && (
        <section className="mq-cartao" aria-label="Chamar o atendente">
          <p>Por que você está chamando?</p>
          <div className="mq-acoes">
            {(Object.keys(NOME_DO_CHAMADO) as MotivoDoChamado[]).map((m) => (
              <button
                key={m}
                type="button"
                className="mq-botao mq-botao--secundario"
                disabled={ocupado}
                onClick={() => void fazer("/chamar", { motivo: m }, "Chamado enviado.").then((x) => x && setChamando(false))}
              >
                {NOME_DO_CHAMADO[m]}
              </button>
            ))}
          </div>
        </section>
      )}
      {eu?.chamado && (
        <p className="mq-aviso" role="status">
          {textoDoChamado(eu.chamado)}
        </p>
      )}
      {erro && (
        <p className="mq-erro" role="alert">
          {erro}
        </p>
      )}
      {ok && (
        <p className="mq-ok" role="status">
          {ok}
        </p>
      )}

      {!mesa.aberta && mesa.contaPaga && (
        <section className="mq-cartao" data-testid="conta-paga">
          <h2>Conta paga. Obrigado pela visita!</h2>
          <p>Esta comanda foi fechada no caixa. Para um novo pedido, chame o atendente.</p>
        </section>
      )}
      {!mesa.aberta && !mesa.contaPaga && (
        <section className="mq-cartao">
          <h2>A mesa ainda não foi aberta</h2>
          <p>Veja o cardápio à vontade. Para pedir, chame o atendente para abrir a mesa.</p>
        </section>
      )}
      {mesa.aberta && !eu && (
        <form
          className="mq-cartao"
          onSubmit={(e) => {
            e.preventDefault();
            void fazer("/entrar", nome.trim() ? { nome: nome.trim() } : {});
          }}
        >
          <h2>Faça seu pedido pelo celular</h2>
          <p>Cada celular é uma pessoa da mesa. O atendente confere com você antes de ir para a cozinha.</p>
          <label className="mq-campo">
            Seu nome (opcional)
            <input value={nome} maxLength={30} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Ana" autoComplete="given-name" />
          </label>
          <button type="submit" className="mq-botao" disabled={ocupado}>
            Entrar na comanda
          </button>
        </form>
      )}

      {eu && clube && (
        <section className="mq-cartao mq-clube" aria-label="Clube E-MOTION" data-testid="mq-clube">
          {clube.situacao === "entrar_na_conta" && (
            <>
              <p>
                <b>É do Clube E-MOTION?</b> Entre na sua conta e o pedido feito por aqui ganha o desconto e os pontos do Clube.
              </p>
              <a className="mq-botao mq-botao--secundario mq-link" href={volta}>
                Entrar na minha conta
              </a>
            </>
          )}
          {clube.situacao === "entrar_no_clube" && (
            <>
              <p>Entre no Clube E-MOTION (em &quot;Sua conta&quot;) para ter desconto e pontos nos pedidos feitos pelo app, também aqui na mesa.</p>
              <a className="mq-botao mq-botao--secundario mq-link" href={volta}>
                Ver o Clube na minha conta
              </a>
            </>
          )}
          {clube.situacao === "pode_ligar" && (
            <>
              <p>Você está no Clube E-MOTION: use o seu Clube nesta mesa para ter o desconto e os pontos nos itens que você pedir por aqui.</p>
              <button type="button" className="mq-botao" disabled={ocupado} onClick={() => void fazer("/clube/ligar", {}, "Seu Clube E-MOTION está nesta mesa.")} data-testid="mq-usar-clube">
                Usar meu Clube nesta mesa
              </button>
            </>
          )}
          {clube.situacao === "desligado" && <p className="mq-suave">O Clube E-MOTION está pausado agora. Você pode pedir normalmente.</p>}
          {clube.situacao === "outra_conta" && (
            <p className="mq-suave">Este celular está com o Clube de outra conta nesta mesa: o desconto e os pontos continuam nela. Para ver os pontos, entre de novo nessa conta.</p>
          )}
          {membro && (
            <>
              <p data-testid="mq-clube-ligado">
                <b>Clube E-MOTION: olá, {membro.nome}!</b>{" "}
                {membro.percentual ? `${membro.percentual} de desconto nos itens do Clube que você pedir por aqui.` : "Os pontos continuam valendo."} Você tem{" "}
                <b data-testid="mq-clube-saldo">{textoDosPontos(membro.pontosParaTrocar)}</b>.
              </p>
              {membro.aviso && <p className="mq-suave">{membro.aviso}</p>}
              {membro.ganhaPontos === false && (
                <p className="mq-aviso" data-testid="mq-clube-sem-pontos">
                  Esta comanda não ganha pontos: sua conta já ganhou pontos em 2 comandas hoje (o limite do dia). O desconto, a troca de pontos e o aviso de alergia continuam valendo.
                </p>
              )}
              {membro.temAlergias && <p className="mq-suave">Seus itens vão com o aviso das suas alergias para a cozinha. Item para outra pessoa? Toque &quot;É para outra pessoa&quot; nele.</p>}
              {membro.cortesia && (
                <button
                  type="button"
                  className="mq-botao mq-botao--secundario"
                  disabled={ocupado}
                  onClick={() => void fazer("", null, "", `/api/loja/conta/clube-cortesia`)}
                  data-testid="mq-cortesia"
                >
                  Pedir minha cortesia de aniversário ({textoDosPontos(membro.cortesia.pontos)})
                </button>
              )}
              {membro.presente && (
                <div className="mq-presente" data-testid="mq-presente">
                  {membro.presente.situacao === "escolhido" ? (
                    <p>
                      <b>Presente do Clube escolhido:</b> {membro.presente.nome} ({membro.presente.texto}).{" "}
                      {membro.presente.centavos !== null ? `Previsto: ${textoDosCentavos(membro.presente.centavos)} de desconto.` : "Marque um item em que ele vale."}
                    </p>
                  ) : (
                    <p data-testid="mq-presente-usado">
                      <b>Presente do Clube usado nesta comanda:</b> {membro.presente.nome}
                      {membro.presente.centavos !== null ? ` (${textoDosCentavos(membro.presente.centavos)} de desconto)` : ""}.
                      {membro.presente.situacao === "usado_sem_valer" ? ` ${PRESENTE_NA_MESA_SEM_VALER}` : ""}
                    </p>
                  )}
                  {membro.presente.situacao === "escolhido" && (
                    <button type="button" className="mq-link-botao" disabled={ocupado} onClick={() => void fazer("/clube/presente", { presenteId: null }, "Presente tirado: fica guardado.")} data-testid="mq-presente-nao-usar">
                      Não usar o presente
                    </button>
                  )}
                </div>
              )}
              {membro.presentes.length > 0 && membro.presente?.situacao !== "usado" && membro.presente?.situacao !== "usado_sem_valer" && (
                <details className="mq-premios" data-testid="mq-presentes">
                  <summary>Usar um presente do Clube</summary>
                  <ul className="mq-lista">
                    {membro.presentes.map((p) => (
                      <li key={p.id} className="mq-produto" data-testid={`mq-presente-${p.id}`}>
                        <div>
                          <b>{p.nome}</b>
                          <small className="mq-suave">{p.texto}</small>
                        </div>
                        {membro.presente?.id === p.id ? (
                          <small className="mq-suave">Escolhido</small>
                        ) : (
                          <button type="button" className="mq-botao" disabled={ocupado} onClick={() => void fazer("/clube/presente", { presenteId: p.id }, `Presente escolhido: ${p.nome}.`)}>
                            Usar
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="mq-suave">{PRESENTE_NA_MESA_COMO}</p>
                </details>
              )}
              {membro.premios.length > 0 && (
                <details className="mq-premios">
                  <summary>Trocar pontos por prêmio</summary>
                  <ul className="mq-lista">
                    {membro.premios.map((p) => (
                      <li key={p.premioId} className="mq-produto" data-testid="mq-premio">
                        <div>
                          <b>{p.nome}</b>
                          <small className="mq-suave">{textoDosPontos(p.pontos)}</small>
                        </div>
                        {p.alcanca && podeMarcar ? (
                          <button
                            type="button"
                            className="mq-botao"
                            disabled={ocupado}
                            onClick={() => void fazer("/clube/trocar", { premioId: p.premioId, pontosVistos: p.pontos, chave: novaChave() }, `${p.nome} na comanda (troca de pontos).`)}
                          >
                            Trocar
                          </button>
                        ) : (
                          <small className="mq-suave">{p.alcanca ? "" : "Pontos não dão"}</small>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="mq-suave">O prêmio entra na sua comanda e os pontos saem na hora. Se você tirar o prêmio antes de ir para a cozinha, os pontos voltam.</p>
                </details>
              )}
            </>
          )}
        </section>
      )}

      {eu && (mesa.naComanda.length > 0 || mesa.naCozinha.length > 0) && (
        <section className="mq-cartao" id="comanda" aria-label="Comanda">
          {mesa.naComanda.length > 0 && (
            <>
              <h2>Na comanda</h2>
              <ul className="mq-lista">
                {mesa.naComanda.map((i, n) => (
                  <li key={i.id ?? `outro-${n}`} className="mq-item" data-testid="mq-na-comanda">
                    <div className="mq-item__linha">
                      <b>
                        {i.quantidade}x {i.nome}
                      </b>
                      <span>{i.premio ? "Prêmio (pontos)" : i.totalCentavos === null ? "" : textoDosCentavos(i.totalCentavos)}</span>
                    </div>
                    <small className="mq-suave">
                      {[i.de, ...i.detalhe, i.observacao ? `Obs.: ${i.observacao}` : null].filter(Boolean).join(" · ")}
                    </small>
                    {i.problema && <small className="mq-erro">{i.problema}</small>}
                    {i.paraOutra && <small className="mq-suave">Para outra pessoa: vai sem o aviso das suas alergias.</small>}
                    {i.meu && i.id !== null && podeMarcar && membro?.temAlergias && !i.paraOutra && (
                      <button type="button" className="mq-link-botao" disabled={ocupado} onClick={() => void fazer("/clube/para-outra", { itemId: i.id }, "Marcado: é para outra pessoa.")} data-testid="mq-para-outra">
                        É para outra pessoa
                      </button>
                    )}
                    {i.meu && i.id !== null && podeMarcar && (
                      <div className="mq-acoes">
                        <button type="button" className="mq-qtd" aria-label={`Tirar um ${i.nome}`} disabled={ocupado} onClick={() => void (i.quantidade > 1 ? fazer("/itens/mudar", { itemId: i.id, quantidade: i.quantidade - 1, de: i.quantidade }) : fazer("/itens/tirar", { itemId: i.id }))}>
                          −
                        </button>
                        <button type="button" className="mq-qtd" aria-label={`Mais um ${i.nome}`} disabled={ocupado || i.quantidade >= 99 || !!i.problema} onClick={() => void fazer("/itens/mudar", { itemId: i.id, quantidade: i.quantidade + 1, de: i.quantidade })}>
                          +
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {mesa.naCozinha.length > 0 && (
            <>
              <h2>Na cozinha</h2>
              {mesa.previsoes.map((pv) => {
                const faltam = Math.max(0, Math.ceil((Date.parse(pv.previstoPara) - Date.now()) / 60_000));
                return (
                  <p key={pv.rodadaId} className={`mq-previsao${pv.mudou ? " mq-previsao--mudou" : ""}`} data-testid="mq-previsao" role="status">
                    {pv.pronta ? (
                      <>Pedido das {hora(pv.desde)}: pronto, já vem para a mesa.</>
                    ) : (
                      <>
                        Pedido das {hora(pv.desde)}: <b>{pv.texto}</b>, previsto para {hora(pv.previstoPara)}
                        {faltam > 0 ? ` (faltam ${faltam} min)` : ""}.
                        {pv.pedidosAFrente > 0 ? ` ${pv.pedidosAFrente} ${pv.pedidosAFrente === 1 ? "pedido" : "pedidos"} na sua frente.` : ""}
                        {pv.mudou ? " A previsão mudou: a cozinha está mais cheia que o esperado." : ""}
                      </>
                    )}
                  </p>
                );
              })}
              <ul className="mq-lista">
                {mesa.naCozinha.map((i, n) => (
                  <li key={n} className="mq-item" data-testid="mq-na-cozinha">
                    <div className="mq-item__linha">
                      <b>
                        {i.quantidade}x {i.nome}
                      </b>
                      <span>{i.premio ? "Prêmio (pontos)" : textoDosCentavos(i.totalCentavos ?? 0)}</span>
                    </div>
                    <small className="mq-suave">
                      {i.de}, desde {hora(i.desde)}
                    </small>
                    {!!i.clubeCentavos && (
                      <small className="mq-ok" data-testid="mq-desconto-clube">
                        Clube E-MOTION: − {textoDosCentavos(i.clubeCentavos)}
                      </small>
                    )}
                    {i.etapa && (
                      <small className="mq-etapa" data-testid="mq-etapa">
                        {i.etapa}
                      </small>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mq-suave">Para mudar o que já está na cozinha, chame o atendente.</p>
            </>
          )}
          {membro && membro.previstoCentavos > 0 && (
            <p className="mq-suave" data-testid="mq-clube-previsto">
              Desconto do Clube previsto nos seus itens: − {textoDosCentavos(membro.previstoCentavos)} (vale o da hora em que o atendente envia para a cozinha).
            </p>
          )}
          <p className="mq-total">
            {/* A conta da mesa é a do caixa (o que já foi para a cozinha, com o Clube, os prêmios, o desconto e o serviço): o total
                visto é o cobrado. "Seu total" é a sua parte nela, com o serviço como o caixa, mais o que você marcou e ainda não foi. */}
            Seu total: <b data-testid="mq-meu-total">{textoDosCentavos(mesa.meuTotalCentavos)}</b>
            {" · "}Conta da mesa até agora:{" "}
            <span data-testid="mq-total-mesa">{textoDosCentavos(mesa.totalDaMesaCentavos)}</span>
            {mesa.servicoPorcento > 0 ? ` (com ${mesa.servicoPorcento}% de serviço)` : ""}
            {mesa.naComanda.length > 0 ? " · na conta só o que já foi para a cozinha" : ""}
          </p>
          {travado ? (
            <p className="mq-aviso" role="status">
              Você pediu para confirmar. O atendente já foi avisado: ele vem conferir o pedido com você e só ele manda para a cozinha.
            </p>
          ) : (
            meus.length > 0 && (
              <button type="button" className="mq-botao" disabled={ocupado} onClick={() => void fazer("/encerrei", {}, "Pronto! O atendente foi avisado e vem confirmar com você.")}>
                Confirmar com o atendente
              </button>
            )
          )}
        </section>
      )}

      <section aria-label="Cardápio">
        <h2>Cardápio</h2>
        <div className="mq-chips" role="group" aria-label="Categorias">
          <button type="button" className="mq-chip" aria-pressed={categoria === "todas"} onClick={() => setCategoria("todas")}>
            Todas
          </button>
          {categorias.map((c) => (
            <button key={c.id} type="button" className="mq-chip" aria-pressed={categoria === c.id} onClick={() => setCategoria(c.id)}>
              {c.nome}
            </button>
          ))}
        </div>
        <input className="mq-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar, ex.: café" aria-label="Buscar no cardápio" />
        <ul className="mq-lista">
          {vistos.map((p) => {
            const pode = vendavel(p.situacao);
            return (
              <li key={p.id} className="mq-produto">
                <div>
                  <b>{p.nome}</b>
                  <small className="mq-suave">
                    {/* O menor preço à venda agora (`precoDoCartao`, decisão 0080), como nos cartões da loja online e do totem. */}
                    {precoDoCartao(p).aPartirDe ? `a partir de ${textoDosCentavos(precoDoCartao(p).precoCentavos)}` : textoDosCentavos(precoDoCartao(p).precoCentavos)}
                    {!pode ? (p.situacao === "fora_do_horario" && p.voltaAs ? ` · volta às ${p.voltaAs}` : " · indisponível agora") : ""}
                  </small>
                </div>
                {podeMarcar && pode && (
                  <button
                    type="button"
                    className="mq-botao"
                    aria-label={`Adicionar ${p.nome}`}
                    disabled={ocupado}
                    onClick={() => (p.escolhas ? setEscolhendo(p) : void fazer("/itens", { chave: novaChave(), produtoId: p.id, quantidade: 1 }, `${p.nome} na comanda.`))}
                  >
                    Adicionar
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {eu && (
        <a href="#comanda" className="mq-barra">
          Na comanda ({meus.reduce((t, i) => t + i.quantidade, 0)}) · {textoDosCentavos(mesa.meuTotalCentavos)}
        </a>
      )}

      {escolhendo && (
        <Escolher
          produto={escolhendo}
          ocupado={ocupado}
          aoFechar={() => setEscolhendo(null)}
          aoConfirmar={(escolha, observacao) =>
            void fazer("/itens", { chave: novaChave(), produtoId: escolhendo.id, quantidade: 1, escolha, ...(observacao ? { observacao } : {}) }, `${escolhendo.nome} na comanda.`).then((x) => x && setEscolhendo(null))
          }
        />
      )}
    </main>
  );
}

/** Escolher tamanho, combo e adicionais (o obrigatório trava o botão). O preço é estimativa. */
function Escolher({ produto, ocupado, aoFechar, aoConfirmar }: { produto: ItemDoCardapioNaMesa; ocupado: boolean; aoFechar: () => void; aoConfirmar: (e: EscolhaNaTela, obs: string) => void }) {
  const { x, tamanhoId, escolherTamanho, combo, escolherNoCombo, marcado, cheio, marcar, escolha, unitarioCentavos, falta } = usarEscolhaDoItem(produto);
  const [obs, setObs] = useState("");
  return (
    <div className="mq-janela" role="dialog" aria-modal="true" aria-label={produto.nome}>
      <form
        className="mq-cartao"
        onSubmit={(e) => {
          e.preventDefault();
          if (!falta) aoConfirmar(escolha, obs.trim());
        }}
      >
        <h2>{produto.nome}</h2>
        {x.tamanhos.length > 0 && (
          <fieldset>
            <legend>Tamanho</legend>
            {x.tamanhos.map((t) => (
              <label key={t.id} className="mq-opcao">
                <input type="radio" name="tamanho" checked={tamanhoId === t.id} disabled={t.esgotado} onChange={() => escolherTamanho(t.id)} />
                {t.nome}
                {t.acrescimoCentavos ? ` (+ ${textoDosCentavos(t.acrescimoCentavos)})` : ""}
                {t.esgotado ? ", esgotado" : ""}
              </label>
            ))}
          </fieldset>
        )}
        {x.combo?.map((parte) => (
          <fieldset key={parte.id}>
            <legend>{parte.nome}</legend>
            {parte.opcoes.map((o) => (
              <label key={o.id} className="mq-opcao">
                <input type="radio" name={`parte-${parte.id}`} checked={combo[parte.id] === o.id} disabled={!o.vendavel} onChange={() => escolherNoCombo(parte.id, o.id)} />
                {o.nome}
                {o.acrescimoCentavos ? ` (+ ${textoDosCentavos(o.acrescimoCentavos)})` : ""}
                {o.vendavel ? "" : ", indisponível"}
              </label>
            ))}
          </fieldset>
        ))}
        {x.grupos.map((g) => {
          const grupoCheio = cheio(g);
          return (
            <fieldset key={g.id}>
              <legend>
                {g.nome}
                {g.minimo > 0 ? " (obrigatório)" : ""} · até {g.maximo}
              </legend>
              {g.itens.map((a) => (
                <label key={a.id} className="mq-opcao">
                  <input
                    type="checkbox"
                    checked={marcado(a.id)}
                    disabled={a.esgotado || (!marcado(a.id) && grupoCheio)}
                    onChange={(e) => marcar(a.id, e.target.checked)}
                  />
                  {a.nome}
                  {a.precoCentavos ? ` (+ ${textoDosCentavos(a.precoCentavos)})` : ""}
                  {a.esgotado ? ", esgotado" : ""}
                </label>
              ))}
            </fieldset>
          );
        })}
        <label className="mq-campo">
          Observação para a cozinha (opcional)
          <input value={obs} maxLength={200} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: sem cebola" />
        </label>
        {falta && <p className="mq-suave">{falta}</p>}
        <div className="mq-acoes">
          <button type="button" className="mq-botao mq-botao--secundario" onClick={aoFechar}>
            Voltar
          </button>
          <button type="submit" className="mq-botao" disabled={ocupado || !!falta}>
            Adicionar {textoDosCentavos(unitarioCentavos)}
          </button>
        </div>
      </form>
    </div>
  );
}
