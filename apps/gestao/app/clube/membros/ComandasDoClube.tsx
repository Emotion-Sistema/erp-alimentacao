"use client";

/**
 * "Comandas do Clube", a visão da aba dos sócios (decisão 0072, ajuste 5c; H109 aprovada pelo responsável em 25/12/2026 com o
 * teto de 2, H153). Responsável: "deve-se haver um registro para os sócios saberem qual horário foi, se usou desconto de
 * funcionário, valor pago, e quantidade de pontos recebido". Uma linha por comanda (mesa ou balcão) em que um membro foi
 * identificado pelo código, ou pediu pelo app no QR Code da mesa (parte 5e: uma linha por celular, as que ganham pontos): a hora
 * do sistema, quem digitou (ou o celular), onde, o desconto do Clube e o que o caixa lançou, o valor pago e os pontos. Filtros:
 * o dia e quem digitou. Só consulta; cada abertura vai para a auditoria pelo servidor. O CPF e as alergias nunca aparecem.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { textoDosPontosDaComanda, TEXTO_DAS_COMANDAS_DO_CLUBE, type ComandaDoClube, type ComandasDoClube as Resposta } from "@erp/dominio/clube-membros";
import { Campo } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import {
  BarraDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";

const ID_DA_LISTA = "lista-de-comandas-do-clube";
/** "14:05" (a hora e os minutos, no relógio da loja). */
const hora = (iso: string) => formatarDataHora(iso).slice(-8, -3);

/** O selo dos pontos: recebidos (ok), a definir (info), sem pontos (atenção no limite do dia; inativo nos outros). */
export function SeloDosPontos({ c }: { c: ComandaDoClube }) {
  const situacao = c.situacaoDosPontos === "recebidos" ? "ok" : c.situacaoDosPontos === "a_definir" ? "info" : c.situacaoDosPontos === "limite_do_dia" ? "atencao" : "inativo";
  return <SeloDeSituacao situacao={situacao}>{textoDosPontosDaComanda(c)}</SeloDeSituacao>;
}

/** "Clube E-MOTION (app na mesa): R$ 4,55", "Funcionário (Rui), 15%" e os prêmios do Clube trocados, ou "Nenhum". */
export function textoDoDescontoDaComanda(c: ComandaDoClube): string {
  const partes = [c.descontoDoClubeCentavos > 0 ? `Clube E-MOTION (app na mesa): ${reais(c.descontoDoClubeCentavos)}` : null, c.desconto, c.premios > 0 ? `${c.premios} ${c.premios === 1 ? "prêmio" : "prêmios"} do Clube (${c.pontosTrocados} pontos)` : null].filter(Boolean);
  return partes.length ? partes.join("; ") : "Nenhum";
}

/** Quem identificou: a pessoa da equipe, ou o celular da mesa ("Pelo app no celular (QR Code da mesa): Ana"). */
export function quemNaComanda(c: ComandaDoClube): string {
  const quem = c.origem === "mesa" && c.celular ? `${c.porQuem}: ${c.celular}` : c.porQuem;
  // M2 da revisão do PR 419: a conta é de alguém da equipe (no QR da mesa, usada fora do serviço).
  return c.contaDeFuncionario ? `${quem} (conta de funcionário)` : quem;
}

export function textoDoValorPago(c: ComandaDoClube): string {
  if (c.valorPagoCentavos === null) return "Conta ainda não paga";
  return c.naContaDe ? `${reais(c.valorPagoCentavos)} (na conta de ${c.naContaDe})` : reais(c.valorPagoCentavos);
}

export function ComandasDoClube({ aoAbrirMembro }: { aoAbrirMembro: (contaId: number) => boolean }) {
  // O dia no campo e o dia pedido ao servidor (vazio: hoje, que o servidor devolve e o campo mostra sem ler de novo).
  const [dia, setDia] = useState("");
  const [diaPedido, setDiaPedido] = useState("");
  const [pessoa, setPessoa] = useState("");
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState("");
  const [ordem, setOrdem] = useState<Ordem>(null);
  const celular = usarCelular();

  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErro("");
      setDados(null);
      const r = await chamar<Resposta>("/api/clube/membros/comandas", "POST", {
        ...(diaPedido ? { dia: diaPedido } : {}),
        ...(pessoa ? { porUsuarioId: Number(pessoa) } : {}),
      });
      if (!vivo()) return;
      if (r.ok && r.dados) {
        setDados(r.dados);
        setDia(r.dados.dia);
      } else setErro(r.mensagem);
    },
    [diaPedido, pessoa],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const abrir = (c: ComandaDoClube) => (c.membro ? () => void aoAbrirMembro(c.contaId) : undefined);
  const colunas: ColunaDaLista<ComandaDoClube>[] = [
    {
      id: "hora",
      titulo: "Hora",
      fixa: true,
      celula: (c) => hora(c.identificadaEm),
      ordenar: (c) => c.identificadaEm,
    },
    {
      id: "membro",
      titulo: "Membro",
      celula: (c) => (
        <NomeQueAbre
          nome={c.membro ?? `Conta apagada (nº ${c.contaId})`}
          rotulo={`Abrir a ficha de ${c.membro ?? "membro"}`}
          aoAbrir={abrir(c)}
          detalhe={`Conta nº ${c.contaId}`}
        />
      ),
      ordenar: (c) => c.membro ?? "",
    },
    {
      id: "onde",
      titulo: "Onde",
      celula: (c) => `${c.onde} (pedido ${c.pedidoId})`,
      ordenar: (c) => c.pedidoId,
    },
    {
      id: "quem",
      titulo: "Quem digitou",
      celula: (c) => (
        <>
          {quemNaComanda(c)}
          {c.tiradaEm && (
            <span className="lp-suave">
              {" "}
              (tirado por {c.tiradaPor} às {hora(c.tiradaEm)})
            </span>
          )}
        </>
      ),
      ordenar: (c) => c.porQuem,
    },
    {
      id: "desconto",
      titulo: "Desconto",
      celula: (c) => (c.descontoDeFuncionario ? <SeloDeSituacao situacao="atencao">{textoDoDescontoDaComanda(c)}</SeloDeSituacao> : textoDoDescontoDaComanda(c)),
      ordenar: (c) => textoDoDescontoDaComanda(c),
    },
    {
      id: "valor",
      titulo: "Valor pago",
      celula: (c) => textoDoValorPago(c),
      ordenar: (c) => c.valorPagoCentavos,
    },
    {
      id: "pontos",
      titulo: "Pontos",
      celula: (c) => <SeloDosPontos c={c} />,
      ordenar: (c) => c.pontos,
    },
  ];
  const linhas = ordenarLinhas(dados?.comandas ?? [], colunas, ordem);
  const propsDaLinha = (c: ComandaDoClube) => ({
    "data-testid": `comanda-do-clube-${c.chave}`,
  });

  return (
    <section aria-label="Comandas do Clube" data-testid="comandas-do-clube">
      <p className="lp-suave">{TEXTO_DAS_COMANDAS_DO_CLUBE}</p>
      <BarraDaLista>
        <Campo
          rotulo="Dia"
          explicacao="As comandas identificadas neste dia (no relógio da loja). Começa no dia de hoje."
          exemplo="25/12/2026 mostra as comandas do Natal."
          type="date"
          value={dia}
          onChange={(e) => {
            setDia(e.target.value);
            // Só lê de novo com um dia inteiro (o campo vazio no meio da digitação não vira "hoje").
            if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDiaPedido(e.target.value);
          }}
          data-testid="dia-das-comandas"
        />
        <ChipDeFiltro
          rotulo="Quem digitou"
          todosTexto="Toda a equipe"
          opcoes={(dados?.pessoas ?? []).map((p) => ({
            valor: String(p.usuarioId),
            texto: p.nome,
          }))}
          valor={pessoa}
          aoMudar={setPessoa}
        />
      </BarraDaLista>
      {dados?.cortada && <Aviso tipo="atencao">O dia tem comandas demais: a lista mostra só as mais recentes. Filtre por quem digitou.</Aviso>}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!dados && !erro}
        erro={erro}
        textoCarregando="Carregando as comandas…"
        aoTentarDeNovo={() => void carregar()}
        vazio={dados && dados.comandas.length === 0 ? "Nenhuma comanda com membro do Clube neste dia. Escolha outro dia." : null}
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Comandas do Clube"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(c) => c.chave}
            propsDaLinha={propsDaLinha}
            cartao={(c) => (
              <CartaoQueAbre
                titulo={`${hora(c.identificadaEm)}: ${c.membro ?? `Conta apagada (nº ${c.contaId})`}`}
                rotulo={`Abrir a ficha de ${c.membro ?? "membro"}`}
                aoAbrir={abrir(c)}
                lado={<SeloDosPontos c={c} />}
              >
                <span className="lp-suave">
                  {c.onde} (pedido {c.pedidoId}); {c.origem === "mesa" ? quemNaComanda(c) : `digitou ${c.porQuem}`}. Desconto: {textoDoDescontoDaComanda(c)}. {textoDoValorPago(c)}.
                </span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Comandas do Clube"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(c) => c.chave}
              ordem={ordem}
              aoOrdenar={setOrdem}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
    </section>
  );
}
