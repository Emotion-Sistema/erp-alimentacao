/**
 * Peças do cardápio (E25.2): faixa "Aberto agora", linhas e cartões de produto, abas das categorias,
 * busca e filtros. Só mostra o que a vitrine entrega (nunca custo, saldo ou quantidade). Sem sacola,
 * sem "Fazer pedido", sem "Leve junto": o pedido pelo site chega na E26.
 */
import type { ReactNode } from "react";
import { CATEGORIA_DO_ALMOCO, FOTO_PADRAO_DA_CATEGORIA, hora, type Turno } from "../conteudo";
import { situacaoAgora, type Situacao } from "./agora";
import { EnviarAoMudar } from "./EnviarAoMudar";
import type { CategoriaDaVitrine, PaginaComPreco, PrecoDaVitrine, ProdutoDaVitrine, Vitrine } from "./vitrine";
import type { ProdutoDoSite, VitrineDoSite } from "./vitrine-do-site";

export const linkDaCategoria = (slug: string) => `/cardapio/${slug}`;
export const linkDoProduto = (p: Pick<ProdutoDaVitrine, "categoria" | "slug">) => `/cardapio/${p.categoria}/${p.slug}`;
export const linkDaFoto = (p: ProdutoDaVitrine) => (p.foto ? `/cardapio-foto/${p.slug}?v=${p.foto.versao}` : null);

const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
/** "R$ 23,50" ou "a partir de R$ 23,50". Dinheiro em centavos (inteiro), nunca float na conta. */
export const textoDoPreco = (p: PrecoDaVitrine) => `${p.aPartirDe ? "a partir de " : ""}${reais.format(p.centavos / 100)}`.replace(/\u00a0/g, " ");

export function Preco({ vitrine, pagina, produto }: { vitrine: Vitrine; pagina: PaginaComPreco; produto: string }) {
  const p = vitrine.precos[pagina].get(produto);
  return p ? <span className="site-preco">{textoDoPreco(p)}</span> : null;
}

/** Situação da casa agora, com o horário e as datas especiais do banco. */
export const situacaoDa = (v: Vitrine, agora = new Date()): Situacao => situacaoAgora(agora, v.fuso, v.horarios, v.janelas);

/** Categorias que aparecem agora: o almoço do dia só no turno do almoço. */
export const categoriasVisiveis = (v: Vitrine, turno: Turno) =>
  v.categorias.filter((c) => (c.slug !== CATEGORIA_DO_ALMOCO || turno === "almoco") && v.produtos.some((p) => p.categoria === c.slug));

/** Na ordem do turno: as categorias em destaque no turno (painel, Cardápio no site) primeiro, depois a ordem do cadastro. */
export function naOrdemDoTurno(v: VitrineDoSite, lista: CategoriaDaVitrine[], turno: Turno): CategoriaDaVitrine[] {
  const prio = v.textos.turnos[turno].prioridade.map((x) => x.categoria);
  const peso = (c: CategoriaDaVitrine, i: number) => (prio.includes(c.slug) ? prio.indexOf(c.slug) : 100 + i);
  return lista.map((c, i) => [peso(c, i), c] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** Os mais pedidos do turno (máx. 3). Sem vendas no turno: a reserva da cozinha, os primeiros das categorias do turno. */
export function maisPedidos(v: VitrineDoSite, turno: Turno, visiveis: CategoriaDaVitrine[]): ProdutoDoSite[] {
  const pode = new Set(visiveis.map((c) => c.slug));
  const porSlug = new Map(v.produtos.map((p) => [p.slug, p]));
  const lista = v.maisPedidos[turno].map((s) => porSlug.get(s)).filter((p): p is ProdutoDoSite => !!p && pode.has(p.categoria) && !p.acabou);
  for (const c of naOrdemDoTurno(v, visiveis, turno)) {
    if (lista.length >= 3) break;
    const p = v.produtos.find((x) => x.categoria === c.slug && !x.acabou && !lista.includes(x));
    if (p) lista.push(p);
  }
  return lista.slice(0, 3);
}

/** O que o painel diz de uma categoria (nome curto, frase, foto); categoria fora da lista: nada. */
const doPainel = (v: VitrineDoSite, c: CategoriaDaVitrine) => v.textos.categorias.find((x) => x.categoria === c.slug);

/** Nome curto da categoria nas abas (painel); sem ele, o nome do cadastro. */
export const nomeCurto = (v: VitrineDoSite, c: CategoriaDaVitrine) => doPainel(v, c)?.nomeCurto || c.nome;

/** Frase da categoria (painel); sem ela, a descrição do cadastro. */
export const fraseDaCategoria = (v: VitrineDoSite, c: CategoriaDaVitrine) => doPainel(v, c)?.frase || c.descricao || "";

/** Foto da porta da categoria: a escolhida no painel; senão a do primeiro produto com foto; senão uma foto da casa. */
export function fotoDaCategoria(v: VitrineDoSite, c: CategoriaDaVitrine): { src: string; largura: number; altura: number } {
  const escolhida = doPainel(v, c)?.foto;
  if (escolhida) {
    const f = v.foto(escolhida);
    return { src: f.src, largura: f.largura, altura: f.altura };
  }
  const p = v.produtos.find((x) => x.categoria === c.slug && x.foto);
  if (p?.foto) return { src: linkDaFoto(p)!, largura: p.foto.largura, altura: p.foto.altura };
  return { src: `/fotos/${FOTO_PADRAO_DA_CATEGORIA}.webp`, largura: 640, altura: 800 };
}

/** "Aberto agora" e "Cozinha fecha em N min" (P4 e P5), no topo do Início e do Cardápio. */
export function FaixaDaCasa({ situacao }: { situacao: Situacao }) {
  return (
    <div className="site-status" data-testid="situacao-da-casa">
      <span className={situacao.aberto ? "site-status__ponto site-status__ponto--aberto" : "site-status__ponto"} aria-hidden="true" />
      <span>{situacao.texto}</span>
      {situacao.motivoDeHoje && <span className="site-status__motivo">Hoje: {situacao.motivoDeHoje}</span>}
      {situacao.cozinhaFechaEm !== null && (
        <span className="site-status__cozinha" data-testid="cozinha-fecha">
          Cozinha fecha em {situacao.cozinhaFechaEm} min
        </span>
      )}
    </div>
  );
}

/** Aviso quando o banco não respondeu e não há nenhuma leitura guardada. */
export function CardapioForaDoAr({ children }: { children?: ReactNode }) {
  return (
    <div className="site-fora" data-testid="cardapio-fora-do-ar">
      <h2 className="site-h2">O cardápio está sendo atualizado</h2>
      <p className="site-apoio">Tente de novo em alguns minutos. {children}</p>
    </div>
  );
}

/** Foto do produto, com o selo "Imagem ilustrativa" (P6). Sem foto: um quadro vazio com o nome. */
export function FotoDoProduto({ produto, acima = false, className }: { produto: ProdutoDaVitrine; acima?: boolean; className?: string }) {
  const src = linkDaFoto(produto);
  return (
    <span className={`site-foto-produto ${className ?? ""}`}>
      {src ? (
        <img src={src} alt={produto.nome} width={produto.foto!.largura} height={produto.foto!.altura} loading={acima ? "eager" : "lazy"} decoding="async" />
      ) : (
        <span className="site-foto-produto__vazia" aria-hidden="true">
          {produto.nome.slice(0, 1)}
        </span>
      )}
      {src && <span className="site-foto-produto__selo">Imagem ilustrativa</span>}
    </span>
  );
}

/** Selos de um produto: destaque (painel), acabou, fora do horário e os filtros (vegetariano, sem glúten, sem lactose). */
export function SelosDoProduto({ produto, fora }: { produto: ProdutoDaVitrine | ProdutoDoSite; fora?: string | null }) {
  return (
    <span className="site-selos">
      {"destaque" in produto && produto.destaque && <span className="site-selo site-selo--destaque">Destaque</span>}
      {produto.acabou && <span className="site-selo site-selo--acabou">Acabou por hoje</span>}
      {!produto.acabou && fora && <span className="site-selo site-selo--acabou">{fora}</span>}
      {produto.vegetariano && <span className="site-selo site-selo--veg">Vegetariano</span>}
      {produto.semGluten && <span className="site-selo site-selo--veg">Sem glúten</span>}
      {produto.semLactose && <span className="site-selo site-selo--veg">Sem lactose</span>}
    </span>
  );
}

/** Texto de fora do horário de uma categoria (com a casa aberta). */
export const foraDoHorario = (c: CategoriaDaVitrine | undefined, situacao: Situacao) =>
  situacao.aberto && c && !c.vendendoAgora ? `Fora do horário${c.voltaAs ? ` · volta às ${hora(c.voltaAs)}` : ""}` : null;

/** Uma linha da lista do cardápio (link para a página do produto). */
export function LinhaDoProduto({ vitrine, produto, fora }: { vitrine: Vitrine; produto: ProdutoDaVitrine; fora?: string | null }) {
  return (
    <a className={`site-linha${produto.acabou ? " site-linha--acabou" : ""}`} href={linkDoProduto(produto)} data-testid="produto">
      <FotoDoProduto produto={produto} className="site-linha__foto" />
      <span className="site-linha__texto">
        <span className="site-linha__topo">
          <span className="site-linha__nome">{produto.nome}</span>
          <Preco vitrine={vitrine} pagina="cardapio" produto={produto.slug} />
        </span>
        {produto.descricao && <span className="site-linha__descricao">{produto.descricao}</span>}
        <SelosDoProduto produto={produto} fora={fora} />
      </span>
    </a>
  );
}

/** Cartão pequeno ("Mais pedidos", "Agora na casa"). */
export function CartaoDoProduto({ vitrine, produto, pagina, agora = false }: { vitrine: Vitrine; produto: ProdutoDaVitrine; pagina: PaginaComPreco; agora?: boolean }) {
  return (
    <a className="site-mc" href={linkDoProduto(produto)} data-testid="cartao-do-produto">
      <FotoDoProduto produto={produto} />
      <span className="site-mc__texto">
        {agora && <span className="site-tag-agora">Agora</span>}
        <span className="site-mc__nome">{produto.nome}</span>
        <Preco vitrine={vitrine} pagina={pagina} produto={produto.slug} />
      </span>
    </a>
  );
}

/** Abas das categorias (sempre à mostra, quebram linha em vez de rolar de lado) e busca com filtros. */
export function BarraDoCardapio({ vitrine, visiveis, atual, busca = "", filtros = [] }: { vitrine: VitrineDoSite; visiveis: CategoriaDaVitrine[]; atual?: string; busca?: string; filtros?: string[] }) {
  const temVeg = vitrine.produtos.some((p) => p.vegetariano);
  const opcoes = [...(temVeg ? [["vegetariano", "Vegetariano"]] : []), ["sem-gluten", "Sem glúten"], ["sem-lactose", "Sem lactose"]] as const;
  return (
    <div className="site-barra">
      {atual !== undefined && (
        <nav aria-label="Categorias do cardápio" className="site-cats">
          {visiveis.map((c) => (
            <a key={c.slug} href={linkDaCategoria(c.slug)} aria-current={c.slug === atual ? "page" : undefined}>
              {nomeCurto(vitrine, c)}
            </a>
          ))}
        </nav>
      )}
      <form className="site-filtros" action="/cardapio" method="get" role="search">
        <label className="site-busca">
          <span className="site-oculto">Buscar no cardápio</span>
          <input type="search" name="busca" defaultValue={busca} placeholder="Buscar: bacon, café, frango..." maxLength={60} autoComplete="off" />
        </label>
        {opcoes.map(([valor, texto]) => (
          <label key={valor} className="site-chip">
            <input type="checkbox" name="filtro" value={valor} defaultChecked={filtros.includes(valor)} />
            {texto}
          </label>
        ))}
        <button type="submit" className="site-botao site-botao--contorno site-filtros__buscar">
          Buscar
        </button>
        <EnviarAoMudar />
      </form>
    </div>
  );
}

/** Filtra pela busca (nome, descrição e ingredientes, sem acento) e pelos filtros marcados. */
export function filtrar(lista: ProdutoDaVitrine[], busca: string, filtros: string[]): ProdutoDaVitrine[] {
  const sem = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const q = sem(busca.trim());
  return lista.filter(
    (p) =>
      (!q || sem(`${p.nome} ${p.descricao ?? ""} ${p.ingredientes.join(" ")}`).includes(q)) &&
      (!filtros.includes("vegetariano") || p.vegetariano === true) &&
      (!filtros.includes("sem-gluten") || p.semGluten) &&
      (!filtros.includes("sem-lactose") || p.semLactose),
  );
}
