"use client";

/**
 * Aba Fiscal da gaveta do produto (E20 parte 1, decisão 0048): NCM, CFOP, CST/CSOSN e origem. Todos opcionais e com
 * conferência só de FORMATO; o valor certo é o contador quem diz (nenhum é preenchido pelo sistema). Lê em
 * GET /api/cadastros/produtos/fiscal (cadastros.ver) e grava em POST (fiscal.configurar: sócios e administrador); quem
 * não pode vê só para ler. Cada gravação é um registro novo, com autor e horário (histórico).
 *
 * Grava junto com o Salvar da gaveta: a janela registra `conferir` (antes de gravar o produto) e `salvar` (depois, com o
 * id do produto, também do recém-criado). Faltando o cadastro, a nota daquele produto é rejeitada no sistema, sem ir ao
 * emissor ("Falta o NCM de ...").
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso } from "@erp/interface";
import { CAMPOS_FISCAIS, FORMATO_FISCAL, NOME_DO_CAMPO_FISCAL, faltaNoFiscal, type CampoFiscal, type TelaDoFiscalDoProduto } from "@erp/dominio/fiscal";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { formatarDataHora } from "../../formatar";

export type ControleDoFiscal = { conferir: () => string | null; salvar: (produtoId: number) => Promise<string | null> };

type Valores = Record<CampoFiscal, string>;
const VAZIO: Valores = { ncm: "", cfop: "", cst: "", origem: "" };
const limpo = (v: string) => v.replace(/[\s.-]/g, "");

const TEXTOS: Record<CampoFiscal, { rotulo: string; explicacao: string; exemplo: string; max: number }> = {
  ncm: { rotulo: "NCM", explicacao: "Código do produto na nota (8 números). O contador informa.", exemplo: "Peça ao contador; pontos são aceitos, como 1234.56.78.", max: 10 },
  cfop: { rotulo: "CFOP", explicacao: "Código da operação (4 números). O contador informa.", exemplo: "Peça ao contador: 4 números.", max: 5 },
  cst: { rotulo: "CST ou CSOSN", explicacao: "Situação tributária: 2 números (CST) ou 3 (CSOSN), conforme o regime. O contador informa.", exemplo: "Peça ao contador: 2 ou 3 números.", max: 3 },
  origem: { rotulo: "Origem", explicacao: "Origem da mercadoria (1 número). O contador informa.", exemplo: "Peça ao contador: 1 número.", max: 1 },
};

export function FiscalDoProduto({
  produtoId,
  podeMudar,
  aoRegistrar,
  aoMexer,
}: {
  /** Nulo: produto novo (o cadastro fiscal vai logo depois de criar). */
  produtoId: number | null;
  /** fiscal.configurar (o servidor confere de novo). */
  podeMudar: boolean;
  aoRegistrar: (c: ControleDoFiscal | null) => void;
  aoMexer: () => void;
}) {
  const [tela, setTela] = useState<TelaDoFiscalDoProduto | null>(null);
  const [valores, setValores] = useState<Valores>(VAZIO);
  const [lidos, setLidos] = useState<Valores>(VAZIO);
  const [erro, setErro] = useState("");

  const aplicar = useCallback((t: TelaDoFiscalDoProduto) => {
    const v = { ncm: t.fiscal.ncm ?? "", cfop: t.fiscal.cfop ?? "", cst: t.fiscal.cst ?? "", origem: t.fiscal.origem ?? "" };
    setTela(t);
    setValores(v);
    setLidos(v);
  }, []);
  useEffect(() => {
    if (produtoId === null) return;
    let vivo = true;
    void chamar<TelaDoFiscalDoProduto>(`/api/cadastros/produtos/fiscal?id=${produtoId}`).then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) aplicar(r.dados);
      else setErro(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [produtoId, aplicar]);

  const mudou = CAMPOS_FISCAIS.some((c) => limpo(valores[c]) !== limpo(lidos[c]));
  useEffect(() => {
    if (!podeMudar) return aoRegistrar(null);
    aoRegistrar({
      conferir: () => {
        if (!mudou) return null;
        for (const c of CAMPOS_FISCAIS) {
          const v = limpo(valores[c]);
          if (v && !FORMATO_FISCAL[c].regex.test(v)) return `${TEXTOS[c].rotulo}: ${FORMATO_FISCAL[c].texto}.`;
        }
        return null;
      },
      salvar: async (id) => {
        if (!mudou) return null;
        const r = await chamar<TelaDoFiscalDoProduto>("/api/cadastros/produtos/fiscal", "POST", {
          produtoId: id,
          ncm: limpo(valores.ncm) || null,
          cfop: limpo(valores.cfop) || null,
          cst: limpo(valores.cst) || null,
          origem: limpo(valores.origem) || null,
        });
        if (!r.ok || !r.dados) return r.mensagem;
        aplicar(r.dados);
        return null;
      },
    });
    return () => aoRegistrar(null);
  }, [podeMudar, mudou, valores, aoRegistrar, aplicar]);

  const falta = faltaNoFiscal({
    ncm: limpo(valores.ncm) || null,
    cfop: limpo(valores.cfop) || null,
    cst: limpo(valores.cst) || null,
    origem: limpo(valores.origem) || null,
  });
  return (
    <section className="prod-gaveta__fiscal" data-testid="fiscal-na-gaveta">
      <h3>Cadastro fiscal</h3>
      <p className="lp-suave">Os códigos que vão na nota deste produto. Quem informa é o contador; aqui só se confere o formato.</p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {produtoId === null && <p className="lp-suave">O cadastro fiscal grava junto com o produto novo.</p>}
      <div className="prod-gaveta__fiscal-campos">
        {CAMPOS_FISCAIS.map((c) => (
          <Campo
            key={c}
            rotulo={TEXTOS[c].rotulo}
            explicacao={TEXTOS[c].explicacao}
            exemplo={TEXTOS[c].exemplo}
            inputMode="numeric"
            autoComplete="off"
            maxLength={TEXTOS[c].max}
            value={valores[c]}
            disabled={!podeMudar}
            onChange={(e) => {
              setValores((v) => ({ ...v, [c]: e.target.value }));
              aoMexer();
            }}
            data-testid={`fiscal-${c}`}
          />
        ))}
      </div>
      {falta.length > 0 ? (
        <Aviso tipo="atencao">
          <span data-testid="fiscal-falta">
            Falta {falta.map((c) => (c === "origem" ? "a origem" : `o ${NOME_DO_CAMPO_FISCAL[c]}`)).join(", ")}: sem isso, a nota deste produto é rejeitada no sistema (sem ir ao emissor).
          </span>
        </Aviso>
      ) : (
        <p className="lp-suave">Cadastro fiscal completo.</p>
      )}
      {!podeMudar && <p className="lp-suave">Só os sócios e o administrador mudam o cadastro fiscal.</p>}
      {tela?.por && tela.em && (
        <p className="lp-suave" data-testid="fiscal-quem">
          Mudado por último por {tela.por} em {formatarDataHora(tela.em)}.
        </p>
      )}
    </section>
  );
}
