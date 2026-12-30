"use client";

/**
 * Gaveta do formulário da conta a pagar (E30 PR 5; decisão 0079): lançar uma conta nova ou mudar a que existe (mudar pede o
 * motivo e grava uma versão nova; a conta volta a "a aprovar"). Campos: descrição, fornecedor (opcional), categoria do plano
 * de contas, mês de competência e as parcelas (vencimento, valor e a linha do boleto, opcional). Ao colar a linha do boleto,
 * o vencimento e o valor que ela traz entram sozinhos (`lerLinhaDigitavel`, a mesma conferência do servidor).
 * O valor é digitado em reais ("1.250,90") e vai em centavos inteiros (`centavosDoTexto`, nunca float).
 * A chave do envio (D7) muda só depois de uma resposta 2xx: tocar Salvar de novo depois de uma falha de rede manda a mesma
 * chave, e o servidor não grava duas vezes.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { lerLinhaDigitavel } from "@erp/dominio/boleto";
import { LIMITES_DA_CONTA_A_PAGAR as L, type DetalheDaContaAPagar } from "@erp/dominio/contas-a-pagar";
import { NOME_DO_TIPO_DE_CATEGORIA, type PlanoDeContas } from "@erp/dominio/financeiro-contas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { hojeNaLoja, mesNaLoja, reaisNoCampo } from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";

type Parcela = { vencimento: string; valor: string; linha: string };
type Fornecedor = { id: number; nome: string; ativo: boolean };

const novaChave = () => crypto.randomUUID();

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** Confere o formulário antes de enviar; o servidor confere tudo de novo. */
function conferir(p: { descricao: string; categoriaId: string; competencia: string; parcelas: Parcela[]; motivo: string; mudando: boolean }): string {
  if (p.descricao.trim().length < L.descricaoMinima) return `Escreva a descrição (pelo menos ${L.descricaoMinima} letras).`;
  if (!p.categoriaId) return "Escolha a categoria.";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.competencia)) return "Escolha o mês de competência.";
  for (const [i, x] of p.parcelas.entries()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.vencimento)) return `Parcela ${i + 1}: escolha o vencimento.`;
    const c = centavosDoTexto(x.valor);
    if (c === null || c < 1) return `Parcela ${i + 1}: valor inválido. Use o formato 1.250,90.`;
    if (i > 0 && x.vencimento < p.parcelas[i - 1]!.vencimento) return `Parcela ${i + 1}: o vencimento não pode ser antes da parcela ${i}.`;
  }
  if (p.mudando && p.motivo.trim().length < L.motivoMinimo) return "Escreva o motivo da mudança.";
  return "";
}

export function FormularioDaConta({ conta, aoFechar, aoGravar }: { conta?: DetalheDaContaAPagar; aoFechar: () => void; aoGravar: (id: number) => void }) {
  const atual = conta?.atual;
  const [descricao, setDescricao] = useState(atual?.descricao ?? "");
  const [fornecedorId, setFornecedorId] = useState(atual?.fornecedorId ? String(atual.fornecedorId) : "");
  const [categoriaId, setCategoriaId] = useState(atual ? String(atual.categoriaId) : "");
  const [competencia, setCompetencia] = useState(atual?.competencia ?? mesNaLoja());
  const [parcelas, setParcelas] = useState<Parcela[]>(
    atual ? atual.parcelas.map((p) => ({ vencimento: p.vencimento, valor: reaisNoCampo(p.valorCentavos), linha: p.linhaDigitavel ?? "" })) : [{ vencimento: hojeNaLoja(), valor: "", linha: "" }],
  );
  const [motivo, setMotivo] = useState("");
  const [plano, setPlano] = useState<PlanoDeContas | null>(null);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [erro, setErro] = useState("");
  const [avisoDoBoleto, setAvisoDoBoleto] = useState("");
  const [gravando, setGravando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [chave, setChave] = useState(novaChave);
  const idDoForm = useId();

  const ler = useCallback(async () => {
    const [p, f] = await Promise.all([chamar<PlanoDeContas>("/api/financeiro/plano-de-contas"), chamar<Fornecedor[]>("/api/cadastros/fornecedores")]);
    if (p.ok && p.dados) setPlano(p.dados);
    else setErro(p.mensagem);
    // Sem o cadastro de fornecedores (quem não vê os cadastros), a conta vai sem fornecedor.
    if (f.ok && f.dados) setFornecedores(f.dados);
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);

  const mudarParcela = (i: number, campo: keyof Parcela, valor: string) => setParcelas((ps) => ps.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)));
  /** A linha do boleto colada: o vencimento e o valor que ela traz entram sozinhos (a pessoa ainda pode mudar). */
  function linhaColada(i: number, texto: string) {
    mudarParcela(i, "linha", texto);
    if (texto.replace(/[^0-9]/g, "").length < 47) return setAvisoDoBoleto("");
    const r = lerLinhaDigitavel(texto, hojeNaLoja());
    if ("erro" in r) return setAvisoDoBoleto(`Parcela ${i + 1}: ${r.erro}`);
    setAvisoDoBoleto("");
    setParcelas((ps) =>
      ps.map((p, j) => (j === i ? { ...p, vencimento: r.vencimento ?? p.vencimento, valor: r.valorCentavos ? reaisNoCampo(r.valorCentavos) : p.valor } : p)),
    );
  }
  function maisUmaParcela() {
    setParcelas((ps) => {
      const ultima = ps[ps.length - 1]!;
      const d = /^\d{4}-\d{2}-\d{2}$/.test(ultima.vencimento) ? new Date(`${ultima.vencimento}T00:00:00Z`) : new Date(`${hojeNaLoja()}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + 1);
      return [...ps, { vencimento: d.toISOString().slice(0, 10), valor: ultima.valor, linha: "" }];
    });
    setSujo(true);
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const problema = conferir({ descricao, categoriaId, competencia, parcelas, motivo, mudando: !!conta });
    if (problema) return setErro(problema);
    setErro("");
    setGravando(true);
    const campos = {
      chave,
      fornecedorId: fornecedorId ? Number(fornecedorId) : null,
      categoriaId: Number(categoriaId),
      descricao: descricao.trim(),
      competencia,
      parcelas: parcelas.map((p) => ({ vencimento: p.vencimento, valorCentavos: centavosDoTexto(p.valor)!, linhaDigitavel: p.linha.trim() || null })),
    };
    const r = conta
      ? await chamar<DetalheDaContaAPagar>("/api/financeiro/contas-a-pagar/mudar", "POST", { ...campos, id: conta.id, versao: conta.atual.versao, motivo: motivo.trim() })
      : await chamar<DetalheDaContaAPagar>("/api/financeiro/contas-a-pagar", "POST", campos);
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setChave(novaChave());
    aoGravar(r.dados.id);
  }

  const total = parcelas.reduce((t, p) => t + (centavosDoTexto(p.valor) ?? 0), 0);
  const opcoesDaCategoria = [
    { valor: "", texto: "Escolha a categoria" },
    ...(plano?.grupos ?? []).flatMap((g) =>
      g.categorias.filter((c) => c.ativa || String(c.id) === categoriaId).map((c) => ({ valor: String(c.id), texto: `${g.nome}: ${c.nome} (${NOME_DO_TIPO_DE_CATEGORIA[c.tipo]})` })),
    ),
  ];
  const opcoesDoFornecedor = [
    { valor: "", texto: "Sem fornecedor" },
    ...fornecedores.filter((f) => f.ativo || String(f.id) === fornecedorId).map((f) => ({ valor: String(f.id), texto: f.nome })),
  ];

  return (
    <JanelaModal
      titulo={conta ? `Mudar a conta ${conta.atual.descricao}` : "Lançar conta a pagar"}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{conta ? "Mudar a conta" : "Nova conta a pagar"}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{descricao.trim() || "Conta a pagar"}</span>
            <span className="cad-gaveta__sub">Total: {reaisNoCampo(total) ? `R$ ${reaisNoCampo(total)}` : "R$ 0,00"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando || !plano} data-testid="salvar-conta">
            <Icone nome="ok" />
            {conta ? "Salvar a mudança" : "Lançar conta"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-lancar-conta"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="cad-form" onSubmit={(e) => void salvar(e)} noValidate>
          <BotaoExemplos />
          {conta && <Aviso tipo="info">Mudar grava uma versão nova (a antiga fica no histórico) e a conta volta a esperar a aprovação de um sócio.</Aviso>}
          <Campo
            rotulo="Descrição"
            explicacao="O que é a conta, do jeito que vocês falam."
            exemplo="Energia da loja, março"
            value={descricao}
            maxLength={L.descricaoMaxima}
            onChange={(e) => setDescricao(e.target.value)}
            required
            autoComplete="off"
            data-testid="campo-descricao"
          />
          <Selecao
            rotulo="Categoria"
            explicacao="Onde a conta entra no plano de contas (o resultado do mês usa esta escolha)."
            exemplo="Despesas fixas: Energia"
            opcoes={opcoesDaCategoria}
            value={categoriaId}
            onChange={(e) => setCategoriaId(e.target.value)}
            data-testid="campo-categoria"
          />
          <Selecao
            rotulo="Fornecedor"
            explicacao="Quem vai receber. Pode ficar sem fornecedor (ex.: um imposto)."
            exemplo="Distribuidora de Energia"
            opcoes={opcoesDoFornecedor}
            value={fornecedorId}
            onChange={(e) => setFornecedorId(e.target.value)}
            data-testid="campo-fornecedor"
          />
          <Campo
            rotulo="Mês de competência"
            explicacao="O mês a que a conta se refere (não o do vencimento)."
            exemplo="A energia de março, que vence em abril: março"
            type="month"
            value={competencia}
            onChange={(e) => setCompetencia(e.target.value)}
            data-testid="campo-competencia"
          />
          <div className="cp-parcelas" data-testid="parcelas">
            {parcelas.map((p, i) => (
              <fieldset key={i} className="cp-parcela" data-testid={`parcela-${i + 1}`}>
                <div className="cp-parcela__topo">
                  <legend>Parcela {i + 1}</legend>
                  {parcelas.length > 1 && (
                    <Botao
                      type="button"
                      variante="secundario"
                      onClick={() => {
                        setParcelas((ps) => ps.filter((_, j) => j !== i));
                        setSujo(true);
                      }}
                    >
                      Tirar a parcela {i + 1}
                    </Botao>
                  )}
                </div>
                <Campo
                  rotulo={`Linha do boleto da parcela ${i + 1}`}
                  explicacao="Opcional. Cole os números de cima do código de barras: o vencimento e o valor entram sozinhos."
                  exemplo="23793.38128 60000.000003 00000.000400 1 84340000012345"
                  value={p.linha}
                  inputMode="numeric"
                  maxLength={80}
                  onChange={(e) => linhaColada(i, e.target.value)}
                  autoComplete="off"
                />
                <Campo
                  rotulo={`Vencimento da parcela ${i + 1}`}
                  explicacao="O dia em que a parcela vence."
                  exemplo="10/04/2027"
                  type="date"
                  value={p.vencimento}
                  onChange={(e) => mudarParcela(i, "vencimento", e.target.value)}
                />
                <Campo
                  rotulo={`Valor da parcela ${i + 1}`}
                  explicacao="Em reais, com vírgula nos centavos."
                  exemplo="1.250,90"
                  prefixo="R$"
                  value={p.valor}
                  inputMode="decimal"
                  maxLength={16}
                  onChange={(e) => mudarParcela(i, "valor", e.target.value)}
                  autoComplete="off"
                />
              </fieldset>
            ))}
            {avisoDoBoleto && <Aviso tipo="atencao">{avisoDoBoleto}</Aviso>}
            {parcelas.length < L.parcelasMaximo && (
              <Botao type="button" variante="secundario" onClick={maisUmaParcela} data-testid="mais-parcela">
                <Icone nome="mais" />
                Mais uma parcela
              </Botao>
            )}
          </div>
          {conta && (
            <AreaDeTexto
              rotulo="Motivo da mudança"
              explicacao="Por que a conta mudou. Fica no histórico, com o seu nome."
              exemplo="O fornecedor mandou o boleto com o valor certo"
              value={motivo}
              maxLength={L.motivoMaximo}
              onChange={(e) => setMotivo(e.target.value)}
              data-testid="campo-motivo"
            />
          )}
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
