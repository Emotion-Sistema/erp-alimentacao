"use client";

/**
 * Seção Totens e TVs, tela "TVs de senhas" (decisão 0077; ideia 28, PR 5a; skill tela-da-gestao, modelo "configurações num lugar
 * só" com gaveta, o mesmo molde dos totens): as TVs de retirada da unidade, que mostram o Preparando e o Pronto. Só chega aqui
 * quem gerencia as TVs (`tvs.gerenciar`, H1 da 0077: sócios, administrador e programador); o servidor confere de novo em cada
 * rota (`/api/tvs`).
 * - Lista: nome, situação com a palavra (Esperando o código, Sem código, Pareada, Revogada), quem e quando.
 * - "Parear TV": a gaveta pede o nome e mostra o código (10 caracteres, vale 10 minutos, uma vez só). O código aparece só ali;
 *   fechou, some (o banco guarda só o resumo). Na TV: abrir o painel de senhas e tocar em Parear esta TV.
 * - "Revogar": pergunta antes; a TV perde o acesso na hora (mostra "TV desligada do sistema") e não volta.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { NOME_DA_SITUACAO_DA_TV, type CodigoDaTvGerado, type SituacaoDaTv, type TvDaLista } from "@erp/dominio/paineis-tv";
import { codigoDoTotemNaTela } from "@erp/dominio/totens";
import { JanelaModal, usarPedirFechar } from "../pecas/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, BotaoExemplos, Campo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { Bloco, ErroDaLeitura } from "./contexto";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

const SELO: Readonly<Record<SituacaoDaTv, "ok" | "atencao" | "info" | "inativo">> = {
  pareada: "ok",
  aguardando: "atencao",
  sem_codigo: "info",
  revogada: "inativo",
};

/** A lista é lida de novo a cada minuto (o código que vence e a TV que acabou de parear aparecem sem recarregar). */
const RELER_A_CADA_MS = 60_000;

type Gaveta = { tipo: "nova" } | { tipo: "codigo"; tv: TvDaLista };

export function Tvs() {
  const [lista, setLista] = useState<TvDaLista[] | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const [revogando, setRevogando] = useState<number | null>(null);
  const [gravando, setGravando] = useState(false);
  const [gaveta, setGaveta] = useState<Gaveta | null>(null);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    setErroLeitura("");
    const r = await chamar<TvDaLista[]>("/api/tvs");
    if (!vale()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErroLeitura(r.mensagem);
  }, [novaLeitura]);
  useEffect(() => {
    void carregar();
    const t = window.setInterval(() => void carregar(), RELER_A_CADA_MS);
    return () => window.clearInterval(t);
  }, [carregar]);

  async function revogar(t: TvDaLista) {
    setMensagem(null);
    setGravando(true);
    const r = await chamar(`/api/tvs/${t.id}/revogar`, "POST", {});
    setGravando(false);
    setRevogando(null);
    if (r.ok) setMensagem({ tipo: "sucesso", texto: `${t.nome} foi revogada. A TV perdeu o acesso e mostra "TV desligada do sistema".` });
    else setMensagem({ tipo: "perigo", texto: r.mensagem });
    await carregar();
  }

  const valendo = lista?.filter((t) => t.situacao !== "revogada") ?? [];
  const revogadas = lista?.filter((t) => t.situacao === "revogada") ?? [];

  return (
    <>
      <Bloco
        id="tvs"
        titulo="TVs de senhas"
        explicacao="Cada TV mostra as senhas em preparo e as prontas, sem nome. Para ligar uma TV, toque em Parear TV, abra o painel de senhas na TV, toque em Parear esta TV e digite o código. Revogar desliga a TV na hora."
        largo
        acao={
          // Um só laranja forte: com a gaveta aberta, o botão forte é o dela.
          <Botao variante={gaveta ? "secundario" : "primario"} onClick={() => (setMensagem(null), setGaveta({ tipo: "nova" }))} data-testid="parear-tv">
            <Icone nome="mais" />
            Parear TV
          </Botao>
        }
      >
        <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
        {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-das-tvs" />}
        {!lista ? (
          !erroLeitura && <p className="cfg-carregando">Carregando...</p>
        ) : valendo.length === 0 ? (
          <p className="hor-vazio" data-testid="tvs-vazio">
            Nenhuma TV pareada ainda. Toque em Parear TV para ligar a primeira.
          </p>
        ) : (
          <ul className="cfg-linhas cfg-linhas--cartoes" data-testid="lista-de-tvs">
            {valendo.map((t) => (
              <li key={t.id} className="cfg-estacao" data-testid={`tv-${t.nome}`}>
                <p className="cfg-estacao__nome">
                  {t.nome} <SeloDeSituacao situacao={SELO[t.situacao]}>{NOME_DA_SITUACAO_DA_TV[t.situacao]}</SeloDeSituacao>
                </p>
                <p className="cfg-nota">
                  Cadastrada por {t.criadoPor} em {formatarDataHora(t.criadoEm)}.
                  {t.pareadoEm && ` Pareada em ${formatarDataHora(t.pareadoEm)}, com o código gerado por ${t.pareadoPor}.`}
                  {t.codigoAte && ` O código vale até ${formatarDataHora(t.codigoAte)}.`}
                  {t.situacao === "sem_codigo" && " O código venceu sem ser usado: gere outro."}
                </p>
                {revogando === t.id ? (
                  <Aviso tipo="atencao">
                    <p>Revogar {t.nome} tira o acesso desta TV na hora, e ela não volta. Para usar a TV de novo, será preciso parear outra. Confirmar?</p>
                    <div className="cfg-botoes">
                      <Botao variante="perigo" disabled={gravando} onClick={() => void revogar(t)} data-testid="confirmar-revogar-tv">
                        {gravando ? "Revogando..." : `Sim, revogar ${t.nome}`}
                      </Botao>
                      <Botao variante="secundario" onClick={() => setRevogando(null)}>
                        Cancelar
                      </Botao>
                    </div>
                  </Aviso>
                ) : (
                  <div className="cfg-botoes">
                    {t.situacao !== "pareada" && (
                      <Botao variante="secundario" onClick={() => (setMensagem(null), setGaveta({ tipo: "codigo", tv: t }))} data-testid={`gerar-codigo-tv-${t.id}`}>
                        Gerar outro código
                      </Botao>
                    )}
                    <Botao variante="secundario" onClick={() => (setMensagem(null), setRevogando(t.id))} data-testid={`revogar-tv-${t.id}`}>
                      Revogar
                    </Botao>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {revogadas.length > 0 && (
          <details className="cfg-totens-revogados" data-testid="tvs-revogadas">
            <summary>TVs revogadas ({revogadas.length})</summary>
            <ul className="cfg-linhas">
              {revogadas.map((t) => (
                <li key={t.id} className="cfg-estacao">
                  <p className="cfg-estacao__nome">
                    {t.nome} <SeloDeSituacao situacao="inativo">{NOME_DA_SITUACAO_DA_TV.revogada}</SeloDeSituacao>
                  </p>
                  <p className="cfg-nota">
                    Revogada por {t.revogadoPor} em {formatarDataHora(t.revogadoEm!)}.{t.pareadoEm && ` Estava pareada desde ${formatarDataHora(t.pareadoEm)}.`}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Bloco>
      {gaveta && (
        <GavetaDaTv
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
    <Botao type="button" variante="secundario" onClick={pedirFechar} data-testid="fechar-gaveta-tv">
      {texto}
    </Botao>
  );
}

/** Minutos que faltam, pelo relógio do servidor (a diferença entre o relógio dele e o deste aparelho fica guardada). */
function usarMinutosQueFaltam(c: CodigoDaTvGerado | null): number | null {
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

function GavetaDaTv({ gaveta, aoFechar }: { gaveta: Gaveta; aoFechar: () => void }) {
  const idDoForm = useId();
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState("");
  const [gerando, setGerando] = useState(false);
  const [codigo, setCodigo] = useState<(CodigoDaTvGerado & { nome: string }) | null>(null);
  const faltam = usarMinutosQueFaltam(codigo);
  const nomeDaTv = codigo?.nome ?? (gaveta.tipo === "codigo" ? gaveta.tv.nome : "");

  const gerarOutro = useCallback(async (t: { id: number; nome: string }) => {
    setErro("");
    setGerando(true);
    const r = await chamar<CodigoDaTvGerado>(`/api/tvs/${t.id}/codigo`, "POST", {});
    setGerando(false);
    if (r.ok && r.dados) setCodigo({ ...r.dados, nome: t.nome });
    else setErro(r.mensagem);
  }, []);

  // "Gerar outro código" na lista: gera ao abrir.
  const pedido = useRef(false);
  useEffect(() => {
    if (gaveta.tipo !== "codigo" || pedido.current) return;
    pedido.current = true;
    void gerarOutro(gaveta.tv);
  }, [gaveta, gerarOutro]);

  async function cadastrar(e: React.FormEvent) {
    e.preventDefault();
    if (nome.trim().length < 2) return setErro("Dê um nome à TV, com pelo menos 2 letras (ex.: TV do balcão).");
    setErro("");
    setGerando(true);
    const r = await chamar<CodigoDaTvGerado & { nome: string }>("/api/tvs", "POST", { nome: nome.trim() });
    setGerando(false);
    if (r.ok && r.dados) setCodigo(r.dados);
    else setErro(r.mensagem);
  }

  const vencido = faltam === 0;
  return (
    <JanelaModal
      titulo="Parear TV"
      className="lp-gaveta"
      sujo={!codigo && nome.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-tv"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Parear TV</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDaTv || "TV nova"}</span>
            <span className="cad-gaveta__sub">{codigo ? "Digite o código na TV" : "Primeiro, o nome da TV"}</span>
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
              <Botao type="button" variante="secundario" disabled={gerando} onClick={() => void gerarOutro({ id: codigo.tvId, nome: codigo.nome })} data-testid="gerar-outro-tv-na-gaveta">
                {gerando ? "Gerando..." : "Gerar outro código"}
              </Botao>
              <Fechar texto="Pronto" />
            </>
          ) : (
            <>
              <Fechar texto="Cancelar" />
              {gaveta.tipo === "nova" && (
                <Botao type="submit" form={`${idDoForm}-nova`} disabled={gerando} data-testid="gerar-codigo-da-tv">
                  {gerando ? "Gerando..." : "Gerar código"}
                </Botao>
              )}
            </>
          )}
        </>
      }
    >
      {!codigo && gaveta.tipo === "nova" && (
        <>
          <BotaoExemplos />
          <AjudaRecolhida>
            <form id={`${idDoForm}-nova`} className="hor-form" noValidate onSubmit={(e) => void cadastrar(e)}>
              <Campo
                rotulo="Nome da TV"
                explicacao="O nome que aparece aqui na lista. Use algo que diga onde a TV fica. Ele não aparece na tela da TV."
                exemplo="TV do balcão, TV da entrada."
                name="nome"
                autoComplete="off"
                maxLength={40}
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                data-testid="nome-da-tv"
              />
            </form>
          </AjudaRecolhida>
        </>
      )}
      {!codigo && gaveta.tipo === "codigo" && !erro && <p className="cfg-carregando">Gerando o código...</p>}
      {codigo && (
        <section className="cad-gaveta__bloco cfg-totem-codigo" aria-label="Código de pareamento da TV" data-testid="codigo-da-tv">
          <p>Na TV, abra o painel de senhas, toque em Parear esta TV e digite este código:</p>
          <p className="cfg-totem-codigo__codigo" data-testid="codigo-da-tv-texto">
            {codigoDoTotemNaTela(codigo.codigo)}
          </p>
          {vencido ? (
            <Aviso tipo="atencao">Este código venceu. Toque em Gerar outro código.</Aviso>
          ) : (
            <p className="cfg-nota" data-testid="codigo-da-tv-prazo">
              Vale até {formatarDataHora(codigo.expiraEm)} (faltam {faltam} min) e serve uma vez só. Ele aparece só agora: se fechar esta janela, gere outro.
            </p>
          )}
          <p className="cfg-nota">O código não tem 0, O, 1, I nem L. O hífen do meio não precisa ser digitado.</p>
        </section>
      )}
    </JanelaModal>
  );
}
