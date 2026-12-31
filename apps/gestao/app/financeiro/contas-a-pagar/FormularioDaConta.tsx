"use client";

/**
 * Gaveta do formulário da conta a pagar (E30 PR 5; decisão 0079): lançar uma conta nova ou mudar a que existe (mudar pede o
 * motivo e grava uma versão nova; a conta volta a "a aprovar"). Campos: descrição, fornecedor (opcional), categoria do plano
 * de contas, mês de competência e as parcelas (vencimento, valor e a linha do boleto, opcional). Ao colar a linha do boleto,
 * o vencimento e o valor que ela traz entram sozinhos (`lerLinhaDigitavel`, a mesma conferência do servidor).
 * O valor e o vencimento que o boleto traz não podem ser diferentes dele (o servidor confere): com a linha lida, os dois
 * ficam travados (para mudar, apague a linha; D29 corrigida na revisão do PR 748, L4).
 * Só as categorias de custo, despesa e investimento (D10; L3).
 * O valor é digitado em reais ("1.250,90") e vai em centavos inteiros (`centavosDoTexto`, nunca float).
 * A chave do envio (D7) e o envio que pode ter entrado (revisão do PR 748, B1 e L9): cada gaveta tem uma chave; o envio é
 * guardado na aba ANTES de ir ao servidor (`pendencias-das-contas.ts`: lançar, um por aba; mudar, um por conta). Sem resposta
 * (ou com 401 ou 5xx), a chave fica a mesma e a pendência fica guardada: fechar a gaveta e abrir de novo volta com o mesmo
 * conteúdo e a mesma chave, e tocar de novo confere sem gravar de novo. Só 2xx (entrou) ou 409 (a chave já entrou com outro
 * conteúdo, pelo código) apagam a pendência, e uma recusa clara com um envio só também (L2; "Descartar este envio" tira o
 * aviso, com confirmação); depois de qualquer falha, a lista é lida de novo. A resposta que chega com a gaveta já fechada só
 * relê a lista (L4).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { lerLinhaDigitavel } from "@erp/dominio/boleto";
import {
  CATEGORIA_DA_FATURA,
  CODIGO_JA_GRAVADO,
  CODIGO_VERSAO_MUDOU,
  LIMITES_DA_CONTA_A_PAGAR as L,
  vencimentoDoMesSeguinte,
  type DetalheDaContaAPagar,
} from "@erp/dominio/contas-a-pagar";
import {
  NOME_DO_TIPO_DE_CATEGORIA,
  type PlanoDeContas,
} from "@erp/dominio/financeiro-contas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import {
  AjudaRecolhida,
  AreaDeTexto,
  BotaoExemplos,
  Campo,
  Selecao,
} from "../../Campo";
import { chamar } from "../../chamar";
import {
  horaNaLoja,
  hojeNaLoja,
  mesNaLoja,
  reaisNoCampo,
} from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import {
  alvoDeLancar,
  alvoDeMudar,
  codigoDaResposta,
  pendenciasDasContas,
} from "./pendencias-das-contas";

type Parcela = { vencimento: string; valor: string; linha: string };
type Fornecedor = { id: number; nome: string; ativo: boolean };
/** O que fica guardado do envio que pode ter entrado (nada sensível). */
type CamposGuardados = {
  descricao: string;
  fornecedorId: string;
  categoriaId: string;
  competencia: string;
  parcelas: Parcela[];
  motivo: string;
  versao: number | null;
};
/** Só estes tipos de categoria recebem conta a pagar (D10). */
const TIPOS_DA_CONTA_A_PAGAR = new Set(["custo", "despesa", "investimento"]);

/** O que a linha do boleto traz (para travar o vencimento e o valor; o servidor confere igual). */
function lidoDoBoleto(
  linha: string,
): { vencimento: string | null; valorCentavos: number | null } | null {
  if (linha.replace(/[^0-9]/g, "").length < 47) return null;
  const r = lerLinhaDigitavel(linha, hojeNaLoja());
  return "erro" in r
    ? null
    : { vencimento: r.vencimento, valorCentavos: r.valorCentavos };
}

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
function conferir(p: {
  descricao: string;
  categoriaId: string;
  competencia: string;
  parcelas: Parcela[];
  motivo: string;
  mudando: boolean;
}): string {
  if (p.descricao.trim().length < L.descricaoMinima)
    return `Escreva a descrição (pelo menos ${L.descricaoMinima} letras).`;
  if (!p.categoriaId) return "Escolha a categoria.";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.competencia))
    return "Escolha o mês de competência.";
  for (const [i, x] of p.parcelas.entries()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x.vencimento))
      return `Parcela ${i + 1}: escolha o vencimento.`;
    const c = centavosDoTexto(x.valor);
    if (c === null || c < 1)
      return `Parcela ${i + 1}: valor inválido. Use o formato 1.250,90.`;
    if (i > 0 && x.vencimento < p.parcelas[i - 1]!.vencimento)
      return `Parcela ${i + 1}: o vencimento não pode ser antes da parcela ${i}.`;
  }
  if (p.mudando && p.motivo.trim().length < L.motivoMinimo)
    return "Escreva o motivo da mudança.";
  return "";
}

export function FormularioDaConta({
  conta,
  usuarioId,
  aoFechar,
  aoGravar,
  aoFalhar,
}: {
  conta?: DetalheDaContaAPagar;
  usuarioId: number;
  aoFechar: () => void;
  aoGravar: (id: number) => void;
  /** Depois de qualquer falha: quem abriu relê a conta e a lista. */
  aoFalhar: () => void;
}) {
  const atual = conta?.atual;
  const alvo = conta ? alvoDeMudar(conta.id) : alvoDeLancar;
  // O envio que pode ter entrado (B1): volta com o mesmo conteúdo e a mesma chave.
  const [pendente] = useState(() =>
    pendenciasDasContas.ler<CamposGuardados>(usuarioId, alvo),
  );
  const g = pendente?.campos;
  const [descricao, setDescricao] = useState(
    g?.descricao ?? atual?.descricao ?? "",
  );
  const [fornecedorId, setFornecedorId] = useState(
    g?.fornecedorId ?? (atual?.fornecedorId ? String(atual.fornecedorId) : ""),
  );
  const [categoriaId, setCategoriaId] = useState(
    g?.categoriaId ?? (atual ? String(atual.categoriaId) : ""),
  );
  const [competencia, setCompetencia] = useState(
    g?.competencia ?? atual?.competencia ?? mesNaLoja(),
  );
  const [parcelas, setParcelas] = useState<Parcela[]>(
    g?.parcelas ??
      (atual
        ? atual.parcelas.map((p) => ({
            vencimento: p.vencimento,
            valor: reaisNoCampo(p.valorCentavos),
            linha: p.linhaDigitavel ?? "",
          }))
        : [{ vencimento: hojeNaLoja(), valor: "", linha: "" }]),
  );
  const [motivo, setMotivo] = useState(g?.motivo ?? "");
  // A versão que a pessoa via quando mandou (o reenvio manda a mesma; se entrou, o servidor devolve o que já entrou).
  const [versao] = useState(g?.versao ?? atual?.versao ?? null);
  const [avisoPendente, setAvisoPendente] = useState(pendente !== null);
  /** O servidor disse que esta chave já entrou com outro conteúdo (409): nada mais a enviar daqui. */
  const [jaEntrou, setJaEntrou] = useState(false);
  const [descartando, setDescartando] = useState(false);
  /** A gaveta ainda está aberta (L4): a resposta que chega depois de fechar só relê a lista. */
  const aberta = useRef(true);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);
  const [plano, setPlano] = useState<PlanoDeContas | null>(null);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [erro, setErro] = useState("");
  const [avisoDoBoleto, setAvisoDoBoleto] = useState("");
  const [gravando, setGravando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const idDoForm = useId();

  const ler = useCallback(async () => {
    const [p, f] = await Promise.all([
      chamar<PlanoDeContas>("/api/financeiro/plano-de-contas"),
      chamar<Fornecedor[]>("/api/cadastros/fornecedores"),
    ]);
    if (p.ok && p.dados) setPlano(p.dados);
    else setErro(p.mensagem);
    // Sem o cadastro de fornecedores (quem não vê os cadastros), a conta vai sem fornecedor.
    if (f.ok && f.dados) setFornecedores(f.dados);
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);

  const mudarParcela = (i: number, campo: keyof Parcela, valor: string) =>
    setParcelas((ps) =>
      ps.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)),
    );
  /** A linha do boleto colada: o vencimento e o valor que ela traz entram sozinhos e ficam travados (D29). */
  function linhaColada(i: number, texto: string) {
    mudarParcela(i, "linha", texto);
    if (texto.replace(/[^0-9]/g, "").length < 47) return setAvisoDoBoleto("");
    const r = lerLinhaDigitavel(texto, hojeNaLoja());
    if ("erro" in r) return setAvisoDoBoleto(`Parcela ${i + 1}: ${r.erro}`);
    setAvisoDoBoleto("");
    setParcelas((ps) =>
      ps.map((p, j) =>
        j === i
          ? {
              ...p,
              vencimento: r.vencimento ?? p.vencimento,
              valor: r.valorCentavos ? reaisNoCampo(r.valorCentavos) : p.valor,
            }
          : p,
      ),
    );
  }
  function maisUmaParcela() {
    setParcelas((ps) => {
      const ultima = ps[ps.length - 1]!;
      const base = /^\d{4}-\d{2}-\d{2}$/.test(ultima.vencimento)
        ? ultima.vencimento
        : hojeNaLoja();
      return [
        ...ps,
        {
          vencimento: vencimentoDoMesSeguinte(base),
          valor: ultima.valor,
          linha: "",
        },
      ];
    });
    setSujo(true);
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (jaEntrou) return;
    const problema = conferir({
      descricao,
      categoriaId,
      competencia,
      parcelas,
      motivo,
      mudando: !!conta,
    });
    if (problema) return setErro(problema);
    setErro("");
    setGravando(true);
    const chaveUsada = chave;
    const campos = {
      chave: chaveUsada,
      fornecedorId: fornecedorId ? Number(fornecedorId) : null,
      categoriaId: Number(categoriaId),
      descricao: descricao.trim(),
      competencia,
      parcelas: parcelas.map((p) => ({
        vencimento: p.vencimento,
        valorCentavos: centavosDoTexto(p.valor)!,
        linhaDigitavel: p.linha.trim() || null,
      })),
    };
    // Guardado ANTES de enviar (B1): se a resposta se perder, a gaveta aberta de novo volta com isto e com esta chave.
    pendenciasDasContas.guardar<CamposGuardados>(usuarioId, alvo, chaveUsada, {
      descricao,
      fornecedorId,
      categoriaId,
      competencia,
      parcelas,
      motivo,
      versao,
    });
    const r = conta
      ? await chamar<DetalheDaContaAPagar>(
          "/api/financeiro/contas-a-pagar/mudar",
          "POST",
          {
            ...campos,
            id: conta.id,
            versao: versao ?? conta.atual.versao,
            motivo: motivo.trim(),
          },
        )
      : await chamar<DetalheDaContaAPagar>(
          "/api/financeiro/contas-a-pagar",
          "POST",
          campos,
        );
    const codigo = codigoDaResposta(r);
    const resultado = pendenciasDasContas.responder(usuarioId, alvo, chaveUsada, r.status, codigo);
    // A gaveta já fechou durante o envio (revisão do PR 748, L4): a resposta atrasada só relê a lista; não abre nem troca gaveta.
    if (!aberta.current) return aoFalhar();
    setGravando(false);
    if (resultado) setAvisoPendente(false);
    if (r.ok && r.dados) {
      setChave(novaChave());
      return aoGravar(r.dados.id);
    }
    // O 409 decide pelo código, nunca pelo texto (L1): só "ja_gravado" quer dizer que o envio anterior entrou.
    if (r.status === 409 && codigo === CODIGO_JA_GRAVADO) {
      setJaEntrou(true);
      setErro(`${r.mensagem} O envio anterior já entrou: feche e confira na lista.`);
    } else if (r.status === 409 && codigo === CODIGO_VERSAO_MUDOU) {
      setJaEntrou(true);
      setErro(`${r.mensagem} Feche e abra a conta de novo.`);
    } else setErro(r.mensagem);
    aoFalhar();
  }

  /** Descartar o envio que pode ter entrado (L2), com confirmação: a gaveta fica como está, com uma chave nova. */
  function descartarEnvio() {
    pendenciasDasContas.descartar(usuarioId, alvo);
    setAvisoPendente(false);
    setDescartando(false);
    setChave(novaChave());
  }

  const total = parcelas.reduce(
    (t, p) => t + (centavosDoTexto(p.valor) ?? 0),
    0,
  );
  const opcoesDaCategoria = [
    { valor: "", texto: "Escolha a categoria" },
    ...(plano?.grupos ?? []).flatMap((g) =>
      g.categorias
        .filter(
          (c) =>
            TIPOS_DA_CONTA_A_PAGAR.has(c.tipo) &&
            // A categoria da fatura do cartão só na conta da fatura (que já vem com ela; revisão do PR 813, B2).
            (c.chave !== CATEGORIA_DA_FATURA || String(c.id) === categoriaId) &&
            (c.ativa || String(c.id) === categoriaId),
        )
        .map((c) => ({
          valor: String(c.id),
          texto: `${g.nome}: ${c.nome} (${NOME_DO_TIPO_DE_CATEGORIA[c.tipo]})`,
        })),
    ),
  ];
  const opcoesDoFornecedor = [
    { valor: "", texto: "Sem fornecedor" },
    ...fornecedores
      .filter((f) => f.ativo || String(f.id) === fornecedorId)
      .map((f) => ({ valor: String(f.id), texto: f.nome })),
  ];

  return (
    <JanelaModal
      titulo={
        conta
          ? `Mudar a conta ${conta.atual.descricao}`
          : "Lançar conta a pagar"
      }
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">
            {conta ? "Mudar a conta" : "Nova conta a pagar"}
          </span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">
              {descricao.trim() || "Conta a pagar"}
            </span>
            <span className="cad-gaveta__sub">
              Total:{" "}
              {reaisNoCampo(total) ? `R$ ${reaisNoCampo(total)}` : "R$ 0,00"}
            </span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Cancelar />
          <Botao
            type="submit"
            form={idDoForm}
            disabled={gravando || !plano || jaEntrou}
            data-testid="salvar-conta"
          >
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
        <form
          id={idDoForm}
          className="cad-form"
          onSubmit={(e) => void salvar(e)}
          noValidate
        >
          <BotaoExemplos />
          {avisoPendente && pendente && (
            <Aviso tipo="atencao" data-testid="aviso-pendente">
              O envio anterior (às {horaNaLoja(new Date(pendente.em))}) pode ter
              entrado. Tocar em {conta ? "Salvar a mudança" : "Lançar conta"}{" "}
              confere sem gravar de novo.{" "}
              {descartando ? (
                <>
                  Descartar? Se o envio anterior entrou, a conta já está na lista; descartar só tira este aviso.{" "}
                  <Botao type="button" variante="perigo" onClick={descartarEnvio} data-testid="confirmar-descartar-envio">
                    Sim, descartar
                  </Botao>{" "}
                  <Botao type="button" variante="secundario" onClick={() => setDescartando(false)}>
                    Não
                  </Botao>
                </>
              ) : (
                <Botao type="button" variante="secundario" onClick={() => setDescartando(true)} data-testid="descartar-envio">
                  Descartar este envio
                </Botao>
              )}
            </Aviso>
          )}
          {conta && (
            <Aviso tipo="info">
              Mudar grava uma versão nova (a antiga fica no histórico) e a conta
              volta a esperar a aprovação de um sócio.
            </Aviso>
          )}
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
            {parcelas.map((p, i) => {
              const boleto = lidoDoBoleto(p.linha);
              return (
                <fieldset
                  key={i}
                  className="cp-parcela"
                  data-testid={`parcela-${i + 1}`}
                >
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
                    explicacao="Opcional. Cole os números de cima do código de barras: o vencimento e o valor vêm dele e não podem ser diferentes."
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
                    readOnly={!!boleto?.vencimento}
                    onChange={(e) =>
                      mudarParcela(i, "vencimento", e.target.value)
                    }
                  />
                  <Campo
                    rotulo={`Valor da parcela ${i + 1}`}
                    explicacao="Em reais, com vírgula nos centavos."
                    exemplo="1.250,90"
                    prefixo="R$"
                    value={p.valor}
                    readOnly={!!boleto?.valorCentavos}
                    inputMode="decimal"
                    maxLength={16}
                    onChange={(e) => mudarParcela(i, "valor", e.target.value)}
                    autoComplete="off"
                  />
                  {boleto && (boleto.vencimento || boleto.valorCentavos) && (
                    <p className="lp-suave" data-testid={`do-boleto-${i + 1}`}>
                      {boleto.vencimento && boleto.valorCentavos
                        ? "O vencimento e o valor vêm"
                        : boleto.vencimento
                          ? "O vencimento vem"
                          : "O valor vem"}{" "}
                      do boleto e não podem ser diferentes dele. Para mudar,
                      apague a linha do boleto.
                    </p>
                  )}
                </fieldset>
              );
            })}
            {avisoDoBoleto && <Aviso tipo="atencao">{avisoDoBoleto}</Aviso>}
            {parcelas.length < L.parcelasMaximo && (
              <Botao
                type="button"
                variante="secundario"
                onClick={maisUmaParcela}
                data-testid="mais-parcela"
              >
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
