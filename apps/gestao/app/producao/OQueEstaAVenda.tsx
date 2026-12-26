"use client";

/**
 * "O que está à venda agora" na tela Produção (E12, RC-09, decisão 0033). Cada produto da loja com a
 * situação que o servidor calculou (estoque, "acabou" e horário). A cozinheira toca em "Acabou" quando
 * o produto acaba de verdade, mesmo que o sistema mostre saldo: ele sai de todos os canais e quem cuida
 * da área recebe o aviso para contar. "Voltou" devolve a decisão ao estoque. O servidor confere quem
 * pode (só a cozinheira) em cada toque. A lista se atualiza sozinha a cada 30 segundos.
 * Lista padrão dentro de um bloco do painel (decisão 0042, parte 12b): visões Todos e Com aviso com a contagem, busca
 * sem acento, situação com a palavra, carregando e erro com "Tentar de novo"; no celular, cartões.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import type { LinhaDoPainelDeVenda } from "@erp/dominio";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  NomeQueAbre,
  TabelaPadrao,
  usarCelular,
  type ColunaDaLista,
} from "../lista-padrao";
import { BlocoDoPainel } from "../painel/Painel";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

const ATUALIZAR_A_CADA_MS = 30_000;
const ID_DA_LISTA = "lista-a-venda";

const SITUACAO: Record<LinhaDoPainelDeVenda["situacao"], { texto: string; situacao: Situacao }> = {
  disponivel: { texto: "À venda", situacao: "ok" },
  ultimas: { texto: "Últimas unidades", situacao: "atencao" },
  esgotado: { texto: "Esgotado no estoque", situacao: "urgente" },
  acabou: { texto: "Acabou", situacao: "urgente" },
  fora_do_horario: { texto: "Fora do horário", situacao: "inativo" },
};

export function OQueEstaAVenda({ podeMarcar }: { podeMarcar: boolean }) {
  const [lista, setLista] = useState<LinhaDoPainelDeVenda[] | null>(null);
  const [erro, setErro] = useState("");
  const [feito, setFeito] = useState("");
  const [busca, setBusca] = useState("");
  const [so, setSo] = useState<"todos" | "fora">("todos");
  const [ocupado, setOcupado] = useState<number | null>(null);
  const celular = usarCelular();

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    const r = await chamar<LinhaDoPainelDeVenda[]>("/api/producao/venda");
    if (!vale()) return;
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, [novaLeitura]);

  useEffect(() => {
    void carregar();
    const relogio = setInterval(() => void carregar(), ATUALIZAR_A_CADA_MS);
    return () => clearInterval(relogio);
  }, [carregar]);

  async function marcar(l: LinhaDoPainelDeVenda, acao: "acabou" | "voltou") {
    setOcupado(l.produtoId);
    setFeito("");
    const r = await chamar(`/api/producao/${acao}`, "POST", { produtoId: l.produtoId });
    setOcupado(null);
    if (!r.ok) return setErro(r.mensagem);
    setFeito(acao === "acabou" ? `"${l.nome}" saiu de todos os canais. Quem cuida do estoque recebeu o aviso para contar.` : `"${l.nome}" voltou: o estoque decide de novo.`);
    await carregar();
  }

  const todos = lista ?? [];
  const achados = todos.filter((l) => achaNaBusca(busca, l.nome, l.categoria));
  const fora = (l: LinhaDoPainelDeVenda) => l.situacao !== "disponivel";
  const visiveis = so === "fora" ? achados.filter(fora) : achados;

  const selo = (l: LinhaDoPainelDeVenda) => (
    <SeloDeSituacao situacao={SITUACAO[l.situacao].situacao} data-testid="situacao-de-venda">
      {SITUACAO[l.situacao].texto}
    </SeloDeSituacao>
  );
  const detalhe = (l: LinhaDoPainelDeVenda) =>
    [
      l.porcoes !== null && l.situacao !== "acabou" ? `O estoque dá para ${l.porcoes === 1 ? "1 porção" : `${l.porcoes} porções`}.` : null,
      l.acabou ? `Marcado por ${l.acabou.por} em ${formatarDataHora(l.acabou.em)}.` : null,
    ]
      .filter(Boolean)
      .join(" ");
  const botao = (l: LinhaDoPainelDeVenda) =>
    podeMarcar &&
    (l.acabou ? (
      <Botao variante="secundario" disabled={ocupado === l.produtoId} aria-label={`Voltou: ${l.nome}`} onClick={() => void marcar(l, "voltou")}>
        Voltou
      </Botao>
    ) : (
      <Botao variante="secundario" disabled={ocupado === l.produtoId} aria-label={`Acabou: ${l.nome}`} onClick={() => void marcar(l, "acabou")}>
        Acabou
      </Botao>
    ));

  const colunas: ColunaDaLista<LinhaDoPainelDeVenda>[] = [
    { id: "produto", titulo: "Produto", fixa: true, celula: (l) => <NomeQueAbre nome={l.nome} rotulo={l.nome} detalhe={l.categoria} /> },
    { id: "situacao", titulo: "Situação", celula: selo },
    { id: "detalhe", titulo: "Estoque e quem marcou", celula: (l) => <span className="lp-suave">{detalhe(l)}</span> },
    ...(podeMarcar ? [{ id: "acao", titulo: "Acabou ou voltou", tituloOculto: true, alinhar: "fim" as const, celula: botao }] : []),
  ];
  const propsDaLinha = (l: LinhaDoPainelDeVenda) => ({ "data-testid": `venda-${l.nome}` });

  return (
    <BlocoDoPainel id="venda" titulo="O que está à venda agora" testid="o-que-esta-a-venda" className="prod-bloco prod-venda">
      <p className="hor-secao__intro">
        O sistema tira do cardápio sozinho o que o estoque não cobre. Se acabar de verdade antes, toque em &quot;Acabou&quot;: o produto sai do
        salão e do delivery na hora.
      </p>
      {lista && erro && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {feito && (
        <Aviso tipo="sucesso" data-testid="venda-feito">
          {feito}
        </Aviso>
      )}
      {todos.length > 0 && (
        <>
          <BarraDaLista>
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar produto à venda" exemplo="Buscar, ex.: frango" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Quais produtos mostrar"
            controla={ID_DA_LISTA}
            atual={so}
            aoEscolher={(v) => setSo(v as "todos" | "fora")}
            visoes={[
              { id: "todos", nome: "Todos", contagem: achados.length },
              { id: "fora", nome: "Com aviso", contagem: achados.filter(fora).length },
            ]}
          />
        </>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={lista ? "" : erro}
        textoCarregando="Carregando o que está à venda…"
        aoTentarDeNovo={() => void carregar()}
        vazio={
          !lista
            ? null
            : todos.length === 0
              ? "Nenhum produto à venda. Quem cuida dos cadastros ativa os produtos em Cadastros, Produtos."
              : visiveis.length === 0
                ? so === "fora" && !busca.trim()
                  ? "Tudo à venda agora."
                  : `Nenhum produto com "${busca.trim()}".`
                : null
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Produtos da loja"
            id={ID_DA_LISTA}
            linhas={visiveis}
            chave={(l) => l.produtoId}
            propsDaLinha={propsDaLinha}
            cartao={(l) => (
              <CartaoQueAbre titulo={l.nome} rotulo={l.nome} lado={selo(l)} depois={botao(l) || undefined}>
                <span className="lp-suave">{[l.categoria + ".", detalhe(l)].filter(Boolean).join(" ")}</span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao rotulo="Produtos da loja" id={ID_DA_LISTA} colunas={colunas} linhas={visiveis} chave={(l) => l.produtoId} ordem={null} aoOrdenar={() => {}} propsDaLinha={propsDaLinha} />
          </div>
        )}
      </EstadoDaLista>
    </BlocoDoPainel>
  );
}
