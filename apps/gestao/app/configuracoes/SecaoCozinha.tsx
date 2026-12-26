"use client";

/**
 * Seção Cozinha e previsão (decisão 0042, parte 8): Tipos de produção (RC-10, decisão 0017), a capacidade em cada
 * turno e a previsão de tempo (E16, decisão 0037), e as Estações da cozinha. As mesmas rotas de antes:
 * - tipos: criar, editar e desativar pela janela de sempre, na hora, com "Desfazer" (cadastros.gerenciar);
 * - capacidade por turno: a janela "Ajustar", na hora (cadastros.gerenciar);
 * - previsão de tempo: os 5 campos entram na barra "Alterações não salvas" (POST /api/cadastros/estimativa);
 * - estações: escolher a tela do tablet, desligar e cadastrar este aparelho, na hora (estacoes.gerenciar).
 * Quem só vê (`podeGerenciar` falso, decidido no servidor) não recebe os botões; o servidor confere tudo de novo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import type { ConfigDaEstimativa } from "@erp/dominio/estimativa";
import { AREAS_DE_PRODUCAO, NOME_DA_AREA_DE_PRODUCAO, SAIDA_DA_AREA_DE_PRODUCAO, type TipoDeProducao } from "@erp/dominio/tipos-producao";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { CapacidadePorTurno, EXPLICACAO_DA_CAPACIDADE } from "../cadastros/tipos-producao/CapacidadePorTurno";
import { CartaoDoTipo } from "../cadastros/tipos-producao/CartaoDoTipo";
import { JanelaDoTipo } from "../cadastros/tipos-producao/JanelaDoTipo";
import { TT } from "../cadastros/tipos-producao/textos";
import { EscolherTela, type Estacao, type TelaDaEstacao, type TipoDaEstacao } from "./EscolherTela";
import { Bloco, emFrase, ErroDaLeitura, usarAvisoRapido, usarPendencia } from "./contexto";

export function TiposDeProducao({ podeGerenciar }: { podeGerenciar: boolean }) {
  const [tipos, setTipos] = useState<TipoDeProducao[] | null>(null);
  const [erro, setErro] = useState("");
  const [janela, setJanela] = useState<{ tipo?: TipoDeProducao } | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [versao, setVersao] = useState(0);
  const avisar = usarAvisoRapido();

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<TipoDeProducao[]>("/api/cadastros/tipos-producao");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setTipos(r.dados);
      setVersao((v) => v + 1);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  const lista = tipos ?? [];
  const ativos = lista.filter((t) => t.ativo);
  const inativos = lista.filter((t) => !t.ativo);

  async function mudarAtivo(t: TipoDeProducao, ativo: boolean, desfazendo = false) {
    setErroAcao("");
    const r = await chamar<TipoDeProducao>("/api/cadastros/tipos-producao", "POST", { id: t.id, ativo });
    if (!r.ok) return setErroAcao(r.mensagem);
    await recarregar();
    if (desfazendo) return avisar(TT.avisos.desfeito(t.nome));
    if (ativo) return avisar(TT.avisos.reativado(t.nome));
    avisar(TT.avisos.desativado(t.nome), { desfazer: () => void mudarAtivo(t, true, true), focar: true });
  }

  const cartao = (t: TipoDeProducao) => (
    <li key={t.id} className="hor-cats__item">
      <CartaoDoTipo tipo={t} podeGerenciar={podeGerenciar} aoEditar={() => setJanela({ tipo: t })} aoMudarAtivo={(ativo) => void mudarAtivo(t, ativo)} />
    </li>
  );

  return (
    <>
      <Bloco
        id="tipos"
        titulo={TT.pagina.titulo}
        explicacao={TT.pagina.intro}
        largo
        erro={tipos ? erro || erroAcao : erroAcao}
        acao={
          podeGerenciar && (
            <Botao variante="secundario" onClick={() => setJanela({})}>
              <Icone nome="mais" />
              {TT.pagina.novo}
            </Botao>
          )
        }
      >
        {!tipos && !erro && <p className="cfg-carregando">{TT.pagina.carregando}</p>}
        {!tipos && erro && <ErroDaLeitura mensagem={erro} aoTentarDeNovo={() => void recarregar()} />}
        {tipos && tipos.length === 0 && <p className="hor-vazio">{TT.pagina.nenhum}</p>}
        {tipos &&
          tipos.length > 0 &&
          AREAS_DE_PRODUCAO.map((a) => {
            const daArea = ativos.filter((t) => t.area === a);
            return (
              <div key={a} className="cfg-grupo" role="group" aria-label={NOME_DA_AREA_DE_PRODUCAO[a]} data-testid={`area-${a}`}>
                <p className="cfg-subtitulo">{NOME_DA_AREA_DE_PRODUCAO[a]}</p>
                <p className="cfg-nota">{TT.pagina.saida(SAIDA_DA_AREA_DE_PRODUCAO[a])}</p>
                {daArea.length === 0 ? <p className="hor-vazio">{TT.pagina.nenhumNaArea}</p> : <ul className="hor-cats">{daArea.map(cartao)}</ul>}
              </div>
            );
          })}
        {inativos.length > 0 && (
          <div className="cfg-grupo" role="group" aria-label={TT.pagina.desativados} data-testid="tipos-desativados">
            <p className="cfg-subtitulo">{TT.pagina.desativados}</p>
            <p className="cfg-nota">{TT.pagina.desativadosExplicacao}</p>
            <ul className="hor-cats">{inativos.map(cartao)}</ul>
          </div>
        )}
      </Bloco>
      {tipos && tipos.length > 0 && (
        <Bloco id="capacidade" titulo="Capacidade em cada turno" explicacao={EXPLICACAO_DA_CAPACIDADE} largo>
          <CapacidadePorTurno podeGerenciar={podeGerenciar} versao={versao} aoSalvo={(t) => avisar(t)} noBloco />
        </Bloco>
      )}
      <PrevisaoDeTempo podeGerenciar={podeGerenciar} />
      {janela && (
        <JanelaDoTipo
          tipo={janela.tipo}
          itens={ativos.map((t) => ({ id: t.id, nome: t.nome, detalhe: NOME_DA_AREA_DE_PRODUCAO[t.area] }))}
          aoFechar={() => setJanela(null)}
          aoSalvo={(t, criado) => {
            setJanela(null);
            void recarregar();
            avisar(criado ? TT.avisos.criado(t.nome) : TT.avisos.salvo(t.nome));
          }}
        />
      )}
    </>
  );
}

const CAMPOS = [
  { chave: "elevadorMin", de: "elevadorS", titulo: "Conferência e elevador", rotulo: "Conferência e elevador (min)", explicacao: "Tempo entre a cozinha terminar e o pedido chegar ao salão. Soma na previsão da cozinha.", exemplo: "2" },
  { chave: "embalagemMin", de: "embalagemS", titulo: "Embalagem na retirada", rotulo: "Embalagem na retirada (min)", explicacao: "Tempo para embalar um pedido para levar. Soma só na retirada.", exemplo: "2" },
  { chave: "pioraMin", de: "pioraS", titulo: "Avisar quando a previsão piorar", rotulo: "Avisar quando a previsão piorar (min)", explicacao: "Se a hora prevista de um pedido passar a ser este tanto mais tarde, avisa quem enviou.", exemplo: "5" },
  { chave: "filaAlertaMin", de: "filaAlertaS", titulo: "Fila longa avisa a gerência", rotulo: "Avisar o gerente com fila de (min)", explicacao: "Fila da cozinha ou da cafeteria acima disso avisa a gerência (sócio gerente e gerente) e o supervisor.", exemplo: "60" },
  { chave: "areaAtrasoMin", de: "areaAtrasoS", titulo: "Tudo junto: uma parte esperando", rotulo: "Tudo junto: avisar quando uma parte esperar (min)", explicacao: "Uma parte pronta e a outra não: depois deste tempo avisa quem enviou, para perguntar ao cliente se quer a parte pronta.", exemplo: "5" },
] as const;
type Chave = (typeof CAMPOS)[number]["chave"];
type Valores = Record<Chave, string>;
const paraTela = (c: ConfigDaEstimativa): Valores => Object.fromEntries(CAMPOS.map((x) => [x.chave, String(Math.round(c[x.de] / 60))])) as Valores;

/** Previsão de tempo (E16, decisão 0037 item 10): um bloco por campo, gravados juntos pela rota de sempre. */
function PrevisaoDeTempo({ podeGerenciar }: { podeGerenciar: boolean }) {
  const [base, setBase] = useState<Valores | null>(null);
  const [valores, setValores] = useState<Valores | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [erros, setErros] = useState<Partial<Record<Chave, string>>>({});

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErroGeral("");
    const r = await chamar<ConfigDaEstimativa>("/api/cadastros/estimativa");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setBase(paraTela(r.dados));
      setValores(paraTela(r.dados));
    } else setErroGeral(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const mudaram = base && valores ? CAMPOS.filter((x) => valores[x.chave] !== base[x.chave]) : [];

  async function salvar(): Promise<boolean> {
    if (!valores) return false;
    const novos: typeof erros = {};
    for (const x of CAMPOS) if (!/^\d{1,3}$/.test(valores[x.chave].trim())) novos[x.chave] = "Digite um número inteiro de minutos.";
    setErros(novos);
    if (Object.keys(novos).length) return false;
    const r = await chamar<ConfigDaEstimativa>("/api/cadastros/estimativa", "POST", Object.fromEntries(CAMPOS.map((x) => [x.chave, Number(valores[x.chave].trim())])));
    if (!r.ok || !r.dados) {
      // O servidor diz o campo pelo nome; sem nome, o erro fica no primeiro que mudou.
      const alvo = CAMPOS.find((x) => r.mensagem.toLowerCase().includes(x.titulo.toLowerCase().split(" ")[0]!)) ?? mudaram[0] ?? CAMPOS[0];
      setErros({ [alvo.chave]: r.mensagem });
      return false;
    }
    setBase(paraTela(r.dados));
    setValores(paraTela(r.dados));
    return true;
  }
  usarPendencia("previsao", emFrase(mudaram.map((x) => x.titulo)), mudaram.length > 0, salvar, () => {
    setValores(base);
    setErros({});
  });

  if (erroGeral)
    return (
      <Bloco id="previsao" titulo="Previsão de tempo" explicacao="Os tempos que a previsão de cada pedido soma e quando ela avisa." largo>
        <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} testid="erro-da-previsao" />
      </Bloco>
    );
  return (
    <div data-testid="ajustes-da-estimativa" className="cfg-conjunto">
      {CAMPOS.map((x) => (
        <Bloco key={x.chave} id={`previsao-${x.chave}`} titulo={x.titulo} explicacao={x.explicacao} erro={erros[x.chave]}>
          {valores ? (
            <Campo
              rotulo={x.rotulo}
              explicacao={x.explicacao}
              exemplo={x.exemplo}
              value={valores[x.chave]}
              inputMode="numeric"
              maxLength={3}
              className="cfg-minutos"
              sufixo="min"
              disabled={!podeGerenciar}
              onChange={(e) => {
                const v = e.target.value;
                setValores((atual) => (atual ? { ...atual, [x.chave]: v } : atual));
              }}
            />
          ) : (
            <p className="cfg-carregando">Carregando...</p>
          )}
        </Bloco>
      ))}
    </div>
  );
}

export function Estacoes({ podeGerenciar }: { podeGerenciar: boolean }) {
  const [lista, setLista] = useState<Estacao[] | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const [revogando, setRevogando] = useState<number | null>(null);
  const [telas, setTelas] = useState<Map<number, TelaDaEstacao>>(new Map());
  const [tipos, setTipos] = useState<TipoDaEstacao[]>([]);
  const [nome, setNome] = useState("");

  const carregar = useCallback(async () => {
    setErroLeitura("");
    // As leituras juntas, e a lista só aparece com a tela de cada estação: antes a lista vinha primeiro, o cartão mostrava
    // "Tudo" até a tela chegar, e o "Escolher a tela" tocado nesse meio abria marcado em "Tudo" (o gerente podia salvar
    // "Tudo" sem querer; visto no teste de tela do CI do PR 600). Os tipos pedem outra permissão (cadastros.ver): sem eles,
    // a lista aparece igual, como antes.
    const [r, t, tp] = await Promise.all([
      chamar<Estacao[]>("/api/estacoes"),
      chamar<TelaDaEstacao[]>("/api/estacoes/telas"),
      chamar<TipoDaEstacao[]>("/api/cadastros/tipos-producao"),
    ]);
    if (!r.ok || !r.dados) return setErroLeitura(r.mensagem);
    if (!t.ok || !t.dados) return setErroLeitura(t.mensagem);
    if (tp.ok && tp.dados) setTipos(tp.dados.filter((x) => x.ativo));
    setTelas(new Map(t.dados.map((x) => [x.estacaoId, x])));
    setLista(r.dados);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function cadastrar() {
    setMensagem(null);
    const r = await chamar("/api/estacoes", "POST", { nome });
    // O servidor encerra o seu acesso neste aparelho: a partir de agora ele é só a estação.
    if (r.ok) window.location.assign("/estacao");
    else setMensagem({ tipo: "perigo", texto: r.mensagem });
  }

  async function revogar(id: number) {
    setMensagem(null);
    const r = await chamar(`/api/estacoes/${id}/revogar`, "POST");
    setRevogando(null);
    if (r.ok) {
      setMensagem({ tipo: "sucesso", texto: "Estação desligada." });
      await carregar();
    } else setMensagem({ tipo: "perigo", texto: r.mensagem });
  }

  return (
    <>
      <Bloco id="estacoes" titulo="Estações da cozinha" explicacao="Cada estação é um tablet da cozinha: quem está nele agora e que tela ele mostra. Mudar a tela e desligar valem na hora." largo>
        <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
        {erroLeitura ? (
          <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-das-estacoes" />
        ) : null}
        {!lista ? (
          !erroLeitura && <p className="cfg-carregando">Carregando...</p>
        ) : lista.length === 0 ? (
          <p className="hor-vazio">Nenhuma estação cadastrada ainda.</p>
        ) : (
          <ul className="cfg-linhas cfg-linhas--cartoes">
            {lista.map((e) => (
              <li key={e.id} className="cfg-estacao" data-testid={`estacao-${e.nome}`}>
                <p className="cfg-estacao__nome">{e.nome}</p>
                {e.pessoas.length === 0 ? (
                  <p className="cfg-nota">Ninguém está nesta estação agora.</p>
                ) : (
                  <ul className="lista-simples">
                    {e.pessoas.map((p) => (
                      <li key={p.id} className={p.ativa ? "pessoa-ativa" : undefined}>
                        {p.nome} {p.ativa && <SeloDeSituacao situacao="ok">Ativa agora</SeloDeSituacao>}
                      </li>
                    ))}
                  </ul>
                )}
                <EscolherTela
                  estacao={e}
                  atual={telas.get(e.id) ?? { estacaoId: e.id, tela: "tudo", tipos: [] }}
                  tipos={tipos}
                  podeGerenciar={podeGerenciar}
                  aoSalvar={async (texto) => {
                    setMensagem({ tipo: "sucesso", texto });
                    await carregar();
                  }}
                  aoErrar={(texto) => setMensagem({ tipo: "perigo", texto })}
                />
                {podeGerenciar &&
                  (revogando === e.id ? (
                    <Aviso tipo="atencao">
                      <p>Desligar a estação tira o acesso deste tablet na hora. Confirmar?</p>
                      <Botao variante="perigo" onClick={() => void revogar(e.id)}>
                        Sim, desligar {e.nome}
                      </Botao>{" "}
                      <Botao variante="secundario" onClick={() => setRevogando(null)}>
                        Cancelar
                      </Botao>
                    </Aviso>
                  ) : (
                    <Botao variante="secundario" onClick={() => setRevogando(e.id)}>
                      Desligar estação
                    </Botao>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </Bloco>
      {podeGerenciar && (
        <Bloco
          id="cadastrar-aparelho"
          titulo="Cadastrar este aparelho como estação"
          explicacao="Faça isso no próprio tablet da cozinha. Ao cadastrar, o seu acesso neste aparelho é encerrado e ele passa a mostrar a tela da estação."
        >
          <form
            className="cfg-novo"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void cadastrar();
            }}
          >
            <Campo
              rotulo="Nome da estação (ex.: Cozinha 1)"
              explicacao="O nome que aparece para a equipe. Use algo que diga onde fica o tablet."
              exemplo="Cozinha 1, Chapa, Bar."
              name="nome"
              autoComplete="off"
              required
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
            <div className="cfg-botoes">
              <Botao type="submit" variante="secundario">
                Cadastrar ESTE aparelho como estação
              </Botao>
            </div>
          </form>
        </Bloco>
      )}
    </>
  );
}
