"use client";

/**
 * Gaveta (lista padrão, decisão 0042, parte 11b) para criar ou editar um prêmio: nome, pontos para trocar, descrição e produto (opcional,
 * só produtos em uso; o atual aparece mesmo desativado, marcado). Grava em POST /api/clube/premios
 * (sem id cria, com id altera). A tela confere o básico; quem decide é o servidor.
 */
import { useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { PONTOS_DO_PREMIO_MAXIMO, type Premio } from "@erp/dominio/clube";
import { textoDaReferencia } from "@erp/dominio/clube-premios";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { inteiroDoTexto, type PainelDoClube } from "./contas";
import { TC } from "./textos";

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      {TC.premio.cancelar}
    </Botao>
  );
}

/** Produtos para escolher: os em uso e, se for o caso, o já escolhido (mesmo desativado). */
export function opcoesDeProduto(produtos: PainelDoClube["produtos"], atual: number | null, vazio: string) {
  return [
    { valor: "", texto: vazio },
    ...produtos
      .filter((p) => p.ativo || p.id === atual)
      .map((p) => ({ valor: String(p.id), texto: p.ativo ? p.nome : TC.premio.desativadoNaLista(p.nome) })),
  ];
}

export function JanelaDoPremio({
  premio,
  produtos,
  pontos: referencias,
  aoFechar,
  aoSalvo,
}: {
  premio?: Premio;
  produtos: PainelDoClube["produtos"];
  /** O valor de referência e os preços do delivery (parte 4 da 0072): só para a sugestão de pontos. */
  pontos?: PainelDoClube["pontos"];
  aoFechar: () => void;
  aoSalvo: (p: Premio, criado: boolean) => void;
}) {
  const [sujo, setSujo] = useState(false);
  const [nome, setNome] = useState(premio?.nome ?? "");
  const [pontos, setPontos] = useState(premio ? String(premio.pontos) : "");
  const [descricao, setDescricao] = useState(premio?.descricao ?? "");
  const [produto, setProduto] = useState(premio?.produtoId ? String(premio.produtoId) : "");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const idDoForm = useId();
  const precoDoProduto = produto ? referencias?.precos.find((p) => String(p.produtoId) === produto) : undefined;
  const sugestao =
    precoDoProduto && precoDoProduto.sugestao !== null && referencias?.referencia
      ? TC.premio.sugestao(precoDoProduto.sugestao, textoDosCentavos(precoDoProduto.precoCentavos), textoDaReferencia(referencias.referencia))
      : null;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (nome.trim().length < 2) return setErro(TC.premio.erroNome);
    const n = inteiroDoTexto(pontos, 1, PONTOS_DO_PREMIO_MAXIMO);
    if (n === null) return setErro(TC.premio.erroPontos);
    setGravando(true);
    const r = await chamar<Premio>("/api/clube/premios", "POST", {
      ...(premio ? { id: premio.id } : {}),
      nome: nome.trim(),
      pontos: n,
      descricao: descricao.trim(),
      produtoId: produto ? Number(produto) : null,
    });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoSalvo(r.dados, !premio);
  }

  return (
    <JanelaModal
      titulo={premio ? TC.premio.editar(premio.nome) : TC.premio.novo}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{premio ? "Editar prêmio" : TC.premio.novo}</span>
          {premio && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{premio.nome}</span>
              <span className="cad-gaveta__sub">{TC.pontos.pontosDoPremio(premio.pontos)}</span>
            </span>
          )}
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-premio"
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando}>
            <Icone nome="ok" />
            {premio ? TC.premio.salvar : TC.premio.criar}
          </Botao>
        </>
      }
    >
      <BotaoExemplos />
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
          <Campo rotulo={TC.premio.nome} explicacao={TC.premio.nomeAjuda} exemplo={TC.premio.nomeExemplo} value={nome} maxLength={60} autoComplete="off" required onChange={(e) => setNome(e.target.value)} />
          <Campo rotulo={TC.premio.pontos} explicacao={TC.premio.pontosAjuda} exemplo={TC.premio.pontosExemplo} value={pontos} inputMode="numeric" maxLength={7} autoComplete="off" className="linha-editavel__numero" onChange={(e) => setPontos(e.target.value)} />
          <AreaDeTexto rotulo={TC.premio.descricao} explicacao={TC.premio.descricaoAjuda} exemplo={TC.premio.descricaoExemplo} value={descricao} maxLength={200} rows={2} onChange={(e) => setDescricao(e.target.value)} />
          <Selecao
            rotulo={TC.premio.produto}
            explicacao={TC.premio.produtoAjuda}
            exemplo={TC.premio.produtoExemplo}
            opcoes={opcoesDeProduto(produtos, premio?.produtoId ?? null, TC.premio.nenhumProduto)}
            value={produto}
            onChange={(e) => setProduto(e.target.value)}
          />
          {sugestao && (
            <p className="clube__previa-frase" data-testid="sugestao-de-pontos">
              {sugestao}
            </p>
          )}
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
