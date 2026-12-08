"use client";

/**
 * Filtros do Histórico de pedidos (RC-17) na gaveta (decisão 0042, "Telas faltantes"; antes, o formulário no alto da tela): os
 * campos de digitar de antes (período, número, cliente, mesa, produto, horário e valor), com a ajuda recolhida no "?". Canal,
 * atendente e cozinha são chips na barra; a situação é a aba. "Filtrar" põe tudo no endereço, como o "Buscar" de antes (dá
 * para guardar ou mandar o link); o domínio valida de novo e a lista mostra a recusa (ex.: "Data inválida.").
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import { Botao } from "@erp/interface";
import { AjudaRecolhida, BotaoExemplos, Campo } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { FILTROS_DA_GAVETA, type FiltroDaGaveta } from "./comum";

type Valores = Record<FiltroDaGaveta, string>;

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

export function FiltrosDoHistorico({
  valores,
  foco,
  aoFechar,
  aoFiltrar,
}: {
  /** Os filtros do endereço, como vieram (só os da gaveta são usados). */
  valores: Record<string, string>;
  /** Por onde a gaveta foi aberta: o chip do período (foco no "De") ou "Mais filtros" (foco no número). */
  foco: "periodo" | "mais";
  aoFechar: () => void;
  aoFiltrar: (campos: Record<FiltroDaGaveta, string | null>) => void;
}) {
  const [v, setV] = useState<Valores>(() => Object.fromEntries(FILTROS_DA_GAVETA.map((k) => [k, valores[k] ?? ""])) as Valores);
  const [sujo, setSujo] = useState(false);
  const id = useId();
  const idDoForm = `${id}-form`;
  // A gaveta já pôs o foco no primeiro campo (o "De"); vindo de "Mais filtros", o foco vai para o número.
  useEffect(() => {
    if (foco === "mais") document.getElementById(`${id}-numero`)?.focus();
  }, [foco, id]);

  const campo = (k: FiltroDaGaveta) => ({ id: `${id}-${k}`, name: k, value: v[k], onChange: (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value })) });
  function enviar(e: FormEvent) {
    e.preventDefault();
    aoFiltrar(Object.fromEntries(FILTROS_DA_GAVETA.map((k) => [k, v[k].trim() || null])) as Record<FiltroDaGaveta, string | null>);
  }

  return (
    <JanelaModal
      titulo="Filtros do histórico"
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="gaveta-dos-filtros"
      rodape={
        <>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm}>
            Filtrar
          </Botao>
        </>
      }
    >
      <p className="cad-gaveta__intro">Sem data, a busca mostra os pedidos de hoje; com o número do pedido e sem data, procura em todos os dias.</p>
      <BotaoExemplos />
      <AjudaRecolhida>
        <form id={idDoForm} className="hist-form" onSubmit={enviar} noValidate aria-label="Filtros da busca">
          <div className="hist-form__dupla">
            <Campo rotulo="De" type="date" {...campo("de")} explicacao="Primeiro dia da busca." exemplo="01/12/2026" />
            <Campo rotulo="Até" type="date" {...campo("ate")} explicacao="Último dia da busca." exemplo="04/12/2026" />
          </div>
          <Campo rotulo="Número do pedido" inputMode="numeric" {...campo("numero")} explicacao="O número que aparece na comanda." exemplo="1234" />
          <Campo rotulo="Cliente" maxLength={40} {...campo("cliente")} explicacao="Nome do cliente no balcão ou na mesa (pode ser só um pedaço)." exemplo="Ana" />
          <Campo rotulo="Mesa" inputMode="numeric" {...campo("mesa")} explicacao="Número da mesa no mapa." exemplo="7" />
          <Campo rotulo="Produto" maxLength={60} {...campo("produto")} explicacao="Pedidos que tiveram este produto." exemplo="X-Salada" />
          <div className="hist-form__dupla">
            <Campo rotulo="Aberto a partir das" type="time" {...campo("horaDe")} explicacao="Hora em que o pedido foi aberto, a partir de." exemplo="12:00" />
            <Campo rotulo="Aberto até as" type="time" {...campo("horaAte")} explicacao="Hora em que o pedido foi aberto, até." exemplo="14:30" />
          </div>
          <div className="hist-form__dupla">
            <Campo rotulo="Valor a partir de (R$)" inputMode="decimal" {...campo("valorDe")} explicacao="Valor do que foi enviado, a partir de." exemplo="50,00" />
            <Campo rotulo="Valor até (R$)" inputMode="decimal" {...campo("valorAte")} explicacao="Valor do que foi enviado, até." exemplo="120,00" />
          </div>
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
