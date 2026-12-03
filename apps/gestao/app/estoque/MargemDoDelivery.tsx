"use client";

/**
 * Margem do delivery do item (E12, RC-09, decisão 0033), dentro do detalhe do item: quanto do estoque
 * o delivery deixa de lado (o estoque do sistema é teórico; o online não pode vender o que talvez não
 * exista). A loja não desconta. Só quem cuida das compras vê e muda; o servidor confere de novo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { consulta, qtd } from "./comum";

type Ref = { ingredienteId: number } | { preparoId: number };
type Margem = { quantidade: string; por: string | null; em: string | null };

export function MargemDoDelivery({ refDoItem, unidade }: { refDoItem: Ref; unidade: string }) {
  const chaveDaRef = JSON.stringify(refDoItem);
  const [margem, setMargem] = useState<Margem | null>(null);
  const [erro, setErro] = useState("");
  const [feito, setFeito] = useState("");
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar<Margem>(`/api/estoque/margem${consulta(JSON.parse(chaveDaRef) as Record<string, number>)}`);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setErro("");
    setMargem(r.dados);
  }, [chaveDaRef]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function gravar(e: React.FormEvent) {
    e.preventDefault();
    const texto = valor.trim().replace(",", ".");
    if (!/^\d{1,9}(\.\d{1,4})?$/.test(texto)) return setErro(`Escreva a margem em ${unidade}, só com números (0 tira a margem).`);
    setOcupado(true);
    const r = await chamar<{ quantidade: string }>("/api/estoque/margem", "POST", { ...refDoItem, quantidade: texto });
    setOcupado(false);
    if (!r.ok) return setErro(r.mensagem);
    setEditando(false);
    setFeito("Margem salva. O delivery já vende com ela.");
    await carregar();
  }

  return (
    <section className="est-bloco" aria-labelledby="est-margem" data-testid="margem-do-delivery">
      <h3 id="est-margem">Margem do delivery</h3>
      <p className="hor-secao__intro">O delivery deixa esta quantidade de lado e só vende o resto. A loja não desconta: quem está no salão vê a cozinha.</p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {feito && (
        <Aviso tipo="sucesso" data-testid="margem-salva">
          {feito}
        </Aviso>
      )}
      {margem && !editando && (
        <>
          <p className="est-linha__texto" data-testid="margem-atual">
            {margem.quantidade === "0" ? "Sem margem: o delivery vende tudo o que está livre." : `Segura ${qtd(margem.quantidade, unidade)} para a loja.`}
            {margem.por && margem.em && ` Mudou por último: ${margem.por}, ${formatarDataHora(margem.em)}.`}
          </p>
          <Botao
            variante="secundario"
            onClick={() => {
              setFeito("");
              setValor(margem.quantidade === "0" ? "" : margem.quantidade.replace(".", ","));
              setEditando(true);
            }}
          >
            Mudar margem
          </Botao>
        </>
      )}
      {editando && (
        <form onSubmit={(e) => void gravar(e)} className="est-form">
          <Campo
            rotulo={`Margem (${unidade})`}
            explicacao="Quanto deste item o delivery deixa de lado. Use 0 para tirar a margem."
            exemplo={unidade === "un" ? "4" : "500"}
            inputMode="decimal"
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            required
          />
          <div className="est-acoes">
            <Botao type="submit" disabled={ocupado}>
              Salvar margem
            </Botao>
            <Botao type="button" variante="secundario" onClick={() => setEditando(false)}>
              Cancelar
            </Botao>
          </div>
        </form>
      )}
    </section>
  );
}
