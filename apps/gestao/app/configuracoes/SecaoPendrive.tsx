"use client";

/**
 * Seção Totens e TVs, tela "TVs de produtos (pendrive)" (E34, decisão 0080; skill tela-da-gestao, modelo
 * "configurações num lugar só"). As TVs de produtos do salão tocam um VÍDEO do pendrive, no USB da própria TV, em repetição.
 * Aqui a pessoa escolhe os produtos (só os à venda agora, com foto) e a ordem, a posição da TV, os segundos de cada produto, a
 * passagem e se mostra o nome e o preço; o vídeo é feito NESTE navegador (video-do-pendrive.ts) e baixado como MP4. Depois, o
 * passo a passo para o pendrive. Só chega aqui quem cuida das TVs (`tvs.gerenciar`); o servidor confere de novo nas rotas
 * `/api/tvs/pendrive`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  duracaoDoVideo,
  ErroDoVideoDoPendrive,
  mudancasNosEscolhidos,
  nomeDoArquivoDoVideo,
  PRODUTOS_NO_VIDEO_MAXIMO,
  SEGUNDOS_POR_PRODUTO_MAXIMO,
  SEGUNDOS_POR_PRODUTO_MINIMO,
  SEGUNDOS_POR_PRODUTO_PADRAO,
  textoDeProdutos,
  textoDoPreco,
  type ListaParaOPendrive,
  type OrientacaoDoVideo,
  type ProdutoParaOPendrive,
  type TransicaoDoVideo,
} from "@erp/dominio/pendrive";
import { chamar } from "../chamar";
import { Campo, Grupo, Marcador, OpcaoDoGrupo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { Bloco, ErroDaLeitura } from "./contexto";
import { fazerVideo, SEM_CODIFICADOR, temCodificador, type SlideDoVideo } from "./video-do-pendrive";

type Pronto = { url: string; nome: string; bytes: number; segundos: number; produtos: number };

const emMinutos = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`);
const emMb = (b: number) => `${(b / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;

/** A frase certa para cada erro (revisão do PR 708, L3): a do próprio vídeo, a de memória ou a geral. */
function mensagemDoErro(e: unknown): string {
  if (e instanceof ErroDoVideoDoPendrive) return e.message;
  const nome = (e as { name?: string } | null)?.name;
  if (e instanceof RangeError || nome === "QuotaExceededError" || nome === "EncodingError" || nome === "OperationError")
    return "Este computador não deu conta deste vídeo (falta de memória). Escolha menos produtos ou menos segundos por produto e tente de novo.";
  return "Não foi possível fazer o vídeo. Tente com menos produtos ou menos segundos por produto; se continuar, use o Google Chrome atualizado, no computador.";
}

async function carregarFoto(p: ProdutoParaOPendrive): Promise<ImageBitmap> {
  const r = await fetch(`/api/tvs/pendrive/foto/${encodeURIComponent(p.fotoVersao)}`);
  if (!r.ok) throw new ErroDoVideoDoPendrive(`Não foi possível abrir a foto de ${p.nome}. Recarregue a página e tente de novo.`);
  return createImageBitmap(await r.blob());
}

export function VideoDoPendrive() {
  const [lista, setLista] = useState<ListaParaOPendrive | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  /** Os escolhidos, NA ORDEM do vídeo. */
  const [escolhidos, setEscolhidos] = useState<number[]>([]);
  const [orientacao, setOrientacao] = useState<OrientacaoDoVideo>("deitado");
  const [segundos, setSegundos] = useState(String(SEGUNDOS_POR_PRODUTO_PADRAO));
  const [transicao, setTransicao] = useState<TransicaoDoVideo>("esmaecer");
  const [comNomeEPreco, setComNomeEPreco] = useState(true);
  const [progresso, setProgresso] = useState<number | null>(null);
  const [erro, setErro] = useState("");
  const [pronto, setPronto] = useState<Pronto | null>(null);
  const [codificador, setCodificador] = useState<boolean | null>(null);
  /** O que mudou na lista desde que a tela abriu (lida de novo ao tocar "Fazer o vídeo"). */
  const [mudancas, setMudancas] = useState<string[]>([]);
  const cancelar = useRef<AbortController | null>(null);

  const carregar = useCallback(async () => {
    setErroLeitura("");
    const r = await chamar<ListaParaOPendrive>("/api/tvs/pendrive");
    if (r.ok && r.dados) {
      setLista(r.dados);
      // Começa com "todos os disponíveis", na ordem do cardápio (até o teto).
      setEscolhidos(r.dados.produtos.slice(0, PRODUTOS_NO_VIDEO_MAXIMO).map((p) => p.id));
    } else setErroLeitura(r.mensagem);
  }, []);
  useEffect(() => {
    setCodificador(temCodificador());
    void carregar();
    return () => cancelar.current?.abort();
  }, [carregar]);
  // O endereço do vídeo baixado ocupa memória: solta quando sai ou faz outro.
  useEffect(() => () => void (pronto && URL.revokeObjectURL(pronto.url)), [pronto]);

  const porId = useMemo(() => new Map((lista?.produtos ?? []).map((p) => [p.id, p])), [lista]);
  const ordem = [...escolhidos.map((id) => porId.get(id)).filter((p): p is ProdutoParaOPendrive => !!p), ...(lista?.produtos ?? []).filter((p) => !escolhidos.includes(p.id))];
  const segundosN = Number(segundos);
  const segundosValem = Number.isInteger(segundosN) && segundosN >= SEGUNDOS_POR_PRODUTO_MINIMO && segundosN <= SEGUNDOS_POR_PRODUTO_MAXIMO;
  const gerando = progresso !== null;

  function marcar(id: number, sim: boolean) {
    setPronto(null);
    setEscolhidos((e) => (sim ? (e.includes(id) || e.length >= PRODUTOS_NO_VIDEO_MAXIMO ? e : [...e, id]) : e.filter((x) => x !== id)));
  }
  function mover(id: number, passo: -1 | 1) {
    setPronto(null);
    setEscolhidos((e) => {
      const i = e.indexOf(id);
      const j = i + passo;
      if (i < 0 || j < 0 || j >= e.length) return e;
      const n = [...e];
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });
  }

  async function gerar() {
    setErro("");
    setPronto(null);
    if (!escolhidos.length) return setErro("Escolha pelo menos um produto.");
    if (!segundosValem) return setErro(`Os segundos por produto vão de ${SEGUNDOS_POR_PRODUTO_MINIMO} a ${SEGUNDOS_POR_PRODUTO_MAXIMO}.`);
    if (!temCodificador()) return setErro(SEM_CODIFICADOR);
    setMudancas([]);
    const controle = new AbortController();
    cancelar.current = controle;
    setProgresso(0);
    const fotos: ImageBitmap[] = [];
    try {
      // Lê a lista de novo: o preço e o que está à venda podem ter mudado desde que a tela abriu (revisão do PR 708, L1).
      const r = await chamar<ListaParaOPendrive>("/api/tvs/pendrive");
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      const nova = r.dados;
      const antes = escolhidos.map((id) => porId.get(id)).filter((p): p is ProdutoParaOPendrive => !!p);
      const mudou = mudancasNosEscolhidos(antes, nova.produtos);
      if (mudou.length) {
        // Mostra a lista nova (sem o que saiu da venda) e pede para conferir antes de fazer o vídeo.
        const ids = new Set(nova.produtos.map((p) => p.id));
        setLista(nova);
        setEscolhidos((e) => e.filter((id) => ids.has(id)));
        setMudancas(mudou);
        return;
      }
      const novaPorId = new Map(nova.produtos.map((p) => [p.id, p]));
      const produtos = escolhidos.map((id) => novaPorId.get(id)).filter((p): p is ProdutoParaOPendrive => !!p);
      const slides: SlideDoVideo[] = [];
      for (const p of produtos) {
        const foto = await carregarFoto(p);
        fotos.push(foto);
        slides.push({ foto, nome: p.nome, preco: textoDoPreco(p) });
      }
      const video = await fazerVideo({ orientacao, segundosPorProduto: segundosN, transicao, comNomeEPreco, slides, sinal: controle.signal, aoProgredir: setProgresso });
      const nome = nomeDoArquivoDoVideo(orientacao, new Date());
      const url = URL.createObjectURL(video);
      setPronto({ url, nome, bytes: video.size, segundos: duracaoDoVideo(produtos.length, segundosN), produtos: produtos.length });
      // Já baixa; o botão fica para baixar de novo.
      const a = document.createElement("a");
      a.href = url;
      a.download = nome;
      a.click();
    } catch (e) {
      if (!controle.signal.aborted) setErro(mensagemDoErro(e));
    } finally {
      for (const f of fotos) f.close();
      cancelar.current = null;
      setProgresso(null);
    }
  }

  const duracao = segundosValem ? duracaoDoVideo(escolhidos.length, segundosN) : null;
  return (
    <Bloco
      id="tvs-pendrive"
      titulo="Vídeo para o pendrive"
      explicacao="As TVs de produtos tocam um vídeo do pendrive, no USB da própria TV. Escolha os produtos e a ordem, faça o vídeo e copie para o pendrive. O vídeo é feito neste computador."
      largo
      acao={
        <Botao variante="primario" disabled={gerando || !lista || codificador === false} onClick={() => void gerar()} data-testid="fazer-video">
          {gerando ? "Fazendo o vídeo..." : "Fazer o vídeo"}
        </Botao>
      }
    >
      {codificador === false && (
        <Aviso tipo="perigo" data-testid="sem-codificador">
          {SEM_CODIFICADOR}
        </Aviso>
      )}
      <div aria-live="polite">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {mudancas.length > 0 && (
          <Aviso tipo="atencao" data-testid="pendrive-mudou">
            <p>A lista mudou desde que a tela abriu. Confira e toque em Fazer o vídeo de novo:</p>
            <ul className="cfg-pendrive__mudancas">
              {mudancas.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Aviso>
        )}
      </div>
      {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-do-pendrive" />}
      <div className="cfg-pendrive__opcoes">
        <Grupo
          className="cfg-pendrive__grupo"
          legenda="Posição da TV"
          explicacao="Como a TV fica na parede. Deitada: 1920 x 1080. Em pé: 1080 x 1920."
          exemplo="A TV ao lado do caixa fica em pé: escolha Em pé."
        >
          <OpcaoDoGrupo className="cadastros__opcao" tipo="radio" name="pendrive-posicao" rotulo="Deitada (1920 x 1080)" checked={orientacao === "deitado"} onChange={() => (setPronto(null), setOrientacao("deitado"))} disabled={gerando} data-testid="posicao-deitada" />
          <OpcaoDoGrupo className="cadastros__opcao" tipo="radio" name="pendrive-posicao" rotulo="Em pé (1080 x 1920)" checked={orientacao === "em_pe"} onChange={() => (setPronto(null), setOrientacao("em_pe"))} disabled={gerando} data-testid="posicao-em-pe" />
        </Grupo>
        <Campo
          rotulo="Segundos por produto"
          explicacao={`Quanto tempo cada foto fica na TV, de ${SEGUNDOS_POR_PRODUTO_MINIMO} a ${SEGUNDOS_POR_PRODUTO_MAXIMO} segundos.`}
          exemplo="6 (cada produto aparece por 6 segundos)."
          type="number"
          inputMode="numeric"
          min={SEGUNDOS_POR_PRODUTO_MINIMO}
          max={SEGUNDOS_POR_PRODUTO_MAXIMO}
          value={segundos}
          onChange={(e) => (setPronto(null), setSegundos(e.target.value))}
          disabled={gerando}
          data-testid="segundos-por-produto"
        />
        <Grupo className="cfg-pendrive__grupo" legenda="Passagem de um produto para o outro" explicacao="Esmaecer: uma foto vira a outra aos poucos (meio segundo). Corte: troca de uma vez." exemplo="Esmaecer fica mais suave no salão.">
          <OpcaoDoGrupo className="cadastros__opcao" tipo="radio" name="pendrive-passagem" rotulo="Esmaecer" checked={transicao === "esmaecer"} onChange={() => (setPronto(null), setTransicao("esmaecer"))} disabled={gerando} data-testid="passagem-esmaecer" />
          <OpcaoDoGrupo className="cadastros__opcao" tipo="radio" name="pendrive-passagem" rotulo="Corte" checked={transicao === "corte"} onChange={() => (setPronto(null), setTransicao("corte"))} disabled={gerando} data-testid="passagem-corte" />
        </Grupo>
        <Marcador
          rotulo="Mostrar o nome e o preço sobre a foto"
          explicacao="O nome do produto e o preço da loja, de agora, embaixo da foto."
          exemplo='"X-Bacon" e "R$ 32,90" na parte de baixo da tela.'
          checked={comNomeEPreco}
          onChange={(e) => (setPronto(null), setComNomeEPreco(e.target.checked))}
          disabled={gerando}
          data-testid="com-nome-e-preco"
        />
      </div>

      <Aviso tipo="atencao">
        O nome e o preço ficam gravados no vídeo. Mudou um preço ou um produto saiu do cardápio? Faça o vídeo de novo e troque no pendrive.
      </Aviso>

      {!lista ? (
        !erroLeitura && <p className="cfg-carregando">Carregando...</p>
      ) : lista.produtos.length === 0 ? (
        <p className="hor-vazio" data-testid="pendrive-vazio">
          Nenhum produto à venda agora com foto. Cadastre as fotos em Cadastros, Produtos, ou volte no horário em que os produtos estão à venda.
        </p>
      ) : (
        <>
          <div className="cfg-pendrive__cabeca">
            <p className="cfg-nota" data-testid="pendrive-resumo">
              {escolhidos.length} de {textoDeProdutos(lista.produtos.length)} no vídeo{duracao !== null && `, ${emMinutos(duracao)} no total`}. Lista de {formatarDataHora(lista.lidoEm)}
              {lista.semFoto > 0 && `; ${lista.semFoto} à venda sem foto ficaram de fora`}.
            </p>
            <div className="cfg-botoes">
              <Botao variante="secundario" disabled={gerando} onClick={() => (setPronto(null), setEscolhidos(lista.produtos.slice(0, PRODUTOS_NO_VIDEO_MAXIMO).map((p) => p.id)))} data-testid="marcar-todos">
                Todos os disponíveis
              </Botao>
              <Botao variante="secundario" disabled={gerando} onClick={() => (setPronto(null), setEscolhidos([]))} data-testid="desmarcar-todos">
                Nenhum
              </Botao>
            </div>
          </div>
          <Grupo
            legenda="Produtos no vídeo, na ordem"
            explicacao={`Só os produtos à venda agora na loja, com foto, e o preço da loja. Marque os que entram (até ${PRODUTOS_NO_VIDEO_MAXIMO}) e use Subir e Descer para a ordem.`}
            exemplo="Marque o X-Bacon e o Suco de laranja e suba o X-Bacon para ele aparecer primeiro."
            className="cfg-pendrive__grupo cfg-pendrive__produtos"
            ajudaNoTopo
          >
            <ul className="cfg-linhas" data-testid="pendrive-produtos">
              {ordem.map((p) => {
                const posicao = escolhidos.indexOf(p.id);
                const dentro = posicao >= 0;
                return (
                  <li key={p.id} className="cfg-pendrive__produto" data-testid={`pendrive-produto-${p.id}`}>
                    <OpcaoDoGrupo
                      rotulo={`${p.nome}, ${textoDoPreco(p)}`}
                      checked={dentro}
                      onChange={(e) => marcar(p.id, e.target.checked)}
                      disabled={gerando || (!dentro && escolhidos.length >= PRODUTOS_NO_VIDEO_MAXIMO)}
                      className="cadastros__opcao"
                      conteudo={
                        <span className="cfg-pendrive__nome">
                          {dentro && <span className="cfg-pendrive__posicao">{posicao + 1}.</span>} {p.nome}{" "}
                          <span className="cfg-nota">{p.categoria}</span> <strong>{textoDoPreco(p)}</strong>{" "}
                          {p.situacao === "ultimas" && <SeloDeSituacao situacao="atencao">Últimas</SeloDeSituacao>}
                        </span>
                      }
                    />
                    {dentro && (
                      <span className="cfg-botoes">
                        <Botao variante="secundario" disabled={gerando || posicao === 0} onClick={() => mover(p.id, -1)} aria-label={`Subir ${p.nome}`}>
                          Subir
                        </Botao>
                        <Botao variante="secundario" disabled={gerando || posicao === escolhidos.length - 1} onClick={() => mover(p.id, 1)} aria-label={`Descer ${p.nome}`}>
                          Descer
                        </Botao>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Grupo>
        </>
      )}

      {gerando && (
        <div className="cfg-pendrive__andamento" data-testid="pendrive-andamento">
          <progress max={1} value={progresso ?? 0} aria-label="Fazendo o vídeo" />
          <p className="cfg-nota">Fazendo o vídeo: {Math.round((progresso ?? 0) * 100)}%. Deixe esta tela aberta.</p>
          <Botao variante="secundario" onClick={() => cancelar.current?.abort()}>
            Cancelar
          </Botao>
        </div>
      )}

      {pronto && (
        <div className="cfg-pendrive__pronto" data-testid="pendrive-pronto">
          <Aviso tipo="sucesso">
            Vídeo pronto: {textoDeProdutos(pronto.produtos)}, {emMinutos(pronto.segundos)}, {emMb(pronto.bytes)}. O download começou.{" "}
            <a href={pronto.url} download={pronto.nome} data-testid="baixar-video">
              Baixar de novo ({pronto.nome})
            </a>
          </Aviso>
          <h4>Como colocar na TV</h4>
          <ol className="cfg-pendrive__passos" data-testid="pendrive-passos">
            <li>O vídeo vai para a pasta Downloads deste computador.</li>
            <li>Coloque o pendrive no computador. Use o formato que o manual da TV aceita (em geral FAT32 ou exFAT, o jeito que a maioria dos pendrives já vem).</li>
            <li>Apague do pendrive o vídeo antigo e copie o novo para ele, fora de pastas.</li>
            <li>Tire o pendrive com segurança e ligue no USB da TV.</li>
            <li>Na TV, abra o pendrive (botão Source, Fonte ou Entrada, e então USB), escolha o vídeo e ligue a repetição (Repetir ou Repeat, no menu do vídeo).</li>
            <li>
              Na primeira vez, confira na TV: o vídeo abre, as fotos aparecem inteiras, as cores estão boas e ele volta ao começo sozinho. Se a TV não abrir o arquivo, avise o programador com a marca
              e o modelo da TV.
            </li>
          </ol>
        </div>
      )}
    </Bloco>
  );
}
