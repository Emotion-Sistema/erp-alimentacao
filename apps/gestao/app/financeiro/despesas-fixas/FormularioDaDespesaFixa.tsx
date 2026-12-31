"use client";

/**
 * Gaveta do formulário da despesa fixa (E30 PR 7b; decisão 0079, H13 com a resposta R5): lançar o modelo novo ou mudar o que
 * existe (mudar pede o motivo, grava uma versão nova e o modelo volta a esperar a aprovação de um sócio).
 * Campos: descrição, categoria do plano de contas (custo, despesa ou investimento), fornecedor (opcional), valor de cada mês,
 * dia do vencimento, o rateio por frente (cozinha, cafeteria e delivery, em %, somando 100%; tudo vazio = "comum") e o
 * "repetir todo mês", com o mês em que começa.
 * O valor vai em centavos inteiros (`centavosDoTexto`) e o rateio em centésimos de ponto (`centesimosDoTexto`), nunca float.
 * O envio que pode ter entrado: o mesmo cuidado das contas a pagar (`pendencias-das-contas.ts`, revisão do PR 748, B1): a
 * pendência é guardada antes de enviar; sem resposta, a gaveta aberta de novo volta com o mesmo conteúdo e a mesma chave.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { CATEGORIA_DA_FATURA, CODIGO_JA_GRAVADO, CODIGO_VERSAO_MUDOU, LIMITES_DA_CONTA_A_PAGAR as L } from "@erp/dominio/contas-a-pagar";
import {
  CODIGO_CHAVE_OUTRA,
  FRENTES,
  NOME_DA_FRENTE,
  RATEIO_INTEIRO,
  centesimosDoTexto,
  centesimosNoCampo,
  percentualDoRateio,
  type DetalheDaDespesaFixa,
  type Frente,
} from "@erp/dominio/despesas-fixas";
import { NOME_DO_TIPO_DE_CATEGORIA, type PlanoDeContas } from "@erp/dominio/financeiro-contas";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos, Campo, Marcador, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { horaNaLoja, mesNaLoja, reaisNoCampo } from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { codigoDaResposta, pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";

type Fornecedor = { id: number; nome: string; ativo: boolean };
type Campos = {
  descricao: string;
  categoriaId: string;
  fornecedorId: string;
  valor: string;
  dia: string;
  rateio: Record<Frente, string>;
  repetir: boolean;
  desde: string;
  motivo: string;
  versao: number | null;
};
const TIPOS = new Set(["custo", "despesa", "investimento"]);
export const alvoDeLancarDespesa = "despesa-fixa:lancar";
export const alvoDeMudarDespesa = (id: number) => `despesa-fixa:mudar:${id}`;
const novaChave = () => crypto.randomUUID();
/** O rateio da versão nos três campos ("70", "", "30"). */
const rateioNoCampo = (rateio: readonly { frente: Frente; centesimos: number }[]): Record<Frente, string> =>
  Object.fromEntries(FRENTES.map((f) => [f, centesimosNoCampo(rateio.find((x) => x.frente === f)?.centesimos ?? 0).replace(/^0$/, "")])) as Record<Frente, string>;

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** Confere antes de enviar (o servidor confere tudo de novo). */
function conferir(c: Campos, mudando: boolean): string {
  if (c.descricao.trim().length < L.descricaoMinima) return `Escreva a descrição (pelo menos ${L.descricaoMinima} letras).`;
  if (!c.categoriaId) return "Escolha a categoria.";
  const v = centavosDoTexto(c.valor);
  if (v === null || v < 1) return "Valor inválido. Use o formato 1.250,90.";
  const dia = Number(c.dia);
  if (!Number.isInteger(dia) || dia < 1 || dia > 31) return "O dia do vencimento vai de 1 a 31.";
  const partes = FRENTES.map((f) => centesimosDoTexto(c.rateio[f]));
  if (partes.some((p) => p === null)) return "Percentual do rateio inválido. Use o formato 33,33.";
  const soma = (partes as number[]).reduce((t, p) => t + p, 0);
  if (soma !== 0 && soma !== RATEIO_INTEIRO) return `O rateio soma ${percentualDoRateio(soma)}: precisa dar 100% (ou deixe tudo vazio para "comum").`;
  if (c.repetir && !/^\d{4}-(0[1-9]|1[0-2])$/.test(c.desde)) return 'Escolha o mês em que o "repetir todo mês" começa.';
  if (mudando && c.motivo.trim().length < L.motivoMinimo) return "Escreva o motivo da mudança.";
  return "";
}

export function FormularioDaDespesaFixa({
  despesa,
  usuarioId,
  aoFechar,
  aoGravar,
  aoFalhar,
}: {
  despesa?: DetalheDaDespesaFixa;
  usuarioId: number;
  aoFechar: () => void;
  aoGravar: (id: number) => void;
  aoFalhar: () => void;
}) {
  const atual = despesa?.atual;
  const alvo = despesa ? alvoDeMudarDespesa(despesa.id) : alvoDeLancarDespesa;
  const [pendente] = useState(() => pendenciasDasContas.ler<Campos>(usuarioId, alvo));
  const [campos, setCampos] = useState<Campos>(
    () =>
      pendente?.campos ?? {
        descricao: atual?.descricao ?? "",
        categoriaId: atual ? String(atual.categoriaId) : "",
        fornecedorId: atual?.fornecedorId ? String(atual.fornecedorId) : "",
        valor: atual ? reaisNoCampo(atual.valorCentavos) : "",
        dia: atual ? String(atual.diaVencimento) : "10",
        rateio: rateioNoCampo(atual?.rateio ?? []),
        repetir: atual?.repetir ?? false,
        desde: atual?.desde ?? mesNaLoja(),
        motivo: "",
        versao: atual?.versao ?? null,
      },
  );
  const mudar = <K extends keyof Campos>(k: K, v: Campos[K]) => setCampos((c) => ({ ...c, [k]: v }));
  const [avisoPendente, setAvisoPendente] = useState(pendente !== null);
  const [jaEntrou, setJaEntrou] = useState(false);
  const [descartando, setDescartando] = useState(false);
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
  const [gravando, setGravando] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const idDoForm = useId();

  const ler = useCallback(async () => {
    const [p, f] = await Promise.all([chamar<PlanoDeContas>("/api/financeiro/plano-de-contas"), chamar<Fornecedor[]>("/api/cadastros/fornecedores")]);
    if (p.ok && p.dados) setPlano(p.dados);
    else setErro(p.mensagem);
    if (f.ok && f.dados) setFornecedores(f.dados);
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (jaEntrou) return;
    const problema = conferir(campos, !!despesa);
    if (problema) return setErro(problema);
    setErro("");
    setGravando(true);
    const chaveUsada = chave;
    const corpo = {
      chave: chaveUsada,
      fornecedorId: campos.fornecedorId ? Number(campos.fornecedorId) : null,
      categoriaId: Number(campos.categoriaId),
      descricao: campos.descricao.trim(),
      valorCentavos: centavosDoTexto(campos.valor)!,
      diaVencimento: Number(campos.dia),
      repetir: campos.repetir,
      desde: campos.repetir ? campos.desde : null,
      rateio: FRENTES.map((f) => ({ frente: f, centesimos: centesimosDoTexto(campos.rateio[f]) ?? 0 })).filter((r) => r.centesimos > 0),
    };
    pendenciasDasContas.guardar<Campos>(usuarioId, alvo, chaveUsada, campos);
    const r = despesa
      ? await chamar<DetalheDaDespesaFixa>("/api/financeiro/despesas-fixas/mudar", "POST", {
          ...corpo,
          id: despesa.id,
          versao: campos.versao ?? despesa.atual.versao,
          motivo: campos.motivo.trim(),
        })
      : await chamar<DetalheDaDespesaFixa>("/api/financeiro/despesas-fixas", "POST", corpo);
    const codigo = codigoDaResposta(r);
    const resultado = pendenciasDasContas.responder(usuarioId, alvo, chaveUsada, r.status, codigo);
    if (!aberta.current) return aoFalhar();
    setGravando(false);
    if (resultado) setAvisoPendente(false);
    if (r.ok && r.dados) {
      setChave(novaChave());
      return aoGravar(r.dados.id);
    }
    if (r.status === 409 && codigo === CODIGO_CHAVE_OUTRA) {
      // A chave é de outro lançamento (revisão do PR 772, B1): uma chave nova; tocar de novo grava este.
      setChave(novaChave());
      setErro("Este envio já foi usado em outro lançamento. Toque de novo para gravar este.");
    } else if (r.status === 409 && codigo === CODIGO_JA_GRAVADO) {
      setJaEntrou(true);
      setErro(`${r.mensagem} O envio anterior já entrou: feche e confira na lista.`);
    } else if (r.status === 409 && codigo === CODIGO_VERSAO_MUDOU) {
      setJaEntrou(true);
      setErro(`${r.mensagem} Feche e abra a despesa fixa de novo.`);
    } else setErro(r.mensagem);
    aoFalhar();
  }

  const soma = FRENTES.reduce((t, f) => t + (centesimosDoTexto(campos.rateio[f]) ?? 0), 0);
  const opcoesDaCategoria = [
    { valor: "", texto: "Escolha a categoria" },
    ...(plano?.grupos ?? []).flatMap((g) =>
      g.categorias
        // A categoria da fatura do cartão não é de despesa fixa (revisão do PR 813, B2).
        .filter((c) => TIPOS.has(c.tipo) && c.chave !== CATEGORIA_DA_FATURA && (c.ativa || String(c.id) === campos.categoriaId))
        .map((c) => ({ valor: String(c.id), texto: `${g.nome}: ${c.nome} (${NOME_DO_TIPO_DE_CATEGORIA[c.tipo]})` })),
    ),
  ];
  const opcoesDoFornecedor = [
    { valor: "", texto: "Sem fornecedor" },
    ...fornecedores.filter((f) => f.ativo || String(f.id) === campos.fornecedorId).map((f) => ({ valor: String(f.id), texto: f.nome })),
  ];

  return (
    <JanelaModal
      titulo={despesa ? `Mudar a despesa fixa ${despesa.atual.descricao}` : "Lançar despesa fixa"}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{despesa ? "Mudar a despesa fixa" : "Nova despesa fixa"}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{campos.descricao.trim() || "Despesa fixa"}</span>
            <span className="cad-gaveta__sub">Por mês: R$ {campos.valor || "0,00"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando || !plano || jaEntrou} data-testid="salvar-despesa-fixa">
            <Icone nome="ok" />
            {despesa ? "Salvar a mudança" : "Lançar despesa fixa"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-lancar-despesa-fixa"
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="cad-form" onSubmit={(e) => void salvar(e)} noValidate>
          <BotaoExemplos />
          {avisoPendente && pendente && (
            <Aviso tipo="atencao" data-testid="aviso-pendente">
              O envio anterior (às {horaNaLoja(new Date(pendente.em))}) pode ter entrado. Tocar em{" "}
              {despesa ? "Salvar a mudança" : "Lançar despesa fixa"} confere sem gravar de novo.{" "}
              {descartando ? (
                <>
                  Descartar? Se o envio anterior entrou, ele já está gravado; descartar só tira este aviso.{" "}
                  <Botao
                    type="button"
                    variante="perigo"
                    onClick={() => {
                      pendenciasDasContas.descartar(usuarioId, alvo);
                      setAvisoPendente(false);
                      setDescartando(false);
                      setChave(novaChave());
                    }}
                    data-testid="confirmar-descartar-envio"
                  >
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
          {despesa && (
            <Aviso tipo="info">
              Mudar grava uma versão nova (a antiga fica no histórico) e a despesa fixa volta a esperar a aprovação de um sócio. As
              contas que já foram lançadas não mudam.
            </Aviso>
          )}
          <Campo
            rotulo="Descrição"
            explicacao="O que é a despesa, do jeito que vocês falam. A conta de cada mês leva este nome."
            exemplo="Aluguel da loja"
            value={campos.descricao}
            maxLength={L.descricaoMaxima}
            onChange={(e) => mudar("descricao", e.target.value)}
            autoComplete="off"
            data-testid="campo-descricao"
          />
          <Selecao
            rotulo="Categoria"
            explicacao="Onde a despesa entra no plano de contas (o resultado do mês usa esta escolha)."
            exemplo="Despesas fixas: Aluguel"
            opcoes={opcoesDaCategoria}
            value={campos.categoriaId}
            onChange={(e) => mudar("categoriaId", e.target.value)}
            data-testid="campo-categoria"
          />
          <Selecao
            rotulo="Fornecedor"
            explicacao="Quem recebe. Pode ficar sem fornecedor."
            exemplo="Imobiliária"
            opcoes={opcoesDoFornecedor}
            value={campos.fornecedorId}
            onChange={(e) => mudar("fornecedorId", e.target.value)}
            data-testid="campo-fornecedor"
          />
          <Campo
            rotulo="Valor de cada mês"
            explicacao="Em reais, com vírgula nos centavos. Ao lançar a conta de um mês à mão, dá para pôr o valor daquele mês."
            exemplo="3.000,00"
            prefixo="R$"
            value={campos.valor}
            inputMode="decimal"
            maxLength={16}
            onChange={(e) => mudar("valor", e.target.value)}
            autoComplete="off"
            data-testid="campo-valor"
          />
          <Campo
            rotulo="Dia do vencimento"
            explicacao="O dia do mês em que vence. No mês que não tem esse dia (31 em abril), vence no último dia."
            exemplo="10"
            type="number"
            min={1}
            max={31}
            value={campos.dia}
            onChange={(e) => mudar("dia", e.target.value)}
            data-testid="campo-dia"
          />
          <fieldset className="df-rateio" data-testid="rateio">
            <legend>Rateio entre as frentes</legend>
            <p className="lp-suave">
              Quanto da despesa vai para cada frente no resultado do mês. Soma 100%; tudo vazio, a despesa é &quot;comum&quot;.
            </p>
            {FRENTES.map((f) => (
              <Campo
                key={f}
                rotulo={NOME_DA_FRENTE[f]}
                explicacao={`A parte da ${NOME_DA_FRENTE[f].toLowerCase()}, em %.`}
                exemplo="33,33"
                sufixo="%"
                value={campos.rateio[f]}
                inputMode="decimal"
                maxLength={6}
                onChange={(e) => mudar("rateio", { ...campos.rateio, [f]: e.target.value })}
                autoComplete="off"
                data-testid={`campo-rateio-${f}`}
              />
            ))}
            <p className="lp-suave" data-testid="soma-do-rateio">
              Soma: {percentualDoRateio(soma)}
            </p>
          </fieldset>
          <Marcador
            rotulo="Repetir todo mês"
            explicacao="Ligado, o sistema lança a conta de cada mês sozinho, no dia 1 ou 10 dias antes do vencimento (o que vier primeiro). Com a despesa fixa aprovada por um sócio, a conta já nasce aprovada."
            exemplo="Aluguel: ligado"
            checked={campos.repetir}
            onChange={(e) => mudar("repetir", e.target.checked)}
            data-testid="campo-repetir"
          />
          {campos.repetir && (
            <Campo
              rotulo="A partir de"
              explicacao="O primeiro mês que o sistema lança sozinho (deste mês em diante). Se a conta deste mês já foi lançada, escolha o mês seguinte."
              exemplo="Fevereiro de 2027"
              type="month"
              value={campos.desde}
              onChange={(e) => mudar("desde", e.target.value)}
              data-testid="campo-desde"
            />
          )}
          {despesa && (
            <AreaDeTexto
              rotulo="Motivo da mudança"
              explicacao="Por que a despesa fixa mudou. Fica no histórico, com o seu nome."
              exemplo="Reajuste do aluguel"
              value={campos.motivo}
              maxLength={L.motivoMaximo}
              onChange={(e) => mudar("motivo", e.target.value)}
              data-testid="campo-motivo"
            />
          )}
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
