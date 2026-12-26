import Link from "next/link";
import type { ReactNode } from "react";
import { Aviso, SeloDeSituacao, type Situacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DO_PERIODO,
  seloDoAVenda,
  variacaoPorcento,
  type NumeroComparado,
  type OrigemDoPainel,
  type PainelDeHoje,
  type PeriodoDoPainel,
  type SorveteriaNoPainel,
} from "@erp/dominio/painel";
import type { IconeDoMenu } from "@erp/dominio";
import { ICONES_DO_MENU } from "../icones-do-menu";
import { GraficoDeVendas } from "./GraficoDeVendas";
import { PrecisaDeVoce } from "./PrecisaDeVoce";
import "./hoje.css";

function Desenho({ icone, className }: { icone: IconeDoMenu; className?: string }) {
  return (
    <svg className={`hoje-icone ${className ?? ""}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONES_DO_MENU[icone]} />
    </svg>
  );
}

/** O desenho de cada origem do bloco "Por origem" (o totem é o tablet de autoatendimento). */
const ICONE_DA_ORIGEM: Readonly<Record<OrigemDoPainel, IconeDoMenu>> = { loja: "caixa", totem: "tablet", delivery: "moto" };

type Comparado = { situacao: Situacao; texto: string } | { situacao: null; texto: string };

/** "+12%" (verde) ou "−3%" (âmbar) contra o anterior; sem base, só o texto. */
function porcento(n: NumeroComparado, comparacao: string): Comparado {
  const v = variacaoPorcento(n);
  if (v === null) return { situacao: null, texto: n.atual === 0 ? `sem movimento, como ${comparacao}` : `sem base em ${comparacao}` };
  return { situacao: v >= 0 ? "ok" : "atencao", texto: `${v >= 0 ? "+" : "−"}${Math.abs(v)}%` };
}

/** "+10" pedidos (verde) ou "−4" (âmbar). */
function diferenca(n: NumeroComparado): Comparado {
  const d = n.atual - n.anterior;
  return { situacao: d >= 0 ? "ok" : "atencao", texto: `${d >= 0 ? "+" : "−"}${Math.abs(d)}` };
}

const minutos = (s: number) => `${Math.max(1, Math.round(s / 60))} min`;

function Numero({ id, rotulo, icone, valor, comparado, comparacao, href }: { id: string; rotulo: ReactNode; icone: IconeDoMenu; valor: string; comparado: Comparado; comparacao: string; href?: string }) {
  const corpo = (
    <>
      <span className="hoje-numero__rotulo">
        <Desenho icone={icone} />
        {rotulo}
      </span>
      <strong className="hoje-numero__valor" data-testid={`numero-${id}`}>
        {valor}
      </strong>
      <span className="hoje-numero__comparacao">
        {comparado.situacao ? (
          <>
            <SeloDeSituacao situacao={comparado.situacao}>{comparado.texto}</SeloDeSituacao> vs. {comparacao}
          </>
        ) : (
          comparado.texto
        )}
      </span>
    </>
  );
  return (
    <li className="hoje-numero" data-numero={id}>
      {href ? (
        <Link href={href} className="hoje-numero__link">
          {corpo}
        </Link>
      ) : (
        corpo
      )}
    </li>
  );
}

function Bloco({ id, titulo, children, mais }: { id: string; titulo: string; children: ReactNode; mais?: { texto: string; href: string } }) {
  return (
    <section className="hoje-bloco" aria-labelledby={`hoje-${id}`} data-testid={`bloco-${id}`}>
      <h2 id={`hoje-${id}`} className="hoje-bloco__titulo">
        {titulo}
        {mais && (
          <Link href={mais.href} className="hoje-bloco__mais">
            {mais.texto}
          </Link>
        )}
      </h2>
      {children}
    </section>
  );
}

/** "08/12" */
const curta = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const comMaiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * A sorveteria 60 Sabores (RC-11; decisão 0046): linha própria, com a origem e a data ("origem: sistema da franquia
 * (lançado à mão por Ana em 08/12)"). Só chega para quem vê o faturamento. O fechamento de hoje costuma ser lançado à
 * noite: sem lançamento no período, mostra o último dia lançado.
 */
function BlocoDaSorveteria({ s, periodo }: { s: SorveteriaNoPainel; periodo: PeriodoDoPainel }) {
  const noPeriodo = { hoje: "Vendido hoje", ontem: "Vendido ontem", "7dias": "Vendido em 7 dias", mes: "Vendido no mês" }[periodo];
  const semLancamento = {
    hoje: "O fechamento de hoje ainda não foi lançado.",
    ontem: "O fechamento de ontem ainda não foi lançado.",
    "7dias": "Nenhum fechamento lançado nos últimos 7 dias.",
    mes: "Nenhum fechamento lançado neste mês.",
  }[periodo];
  return (
    <Bloco id="sorveteria" titulo="Sorveteria 60 Sabores" mais={s.podeLancar ? { texto: "Lançar", href: "/estoque/sorvete/dia" } : undefined}>
      {s.diasLancados > 0 ? (
        <>
          <ul className="hoje-linhas">
            <li className="hoje-linha">
              <Desenho icone="sorvete" />
              <span className="hoje-linha__nome">
                {noPeriodo}
                <small>
                  {s.atendimentos === 1 ? "1 atendimento" : `${s.atendimentos} atendimentos`}, tíquete médio {reais(s.ticketMedioCentavos)}
                </small>
              </span>
              <span className="hoje-linha__fim" data-testid="sorveteria-total">
                {reais(s.totalCentavos)}
              </span>
            </li>
          </ul>
          {s.ultimo && (
            <p className="hoje-sorveteria__origem" data-testid="sorveteria-origem">
              {periodo === "hoje" || periodo === "ontem" ? comMaiuscula(s.ultimo.origem) : `Último dia lançado, ${curta(s.ultimo.dia)}: ${s.ultimo.origem}`}.
            </p>
          )}
        </>
      ) : (
        <p className="hor-vazio" data-testid="sorveteria-vazio">
          {semLancamento}
          {s.ultimo ? ` Último lançado: ${curta(s.ultimo.dia)}, ${reais(s.ultimo.totalCentavos)} (${s.ultimo.origem}).` : ""}
        </p>
      )}
      {s.faltam.length > 0 && (
        <p className="hoje-sorveteria__falta" data-testid="sorveteria-faltam">
          <SeloDeSituacao situacao="atencao">Falta lançar</SeloDeSituacao> {s.faltam.slice(0, 5).map(curta).join(", ")}
          {s.faltam.length > 5 ? ` e mais ${s.faltam.length - 5}` : ""}
        </p>
      )}
    </Bloco>
  );
}

const hora = (iso: string, fuso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: fuso });

/**
 * Tela Hoje (decisão 0042, parte 2; telas aprovadas `hoje-computador-v2`, `hoje-celular-v2` e o escuro).
 * Só monta o que o servidor mandou: bloco que o cargo não pode ver chega nulo e não aparece.
 */
export function TelaHoje({ p, erro, links }: { p: PainelDeHoje; erro?: string; links: { historico: boolean; producao: boolean; fechamentos: boolean; funcionarios: boolean } }) {
  const dia = new Date(p.agora).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: p.fuso });
  const nomeAtual = NOME_DO_PERIODO[p.periodo];
  const nomeAnterior = p.comparacao.charAt(0).toUpperCase() + p.comparacao.slice(1);
  const vendasDe = { hoje: "Vendas de hoje", ontem: "Vendas de ontem", "7dias": "Vendas em 7 dias", mes: "Vendas do mês" }[p.periodo];
  const rodape =
    p.grafico?.tipo === "hora" && p.periodo === "hoje"
      ? `Vendas de hoje até ${hora(p.agora, p.fuso)}`
      : p.grafico?.tipo === "dia"
        ? `Cada barra é um dia; a cinza é o mesmo dia de ${p.comparacao}.`
        : `Vendas de ontem, hora a hora.`;
  const temNumeros = p.vendas || p.pedidos || p.preparo || p.aVenda;
  const selo = p.aVenda ? seloDoAVenda(p.aVenda) : null;
  return (
    <div className="hor-tela hoje" data-testid="tela-hoje" data-periodo={p.periodo}>
      <div className="hoje__cabeca">
        <div>
          <h1>Hoje</h1>
          <p className="hor-tela__intro hoje__data">{dia.charAt(0).toUpperCase() + dia.slice(1)}</p>
        </div>
        <nav className="hoje__periodos" aria-label="Período">
          {p.periodos.map((x) => (
            <Link key={x} href={x === "hoje" ? "/" : `/?periodo=${x}`} className="hoje__periodo" aria-current={x === p.periodo ? "page" : undefined} data-periodo={x}>
              {NOME_DO_PERIODO[x]}
            </Link>
          ))}
        </nav>
      </div>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      {temNumeros && (
        <ul className="hoje-numeros" aria-label="Números do período">
          {p.vendas && (
            <Numero id="vendas" rotulo={vendasDe} icone="dinheiro" valor={reais(p.vendas.totalCentavos.atual)} comparado={porcento(p.vendas.totalCentavos, p.comparacao)} comparacao={p.comparacao} />
          )}
          {p.pedidos && (
            <Numero
              id="pedidos"
              rotulo={p.pedidos.soSalao ? "Pedidos do salão" : "Pedidos"}
              icone="recibo"
              valor={String(p.pedidos.atual)}
              comparado={p.pedidos.anterior === 0 && p.pedidos.atual === 0 ? { situacao: null, texto: `nenhum, como ${p.comparacao}` } : diferenca(p.pedidos)}
              comparacao={p.comparacao}
              href={links.historico ? "/historico" : undefined}
            />
          )}
          {p.vendas && (
            <Numero
              id="ticket"
              rotulo="Tíquete médio"
              icone="moeda"
              valor={reais(p.vendas.ticketMedioCentavos.atual)}
              comparado={porcento(p.vendas.ticketMedioCentavos, p.comparacao)}
              comparacao={p.comparacao}
            />
          )}
          {p.preparo && (
            <Numero
              id="preparo"
              rotulo={
                <>
                  <span className="hoje-numero__longo">Tempo médio de preparo</span>
                  <span className="hoje-numero__curto">Preparo médio</span>
                </>
              }
              icone="relogio"
              valor={p.preparo.atual === null ? "—" : minutos(p.preparo.atual)}
              comparado={
                p.preparo.atual === null
                  ? { situacao: null, texto: "nenhum pedido pronto ainda" }
                  : p.preparo.anterior === null
                    ? { situacao: null, texto: `sem medida em ${p.comparacao}` }
                    : (() => {
                        const d = Math.round((p.preparo.atual - p.preparo.anterior) / 60);
                        return { situacao: d <= 0 ? "ok" : "atencao", texto: `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d)} min` } as Comparado;
                      })()
              }
              comparacao={p.comparacao}
              href={links.producao ? "/producao" : undefined}
            />
          )}
          {p.aVenda && (
            <li className="hoje-numero" data-numero="a-venda">
              <Link href={links.producao ? "/producao" : "/"} className="hoje-numero__link">
                <span className="hoje-numero__rotulo">
                  <Desenho icone="livro" />À venda agora
                </span>
                <strong className="hoje-numero__valor" data-testid="numero-a-venda">
                  {p.aVenda.aVenda} de {p.aVenda.total}
                </strong>
                <span className="hoje-numero__comparacao">
                  <SeloDeSituacao situacao={selo!.situacao} data-testid="selo-a-venda">
                    {selo!.texto}
                  </SeloDeSituacao>
                </span>
                {selo!.motivo && (
                  <span className="hoje-numero__motivo" data-testid="motivo-a-venda">
                    {selo!.motivo}
                  </span>
                )}
              </Link>
            </li>
          )}
        </ul>
      )}
      {p.vendas && (
        <p className="hoje__nota">
          Vendas: o valor dos itens enviados para a produção, já sem os cancelados, antes de descontos e sem a taxa de serviço.
        </p>
      )}

      <div className={`hoje__meio${p.grafico ? "" : " hoje__meio--sem-grafico"}`}>
        <PrecisaDeVoce itens={p.precisa} />
        {p.acoesRapidas.length > 0 && (
          <section className="hoje-acoes" aria-labelledby="hoje-acoes">
            <h2 id="hoje-acoes" className="hoje-bloco__titulo">
              Ações rápidas
            </h2>
            <ul className="hoje-acoes__lista">
              {p.acoesRapidas.map((a) => (
                <li key={a.caminho}>
                  <Link href={a.caminho} className="hoje-acoes__acao">
                    <Desenho icone={{ pausa: "calendario", megafone: "megafone", recibo: "recibo", dinheiro: "dinheiro" }[a.icone] as IconeDoMenu} />
                    {a.texto}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {p.grafico && <GraficoDeVendas grafico={p.grafico} nomeAtual={nomeAtual} nomeAnterior={nomeAnterior} rodape={rodape} />}
      </div>

      <div className="hoje__baixo">
        {p.cozinha && (
          <Bloco id="cozinha" titulo="Cozinha agora" mais={links.producao ? { texto: "Produção", href: "/producao" } : undefined}>
            {p.cozinha.every((t) => t.pedidos === 0) ? (
              <p className="hor-vazio">Sem pedidos na cozinha agora.</p>
            ) : (
              <ul className="hoje-linhas">
                {p.cozinha.filter((t) => t.pedidos > 0).map((t) => (
                  <li key={t.tipoId} className="hoje-linha">
                    <Desenho icone={t.area === "cafeteria" ? "xicara" : "chama"} />
                    <span className="hoje-linha__nome">{t.nome}</span>
                    <span className="hoje-linha__apoio">{t.pedidos === 1 ? "1 pedido" : `${t.pedidos} pedidos`}</span>
                    <span className="hoje-linha__fim">{t.esperaS < 60 ? "agora" : minutos(t.esperaS)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        )}
        {p.origens && (
          <Bloco id="origens" titulo="Por origem" mais={links.historico ? { texto: "Histórico", href: "/historico" } : undefined}>
            {p.origens.length === 0 ? (
              <p className="hor-vazio">Nenhuma venda no período.</p>
            ) : (
              <ul className="hoje-linhas">
                {p.origens.map((o) => (
                  <li key={o.origem} className="hoje-linha" data-origem={o.origem}>
                    <Desenho icone={ICONE_DA_ORIGEM[o.origem]} />
                    <span className="hoje-linha__nome">{o.nome}</span>
                    {o.pedidos !== null && <span className="hoje-linha__apoio">{o.pedidos === 1 ? "1 pedido" : `${o.pedidos} pedidos`}</span>}
                    {o.valorCentavos !== null && <span className="hoje-linha__fim">{reais(o.valorCentavos)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        )}
        {p.caixas && (
          <Bloco id="caixas" titulo="Caixas abertos" mais={links.fechamentos ? { texto: "Fechamentos", href: "/fechamentos-do-caixa" } : undefined}>
            {p.caixas.length === 0 ? (
              <p className="hor-vazio">Nenhum caixa aberto agora.</p>
            ) : (
              <ul className="hoje-linhas">
                {p.caixas.map((c) => (
                  <li key={c.sessaoId} className="hoje-linha">
                    <Desenho icone="dinheiro" />
                    <span className="hoje-linha__nome">
                      {c.terminal}
                      <small>{c.operador}</small>
                      <small>Aberto às {hora(c.abertaEm, p.fuso)}</small>
                    </span>
                    <span className="hoje-linha__fim">
                      <SeloDeSituacao situacao="ok">Aberto</SeloDeSituacao>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        )}
        {p.sorveteria && <BlocoDaSorveteria s={p.sorveteria} periodo={p.periodo} />}
        {p.equipe && (
          <Bloco id="equipe" titulo="Quem está trabalhando" mais={links.funcionarios ? { texto: "Funcionários", href: "/funcionarios" } : undefined}>
            {p.equipe.length === 0 ? (
              <p className="hor-vazio">Ninguém no turno agora.</p>
            ) : (
              <ul className="hoje-equipe">
                {p.equipe.map((x) => (
                  <li key={x.usuarioId} className="hoje-pessoa">
                    <span className="hoje-pessoa__inicial" aria-hidden="true">
                      {x.nome.trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="hoje-pessoa__nome">
                      {x.nome}
                      <small>
                        {x.cargo}
                        {x.onde === "estacao" ? " (no tablet)" : ""}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        )}
      </div>
    </div>
  );
}
