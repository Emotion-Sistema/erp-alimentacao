"use client";

/** Dividir a conta entre as pessoas. Passo da gaveta da conta (JanelaDaConta). */
import { useId, useState, type FormEvent } from "react";
import { Botao } from "@erp/interface";
import { partesPorPagador, reais, type ContaNoCaixa } from "@erp/dominio/caixa";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { novaChave } from "../../atendimento/acoes-do-pedido";
import { NoRodape } from "./rodape-da-gaveta";

/**
 * Dividir (RC-20 §5b): a conta inteira em partes iguais entre as pessoas da lista, ou cada item entre
 * quem o caixa marcar (partes iguais). Por porcentagem ou valor: o servidor aceita; a tela mostra a
 * divisão em partes iguais (o caso do dia a dia).
 */
export function FormularioDeDividir({ conta, aoMudar, aoVoltar }: { conta: ContaNoCaixa; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const iniciais = conta.pagadores.map((p) => p.pagador).filter((p) => p !== "Mesa");
  const [pessoas, setPessoas] = useState<string[]>(iniciais.length >= 2 ? iniciais : ["Pessoa 1", "Pessoa 2"]);
  const [novo, setNovo] = useState("");
  const [modo, setModo] = useState<"iguais" | "itens">("iguais");
  const [porItem, setPorItem] = useState<Record<number, string[]>>(() =>
    Object.fromEntries(conta.linhas.map((l) => [l.itemId, l.cliente && l.cliente !== "Mesa" ? [l.cliente] : []])),
  );
  const [erro, setErro] = useState("");
  const [chave, setChave] = useState(() => novaChave("caixa-dividir"));
  const idDoForm = useId();

  /** As regras como estão na tela (para a prévia; incompletas ficam de fora). */
  function regrasDaTela(): { itemId: number | null; modo: "iguais"; pagadores: string[]; pesos: null }[] {
    if (pessoas.length === 0) return [];
    if (modo === "iguais") return [{ itemId: null, modo: "iguais", pagadores: pessoas, pesos: null }];
    return conta.linhas
      .map((l) => ({ itemId: l.itemId, modo: "iguais" as const, pagadores: pessoas.filter((p) => (porItem[l.itemId] ?? []).includes(p)), pesos: null }))
      .filter((r) => r.pagadores.length > 0);
  }

  function acrescentar() {
    const n = novo.trim();
    if (!n || pessoas.some((p) => p.toLowerCase() === n.toLowerCase())) return;
    setPessoas([...pessoas, n]);
    setNovo("");
  }

  async function dividir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (pessoas.length < 1) return setErro("Diga quem paga.");
    let regras: { itemId: number | null; modo: "iguais"; pagadores: string[]; pesos: null }[];
    if (modo === "iguais") regras = [{ itemId: null, modo: "iguais", pagadores: pessoas, pesos: null }];
    else {
      const faltando = conta.linhas.find((l) => pessoas.filter((p) => (porItem[l.itemId] ?? []).includes(p)).length === 0);
      if (faltando) return setErro(`Marque quem paga ${faltando.produto}.`);
      regras = conta.linhas.map((l) => ({ itemId: l.itemId, modo: "iguais", pagadores: pessoas.filter((p) => (porItem[l.itemId] ?? []).includes(p)), pesos: null }));
    }
    const r = await chamar<ContaNoCaixa>("/api/caixa/dividir", "POST", { pedidoId: conta.pedidoId, regras, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-dividir"));
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, "Conta dividida.");
  }

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void dividir(e)} data-testid="formulario-dividir">
      <h3>Dividir a conta</h3>
      <p className="hor-secao__intro">Os centavos que sobram vão um de cada vez para os primeiros da lista. Quem já pagou não fica com parte menor.</p>
      <div className="balcao-chips" role="group" aria-label="Como dividir">
        <button type="button" className="balcao-chip" aria-pressed={modo === "iguais"} onClick={() => setModo("iguais")}>
          A conta em partes iguais
        </button>
        <button type="button" className="balcao-chip" aria-pressed={modo === "itens"} onClick={() => setModo("itens")}>
          Cada item entre quem consumiu
        </button>
      </div>
      <ul className="cx-lista" data-testid="pessoas">
        {pessoas.map((p) => (
          <li key={p}>
            {p}{" "}
            <button type="button" className="np-item__link" aria-label={`Tirar ${p}`} onClick={() => setPessoas(pessoas.filter((x) => x !== p))}>
              Tirar
            </button>
          </li>
        ))}
      </ul>
      <Campo
        rotulo="Acrescentar pessoa"
        explicacao="Um nome para cada pessoa que vai pagar."
        exemplo="Ana"
        maxLength={40}
        value={novo}
        onChange={(e) => setNovo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            acrescentar();
          }
        }}
        data-testid="nova-pessoa"
      />
      <Botao variante="secundario" onClick={acrescentar}>
        Acrescentar
      </Botao>
      {modo === "itens" && (
        <table className="cx-conta" data-testid="dividir-itens">
          <tbody>
            {conta.linhas.map((l) => (
              <tr key={l.itemId}>
                <td>
                  {l.quantidade}x {l.produto} ({reais(l.totalCentavos)})
                </td>
                <td>
                  {pessoas.map((p) => (
                    <label key={p} className="cx-marca">
                      <input
                        type="checkbox"
                        checked={(porItem[l.itemId] ?? []).includes(p)}
                        onChange={(e) =>
                          setPorItem({ ...porItem, [l.itemId]: e.target.checked ? [...(porItem[l.itemId] ?? []), p] : (porItem[l.itemId] ?? []).filter((x) => x !== p) })
                        }
                      />{" "}
                      {p}
                    </label>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Previa conta={conta} regras={regrasDaTela()} />
      <NoRodape erro={erro}>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" form={idDoForm} data-testid="confirmar-dividir">
          Dividir
        </Botao>
      </NoRodape>
    </form>
  );
}

/** Cada parte antes de confirmar (RC-20 §5b), pela mesma conta do servidor. */
function Previa({ conta, regras }: { conta: ContaNoCaixa; regras: { itemId: number | null; modo: "iguais"; pagadores: string[]; pesos: null }[] }) {
  if (regras.length === 0) return null;
  const r = partesPorPagador(conta.linhas, regras, conta.desconto?.centavos ?? 0, conta.servicoCentavos, conta.pagamentos);
  return (
    <div className="cx-previa" data-testid="previa-divisao" aria-live="polite">
      <strong>Fica assim:</strong>{" "}
      {r.pagadores.map((p, i) => (
        <span key={p.pagador}>
          {i > 0 ? "; " : ""}
          {p.pagador} {reais(p.totalCentavos)}
        </span>
      ))}
    </div>
  );
}
