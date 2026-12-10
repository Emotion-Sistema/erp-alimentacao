"use client";

/**
 * Uma página do site aberta para editar (E25.4, decisão 0052), no modelo "edição na própria página, com revisão antes
 * de publicar" (decisão 0042, parte 5): as partes da página à esquerda, o resumo fixo à direita (situação, versão no
 * ar, prévia, publicar, histórico) e o rodapé com "Salvar rascunho".
 *
 * - Salvar rascunho grava uma versão nova (nada se apaga). Se outra pessoa salvou depois que você abriu, o servidor
 *   recusa com o nome e a hora: nada se perde em silêncio ("Abrir a versão nova").
 * - Prévia: um link de 30 minutos que mostra o rascunho como ele fica no site, numa janela do tamanho do celular ou
 *   numa aba (computador).
 * - Publicar (sócios e administrador) passa pela conferência: o que muda no site, o que impede (foto sem texto
 *   alternativo, link para página que não existe, campo vazio) e o que vale olhar (partes provisórias). Agora ou agendado.
 *   Quem não publica pede a publicação (aviso no sino de quem publica).
 * - Selo "provisório" por parte: quem edita põe; só quem publica tira.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { arrumarConteudo, MODELOS, NOTA_MAX, secoesDoModelo, type Campos, type ConteudoQualquer, type ConferenciaDoSite } from "@erp/dominio/site-cms";
import type { CatalogoDoCardapio, FotoDaBiblioteca, PaginaDoSiteAberta, PedidoDePublicacao, PublicacaoDoSite, VersaoDoSite } from "@erp/dominio";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { chamar } from "../../chamar";
import { AjudaRecolhida, AreaDeTexto, Campo, Marcador } from "../../Campo";
import { formatarDataHora } from "../../formatar";
import { BibliotecaDeFotos } from "../BibliotecaDeFotos";
import { CamposDoGrupo, ContextoDosCampos, EditorDoCampo } from "./CamposDoPainel";

type Gaveta = null | "publicar" | "historico" | "fotos";
type Mensagem = { tipo: "sucesso" | "perigo" | "atencao"; texto: string; conflito?: boolean } | null;

const copia = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** O modelo tem algum campo de categoria ou de produtos (em qualquer nível)? */
function usaOCardapio(campos: Campos): boolean {
  return Object.values(campos).some((c) =>
    c.tipo === "categoria" || c.tipo === "produtos" ? true : c.tipo === "grupo" || c.tipo === "repetir" ? usaOCardapio(c.campos) : c.tipo === "blocos" ? Object.values(c.tipos).some((t) => usaOCardapio(t.campos)) : false,
  );
}

export function EditorDaPagina({ chave, podePublicar }: { chave: string; podePublicar: boolean }) {
  const [dados, setDados] = useState<PaginaDoSiteAberta | null>(null);
  const [erroDaLeitura, setErroDaLeitura] = useState("");
  const [conteudo, setConteudo] = useState<ConteudoQualquer>({});
  const [provisorios, setProvisorios] = useState<string[]>([]);
  const [nota, setNota] = useState("");
  const [sujo, setSujo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const [gaveta, setGaveta] = useState<Gaveta>(null);
  const [aoEscolherFoto, setAoEscolherFoto] = useState<((f: FotoDaBiblioteca) => void) | null>(null);
  const [fotosNovas, setFotosNovas] = useState<FotoDaBiblioteca[]>([]);
  const [catalogo, setCatalogo] = useState<CatalogoDoCardapio | null>(null);

  const carregar = useCallback(async () => {
    setErroDaLeitura("");
    const r = await chamar<PaginaDoSiteAberta>(`/api/site/pagina?chave=${encodeURIComponent(chave)}`);
    if (!r.ok || !r.dados) return setErroDaLeitura(r.mensagem);
    setDados(r.dados);
    setConteudo(copia(r.dados.atual.conteudo));
    setProvisorios([...r.dados.atual.provisorios]);
    setNota("");
    setSujo(false);
  }, [chave]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Página com categoria ou produtos do cardápio (Cardápio no site): a lista do que o site mostra, para escolher.
  const usaCatalogo = dados ? usaOCardapio(MODELOS[dados.pagina.modelo].campos as Campos) : false;
  useEffect(() => {
    if (!usaCatalogo) return;
    void chamar<CatalogoDoCardapio>("/api/site/catalogo").then((r) => r.ok && r.dados && setCatalogo(r.dados));
  }, [usaCatalogo]);

  // Fechar ou recarregar a aba com mudança não salva: o aviso do navegador.
  useEffect(() => {
    if (!sujo) return;
    const aviso = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [sujo]);

  const fotos = useMemo(() => new Map([...(dados?.fotos ?? []), ...fotosNovas].map((f) => [f.codigo, f])), [dados, fotosNovas]);
  const contexto = useMemo(
    () => ({
      fotos,
      catalogo,
      escolherFoto: (cb: (f: FotoDaBiblioteca) => void) => {
        setAoEscolherFoto(() => cb);
        setGaveta("fotos");
      },
    }),
    [fotos, catalogo],
  );

  if (erroDaLeitura)
    return (
      <div className="hor-tela cms-ed">
        <Aviso tipo="perigo">{erroDaLeitura}</Aviso>
        <p>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>{" "}
          <Link href="/site">Voltar às páginas do site</Link>
        </p>
      </div>
    );
  if (!dados) return <p className="hor-vazio">Abrindo a página do site...</p>;

  const modelo = dados.pagina.modelo;
  const campos = MODELOS[modelo].campos as Campos;
  const secoes = secoesDoModelo(modelo);
  const base = dados.atual.versao;
  const baseProvisorios = dados.atual.provisorios;
  const noArEstaVersao = dados.noAr?.versao === base;

  function mudar(k: string, v: unknown) {
    setConteudo((c) => ({ ...c, [k]: v }));
    setSujo(true);
    setMensagem(null);
  }
  function marcarProvisorio(k: string, marcado: boolean) {
    setProvisorios((p) => (marcado ? [...new Set([...p, k])] : p.filter((x) => x !== k)));
    setSujo(true);
    setMensagem(null);
  }

  async function salvar(e?: FormEvent) {
    e?.preventDefault();
    // Confere no aparelho o que dá (o servidor confere de novo): avisa antes de mandar.
    const conferido = arrumarConteudo(modelo, conteudo, { rascunho: true });
    if (!conferido.ok) return setMensagem({ tipo: "perigo", texto: conferido.erros.join(" ") });
    setSalvando(true);
    const r = await chamar<{ versao: number }>("/api/site/pagina/rascunho", "POST", { chave, base, conteudo, provisorios, nota: nota.trim() || undefined });
    setSalvando(false);
    if (r.ok && r.dados) {
      await carregar();
      setMensagem({ tipo: "sucesso", texto: `Versão ${r.dados.versao} salva. Ainda não está no site: veja a prévia e ${podePublicar ? "publique" : "peça a publicação"}.` });
    } else setMensagem({ tipo: r.status === 409 ? "atencao" : "perigo", texto: r.mensagem, conflito: r.status === 409 });
  }

  async function abrirPrevia(onde: "celular" | "computador", versao = base) {
    if (sujo && versao === base) return setMensagem({ tipo: "atencao", texto: "Salve o rascunho antes de ver a prévia: a prévia mostra a versão salva." });
    // A janela abre já (no toque), e o endereço chega depois (o navegador bloqueia janela aberta mais tarde).
    const janela = onde === "celular" ? window.open("", "previa-celular", "popup,width=390,height=844") : window.open("", "_blank");
    const r = await chamar<{ url: string; expiraEm: string }>("/api/site/pagina/previa", "POST", { chave, versao });
    if (!r.ok || !r.dados) {
      janela?.close();
      return setMensagem({ tipo: "perigo", texto: r.mensagem });
    }
    if (janela) {
      janela.opener = null;
      janela.location.href = r.dados.url;
    } else window.location.href = r.dados.url;
    setMensagem({ tipo: "sucesso", texto: `Prévia da versão ${versao} aberta. O link vale até ${formatarDataHora(r.dados.expiraEm)}.` });
  }

  const situacao = dados.noAr
    ? noArEstaVersao
      ? { cor: "ok" as const, texto: `No ar: versão ${dados.noAr.versao}` }
      : { cor: "atencao" as const, texto: `Rascunho (versão ${base}); no ar: versão ${dados.noAr.versao}` }
    : { cor: "inativo" as const, texto: "Fora do ar" };
  const agendadas = dados.publicacoes.filter((p) => !p.entrou && !p.cancelada);
  const esperando = dados.pedidos.filter((p) => p.situacao === "esperando");

  return (
    <ContextoDosCampos.Provider value={contexto}>
      <form className="hor-tela cms-ed" data-testid="editor-do-site" onSubmit={(e) => void salvar(e)} aria-labelledby="cms-ed-titulo">
        <header className="cms-ed__topo">
          <div>
            <h1 id="cms-ed-titulo">{dados.pagina.nome}</h1>
            <p className="hor-tela__intro">
              {dados.pagina.endereco ? `Página ${dados.pagina.endereco} do site.` : "O nome da casa, o endereço, os contatos e o menu aparecem no topo e no rodapé de todas as páginas."} Mude, salve o rascunho, veja a prévia e{" "}
              {podePublicar ? "publique." : "peça a publicação."}
            </p>
          </div>
          <Link href="/site" className="cms-voltar">
            Todas as páginas
          </Link>
        </header>

        <div aria-live="polite">
          {mensagem && (
            <Aviso tipo={mensagem.tipo} data-testid="mensagem-do-editor">
              {mensagem.texto}{" "}
              {mensagem.conflito && (
                <Botao variante="secundario" onClick={() => void carregar().then(() => setMensagem(null))}>
                  Abrir a versão nova
                </Botao>
              )}
            </Aviso>
          )}
        </div>

        <div className="cms-ed__grade">
          <div className="cms-ed__principal">
            <AjudaRecolhida>
              {secoes.map((s) => {
                const c = campos[s.chave]!;
                const marcado = provisorios.includes(s.chave);
                const travado = marcado && baseProvisorios.includes(s.chave) && !podePublicar;
                return (
                  <section key={s.chave} className="cms-secao" aria-labelledby={`secao-${s.chave}`} data-testid={`secao-${s.chave}`}>
                    <header className="cms-secao__topo">
                      <h2 id={`secao-${s.chave}`}>{s.rotulo}</h2>
                      {marcado && <SeloDeSituacao situacao="info">Provisório</SeloDeSituacao>}
                    </header>
                    {c.tipo === "grupo" ? (
                      <>
                        {c.ajuda && <p className="cms-nota">{c.ajuda}</p>}
                        <CamposDoGrupo campos={c.campos} valor={(conteudo[s.chave] ?? {}) as Record<string, unknown>} aoMudar={(v) => mudar(s.chave, v)} />
                      </>
                    ) : (
                      <EditorDoCampo c={c} valor={conteudo[s.chave]} aoMudar={(v) => mudar(s.chave, v)} />
                    )}
                    <Marcador
                      rotulo="Parte provisória (texto a confirmar com o responsável)"
                      checked={marcado}
                      disabled={travado}
                      onChange={(e) => marcarProvisorio(s.chave, e.target.checked)}
                      explicacao={
                        travado
                          ? "Só quem publica (sócios e administrador) tira o selo de provisório: é quem confirma o texto com o responsável."
                          : "Marcada, a parte vai ao ar com o selo de provisório e o site não pode ir para produção até alguém confirmar."
                      }
                      exemplo="Texto que veio do protótipo e o dono ainda não leu."
                    />
                  </section>
                );
              })}
            </AjudaRecolhida>
          </div>

          <aside className="cms-ed__resumo" aria-labelledby="cms-resumo-titulo" data-testid="resumo-do-site">
            <h2 id="cms-resumo-titulo">Situação</h2>
            <p>
              <SeloDeSituacao situacao={situacao.cor}>{situacao.texto}</SeloDeSituacao>
            </p>
            <p className="cms-nota">
              Versão aberta: {base}, {dados.atual.doArquivo ? "conteúdo inicial (veio do arquivo do site)" : `de ${dados.atual.por ?? "?"} em ${formatarDataHora(dados.atual.em)}`}.
              {sujo && <strong> Alterações não salvas.</strong>}
            </p>
            {agendadas.map((p) => (
              <p key={p.id} className="cms-nota" data-testid="agendamento">
                <SeloDeSituacao situacao="info">{p.acao === "tirar" ? "Sai do ar" : `Versão ${p.versao} entra no ar`}</SeloDeSituacao> em {formatarDataHora(p.entraEm)}
              </p>
            ))}
            {esperando.length > 0 && (
              <p className="cms-nota">
                <SeloDeSituacao situacao="atencao">Esperando publicação</SeloDeSituacao> versão {esperando[0]!.versao}, pedida por {esperando[0]!.por}.
              </p>
            )}
            <div className="cms-ed__acoes">
              <Botao variante="secundario" onClick={() => void abrirPrevia("celular")} data-testid="previa-celular">
                Prévia no celular
              </Botao>
              <Botao variante="secundario" onClick={() => void abrirPrevia("computador")} data-testid="previa-computador">
                Prévia no computador
              </Botao>
              <Botao variante={sujo || noArEstaVersao ? "secundario" : "primario"} disabled={sujo || noArEstaVersao} onClick={() => setGaveta("publicar")} data-testid="abrir-publicar">
                {podePublicar ? "Publicar ou agendar" : "Pedir publicação"}
              </Botao>
              <Botao variante="secundario" onClick={() => setGaveta("historico")} data-testid="abrir-historico">
                Histórico e versões
              </Botao>
            </div>
            {sujo && <p className="cms-nota">Salve o rascunho para ver a prévia e publicar.</p>}
            {!sujo && noArEstaVersao && <p className="cms-nota">Esta versão já está no ar. Mude algo e salve o rascunho para publicar de novo.</p>}
          </aside>
        </div>

        <div className="cms-ed__rodape" data-testid="rodape-do-editor">
          <AjudaRecolhida>
            <Campo
              rotulo="O que mudou (opcional)"
              value={nota}
              maxLength={NOTA_MAX}
              onChange={(e) => setNota(e.target.value)}
              explicacao="Uma frase para o histórico: quem abrir a versão sabe o que você mudou."
              exemplo="Novo horário de fim de ano nas perguntas."
            />
          </AjudaRecolhida>
          <Botao type="submit" variante={sujo ? "primario" : "secundario"} disabled={salvando || !sujo} data-testid="salvar-rascunho">
            {salvando ? "Salvando..." : "Salvar rascunho"}
          </Botao>
        </div>
      </form>

      {gaveta === "fotos" && aoEscolherFoto && (
        <JanelaModal titulo="Escolher foto" className="lp-gaveta cms-gaveta-fotos" sujo={false} aoMexer={() => undefined} aoFechar={() => setGaveta(null)} data-testid="gaveta-fotos">
          <BibliotecaDeFotos
            aoEscolher={(f) => {
              setFotosNovas((x) => [...x, f]);
              aoEscolherFoto(f);
              setGaveta(null);
            }}
          />
        </JanelaModal>
      )}
      {gaveta === "publicar" && (
        <GavetaDePublicar chave={chave} versao={base} podePublicar={podePublicar} fixa={dados.pagina.fixa} noAr={!!dados.noAr} aoFechar={() => setGaveta(null)} aoTerminar={async (texto) => {
          setGaveta(null);
          await carregar();
          setMensagem({ tipo: "sucesso", texto });
        }} />
      )}
      {gaveta === "historico" && (
        <GavetaDoHistorico
          dados={dados}
          podePublicar={podePublicar}
          sujo={sujo}
          aoFechar={() => setGaveta(null)}
          aoPrevia={(v) => void abrirPrevia("computador", v)}
          aoTerminar={async (texto) => {
            setGaveta(null);
            await carregar();
            setMensagem({ tipo: "sucesso", texto });
          }}
          aoErro={(texto) => setMensagem({ tipo: "perigo", texto })}
        />
      )}
    </ContextoDosCampos.Provider>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Publicar (ou pedir a publicação), com a conferência
// ---------------------------------------------------------------------------------------------------------------

function RodapeComForte({ forte }: { forte: React.ReactNode }) {
  const pedirFechar = usarPedirFechar();
  return (
    <>
      <Botao variante="secundario" onClick={pedirFechar}>
        Cancelar
      </Botao>
      {forte}
    </>
  );
}

function GavetaDePublicar({
  chave,
  versao,
  podePublicar,
  fixa,
  noAr,
  aoFechar,
  aoTerminar,
}: {
  chave: string;
  versao: number;
  podePublicar: boolean;
  fixa: boolean;
  noAr: boolean;
  aoFechar: () => void;
  aoTerminar: (texto: string) => Promise<void>;
}) {
  const [conferencia, setConferencia] = useState<(ConferenciaDoSite & { mudou: string[] }) | null>(null);
  const [erro, setErro] = useState("");
  const [quando, setQuando] = useState<"agora" | "agendar">("agora");
  const [hora, setHora] = useState("");
  const [nota, setNota] = useState("");
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    let vivo = true;
    void chamar<ConferenciaDoSite & { mudou: string[] }>("/api/site/pagina/conferir", "POST", { chave, versao }).then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) setConferencia(r.dados);
      else setErro(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [chave, versao]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setEnviando(true);
    if (podePublicar) {
      // A hora vai como foi digitada ("2026-12-24T18:00"): o servidor lê no fuso da unidade, não no do aparelho.
      const entraEmLocal = quando === "agendar" && hora ? hora : undefined;
      if (quando === "agendar" && !entraEmLocal) {
        setEnviando(false);
        return setErro("Escolha o dia e a hora para entrar no ar.");
      }
      const r = await chamar<{ entraEm: string }>("/api/site/pagina/publicar", "POST", { chave, versao, ...(entraEmLocal ? { entraEmLocal } : {}) });
      setEnviando(false);
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      await aoTerminar(entraEmLocal ? `Versão ${versao} agendada: entra no ar sozinha em ${formatarDataHora(r.dados.entraEm)}.` : `Versão ${versao} publicada. O site mostra em até 1 minuto.`);
    } else {
      const r = await chamar("/api/site/pagina/pedir", "POST", { chave, versao, nota: nota.trim() || undefined });
      setEnviando(false);
      if (!r.ok) return setErro(r.mensagem);
      await aoTerminar(`Pedido enviado: quem publica (sócios e administrador) recebeu o aviso no sino.`);
    }
  }

  const bloqueado = !conferencia || conferencia.bloqueios.length > 0;
  const forte = (
    <Botao type="submit" form="publicar-pagina" disabled={bloqueado || enviando} data-testid="confirmar-publicacao">
      {enviando ? "Enviando..." : podePublicar ? (quando === "agendar" ? "Agendar" : "Publicar agora") : "Pedir publicação"}
    </Botao>
  );
  return (
    <JanelaModal titulo={podePublicar ? `Publicar a versão ${versao}` : `Pedir a publicação da versão ${versao}`} className="lp-gaveta" sujo={false} aoMexer={() => undefined} aoFechar={aoFechar} rodape={<RodapeComForte forte={forte} />} data-testid="gaveta-publicar">
      <form id="publicar-pagina" className="cms-form" onSubmit={(e) => void enviar(e)}>
        {!conferencia && !erro && <p className="hor-vazio">Conferindo a versão {versao}...</p>}
        {conferencia && (
          <>
            <h3 className="cms-subtitulo">O que muda no site</h3>
            <p data-testid="o-que-muda">{conferencia.mudou.length ? conferencia.mudou.join(", ") : noAr ? "Nada muda em relação ao que está no ar." : "A página inteira (ela está fora do ar)."}</p>
            {conferencia.bloqueios.length > 0 && (
              <Aviso tipo="perigo" data-testid="bloqueios">
                <strong>Acerte antes de publicar:</strong>
                <ul>
                  {conferencia.bloqueios.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </Aviso>
            )}
            {conferencia.avisos.length > 0 && (
              <Aviso tipo="atencao" data-testid="avisos">
                <ul>
                  {conferencia.avisos.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </Aviso>
            )}
            {conferencia.bloqueios.length === 0 && conferencia.avisos.length === 0 && <Aviso tipo="sucesso">Conferido: nenhuma foto sem texto alternativo, nenhum link quebrado.</Aviso>}
          </>
        )}
        <AjudaRecolhida>
          {podePublicar ? (
            <fieldset className="cms-grupo">
              <legend>Quando entra no ar</legend>
              <Marcador tipo="radio" name="quando" rotulo="Agora (aparece no site em até 1 minuto)" checked={quando === "agora"} onChange={() => setQuando("agora")} explicacao="A versão entra no ar assim que você confirmar." exemplo="Correção de um texto." />
              <Marcador tipo="radio" name="quando" rotulo="Agendar para um dia e hora" checked={quando === "agendar"} onChange={() => setQuando("agendar")} explicacao="Entra sozinha na hora marcada (até 180 dias à frente). Dá para cancelar antes." exemplo="Aviso de feriado que entra na véspera às 18h." />
              {quando === "agendar" && <Campo rotulo="Dia e hora" type="datetime-local" value={hora} onChange={(e) => setHora(e.target.value)} explicacao="No horário da loja (Juiz de Fora), mesmo que o aparelho esteja em outro fuso." exemplo="24/12 às 18:00" />}
            </fieldset>
          ) : (
            <AreaDeTexto rotulo="Recado para quem publica (opcional)" value={nota} maxLength={NOTA_MAX} rows={3} onChange={(e) => setNota(e.target.value)} explicacao="O que mudou e se tem pressa." exemplo="Texto do festival de sábado; publicar até sexta." />
          )}
        </AjudaRecolhida>
        {!fixa && !podePublicar && <p className="cms-nota">A página livre só aparece no site depois de publicada.</p>}
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </form>
    </JanelaModal>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Histórico: versões (prévia e voltar), publicações (cancelar agendamento), pedidos (devolver) e tirar do ar
// ---------------------------------------------------------------------------------------------------------------

function GavetaDoHistorico({
  dados,
  podePublicar,
  sujo,
  aoFechar,
  aoPrevia,
  aoTerminar,
  aoErro,
}: {
  dados: PaginaDoSiteAberta;
  podePublicar: boolean;
  sujo: boolean;
  aoFechar: () => void;
  aoPrevia: (versao: number) => void;
  aoTerminar: (texto: string) => Promise<void>;
  aoErro: (texto: string) => void;
}) {
  const [devolvendo, setDevolvendo] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const chave = dados.pagina.chave;
  const base = dados.atual.versao;

  async function agir(url: string, corpo: unknown, texto: string) {
    setOcupado(true);
    const r = await chamar(url, "POST", corpo);
    setOcupado(false);
    if (r.ok) await aoTerminar(texto);
    else aoErro(r.mensagem);
  }

  const versao = (v: VersaoDoSite) => (
    <li key={v.versao} className="cms-historico__item" data-testid={`versao-${v.versao}`}>
      <span className="cms-historico__texto">
        <strong>Versão {v.versao}</strong>
        {dados.noAr?.versao === v.versao && (
          <>
            {" "}
            <SeloDeSituacao situacao="ok">No ar</SeloDeSituacao>
          </>
        )}
        <span className="lp-suave">{v.doArquivo ? "Conteúdo inicial (veio do arquivo do site)" : `${v.por ?? "?"}, ${formatarDataHora(v.em)}`}</span>
        {v.restauradaDe && <span className="lp-suave">Igual à versão {v.restauradaDe}.</span>}
        {v.nota && <span>{v.nota}</span>}
      </span>
      <span className="cms-historico__botoes">
        <Botao variante="secundario" onClick={() => aoPrevia(v.versao)}>
          Prévia
        </Botao>
        {v.versao !== base && (
          <Botao
            variante="secundario"
            disabled={ocupado || sujo}
            title={sujo ? "Salve ou descarte o que está mudando antes de voltar para outra versão." : undefined}
            onClick={() => void agir("/api/site/pagina/restaurar", { chave, base, versao: v.versao }, `Voltou para a versão ${v.versao}: ela virou a versão ${base + 1}, ainda não publicada. Veja a prévia e publique.`)}
          >
            Voltar para esta versão
          </Botao>
        )}
      </span>
    </li>
  );

  const publicacao = (p: PublicacaoDoSite) => (
    <li key={p.id} className="cms-historico__item">
      <span className="cms-historico__texto">
        <strong>{p.acao === "tirar" ? "Tirada do ar" : `Versão ${p.versao} publicada`}</strong>
        <span className="lp-suave">
          {p.entrou ? `Entrou em ${formatarDataHora(p.entraEm)}` : `Agendada para ${formatarDataHora(p.entraEm)}`}, por {p.por ?? "conteúdo inicial"}.
        </span>
        {p.cancelada && <SeloDeSituacao situacao="inativo">Cancelada</SeloDeSituacao>}
      </span>
      {podePublicar && !p.entrou && !p.cancelada && (
        <Botao variante="secundario" disabled={ocupado} onClick={() => void agir("/api/site/agendamento/cancelar", { publicacao: p.id }, "Agendamento cancelado.")}>
          Cancelar agendamento
        </Botao>
      )}
    </li>
  );

  const NOME_DO_PEDIDO: Record<PedidoDePublicacao["situacao"], string> = { esperando: "Esperando", publicado: "Publicado", devolvido: "Devolvido", substituido: "Trocado por outro pedido" };
  const pedido = (p: PedidoDePublicacao) => (
    <li key={p.id} className="cms-historico__item">
      <span className="cms-historico__texto">
        <strong>
          Versão {p.versao}: {NOME_DO_PEDIDO[p.situacao]}
        </strong>
        <span className="lp-suave">
          Pedida por {p.por} em {formatarDataHora(p.em)}.
        </span>
        {p.nota && <span>Recado: {p.nota}</span>}
        {p.devolvido && (
          <span>
            Devolvido por {p.devolvido.por}: {p.devolvido.motivo}
          </span>
        )}
      </span>
      {podePublicar && p.situacao === "esperando" && devolvendo !== p.id && (
        <Botao variante="secundario" onClick={() => setDevolvendo(p.id)}>
          Devolver
        </Botao>
      )}
      {devolvendo === p.id && (
        <span className="cms-historico__devolver">
          <AjudaRecolhida>
            <Campo rotulo="Motivo da devolução" value={motivo} maxLength={NOTA_MAX} onChange={(e) => setMotivo(e.target.value)} explicacao="Quem pediu recebe no sino." exemplo="Falta a foto do festival." />
          </AjudaRecolhida>
          <Botao variante="secundario" disabled={ocupado || motivo.trim().length < 3} onClick={() => void agir("/api/site/pagina/devolver", { pedido: p.id, motivo }, "Pedido devolvido com o motivo.")}>
            Devolver o pedido
          </Botao>
        </span>
      )}
    </li>
  );

  return (
    <JanelaModal titulo={`Histórico de ${dados.pagina.nome}`} className="lp-gaveta" sujo={false} aoMexer={() => undefined} aoFechar={aoFechar} data-testid="gaveta-historico">
      <div className="cms-historico">
        <p className="cms-nota">Nada se apaga: cada versão salva fica aqui, com quem salvou e quando. Voltar para uma versão grava uma versão nova igual a ela.</p>
        {dados.pedidos.length > 0 && (
          <section>
            <h3 className="cms-subtitulo">Pedidos de publicação</h3>
            <ul className="cms-historico__lista">{dados.pedidos.map(pedido)}</ul>
          </section>
        )}
        <section>
          <h3 className="cms-subtitulo">Versões</h3>
          <ul className="cms-historico__lista">{dados.versoes.map(versao)}</ul>
        </section>
        <section>
          <h3 className="cms-subtitulo">Publicações</h3>
          {dados.publicacoes.length === 0 ? <p className="hor-vazio">Ainda não foi publicada.</p> : <ul className="cms-historico__lista">{dados.publicacoes.map(publicacao)}</ul>}
        </section>
        {podePublicar && !dados.pagina.fixa && dados.noAr && (
          <section>
            <h3 className="cms-subtitulo">Tirar do ar</h3>
            <p className="cms-nota">A página sai do site (o endereço passa a dar "não encontrada"). As versões ficam aqui; dá para publicar de novo.</p>
            <Botao variante="perigo" disabled={ocupado} onClick={() => void agir("/api/site/pagina/tirar", { chave }, "Página tirada do ar.")} data-testid="tirar-do-ar">
              Tirar a página do ar
            </Botao>
          </section>
        )}
      </div>
    </JanelaModal>
  );
}
