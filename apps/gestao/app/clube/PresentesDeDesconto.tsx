"use client";

/**
 * Aba "Presentes", parte de baixo: os PRESENTES DE DESCONTO EM PRODUTO (decisão 0072, parte 6a; migração 0107). Os sócios
 * (e o programador) criam um presente que dá um percentual em 1 unidade de um produto, ou de um produto de uma categoria, até
 * uma data (de hoje a 90 dias). Nunca valor em reais (H45): a tela nem tem esse campo. O presente não muda depois: para mudar,
 * encerre e crie outro. A lista mostra quantos membros já usaram (só o número). Grava em POST /api/clube/presentes-desconto
 * e /encerrar; o servidor confere a permissão e as regras de novo.
 */
import { useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { percentualDoTexto } from "@erp/dominio/clube";
import { PRAZO_MAXIMO_DO_PRESENTE_DIAS, textoDoPresenteDeDesconto, type AlvoDoPresente, type PresenteDeDesconto } from "@erp/dominio/clube-presentes";
import { chamar } from "../chamar";
import { Campo, Selecao } from "../Campo";
import type { PainelDoClube } from "./contas";
import { opcoesDeProduto } from "./JanelaDoPremio";
import type { PropsDaAba } from "./TelaDoClube";

export const TP = {
  titulo: "Presentes de desconto em produto",
  intro:
    "Um desconto em porcentagem em 1 unidade de um produto (ou de um produto de uma categoria), para todos os membros, uma vez por pessoa, até a data escolhida. Só num pedido para retirar na loja, nunca na entrega. Não soma com o desconto do Clube: vale o maior. Nunca em reais.",
  nome: "Nome do presente",
  nomeAjuda: "O membro vê este nome na conta e no carrinho. De 2 a 60 letras.",
  nomeExemplo: "Presente de Natal.",
  alvo: "Vale em",
  alvoAjuda: "Um produto só, ou qualquer produto de uma categoria (entra o de maior preço no pedido).",
  alvoExemplo: "Um produto: X-Burger. Uma categoria: Hambúrgueres.",
  noProduto: "Um produto",
  naCategoria: "Uma categoria",
  produto: "Produto",
  produtoAjuda: "Só aparecem os produtos em uso.",
  produtoExemplo: "X-Burger.",
  escolhaProduto: "Escolha o produto",
  categoria: "Categoria",
  categoriaAjuda: "Só aparecem as categorias em uso.",
  categoriaExemplo: "Hambúrgueres.",
  escolhaCategoria: "Escolha a categoria",
  percentual: "Desconto (%)",
  percentualAjuda: "De 0,01 a 100% do preço de 1 unidade. 100% = a unidade sai sem custo (o membro precisa pedir pelo menos 1 outro item pago). Pode ter vírgula.",
  percentualExemplo: "20 (vinte por cento); 100 (um grátis).",
  ate: "Vale até",
  ateAjuda: `O último dia (até o fim do dia, no relógio da loja). De hoje até ${PRAZO_MAXIMO_DO_PRESENTE_DIAS} dias à frente.`,
  ateExemplo: "31/12.",
  previa: "O membro vai ver",
  criar: "Criar presente",
  criado: "Presente criado. Os membros já veem na conta.",
  encerrar: "Encerrar",
  encerrado: "Presente encerrado. Quem já usou não perde nada.",
  simEncerrar: "Sim, encerrar",
  voltar: "Voltar",
  motivo: "Motivo (opcional)",
  motivoAjuda: "Até 120 letras. Não escreva dados pessoais.",
  motivoExemplo: "Acabou o produto da promoção.",
  confirmarEncerrar: (nome: string) => `Encerrar o presente "${nome}"? Ninguém mais vai poder usar (quem já usou não perde nada).`,
  vazio: "Nenhum presente de desconto ainda.",
  situacao: { valendo: "Valendo", encerrado: "Encerrado", vencido: "Vencido" } as const,
  linha: (texto: string, ate: string, usos: number) => `${texto}. Até ${ate}. Usado por ${usos} ${usos === 1 ? "membro" : "membros"}.`,
  erroNome: "Escreva o nome do presente (de 2 a 60 letras).",
  erroAlvo: "Escolha o produto ou a categoria.",
  erroPercentual: "Desconto de 0,01 a 100%.",
  erroData: "Escolha até quando o presente vale.",
};

const diaNaTela = (dia: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : dia;
};

export function PresentesDeDesconto({ painel, podeGerenciar, avisar, recarregar }: Pick<PropsDaAba, "painel" | "podeGerenciar" | "avisar" | "recarregar">) {
  const lista = painel.presentesDeDesconto ?? [];
  return (
    <section className="hor-secao" aria-labelledby="presentes-desconto-titulo" data-testid="presentes-de-desconto">
      <h2 className="hor-secao__titulo" id="presentes-desconto-titulo">
        {TP.titulo}
      </h2>
      <p className="hor-secao__intro">{TP.intro}</p>
      {podeGerenciar && <NovoPresente painel={painel} avisar={avisar} recarregar={recarregar} />}
      {lista.length === 0 ? (
        <p className="hor-vazio">{TP.vazio}</p>
      ) : (
        <ul className="hor-cats clube__lista" data-testid="lista-presentes-de-desconto">
          {lista.map((p) => (
            <LinhaDoPresente key={p.id} presente={p} podeGerenciar={podeGerenciar} avisar={avisar} recarregar={recarregar} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LinhaDoPresente({ presente: p, podeGerenciar, avisar, recarregar }: { presente: PresenteDeDesconto } & Pick<PropsDaAba, "podeGerenciar" | "avisar" | "recarregar">) {
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [motivo, setMotivo] = useState("");
  async function encerrar() {
    setGravando(true);
    const r = await chamar("/api/clube/presentes-desconto/encerrar", "POST", { id: p.id, ...(motivo.trim() ? { motivo: motivo.trim() } : {}) });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    avisar(TP.encerrado);
    await recarregar();
  }
  return (
    <li className="hor-cats__item" data-testid={`presente-de-desconto-${p.id}`}>
      <article className="hor-cat">
        <header className="hor-cat__cabeca">
          <h3 className="hor-cat__nome">{p.nome}</h3>
          <SeloDeSituacao situacao={p.situacao === "valendo" ? "ok" : "inativo"}>{TP.situacao[p.situacao]}</SeloDeSituacao>
        </header>
        <p className="clube__previa-frase">{TP.linha(textoDoPresenteDeDesconto(p, p.nomeDoAlvo), diaNaTela(p.valeAteDia), p.usos)}</p>
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
        {podeGerenciar && p.situacao === "valendo" && !confirmando && (
          <div className="hor-secao__botoes">
            <Botao variante="secundario" onClick={() => setConfirmando(true)}>
              {TP.encerrar}
            </Botao>
          </div>
        )}
        {podeGerenciar && p.situacao === "valendo" && confirmando && (
          <div className="hor-form" data-testid="confirmar-encerrar">
            <p>{TP.confirmarEncerrar(p.nome)}</p>
            <Campo rotulo={TP.motivo} explicacao={TP.motivoAjuda} exemplo={TP.motivoExemplo} value={motivo} maxLength={120} autoComplete="off" onChange={(e) => setMotivo(e.target.value)} />
            <div className="hor-secao__botoes">
              <Botao variante="secundario" onClick={() => setConfirmando(false)} disabled={gravando}>
                {TP.voltar}
              </Botao>
              <Botao variante="secundario" onClick={() => void encerrar()} disabled={gravando}>
                {TP.simEncerrar}
              </Botao>
            </div>
          </div>
        )}
      </article>
    </li>
  );
}

function NovoPresente({ painel, avisar, recarregar }: { painel: PainelDoClube } & Pick<PropsDaAba, "avisar" | "recarregar">) {
  const [nome, setNome] = useState("");
  const [alvo, setAlvo] = useState<AlvoDoPresente>("produto");
  const [produto, setProduto] = useState("");
  const [categoria, setCategoria] = useState("");
  const [pct, setPct] = useState("");
  const [ate, setAte] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const pb = percentualDoTexto(pct);
  const nomeDoAlvo =
    alvo === "produto" ? (painel.produtos.find((x) => String(x.id) === produto)?.nome ?? null) : (painel.categorias.find((x) => String(x.id) === categoria)?.nome ?? null);
  const previa = pb !== null && pb >= 1 && nomeDoAlvo ? textoDoPresenteDeDesconto({ alvo, percentualPb: pb }, nomeDoAlvo) : null;

  async function criar() {
    setErro("");
    const n = nome.trim();
    if (n.length < 2 || n.length > 60) return setErro(TP.erroNome);
    if ((alvo === "produto" && !produto) || (alvo === "categoria" && !categoria)) return setErro(TP.erroAlvo);
    if (pb === null || pb < 1) return setErro(TP.erroPercentual);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ate)) return setErro(TP.erroData);
    setGravando(true);
    const r = await chamar("/api/clube/presentes-desconto", "POST", {
      nome: n,
      alvo,
      ...(alvo === "produto" ? { produtoId: Number(produto) } : { categoriaId: Number(categoria) }),
      percentualPb: pb,
      valeAte: ate,
    });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    setNome("");
    setPct("");
    setAte("");
    avisar(TP.criado);
    await recarregar();
  }

  return (
    <div className="hor-form" data-testid="novo-presente-de-desconto">
      <Campo rotulo={TP.nome} explicacao={TP.nomeAjuda} exemplo={TP.nomeExemplo} value={nome} maxLength={60} autoComplete="off" onChange={(e) => setNome(e.target.value)} />
      <Selecao
        rotulo={TP.alvo}
        explicacao={TP.alvoAjuda}
        exemplo={TP.alvoExemplo}
        opcoes={[
          { valor: "produto", texto: TP.noProduto },
          { valor: "categoria", texto: TP.naCategoria },
        ]}
        value={alvo}
        onChange={(e) => setAlvo(e.target.value as AlvoDoPresente)}
      />
      {alvo === "produto" ? (
        <Selecao rotulo={TP.produto} explicacao={TP.produtoAjuda} exemplo={TP.produtoExemplo} opcoes={opcoesDeProduto(painel.produtos, null, TP.escolhaProduto)} value={produto} onChange={(e) => setProduto(e.target.value)} />
      ) : (
        <Selecao
          rotulo={TP.categoria}
          explicacao={TP.categoriaAjuda}
          exemplo={TP.categoriaExemplo}
          opcoes={[{ valor: "", texto: TP.escolhaCategoria }, ...painel.categorias.filter((c) => c.ativo).map((c) => ({ valor: String(c.id), texto: c.nome }))]}
          value={categoria}
          onChange={(e) => setCategoria(e.target.value)}
        />
      )}
      <div className="linha-editavel__numeros">
        <Campo rotulo={TP.percentual} explicacao={TP.percentualAjuda} exemplo={TP.percentualExemplo} value={pct} inputMode="decimal" maxLength={6} autoComplete="off" className="linha-editavel__numero" onChange={(e) => setPct(e.target.value)} />
        <Campo rotulo={TP.ate} explicacao={TP.ateAjuda} exemplo={TP.ateExemplo} type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
      </div>
      {previa && (
        <p className="clube__previa-frase" data-testid="previa-presente-de-desconto">
          {TP.previa}: {previa}
        </p>
      )}
      <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      <div className="hor-secao__botoes">
        <Botao variante="secundario" onClick={() => void criar()} disabled={gravando}>
          {TP.criar}
        </Botao>
      </div>
    </div>
  );
}
