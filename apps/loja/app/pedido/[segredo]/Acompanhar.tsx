"use client";

/**
 * O pedido online pelo link (E27, decisão 0057; acompanhamento da E28, decisão 0068). Só LÊ o que o servidor diz: a tela
 * nunca libera o pedido (quem libera é a confirmação autenticada do banco) nem muda etapa. No simulador (homologação e
 * treino), o botão "Simular pagamento (teste)" faz o papel do banco pelo caminho de verdade.
 *
 * Atualiza sozinha por LEITURA PERIÓDICA (decisão 0068, H2; `proximaLeituraEmMs`): a cada 3 s enquanto o pagamento se
 * resolve, a cada 5 s enquanto o pedido anda, a cada 20 s com o pedido na rua (E29: até o Entregue do motoboy), a cada 60 s
 * com dinheiro a devolver; para quando o pedido termina (entregue). Aba escondida não pergunta (volta na hora quando reaparece); "muitos toques" espera 1
 * minuto.
 *
 * Avisos no celular (E28 parte 3, decisão 0071): o cartão "Avisar no celular" liga, só com o toque do cliente, um aviso a
 * cada etapa neste aparelho (Web Push), para acompanhar sem a página aberta.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { PedidoOnlinePublico } from "@erp/dominio/loja-pagamento";
import { LINK_NAO_ENCONTRADO, NOME_DA_ETAPA, proximaLeituraEmMs, NOME_DA_SITUACAO_DO_ITEM, TEXTO_DA_ETAPA, type EtapaDoPedido } from "@erp/dominio/loja-acompanhar";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { textoDosPontos } from "@erp/dominio/clube-pontos";
import { carrinhoDoPedidoSai, esquecerPedido, guardarPedido, pedidoGuardado, vigiarAparelho } from "../../meu-pedido/guardados";
import { AvisarNoCelular } from "./AvisarNoCelular";

const ESPERA_DO_LIMITE_MS = 60_000;
const ESPERA_DO_ERRO_MS = 10_000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const horaComSegundos = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Qual dos carrinhos deste aparelho virou este pedido? Nulo: nenhum. Indefinido: não deu para saber agora. */
async function qualCarrinho(segredo: string, carrinhos: string[]): Promise<string | null | undefined> {
  try {
    const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}/carrinho`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ carrinhos }) });
    if (r.status === 404) return null;
    return r.ok ? ((await r.json()) as { carrinho: string | null }).carrinho : undefined;
  } catch {
    return undefined;
  }
}

export function Acompanhar({ segredo }: { segredo: string }) {
  const [pedido, setPedido] = useState<PedidoOnlinePublico | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [simulando, setSimulando] = useState(false);
  const [codigo, setCodigo] = useState("");

  /** Lê uma vez. Devolve quanto esperar até a próxima (nulo: não lê mais). */
  const ler = useCallback(async (): Promise<number | null> => {
    try {
      const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}`, { cache: "no-store" });
      if (r.status === 404) {
        esquecerPedido(segredo);
        setPedido(null);
        setErro(LINK_NAO_ENCONTRADO);
        return null;
      }
      if (r.status === 429) {
        setErro("Muitas atualizações seguidas. Esperando um minuto…");
        return ESPERA_DO_LIMITE_MS;
      }
      if (!r.ok) {
        setErro("Não deu para atualizar agora. Tentando de novo…");
        return ESPERA_DO_ERRO_MS;
      }
      const p = (await r.json()) as PedidoOnlinePublico;
      setErro("");
      setPedido(p);
      return proximaLeituraEmMs(p);
    } catch {
      setErro("Sem conexão. Tentando de novo…");
      return ESPERA_DO_ERRO_MS;
    }
  }, [segredo]);

  // Uma leitura por vez: a próxima só é marcada quando a anterior volta. Aba escondida para; ao reaparecer, lê na hora.
  const lerDeNovo = useRef<() => void>(() => undefined);
  useEffect(() => {
    let parado = false;
    let lendo = false;
    let espera: ReturnType<typeof setTimeout> | undefined;
    const ciclo = async () => {
      if (parado || lendo || document.visibilityState === "hidden") return;
      lendo = true;
      clearTimeout(espera);
      const proxima = await ler();
      lendo = false;
      if (!parado && proxima !== null) espera = setTimeout(() => void ciclo(), proxima);
    };
    lerDeNovo.current = () => void ciclo();
    const aoVoltar = () => {
      if (document.visibilityState === "visible") void ciclo();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    void ciclo();
    return () => {
      parado = true;
      clearTimeout(espera);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [ler]);

  useEffect(() => vigiarAparelho(), []);
  // O link vai para "Meu pedido" UMA vez, na primeira leitura desta página, e só o de pedido de CONVIDADO (o de uma conta
  // é guardado pelo "Pagar" ou pela lista da conta, e sai com ela). As releituras nunca acrescentam: depois do "Sair" em
  // outra aba, o link da conta não volta (revisão do PR 353, item 1).
  const jaGuardou = useRef(false);
  useEffect(() => {
    if (!pedido || jaGuardou.current) return;
    jaGuardou.current = true;
    if (!pedido.logado && !pedidoGuardado(segredo)) guardarPedido(segredo);
  }, [pedido, segredo]);
  // Confirmado: o carrinho que virou ESTE pedido sai do aparelho (o montado depois fica; `carrinhoDoPedidoSai` confere). Não deu
  // para saber (sem conexão, "muitos toques"): pergunta de novo em 1 minuto.
  const confirmado = pedido?.situacao === "pago" || pedido?.situacao === "na_fatura";
  const itensDoPedido = useRef<{ nome: string; quantidade: number }[]>([]);
  if (pedido) itensDoPedido.current = pedido.itens.filter((i) => !i.premio);
  useEffect(() => {
    if (!confirmado) return;
    let espera: ReturnType<typeof setTimeout> | undefined;
    let parado = false;
    const tentar = async () => {
      const resolvido = await carrinhoDoPedidoSai(segredo, itensDoPedido.current, (resumos) => qualCarrinho(segredo, resumos));
      if (!resolvido && !parado) espera = setTimeout(() => void tentar(), ESPERA_DO_LIMITE_MS);
    };
    void tentar();
    return () => {
      parado = true;
      clearTimeout(espera);
    };
  }, [confirmado, segredo]);

  async function copiar(texto: string, ok: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setAviso(ok);
    } catch {
      setAviso("Não deu para copiar: selecione o texto e copie.");
    }
  }

  async function simular() {
    setSimulando(true);
    try {
      const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}/simular`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(pedido?.simulacaoPedeCodigo ? { codigo } : {}) });
      const j = (await r.json().catch(() => ({}))) as PedidoOnlinePublico & { mensagem?: string };
      if (r.ok) {
        setPedido(j);
        lerDeNovo.current();
      } else setAviso(j.mensagem ?? "O banco simulado recusou.");
    } finally {
      setSimulando(false);
    }
  }

  if (!pedido)
    return (
      <section className="lo-cartao lo-conta" aria-busy={!erro}>
        <p className={erro ? "lo-aviso" : "lo-suave"} role={erro ? "alert" : undefined} data-testid="pedido-sem-dados">
          {erro || "Carregando o seu pedido…"}
        </p>
        {erro && (
          <a className="lo-botao lo-botao--secundario" href="/meu-pedido">
            Ver meus pedidos
          </a>
        )}
      </section>
    );

  const a = pedido.acompanhamento;
  return (
    <div className="lo-conta" data-testid="pedido-online">
      <section className={`lo-cartao lo-pedido lo-pedido--${pedido.situacao}`} aria-live="polite">
        {pedido.nome && (
          <p className="lo-suave" data-testid="nome-do-pedido">
            Pedido de {pedido.nome}
          </p>
        )}
        <h2 data-testid="situacao-do-pedido">{TITULO[pedido.situacao]}</h2>
        <p>{pedido.texto}</p>
        {pedido.senha && (
          // A senha do dia (decisão 0066, H130 a H137): só no pedido para retirar, depois do pagamento confirmado pelo banco.
          // A mesma sequência do totem: é por ela que a loja chama o pedido.
          <div className="lo-codigo lo-senha" data-testid="senha-do-pedido">
            <p className="lo-suave">Sua senha</p>
            <p className="lo-codigo__numeros" aria-label={`Sua senha: ${pedido.senha.split("").join(" ")}`} data-testid="senha-numeros">
              {pedido.senha}
            </p>
            <p className="lo-suave">Quando o pedido ficar pronto, chamamos por esta senha. Retire no caixa.</p>
          </div>
        )}
        {pedido.pix && (
          <div className="lo-pix">
            <p>
              Valor: <strong>{textoDosCentavos(pedido.aPagarCentavos)}</strong>. Pague até as <strong>{hora(pedido.pix.expiraEm)}</strong>.
            </p>
            <label className="lo-campo">
              Pix copia e cola
              <textarea className="lo-entrada lo-pix__codigo" readOnly rows={3} value={pedido.pix.copiaECola} data-testid="pix-copia-e-cola" />
            </label>
            <button type="button" className="lo-botao" onClick={() => void copiar(pedido.pix!.copiaECola, "Código Pix copiado. Cole no aplicativo do seu banco.")}>
              Copiar o código Pix
            </button>
            {pedido.simulacao && (
              <div className="lo-teste">
                <p className="lo-suave">Ambiente de teste: este Pix é de mentira e nada é cobrado.</p>
                {pedido.simulacaoPedeCodigo && (
                  <label className="lo-campo">
                    Código de teste da homologação
                    <input className="lo-entrada" type="password" autoComplete="off" maxLength={200} value={codigo} onChange={(e) => setCodigo(e.target.value)} data-testid="codigo-de-teste" />
                  </label>
                )}
                <button
                  type="button"
                  className="lo-botao lo-botao--secundario"
                  disabled={simulando || (pedido.simulacaoPedeCodigo && !codigo)}
                  onClick={() => void simular()}
                  data-testid="simular-pagamento"
                >
                  Simular pagamento (teste)
                </button>
              </div>
            )}
          </div>
        )}
        {(pedido.situacao === "expirado" || pedido.situacao === "falhou" || pedido.situacao === "recusado" || pedido.situacao === "sem_confirmacao") && (
          <a className="lo-botao" href="/cardapio">
            Voltar ao carrinho
          </a>
        )}
      </section>

      {a && <Etapas a={a} receber={pedido.receber} />}

      {/* Avisos no celular (E28 parte 3, decisão 0071): só com o toque do cliente. */}
      <AvisarNoCelular segredo={segredo} pedido={pedido} />

      {confirmado && <LinkDoPedido segredo={segredo} copiar={copiar} entrega={pedido.receber === "entrega"} daConta={pedido.logado} />}

      <div aria-live="polite">
        {erro && <p className="lo-aviso">{erro}</p>}
        {aviso && (
          <p className="lo-ok" role="status">
            {aviso}
          </p>
        )}
      </div>

      <section className="lo-cartao" aria-labelledby="lo-resumo-titulo">
        <h2 id="lo-resumo-titulo">Resumo</h2>
        <ul className="lo-resumo" data-testid="resumo-do-pedido">
          {pedido.itens.map((i, n) => (
            <li key={n}>
              <span>
                {i.quantidade} × {i.nome}
                {i.premio && <span className="lo-suave"> (prêmio do Clube)</span>}
              </span>
              <span>{textoDosCentavos(i.totalCentavos)}</span>
            </li>
          ))}
        </ul>
        <dl className="lo-contas">
          <dt>Produtos</dt>
          <dd>{textoDosCentavos(pedido.subtotalCentavos + pedido.resgateCentavos)}</dd>
          {pedido.resgateCentavos > 0 && (
            <>
              <dt>Troca de pontos ({textoDosPontos(pedido.resgatePontos)})</dt>
              <dd data-testid="troca-do-pedido">− {textoDosCentavos(pedido.resgateCentavos)}</dd>
            </>
          )}
          {pedido.receber === "entrega" && (
            <>
              <dt>Entrega</dt>
              <dd>{pedido.taxaEntregaCentavos ? textoDosCentavos(pedido.taxaEntregaCentavos) : "Grátis"}</dd>
            </>
          )}
          {pedido.descontoCentavos > 0 && (
            <>
              <dt>Desconto</dt>
              <dd>− {textoDosCentavos(pedido.descontoCentavos)}</dd>
            </>
          )}
          <dt>Total</dt>
          <dd data-testid="total-do-pedido">{textoDosCentavos(pedido.totalCentavos)}</dd>
          {pedido.faturaEmpresaCentavos > 0 && (
            <>
              <dt>A empresa paga na fatura</dt>
              <dd data-testid="fatura-do-pedido">− {textoDosCentavos(pedido.faturaEmpresaCentavos)}</dd>
              <dt>Você paga</dt>
              <dd data-testid="a-pagar-do-pedido">{textoDosCentavos(pedido.aPagarCentavos)}</dd>
            </>
          )}
        </dl>
        <p className="lo-suave" data-testid="como-receber">
          {pedido.receber === "retirada"
            ? "Retirada na loja."
            : pedido.endereco
              ? `Entrega em ${[`${pedido.endereco.rua}, ${pedido.endereco.numero}`, pedido.endereco.complemento, pedido.bairro].filter(Boolean).join(" · ")}.`
              : pedido.bairro
                ? // Pedido da conta visto sem a conta dona (só o link): o bairro; a rua e o número, só na conta (decisão 0068).
                  `Entrega no bairro ${pedido.bairro}.${pedido.logado ? " A rua e o número aparecem para quem entrar na conta que fez o pedido." : ""}`
                : "Entrega no endereço informado."}
        </p>
      </section>
    </div>
  );
}

/** A etapa de agora, a previsão, a fila, a linha de etapas e cada item (E28). Sem nome de funcionário. */
function Etapas({ a, receber }: { a: NonNullable<PedidoOnlinePublico["acompanhamento"]>; receber: PedidoOnlinePublico["receber"] }) {
  const atual = a.etapas.indexOf(a.etapa);
  // A contagem regressiva anda sozinha entre uma leitura e outra (de 15 em 15 s; o horário é do servidor).
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    setAgora(Date.now());
    if (!a.previsao?.previstoPara) return;
    const t = setInterval(() => setAgora(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [a.previsao?.previstoPara, a.calculadoEm]);
  const faltam = a.previsao?.previstoPara ? Math.ceil((Date.parse(a.previsao.previstoPara) - agora) / 60_000) : null;
  return (
    <section className="lo-cartao lo-acompanhar" aria-labelledby="lo-etapa-titulo" data-etapa={a.etapa}>
      <div aria-live="polite" className="lo-acompanhar__agora">
        <p className="lo-suave">Agora</p>
        <h2 id="lo-etapa-titulo" data-testid="etapa-do-pedido">
          {NOME_DA_ETAPA[a.etapa]}
        </h2>
        <p>{TEXTO_DA_ETAPA[a.etapa]}</p>
      </div>
      {a.previsao && (
        <div className="lo-previsao lo-previsao--grande" data-testid="previsao-do-pedido">
          {a.previsao.previstoPara ? (
            <p>
              {receber === "entrega" ? "Chega por volta das " : "Pronto por volta das "}
              <strong data-testid="previsto-para">{hora(a.previsao.previstoPara)}</strong> <span className="lo-suave">({a.previsao.texto})</span>
            </p>
          ) : (
            <p>
              Deve chegar <strong>{a.previsao.texto}</strong>.
            </p>
          )}
          {faltam !== null && faltam > 0 && (
            <p className="lo-suave" data-testid="contagem">
              Faltam cerca de {faltam} min.
            </p>
          )}
          {a.previsao.mudou && (
            <p className="lo-previsao__mudou" data-testid="previsao-mudou">
              A cozinha está mais cheia que o previsto: a previsão mudou.
            </p>
          )}
        </div>
      )}
      {a.etapa === "saiu_para_entrega" && receber === "entrega" && (
        // O código da entrega (E29 parte 2, decisão 0073): o entregador digita no aparelho dele para confirmar a entrega.
        <div className="lo-codigo" data-testid="codigo-da-entrega">
          {a.codigoDeEntrega ? (
            <>
              <p className="lo-suave">Código da entrega</p>
              <p className="lo-codigo__numeros" aria-label={`Código da entrega: ${a.codigoDeEntrega.split("").join(" ")}`} data-testid="codigo-numeros">
                {a.codigoDeEntrega}
              </p>
              <p className="lo-suave">Mostre ao entregador quando ele chegar: sem o código, ele não consegue confirmar a entrega. Quem for receber por você também pode usar. Não informe o código por telefone.</p>
            </>
          ) : (
            <p className="lo-suave">Se o entregador pedir um código de entrega, fale com a loja.</p>
          )}
        </div>
      )}
      {a.pedidosAFrente !== null && a.pedidosAFrente > 0 && (
        <p data-testid="fila-do-pedido">{a.pedidosAFrente === 1 ? "1 pedido na sua frente." : `${a.pedidosAFrente} pedidos na sua frente.`}</p>
      )}
      <ol className="lo-etapas" data-testid="etapas-do-pedido" aria-label="Etapas do pedido">
        {a.etapas.map((e: EtapaDoPedido, n) => (
          <li key={e} data-etapa={e} className={n < atual ? "lo-etapa lo-etapa--feita" : n === atual ? "lo-etapa lo-etapa--atual" : "lo-etapa"} aria-current={n === atual ? "step" : undefined}>
            <span className="lo-etapa__marca" aria-hidden="true">
              {n < atual ? "✓" : ""}
            </span>
            <span>
              {NOME_DA_ETAPA[e]}
              <span className="lo-oculto">{n < atual ? " (feito)" : n === atual ? " (agora)" : ""}</span>
            </span>
          </li>
        ))}
      </ol>
      {a.itens.length > 0 && (
        <ul className="lo-itens-situacao" data-testid="itens-do-pedido" aria-label="Cada item">
          {a.itens.map((i, n) => (
            <li key={n} data-situacao={i.situacao}>
              <span>
                {i.quantidade} × {i.nome}
              </span>
              <span className={`lo-pilula lo-pilula--${i.situacao}`}>{NOME_DA_SITUACAO_DO_ITEM[i.situacao]}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="lo-suave lo-atualizado" data-testid="atualizado-em">
        Atualiza sozinho. Última atualização às {horaComSegundos(a.calculadoEm)}.
      </p>
    </section>
  );
}

/** O link deste pedido: copiar e compartilhar (é ele que abre o acompanhamento em outro aparelho). */
function LinkDoPedido({ segredo, copiar, entrega, daConta }: { segredo: string; copiar: (texto: string, ok: string) => Promise<void>; entrega: boolean; daConta: boolean }) {
  const [url, setUrl] = useState("");
  const [podeCompartilhar, setPodeCompartilhar] = useState(false);
  useEffect(() => {
    setUrl(`${window.location.origin}/pedido/${segredo}`);
    setPodeCompartilhar(typeof navigator.share === "function");
  }, [segredo]);
  return (
    <section className="lo-cartao" aria-labelledby="lo-link-titulo">
      <h2 id="lo-link-titulo">Link do pedido</h2>
      <p className="lo-suave" data-testid="aviso-do-link">
        Guarde este link para acompanhar o pedido. Quem tiver o link vê o pedido
        {entrega ? (daConta ? " e o bairro da entrega (a rua e o número, só quem entrar na sua conta)" : ", inclusive o endereço de entrega") : ""}: só mande para
        quem você quiser.
      </p>
      <label className="lo-campo">
        <span className="lo-oculto">Link do pedido</span>
        <input className="lo-entrada lo-link-do-pedido" readOnly value={url} data-testid="link-do-pedido" onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div className="lo-acoes lo-acoes--inicio">
        <button type="button" className="lo-botao" data-testid="copiar-link" disabled={!url} onClick={() => void copiar(url, "Link copiado.")}>
          Copiar o link
        </button>
        {podeCompartilhar && (
          <button type="button" className="lo-botao lo-botao--secundario" onClick={() => void navigator.share({ title: "Meu pedido", url }).catch(() => undefined)}>
            Compartilhar
          </button>
        )}
      </div>
    </section>
  );
}

const TITULO: Record<PedidoOnlinePublico["situacao"], string> = {
  gerando: "Gerando o pagamento",
  aguardando_pagamento: "Aguardando o pagamento",
  pago: "Pedido confirmado",
  expirado: "O tempo para pagar acabou",
  falhou: "Não deu para gerar o pagamento",
  recusado: "Cartão recusado",
  sem_confirmacao: "Pagamento não confirmado",
  a_devolver: "Pagamento a devolver",
  devolvido: "Pagamento devolvido",
  na_fatura: "Pedido confirmado",
  cancelado: "Pedido cancelado",
};
