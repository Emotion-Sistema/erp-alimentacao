"use client";

/**
 * A gaveta "de onde vem este número" dos Painéis (E33, decisão 0081): a lista que forma o número, lida da rota
 * `/api/paineis/origem` com o mesmo filtro do painel e o MESMO instante em que o painel foi calculado (`instante`, o `agora`
 * do painel): com a loja vendendo, a lista continua sendo a do número que está na tela. O servidor confere a permissão do
 * número e manda só o que o cargo vê: quem vê os pedidos recebe os pedidos (cada um abre no Histórico); quem vê só o
 * dinheiro (o financeiro), a soma por dia.
 *
 * A tela não afirma que a soma bate sem conferir: compara a soma que chegou com o número do painel. Se o servidor recusar o
 * instante (outro dia: "desatualizado") ou a soma diferir, atualiza o painel (`router.refresh`), avisa, volta à página 1 e lê
 * a lista de novo com o instante novo. No máximo `ATUALIZACOES_POR_ABERTURA` vezes por abertura da gaveta (cada atualização
 * traz um instante novo; com a loja vendendo sem parar, isso não pode virar um laço): depois para e pede para fechar e abrir.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { ticketMedio } from "@erp/dominio/painel";
import { diaLongo, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { enderecoDaOrigem, type AlvoDaOrigem, type FiltroDosPaineis, type ListaDeOrigem, type SerieDaOrigem } from "@erp/dominio/paineis";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../pecas/JanelaModal";
import { LinhaDoDetalhe, PeriodosDoPainel, TopoDaGaveta } from "../../painel/Painel";

export type NumeroAberto = { alvo: AlvoDaOrigem; titulo: string; hora?: number; produtoId?: number };

/** O número do painel que a lista tem de somar, em cada período, e em que medida. Nulo: o painel não tem esse número. */
export type NumeroEsperado = { medida: "centavos" | "pedidos" | "quantidade" | "ticket"; atual: number | null; anterior: number | null };

export const AVISO_DO_PAINEL_ATUALIZADO = "O painel foi atualizado.";
export const AVISO_DOS_NUMEROS_MUDARAM = "Os números mudaram enquanto você olhava. Feche e abra de novo.";
/** Quantas vezes a gaveta atualiza o painel numa abertura, no máximo. */
export const ATUALIZACOES_POR_ABERTURA = 2;

const numero = (n: number) => n.toLocaleString("pt-BR");

/** O que a lista soma, em palavras: "R$ 139,20 em 5 pedidos". */
function textoDaSoma(o: ListaDeOrigem): string {
  const partes: string[] = [];
  if (o.soma.centavos !== null) partes.push(reais(o.soma.centavos));
  if (o.alvo === "produto" && o.soma.quantidade !== null) partes.push(`${numero(o.soma.quantidade)} ${o.soma.quantidade === 1 ? "unidade" : "unidades"}`);
  if (o.soma.pedidos !== null) partes.push(`${numero(o.soma.pedidos)} ${o.soma.pedidos === 1 ? "pedido" : "pedidos"}`);
  return partes.join(" em ");
}

/** A soma da lista na medida do número do painel. */
export function somaNaMedida(o: ListaDeOrigem, medida: NumeroEsperado["medida"]): number | null {
  if (medida === "centavos") return o.soma.centavos;
  if (medida === "pedidos") return o.soma.pedidos;
  if (medida === "quantidade") return o.soma.quantidade;
  return o.soma.centavos !== null && o.soma.pedidos !== null ? ticketMedio(o.soma.centavos, o.soma.pedidos) : null;
}

type Estado = { erro: string; o: ListaDeOrigem | null; chave: string };

export function GavetaDaOrigem({
  filtro,
  numero: aberto,
  esperado,
  instante,
  comparacao,
  fuso,
  dinheiro,
  aoFechar,
}: {
  filtro: FiltroDosPaineis;
  numero: NumeroAberto;
  esperado: NumeroEsperado;
  /** O `agora` do painel. */
  instante: string;
  comparacao: string;
  fuso: string;
  dinheiro: boolean;
  aoFechar: () => void;
}) {
  const router = useRouter();
  const [serie, setSerie] = useState<SerieDaOrigem>("atual");
  const [pagina, setPagina] = useState(1);
  const [avisoAtualizado, setAvisoAtualizado] = useState(false);
  const [parado, setParado] = useState(false);
  const atualizadoPara = useRef<string | null>(null);
  const atualizacoes = useRef(0);
  const endereco = enderecoDaOrigem(filtro, { alvo: aberto.alvo, serie, hora: aberto.hora, produtoId: aberto.produtoId, pagina, instante });
  const [estado, setEstado] = useState<Estado>({ erro: "", o: null, chave: "" });

  // Atualiza o painel uma vez por instante (o painel novo traz outro instante, e a lista é lida de novo com ele, da página 1),
  // no máximo ATUALIZACOES_POR_ABERTURA vezes; depois para.
  const atualizar = useRef(() => undefined as void);
  atualizar.current = () => {
    if (atualizadoPara.current === instante) return;
    if (atualizacoes.current >= ATUALIZACOES_POR_ABERTURA) return setParado(true);
    atualizacoes.current += 1;
    atualizadoPara.current = instante;
    setAvisoAtualizado(true);
    setPagina(1);
    router.refresh();
  };

  useEffect(() => {
    if (parado) return;
    let vale = true;
    void chamar<ListaDeOrigem>(endereco).then((r) => {
      if (!vale) return;
      if (r.status === 409 && (r.dados as { erro?: string } | null)?.erro === "desatualizado") return atualizar.current();
      setEstado(r.ok && r.dados ? { erro: "", o: r.dados, chave: endereco } : { erro: r.mensagem, o: null, chave: endereco });
    });
    return () => {
      // Troca de período ou de página: a resposta que chegar atrasada é descartada.
      vale = false;
    };
  }, [endereco, parado]);

  // Só vale a resposta do endereço de agora: enquanto a nova não chega, "carregando" (nunca a lista velha).
  const atual = estado.chave === endereco ? estado : null;
  const o = atual?.o ?? null;
  const esperadoDaSerie = esperado[serie];
  const somaDaLista = o ? somaNaMedida(o, esperado.medida) : null;
  const bate = !o || esperadoDaSerie === null || somaDaLista === null || somaDaLista === esperadoDaSerie;
  useEffect(() => {
    if (!bate) atualizar.current();
  }, [bate, instante]);

  const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const trocarSerie = (s: SerieDaOrigem) => {
    setSerie(s);
    setPagina(1);
  };

  return (
    <JanelaModal
      titulo={`De onde vem: ${aberto.titulo}`}
      tituloVisivel={<TopoDaGaveta olho="Painéis: de onde vem este número" titulo={aberto.titulo} />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="origem"
    >
      <div className="pn-detalhe pn-origem">
        <PeriodosDoPainel
          rotulo="Qual período"
          atual={serie}
          opcoes={[
            { id: "atual", texto: "Este período", aoEscolher: () => trocarSerie("atual") },
            { id: "anterior", texto: `Comparação (${comparacao})`, aoEscolher: () => trocarSerie("anterior") },
          ]}
        />
        {parado ? (
          <Aviso tipo="atencao" data-testid="origem-parou">
            {AVISO_DOS_NUMEROS_MUDARAM}
          </Aviso>
        ) : (
          avisoAtualizado && (
            <Aviso tipo="info" data-testid="origem-atualizado">
              {AVISO_DO_PAINEL_ATUALIZADO}
            </Aviso>
          )
        )}
        {atual?.erro && <Aviso tipo="perigo">{atual.erro}</Aviso>}
        {!o && !atual?.erro && !parado && (
          <p className="hor-vazio" data-testid="origem-carregando">
            Carregando a lista…
          </p>
        )}
        {o && (
          <>
            <div>
              <p className="pn-detalhe__valor" data-testid="origem-soma">
                {textoDaSoma(o)}
              </p>
              <p data-testid="origem-intervalo">
                {textoDoIntervalo(o.de, o.ate)}
                {o.ateAs ? `, até ${o.ateAs}` : ""}
              </p>
            </div>
            <p data-testid="origem-confere">
              {!bate
                ? parado
                  ? "A soma desta lista é diferente do número do painel."
                  : "A soma desta lista é diferente do número do painel: o painel está sendo atualizado."
                : o.forma === "pedidos"
                  ? "A lista inteira soma o número do painel. Toque num pedido para ver a linha do tempo dele."
                  : "A soma por dia (seu cargo vê o valor sem a lista dos pedidos). A lista inteira soma o número do painel."}
            </p>
            {o.alvo === "ticket" && o.soma.centavos !== null && o.soma.pedidos ? (
              <div className="pn-detalhe__parte">
                <h3>Como é calculado</h3>
                <LinhaDoDetalhe nome="Vendas ÷ pedidos" valor={`${reais(o.soma.centavos)} ÷ ${numero(o.soma.pedidos)}`} />
              </div>
            ) : null}
            {o.linhas.length === 0 ? (
              <p className="hor-vazio">Nada neste período.</p>
            ) : (
              <div className="pn-tabela__rolagem">
                <table className="pn-tabela pn-tabela--cartoes" data-testid="origem-lista">
                  <thead>
                    {o.forma === "pedidos" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Quando</th>
                        <th scope="col">Canal</th>
                        <th scope="col">Unidades</th>
                        {dinheiro && <th scope="col">Valor</th>}
                      </tr>
                    ) : (
                      <tr>
                        <th scope="col">Dia</th>
                        <th scope="col">Valor</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {o.linhas.map((l) =>
                      l.tipo === "pedido" ? (
                        <tr key={l.pedidoId} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Quando">{quando(l.quando)}</td>
                          <td data-rotulo="Canal">{l.nomeDoCanal}</td>
                          <td data-rotulo="Unidades">{numero(l.quantidade)}</td>
                          {dinheiro && <td data-rotulo="Valor">{l.valorCentavos === null ? "" : reais(l.valorCentavos)}</td>}
                        </tr>
                      ) : (
                        <tr key={l.dia} data-dia={l.dia}>
                          <th scope="row">{diaLongo(l.dia)}</th>
                          <td data-rotulo="Valor">{reais(l.valorCentavos)}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {o.paginas > 1 && (
              <div className="pn-detalhe__parte" data-testid="origem-paginas">
                <p>
                  Página {o.pagina} de {o.paginas}
                </p>
                <Botao variante="secundario" disabled={o.pagina <= 1} onClick={() => setPagina(o.pagina - 1)}>
                  Anterior
                </Botao>{" "}
                <Botao variante="secundario" disabled={o.pagina >= o.paginas} onClick={() => setPagina(o.pagina + 1)}>
                  Próxima
                </Botao>
              </div>
            )}
          </>
        )}
      </div>
    </JanelaModal>
  );
}
