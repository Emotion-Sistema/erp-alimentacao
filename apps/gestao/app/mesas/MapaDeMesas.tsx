"use client";

/**
 * Mapa das mesas (igual à tela Mesas do protótipo A, decisão 0028): planta da loja com as áreas, os
 * marcos e cada mesa desenhada com as cadeiras; filtros por situação e um popup ao tocar na mesa.
 *
 * A situação vem dos pedidos abertos (E13, decisão 0034): mesa com comanda aberta aparece Ocupada, com
 * o tempo desde que abriu; o mapa se atualiza a cada 15 s. "Pedindo a conta" chega com o caixa (E17).
 * A planta vem do desenho da loja (`MESAS_DA_LOJA`, com os números escolhidos, que vêm do servidor).
 * Usado em Atendimento (/atendimento) e no Caixa (/caixa/mesas). `podeAbrirPedido` (pedidos.lancar)
 * vem do servidor; sem ele, nada de botão.
 *
 * Layout novo (decisão 0042, parte 12a, junto com o caixa): enquanto a primeira leitura não chega, o mapa avisa que está
 * carregando (antes mostrava todas as mesas como livres); a leitura que falha mostra o aviso com "Tentar de novo".
 *
 * Conferência final (0042, grupo B): sem a primeira leitura (carregando ou falhou), nenhuma mesa aparece "Livre": cada uma
 * fica cinza com "Lendo..." (ou "Não lida", curto para caber na mesa de 2 no celular), o resumo diz só quantas mesas há (sem "11 livres de 11" em verde) e os
 * filtros por situação esperam a leitura. Depois de lida, uma releitura que falha mantém o último mapa e mostra o aviso.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { tempoDesde, type MesaOcupada } from "@erp/dominio/pedidos";
import { chamar } from "../chamar";
import { Aviso, Botao, Icone } from "@erp/interface";
import { NumerarMesas } from "./NumerarMesas";
import { QrDaMesa } from "./QrDaMesa";
import {
  FAIXAS_DA_LOJA,
  MARCOS_DA_LOJA,
  NOME_DA_AREA_DA_MESA,
  type Mesa,
} from "@erp/dominio/mesas";

type Situacao = "livre" | "ocupada" | "conta";
type Filtro = "todas" | Situacao;

const ROTULO: Record<Situacao, string> = { livre: "Livre", ocupada: "Ocupada", conta: "Pedindo a conta" };
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "todas", texto: "Todas" },
  { valor: "livre", texto: "Livres" },
  { valor: "ocupada", texto: "Ocupadas" },
  { valor: "conta", texto: "Pedindo a conta" },
];

const ATUALIZAR_MS = 15_000;
const itensTexto = (n: number) => (n === 1 ? "1 item" : `${n} itens`);

export function MapaDeMesas({
  mesas,
  podeAbrirPedido,
  podeNumerar,
  podeReceber = false,
}: {
  mesas: readonly Mesa[];
  podeAbrirPedido: boolean;
  /** Caixa (pagamento.marcar_pago): a mesa ocupada abre a conta para receber (E17). */
  podeReceber?: boolean;
  /** Supervisor e acima (mesas.numerar): botão "Numerar mesas". */
  podeNumerar: boolean;
}) {
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [numerando, setNumerando] = useState(false);
  const [aberta, setAberta] = useState<Mesa | null>(null);
  const [ocupadas, setOcupadas] = useState<MesaOcupada[]>([]);
  const [erro, setErro] = useState("");
  const [lida, setLida] = useState(false);
  const [, setRelogio] = useState(0);
  const janela = useRef<HTMLDialogElement>(null);
  const vivo = useRef(true);

  const carregar = useCallback(
    () =>
      void chamar<MesaOcupada[]>("/api/pedidos/mesas").then((r) => {
        if (!vivo.current) return;
        if (r.ok && r.dados) {
          setOcupadas(r.dados);
          setLida(true);
          setErro("");
        } else setErro(r.mensagem);
        setRelogio((n) => n + 1);
      }),
    [],
  );
  useEffect(() => {
    vivo.current = true;
    carregar();
    const relogio = setInterval(carregar, ATUALIZAR_MS);
    return () => {
      vivo.current = false;
      clearInterval(relogio);
    };
  }, [carregar]);

  const ocupacao = (m: Mesa) => ocupadas.find((o) => o.codigo === m.codigo);
  const situacaoDe = (m: Mesa): Situacao => (ocupacao(m) ? "ocupada" : "livre");
  // Sem a primeira leitura não se sabe a situação: a mesa fica cinza, sem "Livre" (a palavra diz se lê ou se falhou).
  const semLeitura = erro ? "Não lida" : "Lendo...";
  const classeDe = (m: Mesa) => (lida ? `mesa--${situacaoDe(m)}` : "mesa--sem-leitura");
  const nomeDaSituacao = (m: Mesa) => (lida ? ROTULO[situacaoDe(m)] : semLeitura);

  const total = mesas.length;
  const quantas = (s: Filtro) => (s === "todas" ? total : mesas.filter((m) => situacaoDe(m) === s).length);
  const livres = quantas("livre");

  function abrir(m: Mesa) {
    setAberta(m);
    janela.current?.showModal();
  }
  function fechar() {
    janela.current?.close();
  }

  return (
    <>
      <div className="balcao-barra">
        <div className="balcao-chips" role="group" aria-label="Mostrar as mesas">
          {FILTROS.map((f) => (
            <button
              key={f.valor}
              type="button"
              className="balcao-chip"
              aria-pressed={filtro === f.valor}
              disabled={!lida && f.valor !== "todas"}
              onClick={() => setFiltro(f.valor)}
            >
              {f.texto} {(lida || f.valor === "todas") && <em>{quantas(f.valor)}</em>}
            </button>
          ))}
        </div>
        <div className="balcao-acoes">
          <p className="mesas-resumo" data-testid="mesas-livres">
            {lida ? (
              <>
                <b>{livres}</b> livres de {total}
              </>
            ) : (
              `${total} mesas`
            )}
          </p>
          {podeNumerar && (
            <Botao variante="secundario" onClick={() => setNumerando(true)}>
              Numerar mesas
            </Botao>
          )}
        </div>
      </div>
      {erro && (
        <div className="lp-estado" data-testid="mesas-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={carregar}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {!lida && !erro && (
        <p className="mesas-nota" role="status" data-testid="mesas-carregando">
          Carregando a situação das mesas...
        </p>
      )}
      {numerando && <NumerarMesas mesas={mesas} aoFechar={() => setNumerando(false)} />}

      <section className="mesas-zona" aria-labelledby="mesas-loja">
        <h2 id="mesas-loja" className="mesas-zona__titulo">
          Loja <span>desenho provisório{podeNumerar ? "; os números se mudam em Numerar mesas" : ""}</span>
        </h2>
        <div className="mesas-planta">
          {MARCOS_DA_LOJA.map((k) => (
            <div
              key={k.texto}
              className={`mesas-marco${k.detalhe ? " mesas-marco--detalhe" : ""}`}
              style={{
                gridColumn: `${k.coluna} / span ${k.colunas ?? 1}`,
                gridRow: `${k.linha} / span ${k.linhas ?? 1}`,
              }}
            >
              <b>{k.texto}</b>
              {k.detalhe && <span>{k.detalhe}</span>}
            </div>
          ))}
          {FAIXAS_DA_LOJA.map((f) => (
            <p key={f.texto} className="mesas-faixa" style={{ gridRow: f.linha }}>
              {f.texto}
            </p>
          ))}
          {mesas.map((m) => {
            const s = situacaoDe(m);
            const visivel = !lida || filtro === "todas" || filtro === s;
            const meio = Math.ceil(m.lugares / 2);
            // Quantos celulares da mesa tocaram "Confirmar com o atendente" (RC-20; responsável, 25/12/2026).
            const confirmar = ocupacao(m)?.paraConfirmar.length ?? 0;
            return (
              <button
                key={m.codigo}
                type="button"
                className={`mesa ${classeDe(m)} mesa--l${m.lugares}${visivel ? "" : " mesa--apagada"}${aberta?.numero === m.numero ? " mesa--escolhida" : ""}`}
                style={{ gridColumn: m.coluna, gridRow: m.linha }}
                aria-label={`Mesa ${m.numero}${m.apelido ? ` (${m.apelido})` : ""}, ${lida ? ROTULO[s] : `situação ainda não lida`}, ${m.lugares} lugares${confirmar ? `, ${confirmar} para confirmar` : ""}`}
                data-testid={`mesa-${m.numero}`}
                data-codigo={m.codigo}
                onClick={() => abrir(m)}
              >
                <Cadeiras n={meio} />
                <span className="mesa__tampo">
                  {confirmar > 0 && (
                    <span className="mesa__confirmar" data-testid={`mesa-${m.numero}-confirmar`}>
                      {confirmar}
                    </span>
                  )}
                  <span className="mesa__num">{m.numero}</span>
                  <span className="mesa__situacao">{ocupacao(m) ? tempoDesde(ocupacao(m)!.abertoEm) : nomeDaSituacao(m)}</span>
                  <span className="mesa__lugares">
                    <Icone nome="pessoa" />
                    {m.lugares} lugares
                  </span>
                </span>
                <Cadeiras n={m.lugares - meio} />
              </button>
            );
          })}
        </div>
      </section>

      <div className="mesas-legenda">
        {(["livre", "ocupada", "conta"] as const).map((s) => (
          <span key={s} className={`mesa--${s}`}>
            <i aria-hidden="true" />
            {ROTULO[s]}
          </span>
        ))}
      </div>
      <p className="mesas-nota">Na mesa ocupada aparece há quanto tempo a comanda foi aberta.</p>
      <p className="mesas-nota">O número no canto da mesa: quantos clientes pediram, pelo celular, para confirmar o pedido com você.</p>

      <dialog
        ref={janela}
        className="mesas-pop"
        aria-labelledby="mesas-pop-titulo"
        onClose={() => setAberta(null)}
        onClick={(e) => {
          // Toque fora do quadro (no fundo escuro) fecha, como no protótipo.
          if (e.target === e.currentTarget) fechar();
        }}
      >
        {aberta && (
          <div className="mesas-pop__quadro">
            <button type="button" className="mesas-pop__fechar" aria-label="Fechar" onClick={fechar}>
              <Icone nome="fechar" />
            </button>
            <div className={`mesas-pop__cab ${classeDe(aberta)}`}>
              <span className="mesas-pop__num" aria-hidden="true">
                {aberta.numero}
              </span>
              <div>
                <h2 id="mesas-pop-titulo">
                  Mesa {aberta.numero}
                  {aberta.apelido ? ` (${aberta.apelido})` : ""}{" "}
                  <span className="mesas-pop__situacao">{nomeDaSituacao(aberta)}</span>
                </h2>
                <p className="mesas-pop__onde">
                  <span>{NOME_DA_AREA_DA_MESA[aberta.area]}</span>
                  <span>{aberta.lugares} lugares</span>
                </p>
              </div>
            </div>
            {ocupacao(aberta) && (
              <p className="mesas-pop__onde" data-testid="mesa-andamento">
                <span>Aberta há {tempoDesde(ocupacao(aberta)!.abertoEm)}</span>
                <span>{itensTexto(ocupacao(aberta)!.enviados)} na cozinha</span>
                {ocupacao(aberta)!.esperando > 0 && <span>{itensTexto(ocupacao(aberta)!.esperando)} sem enviar</span>}
                {ocupacao(aberta)!.paraConfirmar.length > 0 && (
                  <span>Para confirmar: {ocupacao(aberta)!.paraConfirmar.map((c) => c.rotulo).join(", ")}</span>
                )}
              </p>
            )}
            {podeAbrirPedido && (
              <Link
                className="erp-botao erp-botao--primario mesas-pop__acao"
                href={`/atendimento/novo-pedido?mesa=${aberta.numero}`}
              >
                <Icone nome={ocupacao(aberta) || !lida ? "documento" : "mais"} />
                {ocupacao(aberta) ? "Ver a comanda" : lida ? "Abrir pedido" : "Abrir a mesa"}
              </Link>
            )}
            {podeReceber && ocupacao(aberta) && (
              <Link className="erp-botao erp-botao--primario mesas-pop__acao" href={`/caixa/receber?pedido=${ocupacao(aberta)!.pedidoId}`} data-testid="mesa-receber">
                <Icone nome="documento" />
                Ver a conta e receber
              </Link>
            )}
            {podeNumerar && <QrDaMesa key={aberta.codigo} mesa={aberta.codigo} />}
          </div>
        )}
      </dialog>
    </>
  );
}

function Cadeiras({ n }: { n: number }) {
  return (
    <span className="mesa__cadeiras" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}
