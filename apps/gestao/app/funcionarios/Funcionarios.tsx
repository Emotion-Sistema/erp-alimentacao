"use client";

/**
 * Tela "Funcionários" na LISTA PADRÃO (decisão 0042, parte 9; imagens aprovadas `funcionarios-v1` e `cargos-v1` em
 * cerebro/frentes/layout-gestao/). Duas abas:
 * - **Funcionários:** visões Todos, Ativos e Desligados (com contagem), busca por nome ou usuário, chip Cargo,
 *   Colunas e ordem. Colunas: a pessoa (iniciais, nome e usuário), cargos em pílula, situação (com a palavra), último
 *   acesso e, escondidas no começo, o código da cozinha e o segundo fator. A linha abre a gaveta da pessoa (abas Dados,
 *   Cargos e Acesso). No celular, cartões, a folha de baixo e o "+" flutuante.
 * - **Cargos:** a tabela "Pode / Não pode" da matriz real (`TabelaDosCargos.tsx`), só para leitura.
 *
 * Decisão 0062: a coluna e o selo "Desconto" (com ou sem desconto de funcionário) e, na aba Dados da gaveta, a chave
 * "Desconto de funcionário: sim / não" (`ChaveDoDesconto.tsx`; só sócios e administrador mudam, os outros só leem).
 *
 * Nada mudou nas regras: as mesmas rotas de antes (`/api/usuarios...`), a mesma permissão (`usuarios.ver` para ver,
 * `usuarios.gerenciar` para mexer, `codigos.desbloquear` para desbloquear) e o servidor confere tudo de novo.
 * `cargosQueDa` (o QUEM_ATRIBUI do cargo ativo) só esconde o que o servidor recusaria.
 *
 * Matrícula e CPF (decisão 0063): a coluna Matrícula (e a busca por ela) para todos que veem funcionários. O CPF só chega
 * do servidor para quem cadastra e pode mexer na pessoa: mascarado na lista (***.456.789-**), "CPF pendente" para quem foi
 * cadastrado antes, inteiro só no "Mostrar CPF" da gaveta (registrado). O cadastro novo pede o CPF; se o CPF é de alguém
 * desligado, a gaveta avisa que a pessoa já existe e oferece trazê-la de volta com a mesma matrícula.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import type { TabelaDeCargos } from "@erp/dominio/tabela-de-cargos";
import { quemPode } from "@erp/dominio/configuracoes";
import { formatarMatricula } from "@erp/dominio/matricula";
import { QUEM_TEM_SEGUNDO_FATOR } from "@erp/dominio/permissoes";
import { Campo, AjudaRecolhida, Selecao } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../pecas/JanelaModal";
import { chamar } from "../chamar";
import { Abas } from "../pecas/Abas";
import {
  AbasDaGaveta,
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  ordenarLinhas,
  PainelDaAba,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  semAcento,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
  colunasDaLista,
  usarPagina,
} from "../lista-padrao";
import { TabelaDosCargos } from "./TabelaDosCargos";
import { ChaveDoDesconto, SeloDoDesconto, type ChaveDoDescontoNaTela } from "./ChaveDoDesconto";

type CpfDaPessoa = { situacao: "informado" | "pendente" | "ilegivel"; mascarado: string | null };
type Usuario = {
  id: number;
  nome: string;
  login: string;
  /** Decisão 0063: o número da pessoa. */
  matricula: number | null;
  /** Só para quem cadastra e pode mexer nesta pessoa (o servidor nem manda para os outros). */
  cpf?: CpfDaPessoa;
  ativo: boolean;
  cargos: string[];
  codigoDefinido: boolean;
  codigoBloqueado: boolean;
  segundoFatorConfigurado: boolean;
  ultimoAcesso: string | null;
  desconto: ChaveDoDescontoNaTela;
};
type Opcao = { valor: string; texto: string };
type Mensagem = { tipo: "sucesso" | "perigo"; texto: string } | null;
type AbaDaTela = "funcionarios" | "cargos";

const VISOES = ["todos", "ativos", "desligados"] as const;
type VisaoDeFuncionarios = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDeFuncionarios, string> = { todos: "Todos", ativos: "Ativos", desligados: "Desligados" };
const naVisao = (u: Usuario, v: VisaoDeFuncionarios) => v === "todos" || (v === "ativos" ? u.ativo : !u.ativo);

const ID_DA_LISTA = "lista-de-funcionarios";

type Props = {
  usuarioId: number;
  abaInicial: AbaDaTela;
  cargos: Opcao[];
  cargosQueDa: string[];
  cargosComSegundoFator: string[];
  verSegundoFator: boolean;
  podeGerenciar: boolean;
  podeDesbloquear: boolean;
  /** Muda a chave "Desconto de funcionário" (funcionarios.desconto, decisão 0062); a API confere de novo. */
  podeMudarDesconto: boolean;
  /** "Definir nova senha" de outra pessoa (`usuarios.nova_senha`, decisão 0011, 19/12/2026); a API confere de novo. */
  podeDefinirSenha: boolean;
  /** Último acesso é dado de auditoria: só com `auditoria.ver` (o servidor manda `null` para os outros). */
  verUltimoAcesso: boolean;
  tabela: TabelaDeCargos;
  /**
   * Quem vê está em quarentena (sócio investidor ou Programador novo, decisão 0011, H5 e H7), ou nulo. A tela esconde o que
   * o servidor recusaria: em quem é sócio ou Programador (`cargosProtegidosPelaQuarentena`), dar ou tirar cargo, desligar,
   * código e segundo fator; em qualquer pessoa, a senha nova; e, para o sócio investidor (`semDarProgramador`), dar o
   * cargo de Programador. A API confere de novo.
   */
  quarentena: { nome: string; horas: number; semDarProgramador: boolean } | null;
  cargosProtegidosPelaQuarentena: string[];
};

/** Os cargos que quem vê pode dar agora: QUEM_ATRIBUI, menos o de Programador para o sócio investidor em quarentena. */
const cargosQueDaAgora = (p: Pick<Props, "cargosQueDa" | "quarentena">) => (p.quarentena?.semDarProgramador ? p.cargosQueDa.filter((c) => c !== "programador") : p.cargosQueDa);

/** O que fica guardado neste aparelho, por pessoa. */
const PADRAO: PreferenciasDaLista<VisaoDeFuncionarios> = { visao: "todos", escondidas: ["codigo", "segundoFator"], ordem: null };
const validarPreferencias = validadorDePreferencias(VISOES, PADRAO);


// ---------------------------------------------------------------- último acesso (no fuso da loja)

const FUSO = "America/Sao_Paulo";
const formatoDia = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: FUSO });
const formatoHora = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: FUSO });
/** "Hoje", "Ontem" ou "04/12/2026", e a hora "13h42". */
function partesDoAcesso(v: string): { dia: string; hora: string } {
  const d = new Date(v);
  const dia = formatoDia.format(d);
  const hoje = formatoDia.format(new Date());
  const ontem = formatoDia.format(new Date(Date.now() - 24 * 60 * 60 * 1000));
  return { dia: dia === hoje ? "Hoje" : dia === ontem ? "Ontem" : dia, hora: formatoHora.format(d).replace(":", "h") };
}
const textoDoAcesso = (v: string | null) => {
  if (!v) return "Nunca entrou";
  const p = partesDoAcesso(v);
  return `${p.dia}, às ${p.hora}`;
};

/** Iniciais do nome (sem foto no cadastro): "Luciana Rocha" vira "LR". */
function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  const primeira = partes[0]?.charAt(0) ?? "";
  const ultima = partes.length > 1 ? partes[partes.length - 1]!.charAt(0) : "";
  return (primeira + ultima).toUpperCase();
}

function Iniciais({ nome, grande }: { nome: string; grande?: boolean }) {
  // Decorativa: o nome está logo ao lado.
  return (
    <span className={grande ? "fun-iniciais fun-iniciais--grande" : "fun-iniciais"} aria-hidden="true">
      {iniciais(nome)}
    </span>
  );
}

function Situacao({ u }: { u: Usuario }) {
  return (
    <span className="fun-situacao" data-testid="situacao-da-pessoa">
      <SeloDeSituacao situacao={u.ativo ? "ok" : "inativo"}>{u.ativo ? "Ativo" : "Desligado"}</SeloDeSituacao>
      {u.ativo && u.codigoBloqueado && <SeloDeSituacao situacao="urgente">Código bloqueado</SeloDeSituacao>}
      {u.ativo && cpfPendente(u) && <SeloDeSituacao situacao="atencao">CPF pendente</SeloDeSituacao>}
    </span>
  );
}

/** Ativa sem CPF (cadastrada antes da matrícula) ou com o CPF ilegível (gravado em outro ambiente). */
const cpfPendente = (u: Usuario) => !!u.cpf && u.cpf.situacao !== "informado";

/** "0007" (ou nada, para quem não tem). */
const textoDaMatricula = (u: Usuario) => formatarMatricula(u.matricula);

function SeloDoCodigo({ u }: { u: Usuario }) {
  return u.codigoBloqueado ? (
    <SeloDeSituacao situacao="urgente">Bloqueado</SeloDeSituacao>
  ) : u.codigoDefinido ? (
    <SeloDeSituacao situacao="ok">Definido</SeloDeSituacao>
  ) : (
    <SeloDeSituacao situacao="inativo">Não definido</SeloDeSituacao>
  );
}

export function Funcionarios(props: Props) {
  const { cargos, podeGerenciar, verSegundoFator, verUltimoAcesso, usuarioId } = props;
  const [aba, setAba] = useState<AbaDaTela>(props.abaInicial);
  const [lista, setLista] = useState<Usuario[] | null>(null);
  const [erro, setErro] = useState("");
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const [busca, setBusca] = useState("");
  const [cargo, setCargo] = useState("");
  // Gaveta: "novo" (cadastro) ou o id da pessoa aberta.
  const [gaveta, setGaveta] = useState<"novo" | number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`funcionarios.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();
  const nomeDoCargo = useCallback((c: string) => cargos.find((x) => x.valor === c)?.texto ?? c, [cargos]);

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<Usuario[]>("/api/usuarios");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  /** Troca de aba e deixa o endereço com ela (?aba=cargos), para o link abrir no mesmo lugar. */
  function trocarAba(a: AbaDaTela) {
    setAba(a);
    try {
      const url = new URL(window.location.href);
      if (a === "cargos") url.searchParams.set("aba", "cargos");
      else url.searchParams.delete("aba");
      window.history.replaceState(null, "", url);
    } catch {
      /* sem history: só não lembra no endereço */
    }
  }

  /** Faz uma ação na API e recarrega a lista. Devolve a mensagem para quem chamou mostrar (página ou gaveta). */
  const agir: Agir = async (url, metodo, corpo, sucesso) => {
    const r = await chamar(url, metodo, corpo);
    if (r.ok) await carregar();
    return r.ok ? { tipo: "sucesso", texto: sucesso } : { tipo: "perigo", texto: r.mensagem };
  };

  // ---------------------------------------------------------------- filtros, visão, ordem e página
  const todos = lista ?? [];
  const visao = prefs.visao;
  const termo = semAcento(busca.trim());
  // Só números é matrícula (como no login): acha a matrícula exata, com ou sem os zeros da frente ("7" acha 0007 e
  // não 0017 nem 0070). Com letra, a busca é por pedaço do nome ou do usuário.
  const termoNumero = /^[0-9]+$/.test(termo) ? String(Number(termo)) : null;
  const filtrados = todos.filter(
    (u) =>
      (!cargo || u.cargos.includes(cargo)) &&
      (!termo ||
        (termoNumero !== null
          ? u.matricula !== null && String(u.matricula) === termoNumero
          : semAcento(`${u.nome} ${u.login}`).includes(termo))),
  );
  const semCpf = todos.filter((u) => u.ativo && cpfPendente(u)).length;
  const naAba = filtrados.filter((u) => naVisao(u, visao));
  const chaveDoFiltro = `${visao}|${cargo}|${termo}`;

  const abrir = (u: Usuario) => setGaveta(u.id);
  const cargosDe = (u: Usuario) =>
    u.cargos.length === 0 ? (
      <span className="fun-suave">Nenhum cargo</span>
    ) : (
      <span className="fun-cargos-pilulas" data-testid="cargos-da-pessoa">
        {u.cargos.map((c) => (
          <span key={c} className="fun-cargo">
            {nomeDoCargo(c)}
          </span>
        ))}
      </span>
    );
  const acessoDe = (u: Usuario) => {
    if (!u.ultimoAcesso) return <span className="fun-suave">Nunca entrou</span>;
    const p = partesDoAcesso(u.ultimoAcesso);
    return (
      <span className="fun-acesso" data-testid="ultimo-acesso">
        <span>{p.dia}</span>
        <span className="fun-suave">{p.hora}</span>
      </span>
    );
  };
  const segundoFatorDe = (u: Usuario) =>
    u.cargos.some((c) => props.cargosComSegundoFator.includes(c)) ? (
      u.segundoFatorConfigurado ? (
        <SeloDeSituacao situacao="ok">Configurado</SeloDeSituacao>
      ) : (
        <SeloDeSituacao situacao="atencao">Não configurado</SeloDeSituacao>
      )
    ) : (
      <span className="fun-suave">Não se aplica</span>
    );

  const todasAsColunas: ColunaDaLista<Usuario>[] = [
    {
      id: "pessoa",
      titulo: "Funcionário",
      fixa: true,
      celula: (u) => (
        <span className="fun-pessoa">
          <Iniciais nome={u.nome} />
          <span className="fun-pessoa__texto">
            <button type="button" className="fun-pessoa__nome" aria-label={`Abrir ${u.nome}`} onClick={() => abrir(u)}>
              {u.nome}
            </button>
            <span className="fun-suave">{u.login}</span>
          </span>
        </span>
      ),
      ordenar: (u) => u.nome,
    },
    {
      id: "matricula",
      titulo: "Matrícula",
      celula: (u) => (
        <span className="fun-matricula" data-testid="matricula">
          {textoDaMatricula(u)}
        </span>
      ),
      ordenar: (u) => u.matricula,
    },
    { id: "cargos", titulo: "Cargos", celula: cargosDe, ordenar: (u) => u.cargos.map(nomeDoCargo).join(" ") || null },
    { id: "situacao", titulo: "Situação", celula: (u) => <Situacao u={u} />, ordenar: (u) => (u.ativo ? (u.codigoBloqueado ? 1 : cpfPendente(u) ? 0.5 : 0) : 2) },
    { id: "desconto", titulo: "Desconto", celula: (u) => <SeloDoDesconto ligado={u.desconto.ligado} />, ordenar: (u) => (u.desconto.ligado ? 0 : 1) },
    ...(verUltimoAcesso
      ? ([{ id: "acesso", titulo: "Último acesso", celula: acessoDe, ordenar: (u) => (u.ultimoAcesso ? -new Date(u.ultimoAcesso).getTime() : null) }] satisfies ColunaDaLista<Usuario>[])
      : []),
    { id: "codigo", titulo: "Código da cozinha", escondidaPorPadrao: true, celula: (u) => <SeloDoCodigo u={u} />, ordenar: (u) => (u.codigoBloqueado ? 0 : u.codigoDefinido ? 1 : 2) },
    ...(verSegundoFator
      ? ([{ id: "segundoFator", titulo: "Segundo fator", escondidaPorPadrao: true, celula: segundoFatorDe }] satisfies ColunaDaLista<Usuario>[])
      : []),
  ];
  const { colunas, botaoColunas } = colunasDaLista(todasAsColunas, prefs, setPrefs);
  const ordenadas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const { daPagina, paginacao } = usarPagina(ordenadas, chaveDoFiltro, { inteira: celular });
  const propsDaLinha = (u: Usuario) => ({ "data-testid": `linha-${u.login}`, className: u.ativo ? undefined : "fun-linha--desligada" });

  const opcoesDeCargo = cargos.filter((c) => todos.some((u) => u.cargos.includes(c.valor)));
  const filtrando = !!(cargo || termo);
  const vazio = !lista
    ? null
    : todos.length === 0
      ? podeGerenciar
        ? "Ninguém cadastrado ainda. Comece cadastrando a primeira pessoa da equipe."
        : `Ninguém cadastrado ainda. Quem cadastra a equipe: ${quemPode("usuarios.gerenciar")}.`
      : ordenadas.length === 0
        ? termo
          ? `Ninguém com "${busca.trim()}" nesta visão. Apague a busca ou escolha Todos.`
          : "Ninguém aparece com esse filtro. Toque em Todos ou tire o filtro."
        : null;
  const aberta = typeof gaveta === "number" ? todos.find((u) => u.id === gaveta) : undefined;
  const abrirNovo = () => {
    setMensagem(null);
    setGaveta("novo");
  };

  return (
    <div className="hor-tela lp-tela fun-tela">
      <TopoDaLista
        titulo="Funcionários"
        intro="Quem usa o sistema, os cargos de cada um e o que cada cargo pode fazer."
        acoes={
          aba === "funcionarios" &&
          podeGerenciar && (
            // Um laranja só: com a gaveta aberta, o forte é o dela.
            <Botao variante={gaveta ? "secundario" : "primario"} onClick={abrirNovo}>
              <Icone nome="mais" />
              Novo funcionário
            </Botao>
          )
        }
      />
      <Abas
        rotulo="Partes da tela Funcionários"
        abas={[
          { valor: "funcionarios", texto: "Funcionários" },
          { valor: "cargos", texto: "Cargos" },
        ]}
        atual={aba}
        aoTrocar={trocarAba}
      >
        {aba === "cargos" ? (
          <TabelaDosCargos tabela={props.tabela} usuarioId={usuarioId} />
        ) : (
          <div className="lp-tela">
            {lista && todos.length > 0 && (
              <>
                <BarraDaLista
                  direita={
                    !celular && (
                      <BotaoColunas {...botaoColunas} />
                    )
                  }
                >
                  <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar funcionário pelo nome, usuário ou matrícula" exemplo="Buscar (ex.: Maria ou 0007)" />
                  <ChipDeFiltro rotulo="Cargo" todosTexto="Todos os cargos" opcoes={opcoesDeCargo} valor={cargo} aoMudar={setCargo} />
                </BarraDaLista>
                <AbasDeVisoes
                  rotulo="Visões dos funcionários"
                  controla={ID_DA_LISTA}
                  atual={visao}
                  aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeFuncionarios })}
                  visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((u) => naVisao(u, v)).length }))}
                />
              </>
            )}
            <div aria-live="polite">{mensagem && !gaveta && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
            {semCpf > 0 && (
              // Só quem cadastra recebe o CPF do servidor: para os outros esta conta é sempre zero.
              <Aviso tipo="atencao" data-testid="aviso-cpf-pendente">
                {semCpf === 1 ? "1 pessoa ativa está" : `${semCpf} pessoas ativas estão`} sem CPF (cadastro de antes da matrícula). Abra a pessoa (selo
                &quot;CPF pendente&quot;) e informe o CPF na aba Dados.
              </Aviso>
            )}
            <EstadoDaLista
              carregando={!lista && !erro}
              erro={erro}
              textoCarregando="Carregando os funcionários..."
              aoTentarDeNovo={() => void carregar()}
              vazio={vazio}
              acao={
                filtrando ? (
                  <Botao
                    variante="secundario"
                    onClick={() => {
                      setBusca("");
                      setCargo("");
                    }}
                  >
                    Limpar a busca e o filtro
                  </Botao>
                ) : (
                  // Lista vazia: o próximo passo é cadastrar a primeira pessoa (só para quem cadastra).
                  todos.length === 0 &&
                  podeGerenciar && (
                    <Botao variante="secundario" onClick={abrirNovo}>
                      Cadastrar a primeira pessoa
                    </Botao>
                  )
                )
              }
            >
              {celular ? (
                <CartoesDaLista
                  rotulo="Funcionários"
                  id={ID_DA_LISTA}
                  linhas={daPagina}
                  chave={(u) => u.id}
                  propsDaLinha={propsDaLinha}
                  cartao={(u) => (
                    <button type="button" className="fun-cartao" aria-label={`Abrir ${u.nome}`} onClick={() => abrir(u)}>
                      <Iniciais nome={u.nome} grande />
                      <span className="fun-cartao__texto">
                        <strong className="fun-cartao__nome">{u.nome}</strong>
                        {u.matricula !== null && <span className="fun-suave fun-matricula">Matrícula {textoDaMatricula(u)}</span>}
                        {cargosDe(u)}
                        <span className="fun-cartao__linha">
                          <Situacao u={u} />
                          <SeloDoDesconto ligado={u.desconto.ligado} />
                          {verUltimoAcesso && <span className="fun-suave">{textoDoAcesso(u.ultimoAcesso)}</span>}
                        </span>
                      </span>
                    </button>
                  )}
                />
              ) : (
                <div className="lp-lista">
                  <TabelaPadrao
                    rotulo="Funcionários"
                    id={ID_DA_LISTA}
                    colunas={colunas}
                    linhas={daPagina}
                    chave={(u) => u.id}
                    ordem={prefs.ordem}
                    aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                    aoAbrir={abrir}
                    linhaAberta={typeof gaveta === "number" ? gaveta : null}
                    propsDaLinha={propsDaLinha}
                  />
                  <Paginacao {...paginacao} nome={["funcionário", "funcionários"]} />
                </div>
              )}
            </EstadoDaLista>
            {celular && podeGerenciar && !gaveta && <BotaoFlutuante rotulo="Novo funcionário" aoClicar={abrirNovo} />}
          </div>
        )}
      </Abas>
      {gaveta === "novo" && (
        <NovoFuncionario
          cargos={cargos.filter((c) => cargosQueDaAgora(props).includes(c.valor))}
          aoFechar={() => setGaveta(null)}
          aoCriar={async (texto) => {
            await carregar();
            setGaveta(null);
            setMensagem({ tipo: "sucesso", texto });
          }}
        />
      )}
      {aberta && <GavetaDaPessoa key={aberta.id} u={aberta} nomeDoCargo={nomeDoCargo} agir={agir} recarregar={carregar} aoFechar={() => setGaveta(null)} {...props} />}
    </div>
  );
}

type Agir = (url: string, metodo: string, corpo: unknown, sucesso: string) => Promise<NonNullable<Mensagem>>;

// ---------------------------------------------------------------- novo funcionário (gaveta)

/**
 * A pessoa desligada com o mesmo CPF (decisão 0063). `desconto`: como a chave "Desconto de funcionário" fica na volta
 * (hipótese H11); o servidor só manda para quem vê a chave na lista (`usuarios.ver`). `cargo`: o cargo pedido no cadastro.
 */
type Readmissao = { matricula: number | null; nome: string; desligadoEm: string | null; desconto?: boolean; cargo?: string };

/**
 * A chave na volta, numa frase (H11 da decisão 0063, respondida em 17/12/2026). Quem volta mantém a chave; quem volta
 * como contador fica sem o desconto (o contador externo nunca tem, migração 0084), e a frase diz por quê.
 */
function chaveNaVolta(desconto: boolean, cargo: string | undefined): string {
  return cargo === "contador" && !desconto ? "Desconto de funcionário: não (o contador externo não tem)." : `Desconto de funcionário: ${desconto ? "sim" : "não"}.`;
}

function NovoFuncionario({ cargos, aoFechar, aoCriar }: { cargos: Opcao[]; aoFechar: () => void; aoCriar: (texto: string) => Promise<void> }) {
  const [sujo, setSujo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  // O CPF é de alguém desligado (decisão 0063): a gestão é avisada e confirma que é a mesma pessoa.
  const [volta, setVolta] = useState<Readmissao | null>(null);
  const idDoForm = useId();
  async function enviar(form: HTMLFormElement, readmitir: boolean) {
    const d = new FormData(form);
    setEnviando(true);
    setErro("");
    const corpo = { nome: d.get("nome"), login: d.get("login"), senha: d.get("senha"), cpf: d.get("cpf"), cargo: d.get("cargo"), ...(readmitir ? { readmitir: true } : {}) };
    const r = await chamar<{ matricula: number | null; readmitida?: boolean; desconto?: { ligado: boolean }; dados?: { readmitir?: Readmissao } }>("/api/usuarios", "POST", corpo);
    setEnviando(false);
    if (r.ok && r.dados) {
      const m = formatarMatricula(r.dados.matricula);
      // A chave só aparece se a confirmação a trouxe (o servidor só manda para quem vê a chave).
      const chave = r.dados.readmitida && volta?.desconto !== undefined && r.dados.desconto ? ` ${chaveNaVolta(r.dados.desconto.ligado, String(corpo.cargo))}` : "";
      await aoCriar(r.dados.readmitida ? `${String(corpo.nome)} voltou com a mesma matrícula, ${m}.${chave}` : `Funcionário criado. Matrícula ${m}.`);
      return;
    }
    const pedido = r.status === 409 ? r.dados?.dados?.readmitir : undefined;
    if (pedido) {
      setVolta({ ...pedido, cargo: String(corpo.cargo) });
      return;
    }
    setVolta(null);
    setErro(r.mensagem);
  }
  return (
    <JanelaModal
      titulo="Novo funcionário"
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="fun-gaveta__olho">Cadastro</span>
          <span className="fun-gaveta__titulo">Novo funcionário</span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <BotaoCancelar />
          {volta ? (
            <Botao
              type="button"
              disabled={enviando}
              onClick={() => {
                const form = document.getElementById(idDoForm);
                if (form instanceof HTMLFormElement) void enviar(form, true);
              }}
            >
              <Icone nome="ok" />
              Trazer de volta
            </Botao>
          ) : (
            <Botao type="submit" form={idDoForm} disabled={enviando}>
              <Icone nome="ok" />
              Criar funcionário
            </Botao>
          )}
        </>
      }
      sujo={sujo}
      aoMexer={() => {
        setSujo(true);
        setVolta(null);
      }}
      aoFechar={aoFechar}
      data-testid="janela-funcionario"
    >
      {volta && (
        <Aviso tipo="atencao" data-testid="aviso-readmissao">
          <strong>Esta pessoa já trabalhou aqui.</strong> {volta.nome}, matrícula {formatarMatricula(volta.matricula)}
          {volta.desligadoEm ? `, desligada em ${volta.desligadoEm}` : ""}. Se for a mesma pessoa, toque em Trazer de volta: ela volta com a mesma
          matrícula e o histórico dela, com o nome, o usuário, a senha e o cargo deste cadastro. Se não for, confira o CPF.
          {volta.desconto !== undefined && (
            <span className="fun-chave-na-volta" data-testid="chave-na-volta">
              {chaveNaVolta(volta.desconto, volta.cargo)}
            </span>
          )}
        </Aviso>
      )}
      <AjudaRecolhida>
        <form id={idDoForm} className="hor-form" onSubmit={(e) => {
          e.preventDefault();
          void enviar(e.currentTarget, false);
        }} noValidate>
          <Campo rotulo="Nome" explicacao="Nome da pessoa como vai aparecer nas telas e nos registros." exemplo="Maria Silva (nome inventado)." name="nome" autoComplete="off" required />
          <Campo
            rotulo="CPF"
            explicacao="O CPF da pessoa. Não serve para entrar no sistema: liga a pessoa à matrícula dela, que o sistema dá sozinho. Na lista ele aparece escondido."
            exemplo="123.456.789-09 (com ou sem pontos)."
            name="cpf"
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            required
          />
          <Campo
            rotulo="Usuário (para entrar)"
            explicacao="O nome que a pessoa digita para entrar (ela também pode entrar pela matrícula). Sem espaços e sem letra maiúscula, com pelo menos uma letra. Cada pessoa tem o seu."
            exemplo="maria.silva"
            name="login"
            autoComplete="off"
            autoCapitalize="none"
            required
          />
          <Campo
            rotulo="Senha inicial"
            explicacao="Senha para o primeiro acesso. Entregue em mãos, sem escrever em mensagem."
            exemplo="Use letras e números misturados, com pelo menos 10 caracteres, como cafe-Quente-482."
            name="senha"
            type="password"
            autoComplete="new-password"
            required
          />
          <Selecao
            rotulo="Cargo"
            explicacao="O cargo define o que a pessoa pode ver e fazer no sistema (veja a aba Cargos). Aparecem só os cargos que o seu cargo pode dar."
            exemplo="Atendente para quem serve as mesas. Caixa para quem recebe os pagamentos."
            name="cargo"
            defaultValue={cargos.some((c) => c.valor === "atendente") ? "atendente" : cargos[0]?.valor}
            opcoes={cargos}
          />
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

// ---------------------------------------------------------------- gaveta da pessoa

type AbaDaPessoa = "dados" | "cargos" | "acesso";

function GavetaDaPessoa({
  u,
  nomeDoCargo,
  agir,
  aoFechar,
  usuarioId,
  cargos,
  cargosQueDa,
  cargosComSegundoFator,
  verSegundoFator,
  verUltimoAcesso,
  podeGerenciar,
  podeDesbloquear,
  podeMudarDesconto,
  podeDefinirSenha,
  quarentena,
  cargosProtegidosPelaQuarentena,
  recarregar,
}: Props & { u: Usuario; nomeDoCargo: (c: string) => string; agir: Agir; recarregar: () => Promise<void>; aoFechar: () => void }) {
  const [aba, setAba] = useState<AbaDaPessoa>("dados");
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const [ocupado, setOcupado] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [codigo, setCodigo] = useState("");
  const prefixo = useId();
  const rota = `/api/usuarios/${u.id}`;
  const propria = u.id === usuarioId;
  // A tela só esconde o que o servidor recusaria (QUEM_ATRIBUI, "ninguém mexe nos próprios cargos" e a quarentena de quem
  // vê sobre quem é sócio ou Programador, decisão 0011, H7).
  const naQuarentena = !!quarentena && u.cargos.some((c) => cargosProtegidosPelaQuarentena.includes(c));
  const podeMexer = podeGerenciar && u.ativo && !propria && !naQuarentena && u.cargos.every((c) => cargosQueDa.includes(c));
  const daAgora = cargosQueDaAgora({ cargosQueDa, quarentena });
  const paraDar = cargos.filter((c) => daAgora.includes(c.valor) && !u.cargos.includes(c.valor));
  const [cargoNovo, setCargoNovo] = useState(paraDar.some((c) => c.valor === "atendente") ? "atendente" : (paraDar[0]?.valor ?? ""));
  const cargoNovoValido = paraDar.some((c) => c.valor === cargoNovo) ? cargoNovo : (paraDar[0]?.valor ?? "");
  const exigeSegundoFator = u.cargos.some((c) => cargosComSegundoFator.includes(c));
  // CPF (decisão 0063): também de quem está desligado (para a volta achar a matrícula) e o próprio, com a mesma regra
  // (dar todos os cargos da pessoa).
  const mexeNoCpf = !!u.cpf && podeGerenciar && u.cargos.every((c) => cargosQueDa.includes(c));

  async function fazer(url: string, metodo: string, corpo: unknown, sucesso: string): Promise<boolean> {
    setOcupado(true);
    setMensagem(null);
    const r = await agir(url, metodo, corpo, sucesso);
    setOcupado(false);
    setMensagem(r);
    return r.tipo === "sucesso";
  }

  const abas = [
    { id: "dados", nome: "Dados" },
    { id: "cargos", nome: "Cargos" },
    { id: "acesso", nome: "Acesso" },
  ];
  const porQueNaoMexe = !u.ativo
    ? `${u.nome} está desligado(a). Nada é apagado: o histórico continua.`
    : propria
      ? "Você não muda os seus próprios cargos nem se desliga. Peça a outra pessoa da gerência."
      : naQuarentena && quarentena
        ? `Você recebeu o cargo de ${quarentena.nome} há menos de ${quarentena.horas} horas. Até completar ${quarentena.horas} horas, você não mexe em quem é sócio ou Programador.`
        : podeGerenciar
          ? "Seu cargo não mexe nesta pessoa: ela tem um cargo que o seu cargo não dá."
          : null;

  return (
    <JanelaModal
      titulo={`Detalhes de ${u.nome}`}
      className="lp-gaveta"
      tituloVisivel={
        <>
          <span className="fun-gaveta__olho">Detalhes da pessoa</span>
          <span className="fun-gaveta__heroi">
            <Iniciais nome={u.nome} grande />
            <span className="fun-gaveta__nome">
              <span className="fun-gaveta__titulo">{u.nome}</span>
              <Situacao u={u} />
            </span>
          </span>
        </>
      }
      topo={<AbasDaGaveta abas={abas} atual={aba} aoEscolher={(a) => setAba(a as AbaDaPessoa)} prefixo={prefixo} />}
      rodape={
        confirmando ? (
          <div className="fun-confirmar" role="alertdialog" aria-label="Confirmar o desligamento">
            <p>Desligar corta o acesso na hora. Confirmar?</p>
            <Botao variante="secundario" onClick={() => setConfirmando(false)}>
              Cancelar
            </Botao>
            <Botao
              variante="perigo"
              disabled={ocupado}
              onClick={async () => {
                await fazer(`${rota}/desligar`, "POST", undefined, `${u.nome} foi desligado(a).`);
                setConfirmando(false);
              }}
            >
              Sim, desligar {u.nome}
            </Botao>
          </div>
        ) : podeMexer ? (
          // O "Fechar" fica no alto da gaveta; aqui só a ação séria, com confirmação.
          <Botao variante="secundario" className="fun-desligar" onClick={() => setConfirmando(true)}>
            Desligar
          </Botao>
        ) : undefined
      }
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-da-pessoa"
    >
      <div aria-live="polite" className="fun-gaveta__aviso">
        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
      </div>
      <AjudaRecolhida>
        <PainelDaAba id="dados" atual={aba} prefixo={prefixo}>
          <dl className="fun-dados">
            <dt>Nome</dt>
            <dd>{u.nome}</dd>
            {u.matricula !== null && (
              <>
                <dt>Matrícula</dt>
                <dd className="fun-matricula" data-testid="matricula-da-pessoa-na-gaveta">
                  {textoDaMatricula(u)}
                </dd>
              </>
            )}
            <dt>Usuário</dt>
            <dd>{u.login}</dd>
            <dt>Situação</dt>
            <dd>{u.ativo ? "Ativo" : "Desligado"}</dd>
            {verUltimoAcesso && (
              <>
                <dt>Último acesso</dt>
                <dd data-testid="ultimo-acesso-da-pessoa">{textoDoAcesso(u.ultimoAcesso)}</dd>
              </>
            )}
          </dl>
          {verUltimoAcesso && <p className="fun-nota">Último acesso é a última entrada com usuário e senha (com o segundo fator, para quem tem), ou com o código no tablet da cozinha.</p>}
          {u.matricula !== null && <p className="fun-nota">A matrícula é o número da pessoa: o sistema dá, nunca muda e serve para entrar no lugar do usuário (a senha continua).</p>}
          {u.cpf && <CpfDaPessoa u={u} cpf={u.cpf} podeMexer={mexeNoCpf} recarregar={recarregar} />}
          <ChaveDoDesconto usuarioId={u.id} nome={u.nome} chave={u.desconto} podeMudar={podeMudarDesconto} propria={propria} ativo={u.ativo} aoMudar={() => recarregar()} />
        </PainelDaAba>

        <PainelDaAba id="cargos" atual={aba} prefixo={prefixo}>
          <h3 className="fun-gaveta__secao">Cargos nesta loja</h3>
          {u.cargos.length === 0 ? (
            <p className="fun-suave">Nenhum cargo.</p>
          ) : (
            <ul className="fun-lista-de-cargos" data-testid="cargos-na-gaveta">
              {u.cargos.map((c) => (
                <li key={c}>
                  <span className="fun-cargo">{nomeDoCargo(c)}</span>
                  {podeMexer && (
                    <Botao
                      variante="secundario"
                      disabled={ocupado}
                      aria-label={`Tirar o cargo ${nomeDoCargo(c)} de ${u.nome}`}
                      onClick={() => void fazer(`${rota}/cargos`, "DELETE", { cargo: c }, "Cargo retirado.")}
                    >
                      Tirar
                    </Botao>
                  )}
                </li>
              ))}
            </ul>
          )}
          {podeMexer && paraDar.length > 0 && (
            <div className="fun-dar">
              <Selecao
                rotulo={`Dar cargo a ${u.nome}`}
                explicacao="Escolha um cargo a mais para esta pessoa e toque em Dar cargo. Ela pode ter vários. Aparecem só os cargos que o seu cargo pode dar."
                exemplo="Quem já é atendente e também ajuda no caixa recebe o cargo Caixa."
                value={cargoNovoValido}
                opcoes={paraDar}
                onChange={(e) => setCargoNovo(e.target.value)}
              />
              <Botao variante="secundario" disabled={ocupado} onClick={() => void fazer(`${rota}/cargos`, "POST", { cargo: cargoNovoValido }, "Cargo dado.")}>
                Dar cargo
              </Botao>
            </div>
          )}
          {!podeMexer && porQueNaoMexe && <p className="fun-nota">{porQueNaoMexe}</p>}
          <p className="fun-nota">O que cada cargo pode fazer está na aba Cargos da tela.</p>
        </PainelDaAba>

        <PainelDaAba id="acesso" atual={aba} prefixo={prefixo}>
          <h3 className="fun-gaveta__secao">Código da cozinha</h3>
          <p className="fun-linha-do-selo">
            <SeloDoCodigo u={u} />
            <span className="fun-suave">O código de 4 números que a pessoa usa no tablet da cozinha.</span>
          </p>
          {podeMexer && (
            <div className="fun-dar">
              <Campo
                rotulo={`Código de 4 números de ${u.nome}`}
                explicacao="O código que a pessoa usa no tablet da cozinha ou da cafeteria. Só números, sem repetir nem sequência. Só quem trabalha na cozinha ou na tela da cafeteria usa."
                exemplo="4827 (não use 1111 nem 1234)."
                inputMode="numeric"
                maxLength={4}
                autoComplete="off"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
              />
              <Botao
                variante="secundario"
                disabled={ocupado}
                onClick={async () => {
                  if (await fazer(`${rota}/codigo`, "POST", { codigo }, "Código definido.")) setCodigo("");
                }}
              >
                Definir código
              </Botao>
            </div>
          )}
          {podeDesbloquear && u.ativo && u.codigoBloqueado && (
            <Botao variante="secundario" disabled={ocupado} onClick={() => void fazer(`${rota}/desbloquear-codigo`, "POST", undefined, "Código desbloqueado.")}>
              Desbloquear código
            </Botao>
          )}
          {(exigeSegundoFator || u.segundoFatorConfigurado) && (
            <>
              <h3 className="fun-gaveta__secao">Segundo fator</h3>
              {verSegundoFator && (
                <p className="fun-linha-do-selo" data-testid="segundo-fator-da-pessoa">
                  {u.segundoFatorConfigurado ? <SeloDeSituacao situacao="ok">Configurado</SeloDeSituacao> : <SeloDeSituacao situacao="atencao">Não configurado</SeloDeSituacao>}
                </p>
              )}
              <p className="fun-suave">Entram também com o código do aplicativo autenticador: {QUEM_TEM_SEGUNDO_FATOR}.</p>
              {podeMexer && (
                <Botao
                  variante="secundario"
                  disabled={ocupado}
                  onClick={() => void fazer(`${rota}/reiniciar-segundo-fator`, "POST", undefined, "Segundo fator reiniciado: a pessoa configura de novo no próximo acesso.")}
                >
                  Reiniciar segundo fator
                </Botao>
              )}
            </>
          )}
          {podeDefinirSenha && podeMexer && !quarentena && <NovaSenhaDaPessoa u={u} rota={rota} />}
          {podeDefinirSenha && podeMexer && quarentena && (
            <p className="fun-nota" data-testid="senha-na-quarentena">
              Até completar {quarentena.horas} horas no cargo de {quarentena.nome}, você não define senha nova para ninguém.
            </p>
          )}
          {!podeMexer && naQuarentena && u.ativo && !propria && <p className="fun-nota">{porQueNaoMexe}</p>}
          {propria && <p className="fun-nota">Para trocar o seu código da cozinha, use Minha conta.</p>}
        </PainelDaAba>
      </AjudaRecolhida>
    </JanelaModal>
  );
}

// ---------------------------------------------------------------- Definir nova senha (decisão 0011, 19/12/2026)

/**
 * "Definir nova senha" na aba Acesso da gaveta da pessoa (quem perdeu a senha). Só para o sócio investidor e o
 * programador (`usuarios.nova_senha`; o servidor confere de novo, com a quarentena e as travas). Pede confirmação; a
 * senha provisória vem do servidor e aparece UMA vez, só aqui (não volta na lista nem fica guardada na tela depois de
 * fechar a gaveta). A pessoa sai de todos os aparelhos e cria a senha dela no próximo login.
 */
function NovaSenhaDaPessoa({ u, rota }: { u: Usuario; rota: string }) {
  const [confirmando, setConfirmando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [senha, setSenha] = useState<string | null>(null);

  async function definir() {
    setOcupado(true);
    setErro("");
    const r = await chamar<{ senhaProvisoria: string }>(`${rota}/nova-senha`, "POST", {});
    setOcupado(false);
    setConfirmando(false);
    if (r.ok && r.dados?.senhaProvisoria) setSenha(r.dados.senhaProvisoria);
    else setErro(r.mensagem);
  }

  return (
    <section className="fun-senha" aria-label="Senha" data-testid="nova-senha-da-pessoa">
      <h3 className="fun-gaveta__secao">Senha</h3>
      <p className="fun-suave">Perdeu a senha? O sistema cria uma senha provisória, que aparece uma vez só. A pessoa sai de todos os aparelhos e, ao entrar com ela, cria a senha dela.</p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {senha ? (
        <div className="fun-senha__provisoria" role="status">
          <SeloDeSituacao situacao="atencao">Senha provisória</SeloDeSituacao>
          <p>
            Senha provisória de {u.nome}: <code data-testid="senha-provisoria">{senha}</code>
          </p>
          <p className="fun-nota">Ela aparece só agora: anote e entregue em mãos. Ao fechar, não dá para ver de novo (se perder, defina outra). Os sócios investidores e {u.nome} foram avisados no sino.</p>
        </div>
      ) : confirmando ? (
        <div className="fun-confirmar" role="alertdialog" aria-label="Confirmar a senha nova">
          <p>{u.nome} sai de todos os aparelhos agora e os sócios investidores são avisados. Confirmar?</p>
          <Botao variante="secundario" onClick={() => setConfirmando(false)}>
            Cancelar
          </Botao>
          <Botao variante="primario" disabled={ocupado} onClick={() => void definir()}>
            {ocupado ? "Definindo..." : `Sim, definir nova senha de ${u.nome}`}
          </Botao>
        </div>
      ) : (
        <Botao variante="secundario" onClick={() => setConfirmando(true)}>
          Definir nova senha
        </Botao>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- CPF na gaveta (decisão 0063)

function CpfDaPessoa({ u, cpf, podeMexer, recarregar }: { u: Usuario; cpf: CpfDaPessoa; podeMexer: boolean; recarregar: () => Promise<void> }) {
  const [inteiro, setInteiro] = useState<string | null>(null);
  const [novo, setNovo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const rota = `/api/usuarios/${u.id}/cpf`;
  async function mostrar() {
    setOcupado(true);
    setMensagem(null);
    // POST: ver o CPF inteiro grava na auditoria (decisão 0063).
    const r = await chamar<{ cpf: string }>(`${rota}/ver`, "POST", {});
    setOcupado(false);
    if (r.ok && r.dados) setInteiro(r.dados.cpf);
    else setMensagem({ tipo: "perigo", texto: r.mensagem });
  }
  async function gravar() {
    setOcupado(true);
    setMensagem(null);
    const r = await chamar(rota, "POST", { cpf: novo });
    setOcupado(false);
    if (!r.ok) {
      setMensagem({ tipo: "perigo", texto: r.mensagem });
      return;
    }
    setNovo("");
    setInteiro(null);
    setMensagem({ tipo: "sucesso", texto: cpf.situacao === "informado" ? "CPF corrigido." : "CPF informado." });
    await recarregar();
  }
  return (
    <section className="fun-cpf" aria-label="CPF" data-testid="cpf-da-pessoa">
      <h3 className="fun-gaveta__secao">CPF</h3>
      <p className="fun-linha-do-selo">
        {cpf.situacao === "informado" ? (
          <span className="fun-matricula" data-testid="cpf-mostrado">
            {inteiro ?? cpf.mascarado}
          </span>
        ) : (
          <SeloDeSituacao situacao="atencao">{cpf.situacao === "pendente" ? "CPF pendente" : "CPF ilegível"}</SeloDeSituacao>
        )}
        {cpf.situacao === "informado" && podeMexer && (
          <Botao variante="secundario" disabled={ocupado} onClick={() => (inteiro ? setInteiro(null) : void mostrar())}>
            {inteiro ? "Esconder" : "Mostrar CPF"}
          </Botao>
        )}
      </p>
      <p className="fun-nota">
        {cpf.situacao === "pendente"
          ? "Cadastro de antes da matrícula: informe o CPF. Ele liga a pessoa à matrícula se um dia ela voltar."
          : cpf.situacao === "ilegivel"
            ? "O CPF guardado foi gravado em outro ambiente e não dá para ler aqui. Informe de novo."
            : "Mostrar CPF fica registrado (quem viu e quando, sem o número)."}
      </p>
      {podeMexer && (
        <div className="fun-dar">
          <Campo
            rotulo={cpf.situacao === "informado" ? `Corrigir o CPF de ${u.nome}` : `Informar o CPF de ${u.nome}`}
            explicacao="O CPF da pessoa, com ou sem pontos. O anterior fica no histórico. Não serve para entrar no sistema."
            exemplo="123.456.789-09"
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            value={novo}
            onChange={(e) => setNovo(e.target.value.replace(/[^0-9.\- ]/g, ""))}
          />
          <Botao variante="secundario" disabled={ocupado || !novo.trim()} onClick={() => void gravar()}>
            {cpf.situacao === "informado" ? "Corrigir CPF" : "Informar CPF"}
          </Botao>
        </div>
      )}
      <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
    </section>
  );
}
