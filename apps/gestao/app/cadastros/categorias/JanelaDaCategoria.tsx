"use client";

/**
 * Gaveta da categoria (decisão 0042, parte 11a): criar ou editar (nome, descrição e posição no cardápio) e o horário
 * próprio de cada canal. Grava em /api/cadastros/categorias, como antes; a posição só vai se a pessoa mudou (editar o
 * nome não desfaz a ordem que outra pessoa mudou).
 *
 * Abas: **Dados** e **Horário** (a mesma grade de 7 dias da tela de horários, que grava na hora pelo botão dela, como
 * no cartão de antes). Quem não gerencia cadastros abre só para ver: os dados em texto e o horário para ler
 * (`horarios.podeMudar`). O "Salvar" do rodapé é o botão forte e só aparece na aba Dados (na aba Horário o forte é o
 * da grade). O servidor confere tudo de novo.
 */
import { useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { NOME_DO_CANAL, textoDaSituacao, type Canal } from "@erp/dominio/horarios";
import { chamar } from "../../chamar";
import { AjudaRecolhida, AreaDeTexto, Campo, Marcador } from "../../Campo";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { PosicaoNaLista, type ItemDaLista } from "../PosicaoNaLista";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { AbasDoCanal } from "../horarios/AbasDoCanal";
import { GradeDeVenda } from "../horarios/GradeDeVenda";
import type { Categoria, Horarios } from "../horarios/contas";
import type { Gravar } from "../horarios/usarHorarios";
import { TC } from "./textos";

type Aba = "dados" | "horario";

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      {TC.janela.cancelar}
    </Botao>
  );
}

export function JanelaDaCategoria({
  categoria,
  itens,
  podeGerenciar,
  horarios,
  gravar,
  avisar,
  aoFechar,
  aoSalvo,
}: {
  /** Sem ela, cria uma nova. */
  categoria?: Categoria;
  /** As categorias ativas, na ordem da lista (para escolher a posição). */
  itens: ItemDaLista[];
  /** `cadastros.gerenciar`: sem ela, a gaveta só mostra. */
  podeGerenciar: boolean;
  horarios: Horarios | null;
  gravar: Gravar;
  avisar: (texto: string) => void;
  aoFechar: () => void;
  aoSalvo: (c: Categoria, criada: boolean) => void;
}) {
  const prefixo = useId().replace(/:/g, "");
  const idDoForm = `${prefixo}-form`;
  const [aba, setAba] = useState<Aba>("dados");
  const [canal, setCanal] = useState<Canal>("loja");
  const [sujo, setSujo] = useState(false);
  /** O horário de um canal foi mexido e ainda não gravado (a grade grava pelo botão dela). */
  const [horarioMudou, setHorarioMudou] = useState(false);
  const [nome, setNome] = useState(categoria?.nome ?? "");
  const [descricao, setDescricao] = useState(categoria?.descricao ?? "");
  const [depois, setDepois] = useState(categoria?.podeFicarParaDepois ?? false);
  const [esconder, setEsconder] = useState(categoria?.esconderOnlineCom == null ? "" : String(categoria.esconderOnlineCom));
  const indice = categoria ? itens.findIndex((i) => i.id === categoria.id) : -1;
  const posicaoInicial = indice >= 0 ? indice + 1 : itens.filter((i) => i.id !== categoria?.id).length + 1;
  const [posicao, setPosicao] = useState(posicaoInicial);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const agora = categoria ? horarios?.agora.categorias.find((x) => x.categoriaId === categoria.id) : undefined;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (nome.trim().length < 2) {
      setAba("dados");
      return setErro(TC.janela.faltaNome);
    }
    const esconderNumero = esconder.trim() === "" ? null : Number(esconder);
    if (esconderNumero !== null && (!Number.isInteger(esconderNumero) || esconderNumero < 1 || esconderNumero > 99)) {
      setAba("dados");
      return setErro(TC.janela.esconderErro);
    }
    setGravando(true);
    const r = await chamar<Categoria>("/api/cadastros/categorias", "POST", {
      ...(categoria ? { id: categoria.id } : {}),
      nome: nome.trim(),
      descricao: descricao.trim() || null,
      podeFicarParaDepois: depois,
      esconderOnlineCom: esconderNumero,
      // Categoria desativada não entra na lista: a posição só vale para as ativas.
      // Só manda a posição se a pessoa mudou (ou é novo): editar o nome não desfaz a ordem que outra pessoa mudou.
      ...(!categoria || (categoria.ativo && posicao !== posicaoInicial) ? { posicao } : {}),
    });
    setGravando(false);
    if (!r.ok || !r.dados) {
      setAba("dados");
      return setErro(r.mensagem);
    }
    aoSalvo(r.dados, !categoria);
  }

  const abas = categoria
    ? [
        { id: "dados", nome: TC.janela.abas.dados },
        { id: "horario", nome: TC.janela.abas.horario },
      ]
    : [{ id: "dados", nome: TC.janela.abas.dados }];
  const titulo = !categoria ? TC.janela.nova : podeGerenciar ? TC.janela.editar(categoria.nome) : TC.janela.ver(categoria.nome);
  const situacaoAgora = agora && categoria?.ativo && (
    <div className="cad-gaveta__agora" data-testid="situacao-da-categoria">
      {(["loja", "delivery"] as const).map((k) => (
        <SeloDeSituacao key={k} situacao={agora[k].aberta ? "ok" : "inativo"}>
          {TC.cartao.situacao(NOME_DO_CANAL[k], textoDaSituacao(agora[k], k))}
        </SeloDeSituacao>
      ))}
    </div>
  );

  return (
    <JanelaModal
      titulo={titulo}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{!categoria ? TC.janela.olhoNova : podeGerenciar ? TC.janela.olhoEditar : TC.janela.olhoVer}</span>
          {categoria && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{categoria.nome}</span>
              <span className="cad-gaveta__sub">{categoria.ativo && indice >= 0 ? TC.cartao.posicao(indice + 1) : TC.lista.desativada}</span>
            </span>
          )}
        </>
      }
      topo={abas.length > 1 ? <AbasDaGaveta abas={abas} atual={aba} aoEscolher={(a) => setAba(a as Aba)} prefixo={prefixo} /> : undefined}
      rodape={
        podeGerenciar ? (
          <>
            <div className="lp-gaveta-erro" aria-live="polite">
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
            </div>
            <BotaoCancelar />
            {aba === "dados" && (
              <Botao type="submit" form={idDoForm} disabled={gravando}>
                <Icone nome="ok" />
                {categoria ? TC.janela.salvar : TC.janela.criar}
              </Botao>
            )}
          </>
        ) : undefined
      }
      sujo={sujo || horarioMudou}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-categoria"
    >
      <PainelDaAba id="dados" atual={aba} prefixo={prefixo}>
        {podeGerenciar ? (
          <AjudaRecolhida>
            <form id={idDoForm} className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
              <Campo rotulo={TC.janela.nome} explicacao={TC.janela.nomeAjuda} exemplo={TC.janela.nomeExemplo} value={nome} maxLength={40} onChange={(e) => setNome(e.target.value)} required autoComplete="off" />
              <AreaDeTexto rotulo={TC.janela.descricao} explicacao={TC.janela.descricaoAjuda} exemplo={TC.janela.descricaoExemplo} value={descricao} maxLength={300} rows={2} onChange={(e) => setDescricao(e.target.value)} />
              {(!categoria || categoria.ativo) && <PosicaoNaLista feminino rotulo={TC.janela.posicao} itens={itens} atualId={categoria?.id} nomeDoAtual={nome.trim()} posicao={posicao} aoMudar={setPosicao} />}
              <Marcador rotulo={TC.janela.depois} explicacao={TC.janela.depoisAjuda} exemplo={TC.janela.depoisExemplo} checked={depois} onChange={(e) => setDepois(e.target.checked)} data-testid="categoria-depois" />
              <Campo
                rotulo={TC.janela.esconder}
                explicacao={TC.janela.esconderAjuda}
                exemplo={TC.janela.esconderExemplo}
                value={esconder}
                inputMode="numeric"
                maxLength={2}
                onChange={(e) => setEsconder(e.target.value.replace(/[^0-9]/g, ""))}
                autoComplete="off"
                data-testid="categoria-esconder"
              />
            </form>
          </AjudaRecolhida>
        ) : (
          categoria && (
            <dl className="cad-gaveta__dados">
              <dt>{TC.janela.nome}</dt>
              <dd>{categoria.nome}</dd>
              <dt>{TC.janela.descricao}</dt>
              <dd>{categoria.descricao ?? TC.lista.semDescricao}</dd>
              <dt>{TC.janela.posicao}</dt>
              <dd>{categoria.ativo && indice >= 0 ? TC.cartao.posicao(indice + 1) : TC.lista.desativada}</dd>
              <dt>{TC.janela.depois}</dt>
              <dd>{categoria.podeFicarParaDepois ? "Sim" : "Não"}</dd>
              <dt>{TC.janela.esconder}</dt>
              <dd>{categoria.esconderOnlineCom ?? TC.janela.esconderVazio}</dd>
            </dl>
          )
        )}
        {categoria && (
          <div className="cad-gaveta__bloco">
            <strong>{TC.janela.situacaoAgora}</strong>
            {categoria.ativo ? situacaoAgora : <span>{TC.janela.foraDoCardapio}</span>}
          </div>
        )}
      </PainelDaAba>
      {categoria && (
        <PainelDaAba id="horario" atual={aba} prefixo={prefixo}>
          {/* A grade grava pelo botão dela (como no cartão de antes). Ela mesma diz se há mudança não gravada
              (`aoMudar`): então fechar pergunta antes; depois de gravar, fecha sem perguntar. */}
          <div
            className="cad-gaveta__horario"
            onInput={(e) => e.stopPropagation()}
            onChange={(e) => e.stopPropagation()}
          >
            {!categoria.ativo ? (
              <p>{TC.janela.horarioDesativada}</p>
            ) : !horarios ? (
              <p>{TC.pagina.carregando}</p>
            ) : (
              <>
                <p className="hor-secao__intro">{horarios.podeMudar ? TC.janela.horarioIntro : TC.pagina.soLerHorario}</p>
                <AbasDoCanal canal={canal} aoTrocar={setCanal}>
                  <GradeDeVenda
                    key={canal}
                    canal={canal}
                    categoriaId={categoria.id}
                    alvo={`de ${categoria.nome} ${canal === "delivery" ? "no delivery" : "na loja"}`}
                    horarios={horarios}
                    podeMudar={horarios.podeMudar}
                    gravar={gravar}
                    avisar={avisar}
                    aoMudar={setHorarioMudou}
                  />
                </AbasDoCanal>
              </>
            )}
          </div>
        </PainelDaAba>
      )}
    </JanelaModal>
  );
}
