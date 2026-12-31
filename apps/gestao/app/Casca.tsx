import Link from "next/link";
import { banco } from "@erp/banco";
import {
  aplicativoPorCodigo,
  atalhoDaEstrela,
  menuAgrupadoDoCargo,
  podeVerItemDoMenu,
  PREFERENCIAS_DO_MENU_PADRAO,
  preferenciasDoMenu,
  usaMenuAgrupado,
  ITENS_DO_MENU_AGRUPADO,
  aplicativosDoCargo,
  itensDaBarra,
  itensVisiveis,
  NOME_DO_CARGO,
  pode,
  type Acao,
  type Aplicativo,
  type Ator,
} from "@erp/dominio";
import { CentralDeAvisos } from "./CentralDeAvisos";
import { LUGAR_DO_AVISO_DO_TURNO } from "./lugares-da-casca";
import { BuscaGeral } from "./BuscaGeral";
import { Retiradas } from "./Retiradas";
import { ChamadosDaMesa } from "./ChamadosDaMesa";
import { BotaoSair } from "./BotaoSair";
import { LimparPendenciasDeOutros } from "./LimparPendenciasDeOutros";
import { BotaoTelaCheia } from "./BotaoTelaCheia";
import { BotaoDaLetra, BotaoDoTema } from "./Preferencias";
import { minhasPreferencias } from "./preferencias-servidor";
import { entradaDoAplicativo } from "./aplicativos-ui";
import { ICONE_DO_APP } from "./icones-do-menu";
import { Menu } from "./Menu";
import { MenuDaGestao } from "./MenuDaGestao";
import { BarraDeBaixo } from "./BarraDeBaixo";
import { TrocarCargo } from "./TrocarCargo";
import { Relogio, TituloDaTela } from "./TopoDaTela";
import { formatarMatricula } from "@erp/dominio/matricula";

export function nomeDoCargo(codigo: string | null): string {
  return codigo
    ? ((NOME_DO_CARGO as Record<string, string>)[codigo] ?? codigo)
    : "Sem cargo";
}

/** Preferências do menu de quem está dentro; se o banco não responder, o menu abre completo. */
async function prefsDoMenu(usuarioId: number) {
  try {
    return await preferenciasDoMenu(banco(), usuarioId);
  } catch (e) {
    // O menu abre completo, mas a falha fica no registro do servidor (sem dado pessoal além do id).
    console.error(JSON.stringify({ nivel: "erro", mensagem: "preferências do menu", usuarioId, detalhe: (e as Error)?.message }));
    return PREFERENCIAS_DO_MENU_PADRAO;
  }
}

/**
 * Moldura das páginas internas: nome, cargo ativo sempre visível e menu.
 * O menu só ESCONDE o que o cargo não permite; quem decide é o servidor.
 * Quem usa a gestão inteira (sócios, administrador, gerente e supervisor) vê o menu agrupado (decisão
 * 0042); os aplicativos de função (caixa, atendente, cozinha, motoboy) continuam com o menu simples.
 */
export async function Casca({
  ator,
  exige,
  app,
  titulo,
  pai,
  children,
}: {
  ator: Ator;
  /** Ação que a tela pede. Uma lista: basta UMA delas (Configurações, decisão 0042 parte 8). */
  exige?: Acao | readonly Acao[];
  /** Código do aplicativo (catálogo do domínio). Sem ele, o menu lista os aplicativos do cargo. */
  app?: string;
  /**
   * Nome da tela no topo quando ela NÃO é um item do menu (ex.: Minha conta, Importar planilha, Alertas para quem não
   * tem o item). Tela que é item do menu mostra o nome do item (conferência final da decisão 0042: antes o topo dizia
   * "Início").
   */
  titulo?: string;
  /**
   * Endereço do item do menu a que esta tela pertence (ex.: a ficha aberta pertence a "/cadastros/fichas"): o topo mostra
   * o grupo dele (e, sem `titulo`, o nome dele) e o menu deixa o item aceso.
   */
  pai?: string;
  children: React.ReactNode;
}) {
  const permitido = !exige || (typeof exige === "string" ? pode(ator.cargoAtivo, exige) : exige.some((a) => pode(ator.cargoAtivo, a)));
  const preferencias = await minhasPreferencias();
  const pedido = app ? aplicativoPorCodigo(app) : undefined;
  const dosCargo = aplicativosDoCargo(ator.cargoAtivo);
  // Tela recusada: o menu é o do aplicativo de função da própria pessoa (nunca o menu vazio de um aplicativo que ela não
  // tem) e a barra de baixo do celular continua; o topo diz "Sem acesso" (conferência final da decisão 0042).
  const doCargo = pedido !== undefined && dosCargo.some((a) => a.codigo === pedido.codigo);
  const aplicativo = permitido || doCargo ? pedido : dosCargo.length === 1 ? dosCargo[0] : undefined;
  const links = aplicativo
    ? itensVisiveis(aplicativo, ator.cargoAtivo).map((i) => ({
        href: i.caminho,
        texto: i.texto,
        icone: i.icone,
        curto: i.curto,
      }))
    : dosCargo.map((a) => ({
        href: entradaDoAplicativo(a, ator.cargoAtivo),
        texto: a.nome,
        icone: ICONE_DO_APP[a.codigo] ?? ("painel" as const),
      }));
  const outros =
    aplicativo && dosCargo.length > 1
      ? [{ href: "/", texto: "Aplicativos" }]
      : [];
  const agrupado = usaMenuAgrupado(ator.cargoAtivo);
  const grupos = agrupado ? menuAgrupadoDoCargo(ator.cargoAtivo) : [];
  const prefsMenu = agrupado ? await prefsDoMenu(ator.usuarioId) : PREFERENCIAS_DO_MENU_PADRAO;
  // Título do topo: o nome do item no menu agrupado e, embaixo, o grupo dele (no lugar do aplicativo).
  const secoes = agrupado
    ? [
        ...grupos.flatMap((g) => g.itens.map((i) => ({ href: i.caminho, texto: i.texto, grupo: g.nome }))),
        ...links.map((l) => ({ ...l, grupo: aplicativo?.nome })),
      ]
    : links;
  const atalho = (c: string) => {
    const i = ITENS_DO_MENU_AGRUPADO.find((x) => x.caminho === c && podeVerItemDoMenu(ator.cargoAtivo, x));
    return i ? { caminho: i.caminho, texto: i.curto ?? i.texto, icone: i.icone } : undefined;
  };
  const estrela = agrupado ? atalhoDaEstrela(ator.cargoAtivo, []) : undefined;
  // Sem menu agrupado e sem aplicativo aberto, o celular não tem barra de baixo (o trilho só aparece no computador).
  const semMenuNoCelular = !agrupado && !aplicativo;
  return (
    <div
      className={`casca${agrupado ? " casca--agrupada" : ""}`}
      data-aparelho={aplicativo?.aparelho ?? "computador"}
      data-app={aplicativo?.codigo}
    >
      {/* As pendências de envio de outro operador saem da aba (L3 da revisão do PR 818). */}
      <LimparPendenciasDeOutros usuarioId={ator.usuarioId} />
      {agrupado ? (
        <MenuDaGestao
          grupos={grupos.map((g) => ({ codigo: g.codigo, nome: g.nome, icone: g.icone, itens: g.itens.map((i) => ({ caminho: i.caminho, texto: i.texto, icone: i.icone, curto: i.curto })) }))}
          preferencias={prefsMenu}
          alertas={atalho("/avisos") ?? { caminho: "/avisos", texto: "Alertas", icone: "sino" }}
          estrela={estrela ? { caminho: estrela.caminho, texto: estrela.curto ?? estrela.texto, icone: estrela.icone } : undefined}
          pai={permitido ? pai : undefined}
        />
      ) : (
        <Menu links={links} outros={outros} pai={permitido ? pai : undefined} />
      )}
      <div className="casca__coluna">
        <header className="casca__topo">
          <div className="casca__faixa">
            <Link
              href="/"
              className="casca__marca"
              aria-label="E-MOTION: início"
            >
              {/* Só no celular: no computador o símbolo fica no alto do trilho. */}
              <img
                src="/marca/simbolo.webp"
                alt=""
                width={256}
                height={158}
                className="casca__simbolo"
              />
            </Link>
            <TituloDaTela
              secoes={secoes}
              app={agrupado ? undefined : aplicativo?.nome}
              pessoa={ator.nome}
              matricula={formatarMatricula(ator.matricula)}
              cargo={nomeDoCargo(ator.cargoAtivo)}
              titulo={titulo}
              pai={pai}
              recusada={!permitido}
            />
            <div className="casca__lado">
              {/* Busca geral (decisão 0042, parte 3): Ctrl+K em qualquer tela; no celular, Buscar na barra de baixo. */}
              <BuscaGeral />
              <Relogio />
              <BotaoDoTema inicial={preferencias.tema} />
              <CentralDeAvisos />
              {/* A conta (trocar cargo, tela cheia, letra, minha conta, sair) abre no botão redondo:
                janela pequena no computador, gaveta de baixo no celular (decisão 0028). */}
              <button
                type="button"
                className="casca__conta-botao"
                popoverTarget="casca-conta"
                aria-label={`Conta de ${ator.nome}`}
              >
                <span aria-hidden="true">
                  {ator.nome.trim().charAt(0).toUpperCase()}
                </span>
              </button>
              <div
                id="casca-conta"
                popover="auto"
                className="casca__conta"
                aria-label="Conta"
              >
                <p className="casca__conta-titulo" aria-hidden="true">
                  {ator.nome}
                </p>
                {ator.matricula != null && (
                  <p className="casca__conta-matricula" data-testid="matricula-na-conta">
                    Matrícula {formatarMatricula(ator.matricula)}
                  </p>
                )}
                {ator.cargos.length > 1 && (
                  <TrocarCargo
                    ativo={ator.cargoAtivo ?? ""}
                    cargos={ator.cargos.map((c) => ({
                      valor: c,
                      texto: nomeDoCargo(c),
                    }))}
                  />
                )}
                <BotaoTelaCheia className="tela-cheia casca__link" />
                <BotaoDaLetra className="casca__link" inicial={preferencias.letra} />
                <Link href="/minha-conta" className="casca__link">
                  Minha conta
                </Link>
                {pode(ator.cargoAtivo, "loja_online.ligar_minha_conta") && (
                  <Link href="/minha-conta/loja-online" className="casca__link">
                    Ligar minha conta da loja online
                  </Link>
                )}
                <BotaoSair />
              </div>
            </div>
          </div>
          {/* Pedido pronto esperando alguém buscar (E15): faixa fixa no topo, para quem lança pedido. */}
          {pode(ator.cargoAtivo, "pedidos.lancar") && <Retiradas />}
          {/* Cliente da mesa (QR) pediu para confirmar o pedido (RC-20; 25/12/2026): faixa pequena, vibração curta, sem janela. */}
          {pode(ator.cargoAtivo, "pedidos.lancar") && <ChamadosDaMesa />}
        </header>
        {!agrupado && aplicativo && (
          <BarraDoAplicativo
            app={aplicativo}
            cargo={ator.cargoAtivo}
            dosCargo={dosCargo}
            pai={permitido ? pai : undefined}
          />
        )}
        <main className="casca__conteudo">
          {/* O aviso "Seu turno acabou" (CentralDeAvisos) aparece aqui, no começo do conteúdo. */}
          <div id={LUGAR_DO_AVISO_DO_TURNO} className="casca__aviso-do-turno" />
          {permitido ? (
            children
          ) : (
            <section className="casca__recusa" data-testid="tela-recusada">
              <h1>Seu cargo não permite esta tela</h1>
              {semMenuNoCelular ? (
                // Quem tem mais de um aplicativo e abriu uma tela de fora deles fica sem a barra de baixo no celular (não há
                // um aplicativo a mostrar): o caminho de volta é o início, com os aplicativos do cargo (segunda conferência).
                <>
                  <p>Se você precisa dela, peça ao gerente para ajustar seu cargo. As telas do seu cargo estão no início.</p>
                  <Link href="/" className="erp-botao erp-botao--secundario casca__recusa-voltar">
                    Voltar ao início
                  </Link>
                </>
              ) : (
                <p>
                  Se você precisa dela, peça ao gerente para ajustar seu cargo. As telas do seu cargo estão no menu.
                </p>
              )}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

/** Monta a barra de baixo do celular para o aplicativo aberto (só o que o cargo pode ver). */
function BarraDoAplicativo({
  app,
  cargo,
  dosCargo,
  pai,
}: {
  app: Aplicativo;
  cargo: string | null;
  dosCargo: Aplicativo[];
  pai?: string;
}) {
  const { naBarra, noMais } = itensDaBarra(app, cargo);
  const comoItem = (i: Aplicativo["itens"][number]) => ({
    href: i.caminho,
    texto: i.texto,
    icone: i.icone,
    curto: i.curto,
  });
  const principal =
    app.principal && pode(cargo, app.principal.acao)
      ? { href: app.principal.caminho, texto: app.principal.texto }
      : undefined;
  return (
    <BarraDeBaixo
      naBarra={naBarra.map(comoItem)}
      noMais={noMais.map(comoItem)}
      outrosApps={dosCargo
        .filter((a) => a.codigo !== app.codigo)
        .map((a) => ({ href: entradaDoAplicativo(a, cargo), texto: a.nome }))}
      principal={principal}
      pai={pai}
    />
  );
}
