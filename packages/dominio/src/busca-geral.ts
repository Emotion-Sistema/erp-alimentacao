/**
 * Busca geral da gestão (decisão 0042, layout novo, parte 3): uma caixa que acha telas, produtos, fichas
 * técnicas, pedidos, pessoas e ações. Roda no servidor, com a permissão conferida por grupo de resultado:
 * - telas: só as do menu do cargo (o agrupado ou o do aplicativo de função), as mesmas que ele abre;
 * - produtos e fichas técnicas: `cadastros.ver` (a ação das telas Produtos e Fichas técnicas);
 * - pedidos e comandas por número ou mesa: a mesma regra do Histórico (`buscarPedidos`): quem vê todos vê a
 *   loja, o supervisor só o salão, o atendente só os que atendeu;
 * - pessoas: `usuarios.ver` (a tela Funcionários), só gente com cargo na unidade;
 * - ações: só as que já existem numa tela e que o cargo pode fazer.
 * Nenhum resultado leva valor em dinheiro, custo, login ou dado de acesso. Termo de 1 a 60 letras (com 1
 * letra, só telas e ações), até 5 por grupo e 25 no total, e até 60 buscas por minuto por pessoa.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { APLICATIVOS, itensVisiveis } from "./aplicativos";
import { exigirQuemEntrou } from "./avisos";
import {
  acoesDaBuscaDoCargo,
  BUSCAS_POR_MINUTO,
  combinaComBusca,
  MAXIMO_DE_RESULTADOS,
  NOME_DO_GRUPO_DA_BUSCA,
  normalizarBusca,
  numerosDaBusca,
  POR_GRUPO,
  TERMO_MAXIMO,
  TERMO_MINIMO_NO_BANCO,
  type GrupoDaBusca,
  type RespostaDaBusca,
  type ResultadoDaBusca,
} from "./busca-geral-comum";
import { ErroDeRegra } from "./erros";
import { limitarRequisicoes } from "./mesa-qr";
import { enderecoDaTela, secoesDoCargo, type CodigoDaTela } from "./configuracoes-comum";
import { ITENS_DO_MENU_AGRUPADO, podeVerItemDoMenu, usaMenuAgrupado } from "./menu-da-gestao";
import { NOME_DA_SITUACAO_DO_HISTORICO, NOME_DO_CANAL_DO_HISTORICO, type PedidoDoHistorico } from "./pedidos-comum";
import { buscarPedidos } from "./pedidos-historico";
import { NOME_DO_CARGO, pode, type Cargo } from "./permissoes";
import type { Ator } from "./sessao";

export * from "./busca-geral-comum";

const esquema = z
  .object({
    q: z
      .string({ error: "Digite o que procura." })
      .transform((v) => v.replace(/\p{Cc}/gu, " ").trim())
      .pipe(z.string().min(1, "Digite o que procura.").max(TERMO_MAXIMO, `Digite até ${TERMO_MAXIMO} letras.`)),
  })
  .strict();

/** Sem acento e minúsculo, no banco (sem a extensão unaccent): o mesmo que `normalizarBusca`. */
const semAcento = (coluna: ReturnType<typeof sql>) => sql`translate(lower(${coluna}), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')`;
/** Cada palavra do termo aparece na coluna (LIKE sem curinga do usuário). */
function todasAsPalavras(coluna: ReturnType<typeof sql>, termo: string) {
  const palavras = normalizarBusca(termo).split(" ").filter(Boolean).slice(0, 6);
  return sql.join(
    palavras.map((p) => sql`${semAcento(coluna)} LIKE ${`%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`),
    sql` AND `,
  );
}

/**
 * Telas do menu do cargo, as mesmas que ele vê no menu (o agrupado, ou o do aplicativo de função: atendente,
 * caixa, cozinha, motoboy), sem repetir endereço. O nome do aplicativo vai no detalhe e também é procurado
 * (a cozinheira acha "Produção" e vê a Visão geral).
 */
export function telasDoCargo(cargo: string): ResultadoDaBusca[] {
  if (usaMenuAgrupado(cargo))
    return ITENS_DO_MENU_AGRUPADO.filter((i) => podeVerItemDoMenu(cargo, i)).map((i) => ({ chave: `tela:${i.caminho}`, titulo: i.texto, detalhe: null, caminho: i.caminho, icone: i.icone }));
  const vistos = new Set<string>();
  return APLICATIVOS.flatMap((a) =>
    itensVisiveis(a, cargo)
      .filter((i) => !vistos.has(i.caminho) && vistos.add(i.caminho))
      .map((i) => ({ chave: `tela:${i.caminho}`, titulo: i.texto, detalhe: a.nome, caminho: i.caminho, icone: i.icone })),
  );
}

/** Outros jeitos de pedir cada tela de Configurações (os nomes de antes e o que tem nela). */
const PALAVRAS_DA_CONFIGURACAO: Readonly<Record<CodigoDaTela, string>> = {
  caixa: "ajustes caixa limite gaveta tolerancia fechamento terminais terminal lista inicio turno desconto funcionario",
  horarios: "horarios venda horario loja delivery abrir fechar semana datas especiais feriado pausa pausar",
  turnos: "turnos turno equipe margem troca",
  "tipos-producao": "tipos producao tipo capacidade previsao tempo estimativa",
  estacoes: "estacoes estacao tablet tablets cozinha",
  "precos-site": "precos preco site cardapio online",
  // Loja online (E26 parte 1, decisão 0051).
  "loja-online": "loja online delivery entrega bairro bairros taxa frete gratis pedido minimo limite faixa prazo area retirada pausar",
  // Pagamento dos motoboys (E29 parte 3, decisão 0073).
  motoboys: "motoboy motoboys pagamento pagar regra valor entrega diaria bairro prestacao contas",
  // Totens de autoatendimento (decisão 0066, PR T1a).
  totens: "totem totens autoatendimento aparelho parear pareamento codigo revogar quiosque",
  // TVs de senhas (decisão 0077, PR 5a do plano da senha).
  tvs: "tv tvs televisao painel senha senhas retirada pronto preparando parear pareamento codigo revogar",
  // TVs de produtos: o vídeo do pendrive (E34, decisão 0080).
  "tvs-pendrive": "tv tvs televisao pendrive usb video videos produto produtos fotos foto propaganda midia cardapio salao",
  // Aparelhos liberados pelo QR do sócio (decisão 0075).
  aparelhos: "aparelho aparelhos celular tablet computador liberar liberado qr revogar exigir seguranca entrada",
  // Configuração fiscal (E20 parte 1, decisão 0048).
  fiscal: "nota notas fiscal fiscais nfce emissor regime serie numeracao numero cancelamento prazo homologacao",
  // Dados da empresa da capa do pacote contábil (E31 PR 2, decisão 0082).
  empresa: "empresa razao social cnpj nome fantasia dados contabil contador pacote capa",
};

/** Um atalho da busca: uma tela que não é item do menu, com outras palavras que também a acham. */
type Atalho = ResultadoDaBusca & { palavras: string };

/**
 * Telas que não são item do menu, mas que a pessoa procura pelo nome (conferência final da decisão 0042): as seis telas
 * que viraram seções de Configurações (pelo nome antigo: "turnos", "estações", "preços no site"...), a aba Cargos de
 * Funcionários ("cargos", "permissões") e Minha conta. **A mesma permissão da tela de destino:** cada tela de
 * Configurações só para quem a vê lá (`secoesDoCargo`, a ação da tela antiga), Cargos com `usuarios.ver` (a de
 * Funcionários) e Minha conta para qualquer pessoa com cargo.
 */
export function atalhosDoCargo(cargo: string): Atalho[] {
  const atalhos: Atalho[] = secoesDoCargo(cargo).flatMap((s) =>
    s.telas.map((t) => ({
      chave: `tela:${enderecoDaTela(t.codigo)}`,
      titulo: t.nome,
      detalhe: `Em Configurações, ${s.nome}`,
      caminho: enderecoDaTela(t.codigo),
      icone: "engrenagem" as const,
      palavras: `configuracoes ${PALAVRAS_DA_CONFIGURACAO[t.codigo]}`,
    })),
  );
  if (pode(cargo, "usuarios.ver"))
    atalhos.push({
      chave: "tela:/funcionarios?aba=cargos",
      titulo: "Cargos",
      detalhe: "Em Funcionários: o que cada cargo pode fazer",
      caminho: "/funcionarios?aba=cargos",
      icone: "pessoas",
      palavras: "cargos permissoes permissao pode fazer acesso",
    });
  atalhos.push({ chave: "tela:/minha-conta", titulo: "Minha conta", detalhe: "Seus dados e o seu código da cozinha", caminho: "/minha-conta", icone: "pessoas", palavras: "meus dados meu codigo conta" });
  // Ligar minha conta da loja online (decisão 0061): com a ação da tela.
  if (pode(cargo, "loja_online.ligar_minha_conta"))
    atalhos.push({
      chave: "tela:/minha-conta/loja-online",
      titulo: "Ligar minha conta da loja online",
      detalhe: "O código de uso único do desconto de funcionário",
      caminho: "/minha-conta/loja-online",
      icone: "pessoas",
      palavras: "loja online delivery desconto funcionario codigo ligar conta",
    });
  return atalhos;
}

async function produtos(db: Banco, termo: string): Promise<ResultadoDaBusca[]> {
  const r = await sql<{ id: number; nome: string; categoria: string; ativo: boolean }>`
    SELECT p.id, p.nome, c.nome AS categoria, p.ativo AND c.ativo AS ativo FROM produto p JOIN categoria c ON c.id = p.categoria_id
    WHERE ${todasAsPalavras(sql`p.nome`, termo)}
    ORDER BY (p.ativo AND c.ativo) DESC, length(p.nome), p.nome LIMIT ${POR_GRUPO}`.execute(db);
  return r.rows.map((x) => ({
    chave: `produto:${x.id}`,
    titulo: x.nome,
    detalhe: x.ativo ? x.categoria : `${x.categoria} · desativado`,
    caminho: "/cadastros/produtos",
    icone: "xicara",
  }));
}

async function fichas(db: Banco, termo: string): Promise<ResultadoDaBusca[]> {
  const nome = sql`CASE f.tipo WHEN 'produto' THEN p.nome WHEN 'tamanho' THEN pt.nome || ' ' || t.nome WHEN 'adicional' THEN ad.nome ELSE f.nome END`;
  const r = await sql<{ id: number; nome: string; tipo: string }>`
    SELECT f.id, ${nome} AS nome, f.tipo FROM ficha f
    LEFT JOIN produto p ON p.id = f.produto_id
    LEFT JOIN produto_tamanho t ON t.id = f.tamanho_id LEFT JOIN produto pt ON pt.id = t.produto_id
    LEFT JOIN adicional ad ON ad.id = f.adicional_id
    WHERE f.ativo AND ${todasAsPalavras(nome, termo)}
    ORDER BY length(${nome}), ${nome} LIMIT ${POR_GRUPO}`.execute(db);
  const TIPO: Record<string, string> = { produto: "Ficha do produto", tamanho: "Ficha do tamanho", adicional: "Ficha do adicional", preparo: "Preparo" };
  return r.rows.map((x) => ({ chave: `ficha:${x.id}`, titulo: x.nome, detalhe: TIPO[x.tipo] ?? null, caminho: `/cadastros/fichas/${x.id}`, icone: "receita" }));
}

async function pessoas(db: Banco, unidadeId: number, termo: string): Promise<ResultadoDaBusca[]> {
  const r = await sql<{ id: number; nome: string; cargos: string[] }>`
    SELECT u.id, u.nome, array_agg(DISTINCT up.perfil_codigo ORDER BY up.perfil_codigo) AS cargos
    FROM usuario u JOIN usuario_perfil up ON up.usuario_id = u.id AND up.unidade_id = ${unidadeId} AND up.removido_em IS NULL
    WHERE u.ativo AND ${todasAsPalavras(sql`u.nome`, termo)}
    GROUP BY u.id, u.nome ORDER BY u.nome LIMIT ${POR_GRUPO}`.execute(db);
  return r.rows.map((x) => ({
    chave: `pessoa:${x.id}`,
    titulo: x.nome,
    detalhe: x.cargos.map((c) => NOME_DO_CARGO[c as Cargo] ?? c).join(", "),
    caminho: "/funcionarios",
    icone: "pessoas",
  }));
}

/** Pedidos por número (qualquer dia) ou por mesa (hoje), com a regra do Histórico. Sem valor. */
async function pedidos(db: Banco, ator: Ator, termo: string): Promise<ResultadoDaBusca[]> {
  const n = numerosDaBusca(termo);
  if (n.pedido === null && n.mesa === null) return [];
  const achados = new Map<number, PedidoDoHistorico>();
  try {
    if (n.pedido !== null) for (const p of (await buscarPedidos(db, ator, { numero: n.pedido })).pedidos) achados.set(p.id, p);
    if (n.mesa !== null) for (const p of (await buscarPedidos(db, ator, { mesa: n.mesa })).pedidos) achados.set(p.id, p);
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "dados_invalidos") return [];
    throw e;
  }
  return [...achados.values()].slice(0, POR_GRUPO).map((p) => ({
    chave: `pedido:${p.id}`,
    titulo: `Pedido ${p.id}`,
    detalhe: `${p.rotulo} · ${NOME_DO_CANAL_DO_HISTORICO[p.canal]} · ${NOME_DA_SITUACAO_DO_HISTORICO[p.situacao]}`,
    caminho: `/historico/${p.id}`,
    icone: "recibo",
  }));
}

/**
 * Busca de quem está vendo, no cargo ativo. Qualquer pessoa que entrou; cada grupo só com a permissão dele.
 * `dados`: { q: "termo" }.
 */
export async function buscarNaGestao(db: Banco, ator: Ator | null, dados: unknown): Promise<RespostaDaBusca> {
  const quem = await exigirQuemEntrou(db, ator, "busca.geral");
  const p = esquema.safeParse(dados ?? {});
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const termo = p.data.q;
  await limitarRequisicoes(db, [{ chave: `busca:${quem.usuarioId}`, maximo: BUSCAS_POR_MINUTO }]);
  const cargo = quem.cargoAtivo;
  if (!cargo) return { termo, grupos: [] };
  const noBanco = normalizarBusca(termo).length >= TERMO_MINIMO_NO_BANCO || /^\d+$/.test(termo);
  const verCadastros = noBanco && pode(cargo, "cadastros.ver");
  const verPedidos = noBanco && (pode(cargo, "pedidos.ver_todos") || pode(cargo, "pedidos.ver_proprios")) && !!quem.unidadeId;
  const verPessoas = noBanco && pode(cargo, "usuarios.ver") && !!quem.unidadeId;

  const [prod, fich, ped, pess] = await Promise.all([
    verCadastros ? produtos(db, termo) : [],
    verCadastros ? fichas(db, termo) : [],
    verPedidos ? pedidos(db, quem, termo) : [],
    verPessoas ? pessoas(db, quem.unidadeId!, termo) : [],
  ]);
  const porGrupo: Record<GrupoDaBusca, ResultadoDaBusca[]> = {
    telas: [
      ...telasDoCargo(cargo).filter((t) => combinaComBusca(`${t.titulo} ${t.detalhe ?? ""}`, termo)),
      ...atalhosDoCargo(cargo)
        .filter((t) => combinaComBusca(`${t.titulo} ${t.detalhe ?? ""} ${t.palavras}`, termo))
        .map((t): ResultadoDaBusca => ({ chave: t.chave, titulo: t.titulo, detalhe: t.detalhe, caminho: t.caminho, icone: t.icone })),
    ].slice(0, POR_GRUPO),
    produtos: prod,
    fichas: fich,
    pedidos: ped,
    pessoas: pess,
    acoes: acoesDaBuscaDoCargo(cargo)
      .filter((a) => combinaComBusca(`${a.texto} ${a.palavras}`, termo))
      .slice(0, POR_GRUPO)
      .map((a) => ({ chave: `acao:${a.texto}`, titulo: a.texto, detalhe: null, caminho: a.caminho, icone: a.icone })),
  };
  let restam = MAXIMO_DE_RESULTADOS;
  const grupos: RespostaDaBusca["grupos"] = [];
  // Ordem da tela aprovada: o que se procura mais (produtos e pedidos) antes das telas e das ações.
  for (const codigo of ["produtos", "fichas", "pedidos", "pessoas", "telas", "acoes"] as const) {
    const itens = porGrupo[codigo].slice(0, restam);
    restam -= itens.length;
    if (itens.length) grupos.push({ codigo, nome: NOME_DO_GRUPO_DA_BUSCA[codigo], itens });
  }
  return { termo, grupos };
}
