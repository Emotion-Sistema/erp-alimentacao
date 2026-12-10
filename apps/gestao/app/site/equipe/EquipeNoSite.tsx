"use client";

/**
 * Equipe no site (E25.6, decisão 0055) na LISTA PADRÃO (decisão 0042). Aba Pessoas: os funcionários ativos da casa
 * (vêm do cadastro: ninguém digita a equipe duas vezes) e a situação de cada um no site; a linha abre a gaveta da pessoa
 * (cartão atual, registrar a autorização assinada, tirar do site, histórico). Aba Texto da autorização: o modelo em
 * versões (provisório até o jurídico ou o contador entregar). O servidor confere tudo de novo (equipe.site).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { CartaoDaEquipe, EquipeDoSite, PessoaDaEquipe, SituacaoNaEquipe } from "@erp/dominio";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { ErroDaFoto, reduzirFoto } from "../../cadastros/produtos/reduzirFoto";
import { chamar } from "../../chamar";
import { AjudaRecolhida, AreaDeTexto, Campo, Marcador, Selecao } from "../../Campo";
import { Abas } from "../../estoque/Abas";
import { formatarDataHora } from "../../formatar";
import {
  achaNaBusca,
  BarraDaLista,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  NomeQueAbre,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  type ColunaDaLista,
} from "../../lista-padrao";

const NOME_DA_SITUACAO: Record<SituacaoNaEquipe, string> = { no_site: "No site", sem_autorizacao: "Sem autorização", retirada: "Fora do site" };
const COR_DA_SITUACAO: Record<SituacaoNaEquipe, "ok" | "inativo" | "atencao"> = { no_site: "ok", sem_autorizacao: "inativo", retirada: "atencao" };
const MOTIVO: Record<NonNullable<CartaoDaEquipe["retirada"]>["motivo"], string> = {
  pessoa: "a pessoa pediu para sair",
  gestao: "a gestão tirou",
  desligamento: "saiu da empresa (desligada)",
  sem_cargo: "ficou sem cargo na loja",
};
const enderecoDaFoto = (codigo: string) => `/api/site/equipe/foto?codigo=${codigo}`;
const dataBr = (d: string) => d.split("-").reverse().join("/");

function SeloDaPessoa({ p }: { p: PessoaDaEquipe }) {
  return <SeloDeSituacao situacao={COR_DA_SITUACAO[p.situacao]}>{NOME_DA_SITUACAO[p.situacao]}</SeloDeSituacao>;
}

export function EquipeNoSite({ usuarioId, abaInicial }: { usuarioId: number; abaInicial: "pessoas" | "texto" }) {
  const [aba, setAba] = useState(abaInicial);
  const [dados, setDados] = useState<EquipeDoSite | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [ok, setOk] = useState("");
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<EquipeDoSite>("/api/site/equipe");
    if (!vivo()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  function trocarAba(a: "pessoas" | "texto") {
    setAba(a);
    try {
      const url = new URL(window.location.href);
      if (a === "texto") url.searchParams.set("aba", "texto");
      else url.searchParams.delete("aba");
      window.history.replaceState(null, "", url);
    } catch {
      /* sem history: só não lembra no endereço */
    }
  }

  const pessoas = (dados?.pessoas ?? []).filter((p) => achaNaBusca(busca, p.nome, p.atual?.nomeExibicao ?? "", p.atual?.funcao ?? ""));
  const pessoa = dados?.pessoas.find((p) => p.usuarioId === aberta) ?? null;
  const colunas: ColunaDaLista<PessoaDaEquipe>[] = [
    {
      id: "pessoa",
      titulo: "Funcionário",
      fixa: true,
      celula: (p) => <NomeQueAbre nome={p.nome} rotulo={`Abrir ${p.nome}`} aoAbrir={() => setAberta(p.usuarioId)} detalhe={p.cargos.join(", ")} />,
    },
    { id: "situacao", titulo: "Situação", celula: (p) => <SeloDaPessoa p={p} /> },
    {
      id: "cartao",
      titulo: "No site aparece como",
      celula: (p) =>
        p.situacao === "no_site" && p.atual ? (
          <span className="lp-nome__texto">
            <span>{p.atual.nomeExibicao}</span>
            <span className="lp-suave">{p.atual.funcao}</span>
          </span>
        ) : (
          <span className="lp-suave">—</span>
        ),
    },
    {
      id: "autorizacao",
      titulo: "Autorização",
      celula: (p) => (p.atual ? <span className="lp-suave">Assinada em {dataBr(p.atual.assinadaEm)} (texto versão {p.atual.modeloVersao})</span> : <span className="lp-suave">—</span>),
    },
  ];
  const noSite = dados?.pessoas.filter((p) => p.situacao === "no_site").length ?? 0;

  return (
    <div className="hor-tela lp-tela cms-tela" data-testid="equipe-no-site">
      <TopoDaLista
        titulo="Equipe no site"
        intro="Os funcionários da casa no site (Quem somos). Só aparece quem assinou a autorização de imagem, e só com o nome que escolheu, a função e a foto que aprovou. Quem sai da empresa sai do site sozinho."
      />
      {ok && (
        <Aviso tipo="sucesso" data-testid="equipe-ok">
          {ok}
        </Aviso>
      )}
      {dados?.modelo.provisorio && (
        <Aviso tipo="atencao" data-testid="texto-provisorio">
          O texto da autorização ainda é provisório: falta o modelo do jurídico ou do contador. Em produção não dá para registrar autorização com ele.
        </Aviso>
      )}
      <Abas
        rotulo="Partes da tela Equipe no site"
        abas={[
          { valor: "pessoas", texto: "Pessoas" },
          { valor: "texto", texto: "Texto da autorização" },
        ]}
        atual={aba}
        aoTrocar={trocarAba}
      >
        {aba === "texto" ? (
          dados ? (
            <TextoDaAutorizacao
              dados={dados}
              aoSalvar={async (versao) => {
                setOk(`Texto da autorização salvo (versão ${versao}).`);
                await carregar();
              }}
            />
          ) : (
            <EstadoDaLista id="texto-da-autorizacao" carregando={!erro} erro={erro} vazio={null} textoCarregando="Carregando o texto..." aoTentarDeNovo={() => void carregar()}>
              <span />
            </EstadoDaLista>
          )
        ) : (
          <div className="lp-tela">
            {dados && (
              <BarraDaLista>
                <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar funcionário" exemplo="Buscar, ex.: Ana" />
                <p className="cms-nota">{noSite === 1 ? "1 pessoa no site agora." : `${noSite} pessoas no site agora.`}</p>
              </BarraDaLista>
            )}
            <EstadoDaLista
              id="lista-da-equipe"
              carregando={!dados && !erro}
              erro={erro}
              vazio={dados && pessoas.length === 0 ? (busca.trim() ? `Nada encontrado para "${busca.trim()}".` : "Nenhum funcionário ativo na loja.") : null}
              textoCarregando="Carregando a equipe..."
              aoTentarDeNovo={() => void carregar()}
            >
              <div className="lp-lista">
                {celular ? (
                  <CartoesDaLista
                    rotulo="Funcionários"
                    id="lista-da-equipe"
                    linhas={pessoas}
                    chave={(p) => String(p.usuarioId)}
                    cartao={(p) => (
                      <CartaoQueAbre titulo={p.nome} rotulo={`Abrir ${p.nome}`} aoAbrir={() => setAberta(p.usuarioId)}>
                        <span className="lp-suave">{p.situacao === "no_site" && p.atual ? `${p.atual.nomeExibicao}, ${p.atual.funcao}` : p.cargos.join(", ")}</span>
                        <SeloDaPessoa p={p} />
                      </CartaoQueAbre>
                    )}
                    propsDaLinha={(p) => ({ "data-testid": `pessoa-${p.usuarioId}` })}
                  />
                ) : (
                  <TabelaPadrao
                    rotulo="Funcionários"
                    id="lista-da-equipe"
                    colunas={colunas}
                    linhas={pessoas}
                    chave={(p) => String(p.usuarioId)}
                    ordem={null}
                    aoOrdenar={() => undefined}
                    aoAbrir={(p) => setAberta(p.usuarioId)}
                    propsDaLinha={(p) => ({ "data-testid": `pessoa-${p.usuarioId}` })}
                  />
                )}
              </div>
            </EstadoDaLista>
          </div>
        )}
      </Abas>
      {pessoa && dados && (
        <GavetaDaPessoa
          key={`${usuarioId}-${pessoa.usuarioId}`}
          pessoa={pessoa}
          dados={dados}
          aoFechar={() => setAberta(null)}
          aoMudar={async (texto) => {
            setOk(texto);
            setAberta(null);
            await carregar();
          }}
        />
      )}
    </div>
  );
}

function RodapeDaPessoa({ enviando, podeRegistrar }: { enviando: boolean; podeRegistrar: boolean }) {
  const pedirFechar = usarPedirFechar();
  return (
    <>
      <Botao variante="secundario" onClick={pedirFechar}>
        Fechar
      </Botao>
      {podeRegistrar && (
        <Botao type="submit" form="autorizacao-da-equipe" disabled={enviando}>
          {enviando ? "Registrando..." : "Registrar e pôr no site"}
        </Botao>
      )}
    </>
  );
}

/** Gaveta da pessoa: o cartão que está no site, registrar a autorização assinada, tirar do site e o histórico. */
function GavetaDaPessoa({ pessoa, dados, aoFechar, aoMudar }: { pessoa: PessoaDaEquipe; dados: EquipeDoSite; aoFechar: () => void; aoMudar: (texto: string) => Promise<void> }) {
  const atual = pessoa.atual;
  const [nomeExibicao, setNomeExibicao] = useState(atual?.nomeExibicao ?? pessoa.nome.split(" ")[0] ?? "");
  const [funcao, setFuncao] = useState(atual?.funcao ?? "");
  const [assinadaEm, setAssinadaEm] = useState("");
  const [confirmo, setConfirmo] = useState(false);
  const [motivo, setMotivo] = useState<"pessoa" | "gestao">("pessoa");
  const [sujo, setSujo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const arquivo = useRef<HTMLInputElement>(null);

  async function registrar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const f = arquivo.current?.files?.[0];
    if (!f && !atual) return setErro("Envie a foto que a pessoa aprovou.");
    setEnviando(true);
    try {
      const foto = f ? (await reduzirFoto(f)).base64 : undefined;
      const r = await chamar<{ autorizacao: number }>("/api/site/equipe/autorizacao", "POST", {
        usuarioId: pessoa.usuarioId,
        nomeExibicao,
        funcao,
        assinadaEm,
        confirmo,
        modeloVersao: dados.modelo.versao,
        ...(foto ? { foto } : { manterFoto: true }),
      });
      if (!r.ok) return setErro(r.mensagem);
      await aoMudar(`${nomeExibicao} está no site (Quem somos). Pode levar até 1 minuto para aparecer.`);
    } catch (x) {
      setErro(x instanceof ErroDaFoto ? x.message : "Não foi possível abrir a foto. Tente outro arquivo.");
    } finally {
      setEnviando(false);
    }
  }

  async function tirar() {
    setErro("");
    setEnviando(true);
    const r = await chamar<{ ok: true }>("/api/site/equipe/retirar", "POST", { usuarioId: pessoa.usuarioId, motivo });
    setEnviando(false);
    if (!r.ok) return setErro(r.mensagem);
    await aoMudar(`${atual?.nomeExibicao ?? pessoa.nome} saiu do site.`);
  }

  return (
    <JanelaModal
      titulo={pessoa.nome}
      className="lp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      rodape={<RodapeDaPessoa enviando={enviando} podeRegistrar />}
      data-testid="gaveta-da-pessoa"
    >
      <div className="cms-form">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <p>
          <SeloDaPessoa p={pessoa} />
        </p>
        {atual && pessoa.situacao === "no_site" && (
          <section className="cms-grupo" aria-label="No site agora" data-testid="cartao-no-site">
            <div className="cms-campo-foto__linha">
              <img src={enderecoDaFoto(atual.foto.codigo)} alt={`Foto de ${atual.nomeExibicao} no site`} width={96} height={Math.round((96 * atual.foto.altura) / atual.foto.largura)} />
              <div>
                <b>{atual.nomeExibicao}</b>
                <br />
                <span className="lp-suave">{atual.funcao}</span>
              </div>
            </div>
            <p className="cms-nota">
              Autorização assinada em {dataBr(atual.assinadaEm)} (texto versão {atual.modeloVersao}), registrada por {atual.registradaPor} em {formatarDataHora(atual.registradaEm)}.
            </p>
            <div className="cms-blocos__novo">
              <AjudaRecolhida>
                <Selecao
                  rotulo="Quem pediu para tirar"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value as "pessoa" | "gestao")}
                  opcoes={[
                    { valor: "pessoa", texto: "A própria pessoa (retirou a autorização)" },
                    { valor: "gestao", texto: "A gestão" },
                  ]}
                  explicacao="Fica no histórico. A pessoa sai do site na hora (pode levar até 1 minuto)."
                  exemplo="A própria pessoa"
                />
              </AjudaRecolhida>
              <Botao variante="secundario" onClick={() => void tirar()} disabled={enviando} data-testid="tirar-do-site">
                Tirar do site
              </Botao>
            </div>
          </section>
        )}
        <form id="autorizacao-da-equipe" onSubmit={(e) => void registrar(e)} className="cms-form">
          <h3 className="cms-subtitulo">{atual && pessoa.situacao === "no_site" ? "Mudar o cartão (autorização nova)" : "Registrar a autorização assinada"}</h3>
          <p className="cms-nota">Só vai ao site o que a pessoa autorizou: o nome que ela escolheu, a função e a foto que ela aprovou. Nenhum outro dado do cadastro.</p>
          <details className="cms-grupo" data-testid="texto-da-autorizacao-na-gaveta">
            <summary>
              Texto que a pessoa assina (versão {dados.modelo.versao}){dados.modelo.provisorio ? ", provisório" : ""}
            </summary>
            <p style={{ whiteSpace: "pre-line" }}>{dados.modelo.texto}</p>
          </details>
          <AjudaRecolhida>
            <Campo
              rotulo="Nome que aparece no site"
              value={nomeExibicao}
              maxLength={40}
              required
              onChange={(e) => setNomeExibicao(e.target.value)}
              explicacao="O primeiro nome ou o apelido que a pessoa escolheu. Sobrenome só se ela pedir."
              exemplo="Ana"
            />
            <Campo rotulo="Função" value={funcao} maxLength={40} required onChange={(e) => setFuncao(e.target.value)} explicacao="Como a pessoa quer aparecer." exemplo="Cozinheira" />
            <label className="cms-arquivo">
              <span className="erp-campo__rotulo">{atual ? "Foto nova (deixe vazio para manter a atual)" : "Foto que a pessoa aprovou"}</span>
              <input ref={arquivo} type="file" accept="image/jpeg,image/png,image/webp,image/heic" data-testid="foto-da-pessoa" />
            </label>
            <Campo rotulo="Dia em que a pessoa assinou" type="date" value={assinadaEm} required onChange={(e) => setAssinadaEm(e.target.value)} explicacao="A data escrita na autorização assinada." exemplo="10/12/2026" />
            <Marcador
              rotulo="A pessoa leu e assinou este texto da autorização"
              checked={confirmo}
              onChange={(e) => setConfirmo(e.target.checked)}
              explicacao="Guarde a autorização assinada. O sistema registra quem marcou, quando e qual texto."
              exemplo="Marcado: a autorização vai junto com o cartão."
            />
          </AjudaRecolhida>
        </form>
        {pessoa.historico.length > 0 && (
          <section className="cms-grupo" aria-label="Histórico da autorização">
            <h3 className="cms-subtitulo">Histórico</h3>
            <ol className="cms-itens" data-testid="historico-da-pessoa">
              {pessoa.historico.map((c) => (
                <li key={c.autorizacao} className="cms-item">
                  <span>
                    {c.nomeExibicao}, {c.funcao}: assinada em {dataBr(c.assinadaEm)} (texto versão {c.modeloVersao}), registrada por {c.registradaPor} em {formatarDataHora(c.registradaEm)}.
                    {c.retirada && ` Saiu do site em ${formatarDataHora(c.retirada.em)}: ${MOTIVO[c.retirada.motivo]}${c.retirada.por ? ` (${c.retirada.por})` : ""}.`}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </JanelaModal>
  );
}

/** O texto do modelo da autorização: a versão atual e uma nova (com a marca de validado pelo jurídico ou contador). */
function TextoDaAutorizacao({ dados, aoSalvar }: { dados: EquipeDoSite; aoSalvar: (versao: number) => Promise<void> }) {
  const [texto, setTexto] = useState(dados.modelo.texto);
  const [validado, setValidado] = useState(!dados.modelo.provisorio);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setEnviando(true);
    const r = await chamar<{ versao: number }>("/api/site/equipe/modelo", "POST", { texto, validado });
    setEnviando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    await aoSalvar(r.dados.versao);
  }
  return (
    <form className="cms-form lp-tela" onSubmit={(e) => void salvar(e)} data-testid="texto-da-autorizacao">
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <p className="cms-nota">
        Versão {dados.modelo.versao}
        {dados.modelo.provisorio ? " (provisória)" : " (validada)"}, {dados.modelo.por ? `de ${dados.modelo.por}` : "a que veio com o sistema"} em {formatarDataHora(dados.modelo.em)}. Salvar cria a versão seguinte; quem já
        assinou continua ligado ao texto que assinou.
      </p>
      <AjudaRecolhida>
        <AreaDeTexto
          rotulo="Texto da autorização de imagem"
          value={texto}
          rows={12}
          maxLength={8000}
          onChange={(e) => setTexto(e.target.value)}
          explicacao="Cole aqui o modelo que o jurídico ou o contador entregou."
          exemplo="Eu, ..., autorizo a empresa a mostrar no site..."
        />
        <Marcador
          rotulo="Este é o texto validado pelo jurídico ou pelo contador"
          checked={validado}
          onChange={(e) => setValidado(e.target.checked)}
          explicacao="Sem esta marca o texto fica provisório (em produção não dá para registrar autorização com ele)."
          exemplo="Marque só com o modelo oficial em mãos."
        />
      </AjudaRecolhida>
      <p>
        <Botao type="submit" disabled={enviando}>
          {enviando ? "Salvando..." : "Salvar como versão nova"}
        </Botao>
      </p>
      {dados.modelos.length > 1 && (
        <details className="cms-grupo">
          <summary>Versões anteriores</summary>
          <ol className="cms-itens">
            {dados.modelos.slice(1).map((m) => (
              <li key={m.versao} className="cms-item">
                Versão {m.versao} {m.provisorio ? "(provisória)" : "(validada)"}, {m.por ?? "a que veio com o sistema"}, {formatarDataHora(m.em)}.
              </li>
            ))}
          </ol>
        </details>
      )}
    </form>
  );
}
