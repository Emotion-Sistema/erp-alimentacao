"use client";

/**
 * Tela "Fornecedores" na LISTA PADRÃO (decisão 0042, parte 11a; o exemplo é Produtos):
 * - Visões: Todos, Ativos e Desativados, com a contagem já com a busca e o filtro.
 * - Busca sem acento (nome, contato, e-mail e os números do CPF ou CNPJ) e o chip "Prazo de entrega".
 * - Colunas: fornecedor (com o CPF ou CNPJ embaixo), contato, telefone (liga), e-mail, prazo, endereço, observação e a
 *   situação. Os dados de contato, a observação e o documento só para quem gerencia cadastros: o servidor manda nulos
 *   para os outros (ex.: cozinheira), e a tela nem mostra essas colunas (nem no "Colunas").
 * - "Novo fornecedor" e a linha abrem a gaveta (o formulário de antes, com a busca do CNPJ). "Ativo" continua no
 *   formulário (desmarcar tira de uso; nada é apagado). Rotas e conferências de sempre: `/api/cadastros/fornecedores`.
 * - No celular: cartões e o "+" flutuante. Colunas, visão e ordem ficam neste aparelho, por pessoa.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Aviso, Botao, Cartao, Dado, FichaDeDados, Icone, Selo, SeloDeSituacao } from "@erp/interface";
import { AjudaRecolhida, Campo, Marcador } from "../../Campo";
import { chamar } from "../../chamar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
  colunasDaLista,
} from "../../lista-padrao";
import { AvisoComDesfazer, type AvisoRapido } from "../../pecas/AvisoComDesfazer";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { cnpjValido, digitarComMascara, mascararDocumento, mascararTelefone, soDigitos } from "../auxiliares";

type Fornecedor = {
  id: number;
  nome: string;
  documento: string | null;
  contato: string | null;
  telefone: string | null;
  email: string | null;
  prazoEntregaDias: number | null;
  prazoPagamentoDias: number | null;
  observacao: string | null;
  endereco: string | null;
  ativo: boolean;
};

let numeroDoAviso = 0;
const ID_DA_LISTA = "lista-fornecedores";
const VISOES = ["todos", "ativos", "desativados"] as const;
type VisaoDeFornecedores = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDeFornecedores, string> = { todos: "Todos", ativos: "Ativos", desativados: "Desativados" };
const PADRAO: PreferenciasDaLista<VisaoDeFornecedores> = { visao: "todos", escondidas: ["email", "observacao", "pagamento"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (f: Fornecedor, v: VisaoDeFornecedores) => v === "todos" || (v === "ativos" ? f.ativo : !f.ativo);
const PRAZOS = [
  { valor: "mesmo-dia", texto: "No mesmo dia", vale: (d: number | null) => d === 0 },
  { valor: "ate-2", texto: "1 ou 2 dias", vale: (d: number | null) => d !== null && d >= 1 && d <= 2 },
  { valor: "3-ou-mais", texto: "3 dias ou mais", vale: (d: number | null) => d !== null && d >= 3 },
  { valor: "sem", texto: "Sem prazo informado", vale: (d: number | null) => d === null },
];
const textoDoPrazo = (d: number | null) => (d === null ? null : `${d} ${d === 1 ? "dia" : "dias"}`);

export function Fornecedores({ podeGerenciar, usuarioId }: { podeGerenciar: boolean; usuarioId: number }) {
  const [lista, setLista] = useState<Fornecedor[] | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  /** "novo" = criação; número = id em edição. */
  const [editando, setEditando] = useState<"novo" | number | null>(null);
  const [busca, setBusca] = useState("");
  const [prazo, setPrazo] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista(`fornecedores.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const carregar = useCallback(async () => {
    const r = await chamar<Fornecedor[]>("/api/cadastros/fornecedores");
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const todos = lista ?? [];
  const emEdicao = typeof editando === "number" ? todos.find((f) => f.id === editando) : undefined;
  const regraDoPrazo = PRAZOS.find((p) => p.valor === prazo);
  const filtrados = todos.filter((f) => (!regraDoPrazo || regraDoPrazo.vale(f.prazoEntregaDias)) && achaNaBusca(busca, f.nome, f.contato, f.email, f.documento ? soDigitos(f.documento) : null, f.documento ? mascararDocumento(f.documento) : null));
  const visao = prefs.visao;
  const naAba = filtrados.filter((f) => naVisao(f, visao));
  const abrir = podeGerenciar ? (f: Fornecedor) => setEditando(f.id) : undefined;
  const naoInformado = <span className="lp-suave">Não informado</span>;

  const telefone = (f: Fornecedor) => (f.telefone ? <a href={`tel:${soDigitos(f.telefone)}`}>{mascararTelefone(f.telefone)}</a> : naoInformado);
  const email = (f: Fornecedor) => (f.email ? <a href={`mailto:${f.email}`}>{f.email}</a> : naoInformado);
  const situacao = (f: Fornecedor) => <SeloDeSituacao situacao={f.ativo ? "ok" : "inativo"}>{f.ativo ? "Ativo" : "Desativado"}</SeloDeSituacao>;
  const todasAsColunas: ColunaDaLista<Fornecedor>[] = [
    {
      id: "fornecedor",
      titulo: "Fornecedor",
      fixa: true,
      celula: (f) => (
        <NomeQueAbre
          nome={f.nome}
          rotulo={`Editar ${f.nome}`}
          aoAbrir={abrir && (() => abrir(f))}
          detalhe={f.documento ? <span data-testid="documento-do-fornecedor">{mascararDocumento(f.documento)}</span> : undefined}
        />
      ),
      ordenar: (f) => f.nome,
    },
    ...(podeGerenciar
      ? ([
          { id: "contato", titulo: "Contato", celula: (f) => f.contato ?? naoInformado, ordenar: (f) => f.contato },
          { id: "telefone", titulo: "Telefone", celula: telefone },
          { id: "email", titulo: "E-mail", celula: email, ordenar: (f) => f.email },
        ] satisfies ColunaDaLista<Fornecedor>[])
      : []),
    { id: "prazo", titulo: "Prazo de entrega", celula: (f) => <span className="lp-numero">{textoDoPrazo(f.prazoEntregaDias) ?? "—"}</span>, ordenar: (f) => f.prazoEntregaDias },
    // O prazo de pagamento combinado (migração 0231): a compra sem "Vence em" vence esse prazo depois da entrada.
    { id: "pagamento", titulo: "Prazo de pagamento", celula: (f) => <span className="lp-numero">{textoDoPrazo(f.prazoPagamentoDias) ?? "—"}</span>, ordenar: (f) => f.prazoPagamentoDias },
    ...(podeGerenciar ? ([{ id: "endereco", titulo: "Endereço", celula: (f) => (f.endereco ? <span className="cad-texto-curto">{f.endereco}</span> : naoInformado), ordenar: (f) => f.endereco }] satisfies ColunaDaLista<Fornecedor>[]) : []),
    // A observação também é só de quem gerencia: o servidor já apaga para os outros.
    ...(podeGerenciar
      ? ([{ id: "observacao", titulo: "Observação", celula: (f) => (f.observacao ? <span className="cad-texto-curto">{f.observacao}</span> : <span className="lp-suave">—</span>) }] satisfies ColunaDaLista<Fornecedor>[])
      : []),
    { id: "situacao", titulo: "Situação", celula: situacao, ordenar: (f) => (f.ativo ? 0 : 1) },
  ];
  const { colunas, botaoColunas } = colunasDaLista(todasAsColunas, prefs, setPrefs);
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (f: Fornecedor) => ({ "data-testid": `fornecedor-${f.nome}`, className: f.ativo ? undefined : "lp-linha--desligada" });

  const filtrando = !!(busca.trim() || prazo);
  const vazio = !lista
    ? null
    : todos.length === 0
      ? podeGerenciar
        ? "Nenhum fornecedor cadastrado. Toque em Novo fornecedor para cadastrar de quem a casa compra."
        : "Nenhum fornecedor cadastrado."
      : linhas.length === 0
        ? busca.trim()
          ? `Nenhum fornecedor com "${busca.trim()}".`
          : prazo
            ? "Nenhum fornecedor com este prazo."
            : "Nenhum fornecedor nesta visão."
        : null;
  const abrirNovo = () => setEditando("novo");

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo="Fornecedores"
        intro="De quem a casa compra: contato, prazo de entrega e o CPF ou CNPJ. Os ingredientes e as embalagens apontam para cá."
        acoes={
          podeGerenciar && (
            <Botao variante={editando !== null ? "secundario" : "primario"} onClick={abrirNovo}>
              <Icone nome="mais" />
              Novo fornecedor
            </Botao>
          )
        }
      />
      {todos.length > 0 && (
        <>
          <BarraDaLista
            direita={
              !celular && (
                <BotaoColunas {...botaoColunas} />
              )
            }
          >
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar fornecedor" exemplo="Buscar (ex.: atacado)" />
            <ChipDeFiltro rotulo="Prazo de entrega" todosTexto="Qualquer prazo" opcoes={PRAZOS.map(({ valor, texto }) => ({ valor, texto }))} valor={prazo} aoMudar={setPrazo} />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões dos fornecedores"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeFornecedores })}
            visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((f) => naVisao(f, v)).length }))}
          />
        </>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={lista ? "" : erro}
        textoCarregando="Carregando os fornecedores..."
        aoTentarDeNovo={() => void carregar()}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setPrazo("");
              }}
            >
              Limpar a busca e os filtros
            </Botao>
          )
        }
      >
        {lista && erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {celular ? (
          <CartoesDaLista
            rotulo="Fornecedores"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(f) => f.id}
            propsDaLinha={propsDaLinha}
            cartao={(f) => (
              <CartaoQueAbre
                titulo={f.nome}
                rotulo={`Editar ${f.nome}`}
                aoAbrir={abrir && (() => abrir(f))}
                lado={situacao(f)}
                depois={podeGerenciar && f.telefone ? telefone(f) : undefined}
              >
                {podeGerenciar && f.documento && <span>{mascararDocumento(f.documento)}</span>}
                {podeGerenciar && f.contato && <span>{f.contato}</span>}
                {f.prazoEntregaDias !== null && <span>Prazo de entrega: {textoDoPrazo(f.prazoEntregaDias)}</span>}
                {f.prazoPagamentoDias !== null && <span>Prazo de pagamento: {textoDoPrazo(f.prazoPagamentoDias)}</span>}
                {podeGerenciar && f.endereco && <span>{f.endereco}</span>}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Fornecedores"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(f) => f.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={typeof editando === "number" ? editando : null}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeGerenciar && editando === null && <BotaoFlutuante rotulo="Novo fornecedor" aoClicar={abrirNovo} />}
      {podeGerenciar && editando !== null && (editando === "novo" || emEdicao) && (
        <FormularioFornecedor
          key={editando === "novo" ? "novo" : emEdicao!.id}
          fornecedor={emEdicao}
          aoSalvar={async (texto) => {
            setEditando(null);
            setBusca("");
            setPrazo("");
            await carregar();
            setAviso({ id: ++numeroDoAviso, texto });
          }}
          aoFechar={() => setEditando(null)}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}

type DadosDoCnpj = {
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  situacao: string | null;
  ativa: boolean;
  endereco: string | null;
  telefone: string | null;
  email: string | null;
};

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/**
 * Gaveta do fornecedor (o formulário de antes): nome, CPF ou CNPJ com a busca dos dados do CNPJ, prazo, contato,
 * telefone, e-mail, endereço, observação e, ao editar, "Ativo". Rodapé fixo com Cancelar e o Salvar (o botão forte).
 */
function FormularioFornecedor({
  fornecedor,
  aoSalvar,
  aoFechar,
}: {
  fornecedor?: Fornecedor;
  aoSalvar: (texto: string) => Promise<void>;
  aoFechar: () => void;
}) {
  const [nome, setNome] = useState(fornecedor?.nome ?? "");
  const [documento, setDocumento] = useState(mascararDocumento(fornecedor?.documento ?? ""));
  const [contato, setContato] = useState(fornecedor?.contato ?? "");
  const [telefone, setTelefone] = useState(fornecedor?.telefone ?? "");
  const [email, setEmail] = useState(fornecedor?.email ?? "");
  const [endereco, setEndereco] = useState(fornecedor?.endereco ?? "");
  const [prazo, setPrazo] = useState(fornecedor?.prazoEntregaDias !== null && fornecedor ? String(fornecedor.prazoEntregaDias) : "");
  const [pagamento, setPagamento] = useState(fornecedor && fornecedor.prazoPagamentoDias !== null ? String(fornecedor.prazoPagamentoDias) : "");
  const [observacao, setObservacao] = useState(fornecedor?.observacao ?? "");
  const [ativo, setAtivo] = useState(fornecedor?.ativo ?? true);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Consulta do CNPJ: o que veio, se está buscando e a falha (a pessoa segue à mão).
  const [consulta, setConsulta] = useState<DadosDoCnpj | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [erroCnpj, setErroCnpj] = useState("");
  const [conflitos, setConflitos] = useState<string[] | null>(null);
  const [sujo, setSujo] = useState(false);
  const idDoForm = `${useId().replace(/:/g, "")}-form`;

  const digitosDoDocumento = soDigitos(documento);
  const podeBuscarCnpj = digitosDoDocumento.length === 14 && cnpjValido(digitosDoDocumento);

  async function buscarCnpj() {
    setErroCnpj("");
    setConsulta(null);
    setConflitos(null);
    setBuscando(true);
    const consultado = digitosDoDocumento;
    const r = await chamar<DadosDoCnpj>(`/api/cadastros/cnpj/${consultado}`);
    setBuscando(false);
    if (!r.ok || !r.dados) return setErroCnpj(r.mensagem);
    setConsulta(r.dados);
  }

  /** O que a consulta traria para cada campo (só o que veio preenchido). */
  function trazido(d: DadosDoCnpj) {
    return {
      nome: d.nomeFantasia ?? d.razaoSocial,
      telefone: d.telefone ? mascararTelefone(d.telefone) : null,
      email: d.email,
      endereco: d.endereco,
    };
  }

  function usarDados(d: DadosDoCnpj, sobrescrever: boolean) {
    const novo = trazido(d);
    const atual = { nome, telefone, email, endereco };
    const aplicar = (campo: keyof typeof atual, valor: string | null, definir: (v: string) => void) => {
      if (valor && (sobrescrever || !atual[campo].trim())) definir(valor);
    };
    aplicar("nome", novo.nome, setNome);
    aplicar("telefone", novo.telefone, setTelefone);
    aplicar("email", novo.email, setEmail);
    aplicar("endereco", novo.endereco, setEndereco);
    setConflitos(null);
    setConsulta(null);
  }

  function pedirParaUsar(d: DadosDoCnpj) {
    const novo = trazido(d);
    const atual = { nome, telefone, email, endereco };
    const rotulos = { nome: "Nome", telefone: "Telefone", email: "E-mail", endereco: "Endereço" } as const;
    const diferentes = (Object.keys(atual) as (keyof typeof atual)[]).filter((c) => atual[c].trim() && novo[c] && atual[c].trim() !== novo[c]);
    if (diferentes.length === 0) return usarDados(d, false);
    setConflitos(diferentes.map((c) => rotulos[c]));
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (prazo.trim() !== "" && !/^\d+$/.test(prazo.trim())) return setErro("O prazo de entrega é um número de dias (0 a 90).");
    if (pagamento.trim() !== "" && !/^\d+$/.test(pagamento.trim())) return setErro("O prazo de pagamento é um número de dias (0 a 180).");
    setEnviando(true);
    const r = await chamar("/api/cadastros/fornecedores", "POST", {
      id: fornecedor?.id,
      nome,
      // O servidor limpa o documento; mandamos só os números.
      documento: digitosDoDocumento || null,
      contato,
      telefone,
      email,
      endereco,
      prazoEntregaDias: prazo.trim() === "" ? null : Number(prazo),
      prazoPagamentoDias: pagamento.trim() === "" ? null : Number(pagamento),
      observacao,
      ativo,
    });
    setEnviando(false);
    if (!r.ok) return setErro(r.mensagem);
    await aoSalvar(fornecedor ? "Fornecedor salvo." : "Fornecedor criado.");
  }

  return (
    <JanelaModal
      titulo={fornecedor ? `Editar ${fornecedor.nome}` : "Novo fornecedor"}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{fornecedor ? "Editar fornecedor" : "Novo fornecedor"}</span>
          {fornecedor && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{fornecedor.nome}</span>
              <span className="cad-gaveta__sub">{fornecedor.ativo ? "Ativo" : "Desativado"}</span>
            </span>
          )}
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={enviando}>
            <Icone nome="ok" />
            {fornecedor ? "Salvar fornecedor" : "Criar fornecedor"}
          </Botao>
        </>
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-fornecedor"
    >
      <AjudaRecolhida>
      <form id={idDoForm} className="hor-form" onSubmit={enviar} noValidate>
        <div className="cadastros__form-linha">
          <Campo
            rotulo="Nome"
            explicacao="Nome da empresa ou da pessoa que vende para a casa."
            exemplo="Distribuidora Boa Safra."
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            autoComplete="off"
            required
          />
          <div>
            <Campo
              rotulo="CPF ou CNPJ"
              explicacao="Opcional. Digite só os números: os pontos e o traço aparecem sozinhos. Com 14 números de CNPJ, dá para buscar os dados da empresa."
              exemplo="CNPJ 11.222.333/0001-81 ou CPF 123.456.789-09 (números inventados)."
              value={documento}
              onChange={(e) => setDocumento((antes) => digitarComMascara(e.target.value, antes, mascararDocumento))}
              inputMode="numeric"
              autoComplete="off"
              maxLength={18}
            />
            {podeBuscarCnpj && (
              <Botao variante="secundario" disabled={buscando} onClick={() => void buscarCnpj()}>
                {buscando ? "Buscando..." : "Buscar dados do CNPJ"}
              </Botao>
            )}
          </div>
          <Campo
            rotulo="Contato (pessoa)"
            explicacao="Opcional. Com quem falar na hora de pedir ou reclamar."
            exemplo="Carlos, do atendimento."
            value={contato} onChange={(e) => setContato(e.target.value)} autoComplete="off" />
          <Campo
            rotulo="Telefone"
            explicacao="Opcional. Telefone ou WhatsApp com o DDD. Os parênteses e o traço aparecem sozinhos."
            exemplo="(11) 91234-5678 (número inventado)."
            value={telefone}
            onChange={(e) => setTelefone((antes) => digitarComMascara(e.target.value, antes, mascararTelefone))}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            maxLength={15}
          />
          <Campo
            rotulo="E-mail"
            explicacao="Opcional. Endereço de e-mail para enviar pedidos."
            exemplo="vendas@boasafra.exemplo.com"
            value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="off" />
          <Campo
            rotulo="Prazo de entrega (dias)"
            explicacao="Opcional. Quantos dias, em média, entre o pedido e a chegada. De 0 a 90."
            exemplo="2 = entrega em 2 dias. 0 = entrega no mesmo dia."
            value={prazo} onChange={(e) => setPrazo(e.target.value)} inputMode="numeric" autoComplete="off" />
          <Campo
            rotulo="Prazo de pagamento (dias)"
            explicacao="Opcional. O prazo para pagar que você combinou com este fornecedor, contado do dia em que a mercadoria chega. A compra lançada sem a data de vencimento vai para Contas a pagar vencendo nesse prazo. Sem prazo, ela vence em 30 dias e o financeiro é avisado para conferir. De 0 a 180."
            exemplo="28 = paga 28 dias depois da entrega. 0 = paga no dia da entrega."
            value={pagamento} onChange={(e) => setPagamento(e.target.value)} inputMode="numeric" autoComplete="off" data-testid="prazo-de-pagamento" />
        </div>
        {(consulta || erroCnpj) && (
          <div aria-live="polite" data-testid="resultado-cnpj">
            {erroCnpj && <Aviso tipo="atencao">{erroCnpj} Você pode seguir preenchendo à mão.</Aviso>}
            {consulta && (
              <Cartao>
                <h3>Dados encontrados para o CNPJ</h3>
                {!consulta.ativa && (
                  <Aviso tipo="perigo">
                    Atenção: a situação deste CNPJ na Receita é <strong>{consulta.situacao ?? "desconhecida"}</strong> (não está ATIVA). Confira antes de comprar desta empresa.
                  </Aviso>
                )}
                <FichaDeDados>
                  <Dado rotulo="Razão social" icone="documento" largo>
                    {consulta.razaoSocial}
                  </Dado>
                  <Dado rotulo="Nome fantasia">{consulta.nomeFantasia}</Dado>
                  <Dado rotulo="Situação">
                    {consulta.situacao ? (
                      <Selo variante={consulta.ativa ? "sucesso" : "perigo"} icone={consulta.ativa ? "ok" : "erro"}>
                        {consulta.situacao}
                      </Selo>
                    ) : null}
                  </Dado>
                  <Dado rotulo="Endereço" icone="local" largo>
                    {consulta.endereco}
                  </Dado>
                  <Dado rotulo="Telefone" icone="telefone">
                    {consulta.telefone ? mascararTelefone(consulta.telefone) : null}
                  </Dado>
                  <Dado rotulo="E-mail" icone="email">
                    {consulta.email}
                  </Dado>
                </FichaDeDados>
                {conflitos ? (
                  <Aviso tipo="atencao">
                    <p>
                      Você já digitou: <strong>{conflitos.join(", ")}</strong>. Quer trocar pelo que veio da Receita?
                    </p>
                    <div className="cadastros__botoes">
                      <Botao onClick={() => usarDados(consulta, true)}>Trocar pelo da Receita</Botao>
                      <Botao variante="secundario" onClick={() => usarDados(consulta, false)}>
                        Manter o que digitei
                      </Botao>
                    </div>
                  </Aviso>
                ) : (
                  <div className="cadastros__botoes">
                    <Botao onClick={() => pedirParaUsar(consulta)}>Usar estes dados</Botao>
                    <Botao variante="secundario" onClick={() => setConsulta(null)}>
                      Descartar
                    </Botao>
                  </div>
                )}
              </Cartao>
            )}
          </div>
        )}
        <Campo
          rotulo="Endereço"
          explicacao="Opcional. Onde fica o fornecedor (rua, número, bairro, cidade). Se você buscou o CNPJ, vem preenchido."
          exemplo="Rua das Flores, 120 - Centro - Campinas/SP (endereço inventado)."
          value={endereco} onChange={(e) => setEndereco(e.target.value)} autoComplete="off" maxLength={300} />
        <Campo
          rotulo="Observação"
          explicacao="Opcional. Qualquer lembrete sobre este fornecedor."
          exemplo="Só entrega de segunda a sexta, antes das 10h."
          value={observacao} onChange={(e) => setObservacao(e.target.value)} autoComplete="off" />
        {fornecedor && (
          <Marcador
            rotulo="Ativo (desmarque para tirar de uso; nada é apagado)"
            explicacao="Marcado, o fornecedor aparece para escolha. Desmarcado, deixa de aparecer, mas o histórico fica guardado."
            exemplo="Desmarque um fornecedor com quem a casa parou de comprar."
            checked={ativo}
            onChange={(e) => setAtivo(e.target.checked)}
          />
        )}
      </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
