"use client";

/**
 * Filtros do Histórico de pedidos (RC-17): um formulário simples (vai no endereço da página, então dá
 * para guardar ou mandar o link da busca). Os mais usados à vista; o resto em "Mais filtros".
 */
import Link from "next/link";
import { Botao } from "@erp/interface";
import { BotaoExemplos, Campo, Selecao } from "../Campo";

type Opcao = { valor: string; texto: string };

export function FiltrosDoHistorico({
  valores,
  atendentes,
  cozinha,
  canais,
  situacoes,
}: {
  valores: Record<string, string>;
  atendentes: { id: number; nome: string }[];
  cozinha: { id: number; nome: string }[];
  canais: Opcao[];
  situacoes: Opcao[];
}) {
  const v = (k: string) => valores[k] ?? "";
  const mais = ["mesa", "horaDe", "horaAte", "produto", "canal", "situacao", "valorDe", "valorAte", "atendente", "cozinha"].some((k) => v(k));
  const todas = (lista: Opcao[]) => [{ valor: "", texto: "Todas" }, ...lista];
  const pessoas = (lista: { id: number; nome: string }[]) => [{ valor: "", texto: "Todos" }, ...lista.map((p) => ({ valor: String(p.id), texto: p.nome }))];
  return (
    <form method="get" action="/historico" className="historico-filtros" aria-label="Filtros da busca">
      <BotaoExemplos />
      <div className="historico-filtros__grade">
        <Campo rotulo="Número do pedido" name="numero" inputMode="numeric" defaultValue={v("numero")} explicacao="O número que aparece na comanda." exemplo="1234" />
        <Campo rotulo="Cliente" name="cliente" defaultValue={v("cliente")} maxLength={40} explicacao="Nome do cliente no balcão ou na mesa (pode ser só um pedaço)." exemplo="Ana" />
        <Campo rotulo="De" name="de" type="date" defaultValue={v("de")} explicacao="Primeiro dia da busca." exemplo="01/12/2026" />
        <Campo rotulo="Até" name="ate" type="date" defaultValue={v("ate")} explicacao="Último dia da busca." exemplo="04/12/2026" />
      </div>
      <details className="historico-filtros__mais" open={mais}>
        <summary>Mais filtros</summary>
        <div className="historico-filtros__grade">
          <Campo rotulo="Mesa" name="mesa" inputMode="numeric" defaultValue={v("mesa")} explicacao="Número da mesa no mapa." exemplo="7" />
          <Campo rotulo="Aberto a partir das" name="horaDe" type="time" defaultValue={v("horaDe")} explicacao="Hora em que o pedido foi aberto, a partir de." exemplo="12:00" />
          <Campo rotulo="Aberto até as" name="horaAte" type="time" defaultValue={v("horaAte")} explicacao="Hora em que o pedido foi aberto, até." exemplo="14:30" />
          <Campo rotulo="Produto" name="produto" defaultValue={v("produto")} maxLength={60} explicacao="Pedidos que tiveram este produto." exemplo="X-Salada" />
          <Selecao rotulo="Canal" name="canal" defaultValue={v("canal")} opcoes={todas(canais)} explicacao="Mesa, balcão, retirada ou delivery." exemplo="Mesa" />
          <Selecao rotulo="Situação" name="situacao" defaultValue={v("situacao")} opcoes={todas(situacoes)} explicacao="Aberto, entregue, fechado ou cancelado. Pago chega com o caixa." exemplo="Entregue" />
          <Campo rotulo="Valor a partir de (R$)" name="valorDe" inputMode="decimal" defaultValue={v("valorDe")} explicacao="Valor do que foi enviado, a partir de." exemplo="50,00" />
          <Campo rotulo="Valor até (R$)" name="valorAte" inputMode="decimal" defaultValue={v("valorAte")} explicacao="Valor do que foi enviado, até." exemplo="120,00" />
          {atendentes.length > 0 && (
            <Selecao rotulo="Atendente" name="atendente" defaultValue={v("atendente")} opcoes={pessoas(atendentes)} explicacao="Quem abriu, lançou ou enviou." exemplo="Maria" />
          )}
          {cozinha.length > 0 && (
            <Selecao rotulo="Cozinha" name="cozinha" defaultValue={v("cozinha")} opcoes={pessoas(cozinha)} explicacao="Quem tocou algum item no tablet." exemplo="Joana" />
          )}
        </div>
      </details>
      <div className="historico-filtros__botoes">
        <Link href="/historico" className="casca__link">
          Limpar
        </Link>
        <Botao type="submit">Buscar</Botao>
      </div>
    </form>
  );
}
