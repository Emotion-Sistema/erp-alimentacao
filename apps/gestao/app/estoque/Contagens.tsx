"use client";

/**
 * Contagem (E09 parte 4, decisão 0027): rápida do dia (um botão por área), inventário, itens
 * escolhidos e a lista. Na tela de contar NUNCA aparece o esperado enquanto a contagem está aberta
 * (o servidor nem manda). Fechar acerta o estoque e mostra as diferenças; cancelar pede o motivo.
 * Layout novo (conferência final, decisão 0042): blocos sem cartão dentro de cartão, campos na largura certa com a
 * ajuda no "?", os itens para contar com borda fina (sem as peças da tela de horários) e um laranja só: o "Contar hoje"
 * quando a tela tem uma área só ou, com itens marcados, o "Começar a contar"; na tela de contar, o "Fechar e acertar o
 * estoque". Carregando e erro da lista com "Tentar de novo". As chamadas e os corpos são os mesmos de antes.
 * Abrir contagem de itens ou inventário leva uma chave (0179): o toque duplo e o reenvio abrem uma contagem só no
 * servidor; a chave troca depois de cada abertura e de cada recusa do servidor (4xx); sem resposta, fica (a rápida do dia
 * já é uma por área e dia).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Selo, varianteDaArea } from "@erp/interface";
import type { ContagemDaLista, ContagemVista, ItemDoPainel } from "@erp/dominio";
import { nomeComparavel } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto, Campo, CampoDoGrupo, Grupo, OpcaoDoGrupo, Selecao, SelecaoDoGrupo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { EstadoDaLista } from "../lista-padrao";
import { novaChave, podeTentarDeNovo, qtd, qtdComSinal, reais, unidadesDoItem } from "./comum";
import type { ContextoDoEstoque, Opcao } from "./contexto";
import { servidorRespondeu } from "./envio";
import { chaveDoItem } from "./PainelDoEstoque";
import { MOTIVO_DO_ITEM_NA_RAPIDA, NOME_DA_SITUACAO, NOME_DO_LOCAL, NOME_DO_TIPO_DE_CONTAGEM, TE } from "./textos";

const T = TE.contagem;

/** O item é desta área (a padrão dele ou alguma em que tem saldo). */
const ehDaArea = (i: ItemDoPainel, area: string) => i.areaPadrao === area || i.areas.some((a) => a.area === area);

export function Contagens({ contexto, areas, itens, aoMudar }: { contexto: ContextoDoEstoque; areas: Opcao[]; itens: ItemDoPainel[]; aoMudar: () => void }) {
  const [lista, setLista] = useState<ContagemDaLista[] | null>(null);
  const [erroDaLista, setErroDaLista] = useState<{ mensagem: string; repetir: boolean } | null>(null);
  const [aberta, setAberta] = useState<ContagemVista | null>(null);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [chave, setChave] = useState(novaChave);
  // A escolha dos itens fica aqui (e não no bloco) para o botão forte saber se há itens marcados.
  const [area, setArea] = useState(areas[0]!.valor);
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set());
  const codigos = areas.map((a) => a.valor);

  const recarregar = useCallback(async () => {
    const r = await chamar<ContagemDaLista[]>("/api/estoque/contagens?limite=30");
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErroDaLista(null);
    } else setErroDaLista({ mensagem: r.mensagem, repetir: podeTentarDeNovo(r.status) });
  }, []);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  /** Abriu uma contagem: a escolha dos itens volta ao começo (como antes, quando o bloco saía da tela). */
  function mostrar(c: ContagemVista) {
    setAberta(c);
    setArea(areas[0]!.valor);
    setMarcados(new Set());
  }

  async function abrir(url: string, corpo: Record<string, unknown>, comChave = true) {
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    const r = await chamar<ContagemVista>(url, "POST", comChave ? { ...corpo, chave } : corpo);
    setOcupado(false);
    // Chave nova quando o servidor respondeu: abriu (2xx) ou recusou (4xx; a recusa não grava nada, e o próximo toque,
    // já corrigido, não pode ficar preso na chave da tentativa recusada). Sem resposta (sem conexão, 5xx) a chave fica:
    // o reenvio é a mesma abertura (`servidorRespondeu`, como no caixa e no `useEnvio`; revisão do PR 693).
    if (comChave && servidorRespondeu(r)) setChave(novaChave());
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    mostrar(r.dados);
    void recarregar();
  }

  async function verUma(id: number) {
    setErro("");
    const r = await chamar<ContagemVista>(`/api/estoque/contagens/${id}`);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    mostrar(r.dados);
  }

  if (aberta)
    return (
      <TelaDeContar
        contagem={aberta}
        preparos={new Set(itens.flatMap((i) => (i.preparoId !== null && i.itemId !== null ? [i.itemId] : [])))}
        contexto={contexto}
        aoVoltar={() => {
          setAberta(null);
          void recarregar();
        }}
        aoMudar={(c) => {
          setAberta(c);
          aoMudar();
        }}
      />
    );

  const daTela = (lista ?? []).filter((c) => codigos.includes(c.area));
  const escolhidos = itens.filter((i) => ehDaArea(i, area) && marcados.has(chaveDoItem(i)));
  // Um laranja só: com itens marcados, o forte é o "Começar a contar"; senão, o "Contar hoje" quando a tela tem uma área
  // só (no salão são três áreas, nenhuma é a principal: os três ficam claros).
  const forteNaRapida = escolhidos.length === 0 && areas.length === 1;
  return (
    <div className="est-contagem">
      <p className="hor-secao__intro">{T.intro}</p>
      {erro && (
        <Aviso tipo="perigo" data-testid="erro-da-contagem">
          {erro}
        </Aviso>
      )}
      <div className="est-contagem__comecar">
        <section className="hor-secao" aria-labelledby="est-rapida" data-testid="contagem-rapida">
          <h2 id="est-rapida">{T.rapida}</h2>
          <p className="hor-secao__intro">{T.rapidaIntro}</p>
          <div className="est-contagem__botoes">
            {areas.map((a) => (
              <Botao key={a.valor} variante={forteNaRapida ? "primario" : "secundario"} disabled={ocupado} onClick={() => void abrir("/api/estoque/contagens/rapida", { area: a.valor }, false)}>
                {T.rapidaDe(a.texto)}
              </Botao>
            ))}
          </div>
        </section>
        <section className="hor-secao" aria-labelledby="est-inventario" data-testid="inventario">
          <h2 id="est-inventario">{T.inventario}</h2>
          <p className="hor-secao__intro">{T.inventarioIntro}</p>
          <div className="est-contagem__botoes">
            {areas.map((a) => (
              <Botao key={a.valor} variante="secundario" disabled={ocupado} onClick={() => void abrir("/api/estoque/contagens", { tipo: "inventario", area: a.valor })}>
                {T.inventarioDe(a.texto)}
              </Botao>
            ))}
          </div>
        </section>
      </div>
      <EscolherItens
        areas={areas}
        itens={itens}
        area={area}
        aoMudarArea={(a) => {
          setArea(a);
          setMarcados(new Set());
        }}
        marcados={marcados}
        aoMarcar={(chave, marcado) =>
          setMarcados((m) => {
            const n = new Set(m);
            if (marcado) n.add(chave);
            else n.delete(chave);
            return n;
          })
        }
        escolhidos={escolhidos}
        ocupado={ocupado}
        aoAbrir={(corpo) => void abrir("/api/estoque/contagens", corpo)}
      />
      <section className="hor-secao" aria-labelledby="est-lista-contagens">
        <h2 id="est-lista-contagens">{T.lista}</h2>
        <p className="hor-secao__intro">{T.listaIntro}</p>
        <EstadoDaLista
          carregando={!lista && !erroDaLista}
          erro={erroDaLista?.mensagem ?? ""}
          vazio={lista && daTela.length === 0 ? T.nenhuma : null}
          textoCarregando={T.carregandoLista}
          aoTentarDeNovo={
            erroDaLista?.repetir
              ? () => {
                  setErroDaLista(null);
                  void recarregar();
                }
              : undefined
          }
        >
          {/* As contagens em linhas dentro do bloco, com uma linha fina entre elas (sem cartão dentro de cartão). */}
          <ul className="est-contagem__lista" data-testid="lista-de-contagens">
            {daTela.map((c) => (
              <li key={c.id} className="est-contagem__linha">
                <span className="est-contagem__texto">
                  <span className="est-linha__cabeca">
                    <strong>{NOME_DO_TIPO_DE_CONTAGEM[c.tipo]}</strong>
                    <Selo variante={c.situacao === "aberta" ? "alerta" : c.situacao === "fechada" ? "sucesso" : "neutro"}>{NOME_DA_SITUACAO[c.situacao]}</Selo>
                    <Selo variante={varianteDaArea(c.area)}>{contexto.nomeDaArea[c.area]}</Selo>
                  </span>
                  <span className="est-linha__texto">
                    {T.contados(c.contados, c.itens)}. {formatarDataHora(c.abertaEm)}, {c.abertaPor}
                    {c.motivo && c.tipo !== "rapida" ? `. ${c.motivo}` : ""}
                  </span>
                </span>
                <Botao variante="secundario" onClick={() => void verUma(c.id)}>
                  {c.situacao === "aberta" ? "Continuar" : "Ver"}
                  <span className="ajuda__so-leitor"> {T.abrirUma(c.id)}</span>
                </Botao>
              </li>
            ))}
          </ul>
        </EstadoDaLista>
      </section>
    </div>
  );
}

function EscolherItens({
  areas,
  itens,
  area,
  aoMudarArea,
  marcados,
  aoMarcar,
  escolhidos,
  ocupado,
  aoAbrir,
}: {
  areas: Opcao[];
  itens: ItemDoPainel[];
  area: string;
  aoMudarArea: (area: string) => void;
  marcados: ReadonlySet<string>;
  aoMarcar: (chave: string, marcado: boolean) => void;
  escolhidos: ItemDoPainel[];
  ocupado: boolean;
  aoAbrir: (corpo: Record<string, unknown>) => void;
}) {
  const [busca, setBusca] = useState("");
  const [motivo, setMotivo] = useState("");
  const termo = nomeComparavel(busca);
  const daArea = itens.filter((i) => ehDaArea(i, area));
  const mostrados = daArea.filter((i) => marcados.has(chaveDoItem(i)) || !termo || nomeComparavel(i.nome).includes(termo)).slice(0, 60);
  return (
    <section className="hor-secao est-contagem__escolher" aria-labelledby="est-escolhidos" data-testid="contar-escolhidos">
      <h2 id="est-escolhidos">{T.escolhidos}</h2>
      <p className="hor-secao__intro">{T.escolhidosIntro}</p>
      <AjudaRecolhida>
        <div className="est-contagem__campos">
          {areas.length > 1 && (
            <Selecao rotulo={T.areaDosEscolhidos} explicacao={T.areaDosEscolhidosAjuda} exemplo={T.areaDosEscolhidosExemplo} value={area} onChange={(e) => aoMudarArea(e.target.value)} opcoes={areas} />
          )}
          <Campo rotulo={T.busca} explicacao={T.buscaAjuda} exemplo={T.buscaExemplo} type="search" value={busca} maxLength={60} autoComplete="off" onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Grupo legenda={T.escolha} explicacao={T.escolhaAjuda} exemplo={T.escolhaExemplo} className="est-escolhas">
          {mostrados.length === 0 && <p className="est-contagem__nada">{termo ? T.nadaNaBusca : T.nadaNaArea}</p>}
          {mostrados.map((i) => (
            <OpcaoDoGrupo key={chaveDoItem(i)} className="est-escolha" rotulo={i.nome} checked={marcados.has(chaveDoItem(i))} onChange={(e) => aoMarcar(chaveDoItem(i), e.target.checked)} />
          ))}
        </Grupo>
        <div className="est-contagem__campos est-contagem__campos--largo">
          <Campo rotulo={T.motivo} explicacao={T.motivoAjuda} exemplo={T.motivoExemplo} value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} />
        </div>
      </AjudaRecolhida>
      <div className="hor-secao__botoes">
        <Botao
          variante={escolhidos.length > 0 ? "primario" : "secundario"}
          disabled={ocupado || escolhidos.length === 0}
          onClick={() =>
            aoAbrir({
              tipo: "item",
              area,
              ...(motivo.trim() ? { motivo } : {}),
              itens: escolhidos.map((i) => (i.ingredienteId !== null ? { ingredienteId: i.ingredienteId } : { preparoId: i.preparoId })),
            })
          }
        >
          {T.abrir(escolhidos.length)}
        </Botao>
      </div>
    </section>
  );
}

function TelaDeContar({ contagem: c, preparos, contexto, aoVoltar, aoMudar }: { contagem: ContagemVista; preparos: ReadonlySet<number>; contexto: ContextoDoEstoque; aoVoltar: () => void; aoMudar: (c: ContagemVista) => void }) {
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const aberta = c.situacao === "aberta";

  async function recarregar() {
    const r = await chamar<ContagemVista>(`/api/estoque/contagens/${c.id}`);
    if (r.ok && r.dados) aoMudar(r.dados);
    else setErro(r.mensagem);
  }

  async function enviar(url: string, corpo: unknown) {
    if (ocupado) return false;
    setOcupado(true);
    setErro("");
    const r = await chamar(url, "POST", corpo);
    setOcupado(false);
    if (!r.ok) {
      setErro(r.mensagem);
      // "Conte de novo: ...": a contagem segue aberta; os números novos aparecem ao recarregar.
      if (r.status === 409) await recarregar();
      return false;
    }
    await recarregar();
    return true;
  }

  return (
    <div className="est-contar" data-testid="tela-de-contar">
      <div className="hor-secao__botoes">
        <Botao variante="secundario" onClick={aoVoltar}>
          {T.voltar}
        </Botao>
      </div>
      <h2>
        {NOME_DO_TIPO_DE_CONTAGEM[c.tipo]}: {contexto.nomeDaArea[c.area]}
      </h2>
      <p className="est-item__selos">
        <Selo variante={aberta ? "alerta" : c.situacao === "fechada" ? "sucesso" : "neutro"} data-testid="situacao-da-contagem">
          {NOME_DA_SITUACAO[c.situacao]}
        </Selo>
        <span>{T.contados(c.contados, c.linhas.length)}</span>
      </p>
      {erro && (
        <Aviso tipo="perigo" data-testid="erro-da-contagem">
          {erro}
        </Aviso>
      )}
      {aberta && <Aviso tipo="info">{T.cega}</Aviso>}
      {c.situacao === "fechada" && (
        <Aviso tipo={c.linhas.some((l) => l.diferenca && l.diferenca !== "0") ? "atencao" : "sucesso"} data-testid="contagem-fechada">
          {c.linhas.some((l) => l.diferenca && l.diferenca !== "0") ? T.fechada : T.semDiferenca}
        </Aviso>
      )}
      {c.situacao === "cancelada" && c.fim && <Aviso tipo="info">{T.cancelada(c.fim.por, c.fim.observacao ?? "")}</Aviso>}
      {c.linhas.length === 0 ? (
        <p className="hor-vazio">{T.vazia}</p>
      ) : (
        <ul className="est-lista" data-testid="linhas-da-contagem">
          {c.linhas.map((l) => (
            <li key={l.contagemItemId} className="est-linha" data-testid={`contar-${l.nome}-${l.local}`}>
              {aberta ? (
                <LinhaParaContar linha={l} preparo={preparos.has(l.itemId)} ocupado={ocupado} aoContar={(q, un) => enviar("/api/estoque/contagens/contar", { contagemId: c.id, contagemItemId: l.contagemItemId, quantidade: q, unidade: un })} />
              ) : (
                <>
                  <span className="est-linha__cabeca">
                    <strong>{l.nome}</strong>
                    <span>{NOME_DO_LOCAL[l.local]}</span>
                    {l.diferenca !== null && l.diferenca !== "0" && <Selo variante={l.diferenca.startsWith("-") ? "perigo" : "info"}>{T.diferenca(qtdComSinal(l.diferenca, l.unidade))}</Selo>}
                  </span>
                  <span className="est-linha__texto">
                    {l.contado === null ? T.naoContado : T.contado(qtd(l.contado, l.unidade), l.contadoPor ?? "")}
                    {l.esperado !== null && `. ${T.esperado(qtd(l.esperado, l.unidade))}`}
                    {l.aplicado !== null && l.diferenca !== null && l.diferenca !== "0" && `. ${T.aplicado(qtdComSinal(l.aplicado, l.unidade))}`}
                    {l.valorDaDiferenca !== null && l.diferenca !== "0" && `. ${T.valorDaDiferenca(reais(l.valorDaDiferenca))}`}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {aberta && (
        <section className="hor-secao" aria-labelledby="est-fim">
          <h3 id="est-fim">{T.fechar}</h3>
          <p className="hor-secao__intro">{T.fecharAjuda}</p>
          <div className="hor-secao__botoes">
            {/* O forte da tela de contar; enquanto a pessoa cancela, o forte é o da confirmação (vermelho). */}
            <Botao variante={cancelando ? "secundario" : "primario"} disabled={ocupado} onClick={() => void enviar("/api/estoque/contagens/fechar", { contagemId: c.id })}>
              {T.fechar}
            </Botao>
            {!cancelando && (
              <Botao variante="secundario" disabled={ocupado} onClick={() => setCancelando(true)}>
                {T.cancelar}
              </Botao>
            )}
          </div>
          {cancelando && (
            <form
              className="est-form"
              onSubmit={(e) => {
                e.preventDefault();
                void enviar("/api/estoque/contagens/cancelar", { contagemId: c.id, observacao: motivo });
              }}
            >
              <AreaDeTexto rotulo={T.cancelarMotivo} explicacao={T.cancelarMotivoAjuda} exemplo={T.cancelarMotivoExemplo} value={motivo} maxLength={500} rows={2} onChange={(e) => setMotivo(e.target.value)} />
              <div className="hor-secao__botoes">
                <Botao type="submit" variante="perigo" disabled={ocupado}>
                  {T.confirmarCancelar}
                </Botao>
                <Botao variante="secundario" disabled={ocupado} onClick={() => setCancelando(false)}>
                  {TE.form.cancelar}
                </Botao>
              </div>
            </form>
          )}
        </section>
      )}
    </div>
  );
}

function LinhaParaContar({ linha: l, preparo, ocupado, aoContar }: { linha: ContagemVista["linhas"][number]; preparo: boolean; ocupado: boolean; aoContar: (q: string, un: string) => Promise<boolean> }) {
  // Preparo conta só na unidade dele (o servidor recusa outra); ingrediente, em kg ou g, L ou ml...
  const unidades = preparo ? [{ valor: l.unidade, texto: l.unidade }] : unidadesDoItem(l.unidade);
  const [quantidade, setQuantidade] = useState("");
  const [unidade, setUnidade] = useState(unidades[0]!.valor);
  const nome = `${l.nome} (${NOME_DO_LOCAL[l.local]})`;
  return (
    <form
      className="est-contar__linha"
      onSubmit={(e) => {
        e.preventDefault();
        void aoContar(quantidade, unidade).then((ok) => ok && setQuantidade(""));
      }}
    >
      <Grupo legenda={nome} explicacao={T.conteiAjuda} exemplo={T.conteiExemplo} className="est-contar__grupo">
        {l.motivo && <Selo variante="info">{MOTIVO_DO_ITEM_NA_RAPIDA[l.motivo] ?? l.motivo}</Selo>}
        <p className="est-linha__texto" data-testid="ja-contado">
          {l.contado === null ? T.naoContado : `${T.contado(qtd(l.contado, l.unidade), l.contadoPor ?? "")}. ${T.recontar}`}
        </p>
        <div className="est-contar__campos">
          <CampoDoGrupo rotulo={T.contei} complemento={nome} inputMode="decimal" value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
          {unidades.length > 1 && <SelecaoDoGrupo rotulo={TE.form.unidade} complemento={nome} value={unidade} onChange={(e) => setUnidade(e.target.value)} opcoes={unidades} />}
          {/* Gravar cada linha é claro: o forte da tela de contar é o "Fechar e acertar o estoque" (um laranja só). */}
          <Botao type="submit" variante="secundario" disabled={ocupado || !quantidade.trim()}>
            {T.gravarContagem}
            <span className="ajuda__so-leitor"> {nome}</span>
          </Botao>
        </div>
      </Grupo>
    </form>
  );
}
