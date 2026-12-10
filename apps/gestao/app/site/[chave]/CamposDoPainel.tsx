"use client";

/**
 * Os campos de uma página do site, desenhados a partir do modelo (packages/dominio/src/site-cms-comum.ts): texto, foto
 * com texto alternativo, link, sim ou não, listas e grupos que se repetem (com Subir, Descer e Tirar) e blocos da
 * página livre; desde a E25.5 também escolha, dia, dia e hora, categoria e produtos do cardápio (a lista vem do
 * catálogo do site: só o que o site mostra). Nenhuma regra mora aqui: o servidor confere tudo de novo na gravação e na publicação.
 */
import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { Botao, Icone } from "@erp/interface";
import { MARCAS, type Campo as CampoDoModelo, type CampoTexto, type Campos, type FotoUsada } from "@erp/dominio/site-cms";
import type { CatalogoDoCardapio, FotoDaBiblioteca } from "@erp/dominio";
import { AreaDeTexto, Campo, Grupo, Marcador, Selecao } from "../../Campo";
import { enderecoDaFoto } from "../BibliotecaDeFotos";

type Mudar = (v: unknown) => void;

/**
 * O que os campos precisam da tela: escolher uma foto da biblioteca, saber a descrição das fotos já usadas e, nas
 * páginas com categoria ou produtos (Cardápio no site), o catálogo do site (nulo enquanto carrega).
 */
export const ContextoDosCampos = createContext<{
  escolherFoto: (aoEscolher: (f: FotoDaBiblioteca) => void) => void;
  fotos: Map<string, FotoDaBiblioteca>;
  catalogo: CatalogoDoCardapio | null;
}>({
  escolherFoto: () => undefined,
  fotos: new Map(),
  catalogo: null,
});

/** O valor de um campo vazio (para acrescentar um item ou um bloco). */
export function valorVazio(c: CampoDoModelo): unknown {
  switch (c.tipo) {
    case "texto":
    case "link":
    case "data":
    case "datahora":
    case "categoria":
      return "";
    case "escolha":
      return Object.keys(c.opcoes)[0] ?? "";
    case "produtos":
      return [];
    case "foto":
      return null;
    case "simnao":
      return false;
    case "lista":
      return Array.from({ length: c.min }, () => "");
    case "grupo":
      return vazioDosCampos(c.campos);
    case "repetir":
      return Array.from({ length: c.min }, () => vazioDosCampos(c.campos));
    case "blocos":
      return [];
  }
}
export function vazioDosCampos(campos: Campos): Record<string, unknown> {
  return Object.fromEntries(Object.entries(campos).map(([k, c]) => [k, valorVazio(c)]));
}

const LISTA_DE_MARCAS = Object.keys(MARCAS)
  .slice(0, 6)
  .map((m) => `{${m}}`)
  .join(", ");

function explicacaoDoTexto(c: CampoTexto, valor: string): string {
  const tamanho = `${valor.length} de ${c.max} letras.`;
  return [c.ajuda, tamanho, c.formato ? "" : `Pode usar marcas como ${LISTA_DE_MARCAS}: o site troca pelo valor.`].filter(Boolean).join(" ");
}

function TextoDoPainel({ c, valor, aoMudar }: { c: CampoTexto; valor: string; aoMudar: Mudar }) {
  const comum = {
    rotulo: c.rotulo,
    value: valor,
    maxLength: c.max,
    explicacao: explicacaoDoTexto(c, valor),
    exemplo: (c.linhas ?? 1) > 1 ? "Uma ideia por parágrafo. Deixe uma linha em branco para começar outro parágrafo." : "Café, almoço e brasa no mesmo balcão.",
  };
  if ((c.linhas ?? 1) > 1) return <AreaDeTexto {...comum} rows={Math.min(c.linhas ?? 4, 8)} onChange={(e) => aoMudar(e.target.value)} />;
  return <Campo {...comum} onChange={(e) => aoMudar(e.target.value)} />;
}

function FotoDoPainel({ rotulo, valor, aoMudar, opcional = false }: { rotulo: string; valor: FotoUsada | null; aoMudar: Mudar; opcional?: boolean }) {
  const { escolherFoto, fotos } = useContext(ContextoDosCampos);
  const info = valor ? fotos.get(valor.codigo) : undefined;
  return (
    <div className="cms-campo-foto" data-testid="campo-foto">
      <span className="erp-campo__rotulo">{rotulo}</span>
      <div className="cms-campo-foto__linha">
        {valor ? <img src={enderecoDaFoto(valor.codigo)} alt="" width={info?.largura ?? 640} height={info?.altura ?? 800} loading="lazy" /> : <span className="cms-campo-foto__vazia">Nenhuma foto escolhida</span>}
        <Botao variante="secundario" onClick={() => escolherFoto((f) => aoMudar({ codigo: f.codigo, alt: valor?.alt?.trim() ? valor.alt : f.descricao }))}>
          {valor ? "Trocar foto" : "Escolher foto"}
        </Botao>
        {opcional && valor && (
          <Botao variante="secundario" onClick={() => aoMudar(null)}>
            Tirar foto
          </Botao>
        )}
      </div>
      {valor && (
        <Campo
          rotulo={`Texto alternativo (${rotulo.toLowerCase()})`}
          value={valor.alt}
          maxLength={160}
          onChange={(e) => aoMudar({ ...valor, alt: e.target.value })}
          explicacao="O que aparece na foto, para quem não vê (o leitor de tela lê). Sem ele, a página não pode ser publicada."
          exemplo="Hambúrguer com cheddar e bacon, com batatas fritas"
        />
      )}
    </div>
  );
}

function BotoesDoItem({ nome, i, total, mover, tirar }: { nome: string; i: number; total: number; mover?: (de: number, para: number) => void; tirar?: (i: number) => void }) {
  return (
    <span className="cms-item__botoes">
      {mover && (
        <>
          <button type="button" className="cms-botao-icone" aria-label={`Subir ${nome} ${i + 1}`} disabled={i === 0} onClick={() => mover(i, i - 1)}>
            <Icone nome="subir" />
          </button>
          <button type="button" className="cms-botao-icone" aria-label={`Descer ${nome} ${i + 1}`} disabled={i === total - 1} onClick={() => mover(i, i + 1)}>
            <Icone nome="descer" />
          </button>
        </>
      )}
      {tirar && (
        <button type="button" className="cms-botao-icone" aria-label={`Tirar ${nome} ${i + 1}`} onClick={() => tirar(i)}>
          <Icone nome="fechar" />
        </button>
      )}
    </span>
  );
}

const mover = <T,>(lista: T[], de: number, para: number): T[] => {
  const nova = [...lista];
  const [x] = nova.splice(de, 1);
  nova.splice(para, 0, x!);
  return nova;
};

/** Um campo do modelo, com o editor do tipo dele. */
export function EditorDoCampo({ c, valor, aoMudar, rotulo }: { c: CampoDoModelo; valor: unknown; aoMudar: Mudar; rotulo?: string }) {
  const nome = rotulo ?? c.rotulo;
  const id = useId();
  switch (c.tipo) {
    case "texto":
      return <TextoDoPainel c={{ ...c, rotulo: nome }} valor={typeof valor === "string" ? valor : ""} aoMudar={aoMudar} />;
    case "foto":
      return <FotoDoPainel rotulo={nome} valor={(valor as FotoUsada | null) ?? null} aoMudar={aoMudar} opcional={c.opcional} />;
    case "link":
      return (
        <Campo
          rotulo={nome}
          value={typeof valor === "string" ? valor : ""}
          maxLength={300}
          onChange={(e) => aoMudar(e.target.value)}
          explicacao={`Uma página do site começando com "/" (ex.: /cardapio) ou um link https:// completo.${c.opcional ? " Pode ficar vazio." : ""} Link para página que não está no ar impede a publicação.`}
          exemplo="/para-empresas#orcamento"
        />
      );
    case "escolha":
      return (
        <Selecao
          rotulo={nome}
          value={typeof valor === "string" ? valor : ""}
          onChange={(e) => aoMudar(e.target.value)}
          opcoes={Object.entries(c.opcoes).map(([v, texto]) => ({ valor: v, texto }))}
          explicacao={c.ajuda ?? "Escolha uma das opções."}
          exemplo={Object.values(c.opcoes)[0] ?? ""}
        />
      );
    case "data":
      return (
        <Campo
          rotulo={nome}
          type="date"
          value={typeof valor === "string" ? valor : ""}
          onChange={(e) => aoMudar(e.target.value)}
          explicacao={c.ajuda ?? "O dia, no calendário."}
          exemplo="19/12/2026"
        />
      );
    case "datahora":
      return (
        <Campo
          rotulo={nome}
          type="datetime-local"
          step={60}
          value={typeof valor === "string" ? valor : ""}
          onChange={(e) => aoMudar(e.target.value)}
          explicacao={c.ajuda ?? "Dia e hora no horário da loja (Juiz de Fora)."}
          exemplo="24/12/2026 às 18:00"
        />
      );
    case "categoria":
      return <CategoriaDoPainel c={c} rotulo={nome} valor={typeof valor === "string" ? valor : ""} aoMudar={aoMudar} />;
    case "produtos":
      return <ProdutosDoPainel c={c} rotulo={nome} valor={Array.isArray(valor) ? (valor as number[]) : []} aoMudar={aoMudar} />;
    case "simnao":
      return <Marcador rotulo={nome} checked={valor === true} onChange={(e) => aoMudar(e.target.checked)} explicacao={c.ajuda ?? "Marque para ligar."} exemplo="Marcado: aparece o selo." />;
    case "lista": {
      const itens = Array.isArray(valor) ? (valor as string[]) : [];
      const mudarItem = (i: number, v: unknown) => aoMudar(itens.map((x, j) => (j === i ? v : x)));
      return (
        <Grupo legenda={nome} explicacao={c.ajuda ?? `De ${c.min} a ${c.max} ${c.nomeDoItem}s, na ordem em que aparecem.`} exemplo={`Use Subir e Descer para mudar a ordem dos ${c.nomeDoItem}s.`} className="cms-grupo">
          <ol className="cms-itens">
            {itens.map((x, i) => (
              <li key={i} className="cms-item cms-item--linha">
                <TextoDoPainel c={{ ...c.item, rotulo: `${c.item.rotulo} ${i + 1}` }} valor={x} aoMudar={(v) => mudarItem(i, v)} />
                <BotoesDoItem nome={c.nomeDoItem} i={i} total={itens.length} mover={(de, para) => aoMudar(mover(itens, de, para))} tirar={itens.length > c.min ? (j) => aoMudar(itens.filter((_, k) => k !== j)) : undefined} />
              </li>
            ))}
          </ol>
          {itens.length < c.max && (
            <Botao variante="secundario" onClick={() => aoMudar([...itens, ""])}>
              <Icone nome="mais" />
              Acrescentar {c.nomeDoItem}
            </Botao>
          )}
        </Grupo>
      );
    }
    case "grupo": {
      const v = (valor && typeof valor === "object" ? valor : {}) as Record<string, unknown>;
      return (
        <fieldset className="cms-grupo" aria-describedby={c.ajuda ? `${id}-ajuda` : undefined}>
          <legend>{nome}</legend>
          {c.ajuda && (
            <p id={`${id}-ajuda`} className="cms-nota">
              {c.ajuda}
            </p>
          )}
          <CamposDoGrupo campos={c.campos} valor={v} aoMudar={aoMudar} />
        </fieldset>
      );
    }
    case "repetir": {
      const itens = Array.isArray(valor) ? (valor as Record<string, unknown>[]) : [];
      const fixo = c.min === c.max;
      const mudarItem = (i: number, v: unknown) => aoMudar(itens.map((x, j) => (j === i ? v : x)));
      return (
        <fieldset className="cms-grupo" aria-describedby={`${id}-ajuda`}>
          <legend>{nome}</legend>
          <p id={`${id}-ajuda`} className="cms-nota">
            {c.ajuda ?? (fixo ? `São ${c.max} ${c.nomeDoItem}s, nesta ordem (o desenho da página pede essa quantidade).` : `De ${c.min} a ${c.max} ${c.nomeDoItem}s. Use Subir e Descer para mudar a ordem.`)}
          </p>
          <ol className="cms-itens">
            {itens.map((x, i) => (
              <li key={i} className="cms-item">
                <div className="cms-item__topo">
                  <span className="cms-item__nome">
                    {c.nomeDoItem.charAt(0).toUpperCase() + c.nomeDoItem.slice(1)} {i + 1}
                  </span>
                  {!fixo && <BotoesDoItem nome={c.nomeDoItem} i={i} total={itens.length} mover={(de, para) => aoMudar(mover(itens, de, para))} tirar={itens.length > c.min ? (j) => aoMudar(itens.filter((_, k) => k !== j)) : undefined} />}
                </div>
                <CamposDoGrupo campos={c.campos} valor={x} aoMudar={(v) => mudarItem(i, v)} />
              </li>
            ))}
          </ol>
          {!fixo && itens.length < c.max && (
            <Botao variante="secundario" onClick={() => aoMudar([...itens, vazioDosCampos(c.campos)])}>
              <Icone nome="mais" />
              Acrescentar {c.nomeDoItem}
            </Botao>
          )}
        </fieldset>
      );
    }
    case "blocos":
      return <EditorDeBlocos c={c} valor={valor} aoMudar={aoMudar} rotulo={nome} />;
  }
}

/** Uma categoria do cardápio do site. A que não está mais no site continua na lista, marcada (a conferência avisa). */
function CategoriaDoPainel({ c, rotulo, valor, aoMudar }: { c: Extract<CampoDoModelo, { tipo: "categoria" }>; rotulo: string; valor: string; aoMudar: Mudar }) {
  const { catalogo } = useContext(ContextoDosCampos);
  const lista = catalogo?.categorias ?? [];
  const opcoes = [
    ...(c.opcional || !valor ? [{ valor: "", texto: c.opcional ? "Nenhuma" : "Escolha a categoria" }] : []),
    ...(valor && !lista.some((x) => x.slug === valor) ? [{ valor, texto: catalogo ? `${valor} (não está no site agora)` : valor }] : []),
    ...lista.map((x) => ({ valor: x.slug, texto: x.nome })),
  ];
  return (
    <Selecao
      rotulo={rotulo}
      value={valor}
      onChange={(e) => aoMudar(e.target.value)}
      opcoes={opcoes}
      explicacao={c.ajuda ?? (catalogo ? "As categorias que o site mostra agora (vêm do cadastro de produtos)." : "Carregando as categorias do site...")}
      exemplo="Hambúrgueres"
    />
  );
}

/**
 * Produtos do cardápio do site, na ordem escolhida (Subir, Descer, Tirar), acrescentados por uma lista. Guarda o id do
 * produto (mudar o nome não desfaz a escolha); a tela mostra o nome.
 */
function ProdutosDoPainel({ c, rotulo, valor, aoMudar }: { c: Extract<CampoDoModelo, { tipo: "produtos" }>; rotulo: string; valor: number[]; aoMudar: Mudar }) {
  const { catalogo } = useContext(ContextoDosCampos);
  const produtos = catalogo?.produtos ?? [];
  const categorias = new Map((catalogo?.categorias ?? []).map((x) => [x.slug, x.nome]));
  const nomeDe = (id: number) => {
    const p = produtos.find((x) => x.id === id);
    return p ? `${p.nome} (${categorias.get(p.categoria) ?? p.categoria})` : catalogo ? `Produto que não está no site agora (n.º ${id})` : "Carregando...";
  };
  const livres = produtos.filter((p) => !valor.includes(p.id));
  const [novo, setNovo] = useState("");
  const escolhido = livres.some((p) => String(p.id) === novo) ? novo : String(livres[0]?.id ?? "");
  return (
    <Grupo legenda={rotulo} explicacao={c.ajuda ?? `No máximo ${c.max}.`} exemplo="Escolha na lista e toque em Acrescentar produto." className="cms-grupo">
      {valor.length === 0 ? (
        <p className="hor-vazio">Nenhum produto escolhido.</p>
      ) : (
        <ol className="cms-itens" data-testid="produtos-escolhidos">
          {valor.map((id, i) => (
            <li key={id} className="cms-item cms-item--linha">
              <span className="cms-item__nome">{nomeDe(id)}</span>
              <BotoesDoItem nome="produto" i={i} total={valor.length} mover={(de, para) => aoMudar(mover(valor, de, para))} tirar={(j) => aoMudar(valor.filter((_, k) => k !== j))} />
            </li>
          ))}
        </ol>
      )}
      {valor.length < c.max && livres.length > 0 && (
        <div className="cms-blocos__novo">
          <Selecao
            rotulo={`Produto para acrescentar (${rotulo.toLowerCase()})`}
            value={escolhido}
            onChange={(e) => setNovo(e.target.value)}
            opcoes={livres.map((p) => ({ valor: String(p.id), texto: `${p.nome} (${categorias.get(p.categoria) ?? p.categoria})` }))}
            explicacao="Os produtos que o site mostra agora (vêm do cadastro)."
            exemplo="X-Bacon (Hambúrgueres)"
          />
          <Botao variante="secundario" onClick={() => escolhido && aoMudar([...valor, Number(escolhido)])}>
            <Icone nome="mais" />
            Acrescentar produto
          </Botao>
        </div>
      )}
      {!catalogo && <p className="cms-nota">Carregando os produtos do site...</p>}
    </Grupo>
  );
}

function EditorDeBlocos({ c, valor, aoMudar, rotulo }: { c: Extract<CampoDoModelo, { tipo: "blocos" }>; valor: unknown; aoMudar: Mudar; rotulo: string }) {
  const blocos = Array.isArray(valor) ? (valor as ({ tipo: string } & Record<string, unknown>)[]) : [];
  const tipos = Object.entries(c.tipos);
  const [novo, setNovo] = useState(tipos[0]![0]);
  const mudarBloco = (i: number, v: unknown) => aoMudar(blocos.map((x, j) => (j === i ? { ...(v as object), tipo: x.tipo } : x)));
  return (
    <div className="cms-blocos" data-testid="blocos">
      <p className="cms-nota">{c.ajuda}</p>
      {blocos.length === 0 && <p className="hor-vazio">Nenhum bloco ainda. Escolha o tipo e toque em Acrescentar bloco.</p>}
      <ol className="cms-itens">
        {blocos.map((b, i) => {
          const t = c.tipos[b.tipo];
          if (!t) return null;
          return (
            <li key={i} className="cms-item" data-testid={`bloco-${i + 1}`}>
              <div className="cms-item__topo">
                <span className="cms-item__nome">
                  Bloco {i + 1}: {t.rotulo}
                </span>
                <BotoesDoItem nome="bloco" i={i} total={blocos.length} mover={(de, para) => aoMudar(mover(blocos, de, para))} tirar={(j) => aoMudar(blocos.filter((_, k) => k !== j))} />
              </div>
              <CamposDoGrupo campos={t.campos} valor={b} aoMudar={(v) => mudarBloco(i, v)} />
            </li>
          );
        })}
      </ol>
      {blocos.length < c.max && (
        <div className="cms-blocos__novo">
          <Selecao
            rotulo="Tipo do bloco novo"
            value={novo}
            onChange={(e) => setNovo(e.target.value)}
            opcoes={tipos.map(([valor, t]) => ({ valor, texto: t.rotulo }))}
            explicacao={`Texto, foto, galeria, cartões, perguntas ou botão. No máximo ${c.max} blocos em ${rotulo.toLowerCase()}.`}
            exemplo="Texto para contar o evento; Botão para levar ao cardápio."
          />
          <Botao variante="secundario" onClick={() => aoMudar([...blocos, { tipo: novo, ...vazioDosCampos(c.tipos[novo]!.campos) }])}>
            <Icone nome="mais" />
            Acrescentar bloco
          </Botao>
        </div>
      )}
    </div>
  );
}

/** Os campos de um grupo (ou de um item que se repete), um embaixo do outro. */
export function CamposDoGrupo({ campos, valor, aoMudar }: { campos: Campos; valor: Record<string, unknown>; aoMudar: Mudar }): ReactNode {
  return (
    <div className="cms-campos">
      {Object.entries(campos).map(([k, c]) => (
        <EditorDoCampo key={k} c={c} valor={valor[k]} aoMudar={(v) => aoMudar({ ...valor, [k]: v })} />
      ))}
    </div>
  );
}
