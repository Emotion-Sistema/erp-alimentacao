/**
 * Configurações num lugar só (decisão 0042, parte 8). As telas de ajuste que estavam espalhadas viram seções de
 * uma tela só (`/configuracoes`). Isto é só o catálogo: que seção junta quais telas antigas e qual AÇÃO da matriz
 * cada uma pede. **A ação é a mesma que a tela antiga conferia**: nenhuma permissão muda. Cada gravação continua na
 * rota de sempre, que confere a permissão de novo no servidor.
 *
 * Sem banco: serve à página (servidor), à tela (navegador), ao menu e aos testes.
 */
import type { IconeDoMenu } from "./aplicativos";
import { CARGOS, NOME_DO_CARGO, pode, type Acao, type Cargo } from "./permissoes";

export const CODIGOS_DAS_SECOES = ["caixa", "loja", "cozinha", "cardapio", "loja-online", "motoboys", "totens", "aparelhos", "fiscal", "empresa"] as const;
export type CodigoDaSecao = (typeof CODIGOS_DAS_SECOES)[number];

export const CODIGOS_DAS_TELAS = ["caixa", "horarios", "turnos", "tipos-producao", "estacoes", "precos-site", "loja-online", "motoboys", "totens", "tvs", "tvs-pendrive", "aparelhos", "fiscal", "empresa"] as const;
export type CodigoDaTela = (typeof CODIGOS_DAS_TELAS)[number];

export type TelaDeConfiguracao = {
  codigo: CodigoDaTela;
  /** Nome da tela antiga (vira o subtítulo dentro da seção). */
  nome: string;
  /** Endereço antigo: continua funcionando e leva a esta seção e a este ponto. Nulo: tela que já nasceu aqui. */
  caminhoAntigo: string | null;
  /** A mesma ação que a página antiga conferia (`exige` da Casca). */
  acao: Acao;
};

export type SecaoDeConfiguracoes = {
  codigo: CodigoDaSecao;
  nome: string;
  icone: IconeDoMenu;
  telas: readonly TelaDeConfiguracao[];
};

export const SECOES_DE_CONFIGURACOES: readonly SecaoDeConfiguracoes[] = [
  {
    codigo: "caixa",
    nome: "Caixa",
    icone: "dinheiro",
    telas: [{ codigo: "caixa", nome: "Ajustes do caixa", caminhoAntigo: "/ajustes-do-caixa", acao: "caixa.configurar" }],
  },
  {
    codigo: "loja",
    nome: "Loja e horários",
    icone: "calendario",
    telas: [
      { codigo: "horarios", nome: "Horários de venda", caminhoAntigo: "/cadastros/horarios", acao: "cadastros.ver" },
      { codigo: "turnos", nome: "Turnos", caminhoAntigo: "/turnos", acao: "horarios.gerenciar" },
    ],
  },
  {
    codigo: "cozinha",
    nome: "Cozinha e previsão",
    icone: "chama",
    telas: [
      { codigo: "tipos-producao", nome: "Tipos de produção", caminhoAntigo: "/cadastros/tipos-producao", acao: "cadastros.ver" },
      { codigo: "estacoes", nome: "Estações", caminhoAntigo: "/estacoes", acao: "estacoes.ver" },
    ],
  },
  {
    codigo: "cardapio",
    nome: "Cardápio e site",
    icone: "livro",
    telas: [{ codigo: "precos-site", nome: "Preços no site", caminhoAntigo: "/site/precos", acao: "site.precos" }],
  },
  {
    // Loja online (E26 parte 1, decisão 0051): nasceu aqui, sem endereço antigo. Área e taxa por bairro, pedido mínimo,
    // frete grátis, limite por faixa e prazo a mais; a pausa e os horários do delivery são os de "Loja e horários".
    codigo: "loja-online",
    nome: "Loja online",
    icone: "entrega",
    telas: [{ codigo: "loja-online", nome: "Loja online", caminhoAntigo: null, acao: "delivery.configurar" }],
  },
  {
    // Pagamento dos motoboys (E29 parte 3, decisão 0073; H19 respondida em 24/12/2026: os sócios definem): a regra de quanto o motoboy recebe, em versões. Nasceu
    // aqui, sem endereço antigo. Só os sócios e o programador (motoboys.regra_pagamento) veem a seção.
    codigo: "motoboys",
    nome: "Motoboys",
    icone: "moto",
    telas: [{ codigo: "motoboys", nome: "Pagamento dos motoboys", caminhoAntigo: null, acao: "motoboys.regra_pagamento" }],
  },
  {
    // Totens de autoatendimento (decisão 0066, PR T1a): cadastrar, parear pelo código de uso único e revogar os aparelhos da
    // unidade. Nasceu aqui, sem endereço antigo. Só quem gerencia os totens (totens.gerenciar; H35: sócios, administrador e
    // programador) vê a seção.
    // As TVs de retirada (decisão 0077; ideia 28, PR 5a): cadastrar, parear pelo código e revogar as TVs de senhas da unidade,
    // ao lado dos totens (o mesmo aparelho da casa, no mesmo app). Só quem gerencia as TVs (tvs.gerenciar; H1 da 0077: os
    // mesmos do totem) vê a tela.
    codigo: "totens",
    nome: "Totens e TVs",
    icone: "tablet",
    telas: [
      { codigo: "totens", nome: "Totens de autoatendimento", caminhoAntigo: null, acao: "totens.gerenciar" },
      { codigo: "tvs", nome: "TVs de senhas", caminhoAntigo: null, acao: "tvs.gerenciar" },
      // As TVs de produtos (E34, decisão 0080): tocam um vídeo do pendrive, no USB da própria TV. A tela monta
      // o vídeo com as fotos dos produtos à venda. A mesma ação das TVs de senhas (quem cuida das TVs).
      { codigo: "tvs-pendrive", nome: "TVs de produtos (pendrive)", caminhoAntigo: null, acao: "tvs.gerenciar" },
    ],
  },
  {
    // Aparelho liberado pelo QR do sócio (decisão 0075): a lista dos aparelhos que entram na gestão, revogar, a chave "Exigir
    // aparelho liberado" e o QR para liberar um aparelho novo. Nasceu aqui, sem endereço antigo. Só quem gerencia os
    // aparelhos (aparelhos.gerenciar: sócios, administrador e programador; H2 aprovada em 26/12/2026) vê a seção.
    codigo: "aparelhos",
    nome: "Aparelhos",
    icone: "escudo",
    telas: [{ codigo: "aparelhos", nome: "Aparelhos liberados", caminhoAntigo: null, acao: "aparelhos.gerenciar" }],
  },
  {
    // Configuração fiscal da loja (E20 parte 1, decisão 0048): nasceu aqui, sem endereço antigo. Só quem muda
    // (fiscal.configurar: sócios e administrador; hipótese da 0048) vê a seção.
    codigo: "fiscal",
    nome: "Nota fiscal",
    icone: "documento",
    telas: [{ codigo: "fiscal", nome: "Configuração fiscal", caminhoAntigo: null, acao: "fiscal.configurar" }],
  },
  {
    // Dados da empresa (E31 PR 2, decisão 0082, H11): razão social, CNPJ e nome fantasia, que vão na capa do pacote contábil,
    // com o histórico. Nasceu aqui, sem endereço antigo. Quem cuida das configurações (configuracao.gerenciar: sócios,
    // administrador e programador) vê e muda.
    codigo: "empresa",
    nome: "Empresa",
    icone: "maleta",
    telas: [{ codigo: "empresa", nome: "Dados da empresa", caminhoAntigo: null, acao: "configuracao.gerenciar" }],
  },
];

export const TELAS_DE_CONFIGURACAO: readonly TelaDeConfiguracao[] = SECOES_DE_CONFIGURACOES.flatMap((s) => s.telas);

/** Quem tem qualquer uma destas ações abre a tela de Configurações (e vê o item no menu). */
export const ACOES_DAS_CONFIGURACOES: readonly Acao[] = [...new Set(TELAS_DE_CONFIGURACAO.map((t) => t.acao))];

export const ehSecao = (v: unknown): v is CodigoDaSecao => typeof v === "string" && (CODIGOS_DAS_SECOES as readonly string[]).includes(v);
export const ehTelaDeConfiguracao = (v: unknown): v is CodigoDaTela => typeof v === "string" && (CODIGOS_DAS_TELAS as readonly string[]).includes(v);

/** Seções que o cargo vê, cada uma só com as telas que ele já abria (seção sem tela some). */
export function secoesDoCargo(cargoAtivo: string | null | undefined): SecaoDeConfiguracoes[] {
  return SECOES_DE_CONFIGURACOES.map((s) => ({ ...s, telas: s.telas.filter((t) => pode(cargoAtivo, t.acao)) })).filter((s) => s.telas.length > 0);
}

export function secaoDaTela(tela: CodigoDaTela): SecaoDeConfiguracoes {
  return SECOES_DE_CONFIGURACOES.find((s) => s.telas.some((t) => t.codigo === tela))!;
}

/** Para onde vai o endereço antigo: a seção da tela e o ponto da tela dentro dela. */
export function enderecoDaTela(tela: CodigoDaTela): string {
  return `/configuracoes?secao=${secaoDaTela(tela).codigo}&tela=${tela}`;
}

/** Nomes dos cargos que têm a ação, na ordem da matriz ("Sócio investidor, Sócio gerente ou Administrador"). */
export function quemPode(acao: Acao): string {
  return emFrase(CARGOS.filter((c) => pode(c, acao)).map((c) => NOME_DO_CARGO[c]), "ou");
}

/** Nomes dos cargos de uma lista, numa frase ("Sócio investidor, Sócio gerente e Administrador"). */
export function nomesDosCargos(cargos: readonly Cargo[], junta: "e" | "ou" = "e"): string {
  return emFrase(cargos.map((c) => NOME_DO_CARGO[c]), junta);
}

function emFrase(nomes: string[], junta: string): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} ${junta} ${nomes[nomes.length - 1]}`;
}

/** Busca dentro das configurações: sem acento e sem diferença de maiúscula; todas as palavras precisam aparecer. */
export function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function blocoCombina(termo: string, ...textos: string[]): boolean {
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return true;
  const alvo = semAcento(textos.join(" "));
  return palavras.every((p) => alvo.includes(p));
}
