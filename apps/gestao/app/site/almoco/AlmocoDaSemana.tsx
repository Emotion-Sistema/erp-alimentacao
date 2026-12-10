"use client";

/**
 * Almoço da semana (E25.5, decisão 0054) na LISTA PADRÃO (decisão 0042): hoje e os próximos 13 dias, com os pratos de
 * cada um. A linha abre a gaveta do dia: acrescentar, mudar a ordem e tirar pratos (produtos do cadastro). Salvar vale
 * na hora no site, sem publicação. O servidor confere tudo de novo (almoco.escolher, dia dentro do prazo, produto ativo).
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { ALMOCO_PRATOS_MAXIMO } from "@erp/dominio/site-cms";
import type { AlmocoDaSemana as Semana, DiaDoAlmoco, PratoDoAlmoco } from "@erp/dominio";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { chamar } from "../../chamar";
import { AjudaRecolhida, Selecao } from "../../Campo";
import { formatarDataHora } from "../../formatar";
import {
  BarraDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  NomeQueAbre,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  type ColunaDaLista,
} from "../../lista-padrao";

/** "Sexta, 11/12" (a data é só o dia: lida ao meio-dia em UTC, não muda de dia). */
function nomeDoDia(data: string, hoje: string): string {
  const d = new Date(`${data}T12:00:00Z`);
  const semana = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(d).replace("-feira", "");
  const dia = `${semana.charAt(0).toUpperCase()}${semana.slice(1)}, ${data.slice(8, 10)}/${data.slice(5, 7)}`;
  return data === hoje ? `Hoje (${dia})` : dia;
}

const textoDosPratos = (d: DiaDoAlmoco) => (d.pratos.length ? d.pratos.map((p) => p.nome).join(", ") : "Nenhum prato escolhido");

export function AlmocoDaSemana({ usuarioId }: { usuarioId: number }) {
  const [semana, setSemana] = useState<Semana | null>(null);
  const [erro, setErro] = useState("");
  const [aberto, setAberto] = useState<DiaDoAlmoco | null>(null);
  const [salvo, setSalvo] = useState("");
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<Semana>("/api/site/almoco");
    if (!vivo()) return;
    if (r.ok && r.dados) setSemana(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const linhas = semana?.dias ?? [];
  const hoje = semana?.hoje ?? "";
  const colunas: ColunaDaLista<DiaDoAlmoco>[] = [
    {
      id: "dia",
      titulo: "Dia",
      fixa: true,
      celula: (d) => <NomeQueAbre nome={nomeDoDia(d.data, hoje)} rotulo={`Escolher os pratos de ${nomeDoDia(d.data, hoje)}`} aoAbrir={() => setAberto(d)} />,
    },
    {
      id: "pratos",
      titulo: "Pratos",
      celula: (d) => (d.pratos.length ? <span>{textoDosPratos(d)}</span> : <SeloDeSituacao situacao="inativo">Nenhum prato</SeloDeSituacao>),
    },
    {
      id: "mudanca",
      titulo: "Última mudança",
      celula: (d) =>
        d.mudou ? (
          <span className="lp-nome__texto">
            <span className="lp-numero">{formatarDataHora(d.mudou.em)}</span>
            <span className="lp-suave">{d.mudou.por}</span>
          </span>
        ) : (
          <span className="lp-suave">—</span>
        ),
    },
  ];

  return (
    <div className="hor-tela lp-tela cms-tela" data-testid="almoco-da-semana">
      <TopoDaLista
        titulo="Almoço da semana"
        intro={`Os pratos do almoço de cada dia, de hoje a duas semanas. O site mostra na hora: "Hoje no almoço" no Início e no cardápio, e o cardápio da semana na página do almoço corporativo.`}
      />
      {salvo && (
        <Aviso tipo="sucesso" data-testid="almoco-salvo">
          {salvo}
        </Aviso>
      )}
      <BarraDaLista>
        <p className="cms-nota">Toque no dia para escolher os pratos. Prato que acabou aparece no site com o selo &quot;Acabou por hoje&quot;, sozinho.</p>
      </BarraDaLista>
      <EstadoDaLista id="lista-do-almoco" carregando={!semana && !erro} erro={erro} vazio={null} textoCarregando="Carregando a semana do almoço..." aoTentarDeNovo={() => void carregar()}>
        <div className="lp-lista">
          {celular ? (
            <CartoesDaLista
              rotulo="Dias do almoço"
              id="lista-do-almoco"
              linhas={linhas}
              chave={(d) => d.data}
              cartao={(d) => (
                <CartaoQueAbre titulo={nomeDoDia(d.data, hoje)} rotulo={`Escolher os pratos de ${nomeDoDia(d.data, hoje)}`} aoAbrir={() => setAberto(d)}>
                  <span className="lp-suave">{textoDosPratos(d)}</span>
                </CartaoQueAbre>
              )}
              propsDaLinha={(d) => ({ "data-testid": `dia-${d.data}` })}
            />
          ) : (
            <TabelaPadrao
              rotulo="Dias do almoço"
              id="lista-do-almoco"
              colunas={colunas}
              linhas={linhas}
              chave={(d) => d.data}
              ordem={null}
              aoOrdenar={() => undefined}
              aoAbrir={(d) => setAberto(d)}
              propsDaLinha={(d) => ({ "data-testid": `dia-${d.data}` })}
            />
          )}
        </div>
      </EstadoDaLista>
      {aberto && semana && (
        <GavetaDoDia
          key={`${usuarioId}-${aberto.data}`}
          dia={aberto}
          titulo={nomeDoDia(aberto.data, hoje)}
          produtos={semana.produtos}
          aoFechar={() => setAberto(null)}
          aoSalvar={async (ids) => {
            const r = await chamar<Semana>("/api/site/almoco", "POST", { data: aberto.data, produtos: ids });
            if (!r.ok || !r.dados) return r.mensagem;
            setSemana(r.dados);
            setAberto(null);
            setSalvo(`Pratos de ${nomeDoDia(aberto.data, hoje).toLowerCase()} salvos. O site já mostra.`);
            return "";
          }}
        />
      )}
    </div>
  );
}

function RodapeDoDia({ salvando }: { salvando: boolean }) {
  const pedirFechar = usarPedirFechar();
  return (
    <>
      <Botao variante="secundario" onClick={pedirFechar}>
        Cancelar
      </Botao>
      <Botao type="submit" form="pratos-do-dia" disabled={salvando}>
        {salvando ? "Salvando..." : "Salvar"}
      </Botao>
    </>
  );
}

/** Gaveta de um dia: os pratos na ordem do site, com Subir, Descer e Tirar, e a lista para acrescentar. */
function GavetaDoDia({ dia, titulo, produtos, aoFechar, aoSalvar }: { dia: DiaDoAlmoco; titulo: string; produtos: PratoDoAlmoco[]; aoFechar: () => void; aoSalvar: (ids: number[]) => Promise<string> }) {
  const [pratos, setPratos] = useState<PratoDoAlmoco[]>(dia.pratos);
  const [novo, setNovo] = useState("");
  const [sujo, setSujo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const livres = produtos.filter((p) => !pratos.some((x) => x.produtoId === p.produtoId));
  const escolhido = livres.some((p) => String(p.produtoId) === novo) ? novo : String(livres[0]?.produtoId ?? "");
  const mudar = (lista: PratoDoAlmoco[]) => {
    setPratos(lista);
    setSujo(true);
  };
  const mover = (de: number, para: number) => {
    const lista = [...pratos];
    const [x] = lista.splice(de, 1);
    lista.splice(para, 0, x!);
    mudar(lista);
  };
  async function enviar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(await aoSalvar(pratos.map((p) => p.produtoId)));
    setSalvando(false);
  }
  return (
    <JanelaModal titulo={`Almoço de ${titulo.toLowerCase()}`} className="lp-gaveta" sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} rodape={<RodapeDoDia salvando={salvando} />} data-testid="gaveta-do-dia">
      <form id="pratos-do-dia" onSubmit={(e) => void enviar(e)} className="cms-form">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <p className="cms-nota">
          Até {ALMOCO_PRATOS_MAXIMO} pratos, na ordem em que aparecem no site. Sem nenhum, o site não mostra o &quot;Hoje no almoço&quot; nesse dia.
        </p>
        {pratos.length === 0 ? (
          <p className="hor-vazio">Nenhum prato escolhido.</p>
        ) : (
          <ol className="cms-itens" data-testid="pratos-escolhidos">
            {pratos.map((p, i) => (
              <li key={p.produtoId} className="cms-item cms-item--linha">
                <span className="cms-item__nome">
                  {p.nome} <span className="lp-suave">({p.categoria})</span>
                </span>
                <span className="cms-item__botoes">
                  <button type="button" className="cms-botao-icone" aria-label={`Subir ${p.nome}`} disabled={i === 0} onClick={() => mover(i, i - 1)}>
                    <Icone nome="subir" />
                  </button>
                  <button type="button" className="cms-botao-icone" aria-label={`Descer ${p.nome}`} disabled={i === pratos.length - 1} onClick={() => mover(i, i + 1)}>
                    <Icone nome="descer" />
                  </button>
                  <button type="button" className="cms-botao-icone" aria-label={`Tirar ${p.nome}`} onClick={() => mudar(pratos.filter((_, k) => k !== i))}>
                    <Icone nome="fechar" />
                  </button>
                </span>
              </li>
            ))}
          </ol>
        )}
        {pratos.length < ALMOCO_PRATOS_MAXIMO && livres.length > 0 && (
          <div className="cms-blocos__novo">
            <AjudaRecolhida>
              <Selecao
                rotulo="Prato para acrescentar"
                value={escolhido}
                onChange={(e) => setNovo(e.target.value)}
                opcoes={livres.map((p) => ({ valor: String(p.produtoId), texto: `${p.nome} (${p.categoria})` }))}
                explicacao="Os produtos ativos do cadastro, com a foto e o preço de lá."
                exemplo="Strogonoff de frango (Almoço)"
              />
            </AjudaRecolhida>
            <Botao
              variante="secundario"
              onClick={() => {
                const p = livres.find((x) => String(x.produtoId) === escolhido);
                if (p) mudar([...pratos, p]);
              }}
            >
              <Icone nome="mais" />
              Acrescentar prato
            </Botao>
          </div>
        )}
      </form>
    </JanelaModal>
  );
}
