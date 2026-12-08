"use client";

/**
 * Seção Cardápio e site (decisão 0042, parte 8): Preços no site (E25.2, decisão 0040 item 4). Para cada página
 * do site, o preço aparece ou não. Ligar e desligar entram na barra "Alterações não salvas"; Salvar grava só as
 * páginas que mudaram, uma por vez, pela rota de sempre (POST /api/site/precos, site.precos), cada uma com quem e
 * quando. O site leva até 1 minuto para mostrar a mudança.
 */
import { useCallback, useEffect, useState } from "react";
import { SeloDeSituacao } from "@erp/interface";
import type { PaginaComPreco, PrecosNoSite as Dados } from "@erp/dominio";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import { Interruptor } from "../lista-padrao";
import { Bloco, emFrase, ErroDaLeitura, usarPendencia } from "./contexto";

const NOME: Record<PaginaComPreco, { nome: string; descricao: string }> = {
  inicio: { nome: "Início", descricao: "A página de entrada do site, com os produtos de agora." },
  cardapio: { nome: "Cardápio", descricao: "As listas do cardápio e das categorias." },
  produto: { nome: "Produto", descricao: "A página de cada produto, com foto e ingredientes." },
};

export function PrecosNoSite() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [ligados, setLigados] = useState<Partial<Record<PaginaComPreco, boolean>>>({});
  const [erroGeral, setErroGeral] = useState("");
  const [erros, setErros] = useState<Partial<Record<PaginaComPreco, string>>>({});

  const aplicar = useCallback((d: Dados) => {
    setDados(d);
    setLigados(Object.fromEntries(d.paginas.map((p) => [p.pagina, p.ligado])));
  }, []);
  // A leitura que falha mostra o aviso com "Tentar de novo", como as outras seções (segunda conferência, 0042).
  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErroGeral("");
      const r = await chamar<Dados>("/api/site/precos");
      if (!vivo()) return;
      if (r.ok && r.dados) aplicar(r.dados);
      else setErroGeral(r.mensagem);
    },
    [aplicar],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const mudaram = dados ? dados.paginas.filter((p) => ligados[p.pagina] !== p.ligado) : [];

  async function salvar(): Promise<boolean> {
    setErros({});
    // Só as páginas que a pessoa mexeu; as outras acompanham o que o servidor devolve (se outra pessoa mudou uma
    // delas, o interruptor mostra o valor novo, sem virar uma "mudança" que desfaria a dela).
    const faltam = new Set(mudaram.map((p) => p.pagina));
    for (const p of mudaram) {
      const r = await chamar<Dados>("/api/site/precos", "POST", { pagina: p.pagina, ligado: ligados[p.pagina] });
      if (!r.ok || !r.dados) {
        setErros({ [p.pagina]: r.mensagem });
        return false;
      }
      faltam.delete(p.pagina);
      const novos = r.dados;
      setDados(novos);
      const aindaFaltam = new Set(faltam);
      setLigados((l) => Object.fromEntries(novos.paginas.map((x) => [x.pagina, aindaFaltam.has(x.pagina) ? l[x.pagina] : x.ligado])));
    }
    return true;
  }
  usarPendencia("precos-site", `Preço no site: ${emFrase(mudaram.map((p) => NOME[p.pagina].nome))}`, mudaram.length > 0, salvar, () => {
    if (dados) aplicar(dados);
    setErros({});
  });

  if (erroGeral) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />;
  if (!dados) return <p className="cfg-carregando">Carregando...</p>;
  return (
    <>
      {dados.paginas.map((p) => {
        const ligado = ligados[p.pagina] ?? p.ligado;
        return (
          <Bloco
            key={p.pagina}
            id={`preco-${p.pagina}`}
            testid={`preco-${p.pagina}`}
            titulo={`Preço na página ${NOME[p.pagina].nome}`}
            explicacao={`${NOME[p.pagina].descricao} ${p.ultima ? `Última mudança: ${p.ultima.por}, ${formatarDataHora(p.ultima.em)}.` : "Nunca mudou (desligado de fábrica)."}`}
            erro={erros[p.pagina]}
          >
            <div className="cfg-interruptor">
              <Interruptor ligado={ligado} rotulo={`Preço em ${NOME[p.pagina].nome}`} aoMudar={(v) => setLigados((l) => ({ ...l, [p.pagina]: v }))} />
              <SeloDeSituacao situacao={ligado ? "ok" : "inativo"}>{ligado ? "Preço aparece" : "Sem preço"}</SeloDeSituacao>
            </div>
          </Bloco>
        );
      })}
      <Bloco id="precos-fixos" titulo="Páginas que não mudam" explicacao="Sacola e pagamento mostram o preço sempre: quem vai pagar precisa ver. Para empresas nunca: o preço é combinado em cada pedido.">
        <ul className="cfg-linhas">
          <li className="cfg-linha" data-testid="preco-sacola">
            <span className="cfg-linha__nome">Sacola e pagamento</span>
            <SeloDeSituacao situacao="ok">Sempre</SeloDeSituacao>
          </li>
          <li className="cfg-linha" data-testid="preco-empresas">
            <span className="cfg-linha__nome">Para empresas</span>
            <SeloDeSituacao situacao="inativo">Nunca</SeloDeSituacao>
          </li>
        </ul>
      </Bloco>
    </>
  );
}
