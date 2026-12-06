"use client";

/**
 * Preços no site (E25.2, decisão 0040 item 4). Para cada página do site, o preço aparece ou não.
 * Início, Cardápio e Produto: o gerente liga ou desliga (padrão: desligado). Sacola e pagamento
 * mostram sempre; Para empresas nunca. Cada mudança fica gravada com quem e quando; o servidor
 * confere a permissão de novo. O site leva até 1 minuto para mostrar a mudança.
 */
import { useEffect, useState } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import type { PaginaComPreco, PrecosNoSite as Dados } from "@erp/dominio";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";

const NOME: Record<PaginaComPreco, { nome: string; descricao: string }> = {
  inicio: { nome: "Início", descricao: "A página de entrada do site, com os produtos de agora." },
  cardapio: { nome: "Cardápio", descricao: "As listas do cardápio e das categorias." },
  produto: { nome: "Produto", descricao: "A página de cada produto, com foto e ingredientes." },
};

export function PrecosNoSite() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [gravando, setGravando] = useState<PaginaComPreco | null>(null);

  useEffect(() => {
    let vivo = true;
    void chamar<Dados>("/api/site/precos").then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) setDados(r.dados);
      else setErro(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, []);

  async function mudar(pagina: PaginaComPreco, ligado: boolean) {
    setErro("");
    setOk("");
    setGravando(pagina);
    const r = await chamar<Dados>("/api/site/precos", "POST", { pagina, ligado });
    setGravando(null);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setDados(r.dados);
    setOk(`${NOME[pagina].nome}: preço ${ligado ? "ligado" : "desligado"}. O site mostra a mudança em até 1 minuto.`);
  }

  return (
    <div className="hor-tela" data-testid="precos-no-site">
      <h1>Preços no site</h1>
      <p className="hor-tela__intro">Escolha em que páginas do site o preço dos produtos aparece. Tudo começa desligado.</p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {!dados && !erro && <p className="hor-vazio">Carregando…</p>}
      {dados && (
        <div className="balcao-lista">
          <section className="hor-secao" aria-labelledby="precos-paginas">
            <h2 id="precos-paginas">Páginas que você escolhe</h2>
            <ul className="hor-cats">
              {dados.paginas.map((p) => (
                <li key={p.pagina}>
                  <article className="hor-cat" data-testid={`preco-${p.pagina}`}>
                    <header className="hor-cat__cabeca">
                      <h3 className="hor-cat__nome">{NOME[p.pagina].nome}</h3>
                      <Selo variante={p.ligado ? "sucesso" : "neutro"}>{p.ligado ? "Preço aparece" : "Sem preço"}</Selo>
                    </header>
                    <p className="hor-cat__descricao">
                      {NOME[p.pagina].descricao}{" "}
                      {p.ultima ? `Última mudança: ${p.ultima.por}, ${formatarDataHora(p.ultima.em)}.` : "Nunca mudou (desligado de fábrica)."}
                    </p>
                    <div className="hor-cat__acoes">
                      <Botao
                        variante="secundario"
                        disabled={gravando !== null}
                        aria-label={`${p.ligado ? "Desligar" : "Ligar"} o preço em ${NOME[p.pagina].nome}`}
                        onClick={() => void mudar(p.pagina, !p.ligado)}
                      >
                        {p.ligado ? "Desligar preço" : "Ligar preço"}
                      </Botao>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          </section>
          <section className="hor-secao hor-secao--discreta" aria-labelledby="precos-fixos">
            <h2 id="precos-fixos">Páginas que não mudam</h2>
            <ul className="hor-cats">
              <li>
                <article className="hor-cat" data-testid="preco-sacola">
                  <header className="hor-cat__cabeca">
                    <h3 className="hor-cat__nome">Sacola e pagamento</h3>
                    <Selo variante="sucesso">Sempre</Selo>
                  </header>
                  <p className="hor-cat__descricao">Quem vai pagar precisa ver o preço (pedido pelo site, a partir da E26).</p>
                </article>
              </li>
              <li>
                <article className="hor-cat" data-testid="preco-empresas">
                  <header className="hor-cat__cabeca">
                    <h3 className="hor-cat__nome">Para empresas</h3>
                    <Selo variante="neutro">Nunca</Selo>
                  </header>
                  <p className="hor-cat__descricao">O preço para empresas é combinado em cada pedido.</p>
                </article>
              </li>
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
