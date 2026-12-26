"use client";

/**
 * Seção Totens (decisão 0066, PR T1a; skill tela-da-gestao, modelo "configurações num lugar só" com gaveta): os totens de
 * autoatendimento da unidade. Só chega aqui quem gerencia os totens (`totens.gerenciar`, H35: sócios, administrador e
 * programador); o servidor confere de novo em cada rota.
 * - Lista: nome, situação com a palavra (Esperando o código, Sem código, Pareado, Revogado), quem e quando.
 * - "Parear totem": a gaveta pede o nome e mostra o código de pareamento (10 caracteres, vale 10 minutos, uma vez só). O
 *   código aparece só ali; fechou, some (o banco guarda só o resumo). "Gerar outro código" abre a mesma gaveta.
 * - "Revogar": pergunta antes; o aparelho perde o acesso na hora e não volta.
 * - Totem pareado (PR T1b): o sinal com a palavra (Com sinal, Sem sinal, Esperando a primeira conexão) e "Última conexão: há
 *   X min", pelo relógio do servidor (regra dos 3 minutos, a mesma do alerta "totem sem sinal").
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  codigoDoTotemNaTela,
  NOME_DA_SITUACAO_DO_TOTEM,
  NOME_DO_SINAL_DO_TOTEM,
  textoDaUltimaConexao,
  type CodigoDoTotemGerado,
  type SinalDoTotem,
  type SituacaoDoTotem,
  type TotemDaLista,
} from "@erp/dominio/totens";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, BotaoExemplos, Campo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { Bloco, ErroDaLeitura } from "./contexto";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

const SELO: Readonly<Record<SituacaoDoTotem, "ok" | "atencao" | "info" | "inativo">> = {
  pareado: "ok",
  aguardando: "atencao",
  sem_codigo: "info",
  revogado: "inativo",
};

const SELO_DO_SINAL: Readonly<Record<SinalDoTotem, "ok" | "urgente" | "info">> = {
  conectado: "ok",
  sem_sinal: "urgente",
  esperando: "info",
};

/** A lista é lida de novo a cada minuto, para o "há X min" e o sinal andarem sem recarregar a página. */
const RELER_A_CADA_MS = 60_000;

type Gaveta = { tipo: "novo" } | { tipo: "codigo"; totem: TotemDaLista };

export function Totens() {
  const [lista, setLista] = useState<TotemDaLista[] | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const [revogando, setRevogando] = useState<number | null>(null);
  const [gravando, setGravando] = useState(false);
  const [gaveta, setGaveta] = useState<Gaveta | null>(null);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    setErroLeitura("");
    const r = await chamar<TotemDaLista[]>("/api/totens");
    if (!vale()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErroLeitura(r.mensagem);
  }, [novaLeitura]);
  useEffect(() => {
    void carregar();
    const t = window.setInterval(() => void carregar(), RELER_A_CADA_MS);
    return () => window.clearInterval(t);
  }, [carregar]);

  async function revogar(t: TotemDaLista) {
    setMensagem(null);
    setGravando(true);
    const r = await chamar(`/api/totens/${t.id}/revogar`, "POST", {});
    setGravando(false);
    setRevogando(null);
    if (r.ok) setMensagem({ tipo: "sucesso", texto: `${t.nome} foi revogado. O aparelho perdeu o acesso.` });
    else setMensagem({ tipo: "perigo", texto: r.mensagem });
    await carregar();
  }

  const valendo = lista?.filter((t) => t.situacao !== "revogado") ?? [];
  const revogados = lista?.filter((t) => t.situacao === "revogado") ?? [];

  return (
    <>
      <Bloco
        id="totens"
        titulo="Totens de autoatendimento"
        explicacao="Cada totem é um aparelho da loja onde o cliente faz o pedido sozinho. Para ligar um aparelho, toque em Parear totem e digite o código no próprio totem. Revogar desliga o aparelho na hora."
        largo
        acao={
          // Um só laranja forte: com a gaveta aberta, o botão forte é o dela (como em Produtos).
          <Botao variante={gaveta ? "secundario" : "primario"} onClick={() => (setMensagem(null), setGaveta({ tipo: "novo" }))} data-testid="parear-totem">
            <Icone nome="mais" />
            Parear totem
          </Botao>
        }
      >
        <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
        {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-dos-totens" />}
        {!lista ? (
          !erroLeitura && <p className="cfg-carregando">Carregando...</p>
        ) : valendo.length === 0 ? (
          <p className="hor-vazio" data-testid="totens-vazio">
            Nenhum totem pareado ainda. Toque em Parear totem para ligar o primeiro aparelho.
          </p>
        ) : (
          <ul className="cfg-linhas cfg-linhas--cartoes" data-testid="lista-de-totens">
            {valendo.map((t) => (
              <li key={t.id} className="cfg-estacao" data-testid={`totem-${t.nome}`}>
                <p className="cfg-estacao__nome">
                  {t.nome} <SeloDeSituacao situacao={SELO[t.situacao]}>{NOME_DA_SITUACAO_DO_TOTEM[t.situacao]}</SeloDeSituacao>
                  {t.sinal && (
                    <>
                      {" "}
                      <SeloDeSituacao situacao={SELO_DO_SINAL[t.sinal]} data-testid={`sinal-do-totem-${t.id}`}>
                        {NOME_DO_SINAL_DO_TOTEM[t.sinal]}
                      </SeloDeSituacao>
                    </>
                  )}
                </p>
                {t.sinal && (
                  <p className="cfg-nota" data-testid={`ultima-conexao-${t.id}`}>
                    {textoDaUltimaConexao(t.ultimaConexaoHaMinutos)}
                    {t.sinal === "sem_sinal" && " Confira se o aparelho está ligado e com internet."}
                  </p>
                )}
                <p className="cfg-nota">
                  Cadastrado por {t.criadoPor} em {formatarDataHora(t.criadoEm)}.
                  {t.pareadoEm && ` Pareado em ${formatarDataHora(t.pareadoEm)}, com o código gerado por ${t.pareadoPor}.`}
                  {t.codigoAte && ` O código vale até ${formatarDataHora(t.codigoAte)}.`}
                  {t.situacao === "sem_codigo" && " O código venceu sem ser usado: gere outro."}
                </p>
                {revogando === t.id ? (
                  <Aviso tipo="atencao">
                    <p>Revogar {t.nome} tira o acesso deste aparelho na hora, e ele não volta. Para usar o aparelho de novo, será preciso parear outro totem. Confirmar?</p>
                    <div className="cfg-botoes">
                      <Botao variante="perigo" disabled={gravando} onClick={() => void revogar(t)} data-testid="confirmar-revogar-totem">
                        {gravando ? "Revogando..." : `Sim, revogar ${t.nome}`}
                      </Botao>
                      <Botao variante="secundario" onClick={() => setRevogando(null)}>
                        Cancelar
                      </Botao>
                    </div>
                  </Aviso>
                ) : (
                  <div className="cfg-botoes">
                    {t.situacao !== "pareado" && (
                      <Botao variante="secundario" onClick={() => (setMensagem(null), setGaveta({ tipo: "codigo", totem: t }))} data-testid={`gerar-codigo-${t.id}`}>
                        Gerar outro código
                      </Botao>
                    )}
                    <Botao variante="secundario" onClick={() => (setMensagem(null), setRevogando(t.id))} data-testid={`revogar-totem-${t.id}`}>
                      Revogar
                    </Botao>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {revogados.length > 0 && (
          <details className="cfg-totens-revogados" data-testid="totens-revogados">
            <summary>Totens revogados ({revogados.length})</summary>
            <ul className="cfg-linhas">
              {revogados.map((t) => (
                <li key={t.id} className="cfg-estacao">
                  <p className="cfg-estacao__nome">
                    {t.nome} <SeloDeSituacao situacao="inativo">{NOME_DA_SITUACAO_DO_TOTEM.revogado}</SeloDeSituacao>
                  </p>
                  <p className="cfg-nota">
                    Revogado por {t.revogadoPor} em {formatarDataHora(t.revogadoEm!)}.{t.pareadoEm && ` Estava pareado desde ${formatarDataHora(t.pareadoEm)}.`}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Bloco>
      {gaveta && (
        <GavetaDoTotem
          gaveta={gaveta}
          aoFechar={() => {
            setGaveta(null);
            void carregar();
          }}
        />
      )}
    </>
  );
}

function Fechar({ texto = "Fechar" }: { texto?: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar} data-testid="fechar-gaveta-totem">
      {texto}
    </Botao>
  );
}

/** Minutos que faltam, pelo relógio do servidor (a diferença entre o relógio dele e o deste aparelho fica guardada). */
function usarMinutosQueFaltam(c: CodigoDoTotemGerado | null): number | null {
  const diferenca = useRef(0);
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    if (!c) return;
    diferenca.current = new Date(c.agora).getTime() - Date.now();
    setAgora(Date.now());
    const t = window.setInterval(() => setAgora(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, [c]);
  if (!c) return null;
  return Math.max(0, Math.ceil((new Date(c.expiraEm).getTime() - (agora + diferenca.current)) / 60_000));
}

function GavetaDoTotem({ gaveta, aoFechar }: { gaveta: Gaveta; aoFechar: () => void }) {
  const idDoForm = useId();
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState("");
  const [gerando, setGerando] = useState(false);
  const [codigo, setCodigo] = useState<(CodigoDoTotemGerado & { nome: string }) | null>(null);
  const faltam = usarMinutosQueFaltam(codigo);
  const nomeDoTotem = codigo?.nome ?? (gaveta.tipo === "codigo" ? gaveta.totem.nome : "");

  const gerarOutro = useCallback(async (t: { id: number; nome: string }) => {
    setErro("");
    setGerando(true);
    const r = await chamar<CodigoDoTotemGerado>(`/api/totens/${t.id}/codigo`, "POST", {});
    setGerando(false);
    if (r.ok && r.dados) setCodigo({ ...r.dados, nome: t.nome });
    else setErro(r.mensagem);
  }, []);

  // "Gerar outro código" na lista: gera ao abrir.
  const pedido = useRef(false);
  useEffect(() => {
    if (gaveta.tipo !== "codigo" || pedido.current) return;
    pedido.current = true;
    void gerarOutro(gaveta.totem);
  }, [gaveta, gerarOutro]);

  async function cadastrar(e: React.FormEvent) {
    e.preventDefault();
    if (nome.trim().length < 2) return setErro("Dê um nome ao totem, com pelo menos 2 letras (ex.: Totem da entrada).");
    setErro("");
    setGerando(true);
    const r = await chamar<CodigoDoTotemGerado & { nome: string }>("/api/totens", "POST", { nome: nome.trim() });
    setGerando(false);
    if (r.ok && r.dados) setCodigo(r.dados);
    else setErro(r.mensagem);
  }

  const vencido = faltam === 0;
  return (
    <JanelaModal
      titulo="Parear totem"
      className="lp-gaveta"
      sujo={!codigo && nome.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-totem"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Parear totem</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDoTotem || "Totem novo"}</span>
            <span className="cad-gaveta__sub">{codigo ? "Digite o código no totem" : "Primeiro, o nome do totem"}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          {codigo ? (
            <>
              <Botao type="button" variante="secundario" disabled={gerando} onClick={() => void gerarOutro({ id: codigo.totemId, nome: codigo.nome })} data-testid="gerar-outro-na-gaveta">
                {gerando ? "Gerando..." : "Gerar outro código"}
              </Botao>
              <Fechar texto="Pronto" />
            </>
          ) : (
            <>
              <Fechar texto="Cancelar" />
              {gaveta.tipo === "novo" && (
                <Botao type="submit" form={`${idDoForm}-novo`} disabled={gerando} data-testid="gerar-codigo-do-totem">
                  {gerando ? "Gerando..." : "Gerar código"}
                </Botao>
              )}
            </>
          )}
        </>
      }
    >
      {!codigo && gaveta.tipo === "novo" && (
        <>
          <BotaoExemplos />
          <AjudaRecolhida>
            <form id={`${idDoForm}-novo`} className="hor-form" noValidate onSubmit={(e) => void cadastrar(e)}>
              <Campo
                rotulo="Nome do totem"
                explicacao="O nome que aparece aqui na lista e nos avisos. Use algo que diga onde o aparelho fica."
                exemplo="Totem da entrada, Totem do caixa."
                name="nome"
                autoComplete="off"
                maxLength={40}
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                data-testid="nome-do-totem"
              />
            </form>
          </AjudaRecolhida>
        </>
      )}
      {!codigo && gaveta.tipo === "codigo" && !erro && <p className="cfg-carregando">Gerando o código...</p>}
      {codigo && (
        <section className="cad-gaveta__bloco cfg-totem-codigo" aria-label="Código de pareamento" data-testid="codigo-do-totem">
          <p>No totem, toque em Parear e digite este código:</p>
          <p className="cfg-totem-codigo__codigo" data-testid="codigo-do-totem-texto">
            {codigoDoTotemNaTela(codigo.codigo)}
          </p>
          {vencido ? (
            <Aviso tipo="atencao">Este código venceu. Toque em Gerar outro código.</Aviso>
          ) : (
            <p className="cfg-nota" data-testid="codigo-do-totem-prazo">
              Vale até {formatarDataHora(codigo.expiraEm)} (faltam {faltam} min) e serve uma vez só. Ele aparece só agora: se fechar esta janela, gere outro.
            </p>
          )}
          <p className="cfg-nota">O código não tem 0, O, 1, I nem L. O hífen do meio não precisa ser digitado.</p>
        </section>
      )}
    </JanelaModal>
  );
}
