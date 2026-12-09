import { LUGARES_DA_LOJA } from "@erp/dominio/mesas";
import type { ServicoDeEmpresa } from "@erp/dominio/empresas";

/*
 * O que ainda fica no código do site (decisões 0040 e 0052).
 *
 * Desde a E25.4, os textos e as fotos de Início, Para empresas, páginas de serviço, Visite, Perguntas, Privacidade e os
 * Dados da casa (nome, endereço, contatos, menu) ficam no PAINEL DO SITE (Gestão, Conteúdo do site), com rascunho,
 * prévia, publicar e versões. O que estava aqui foi para lá como versão 1 (packages/dominio/src/site-cms-inicial.ts).
 *
 * Aqui sobram:
 * - o conteúdo que vai para o painel na E25.5 (RC-07 §7): história, missão, visão e valores, e os textos do cardápio
 *   por turno. Continua PROVISÓRIO (marcado abaixo);
 * - as regras, que não são texto: horários, prazos, consentimento, horário de resposta e a ligação de cada aba de
 *   pacotes e de cada página de serviço com o serviço do formulário.
 * O texto pode usar as marcas {nome}, {cidade}...: o site troca pelos Dados da casa do painel.
 */

/**
 * Vira `true` só quando o responsável confirmar TODO o conteúdo deste arquivo. Ainda faltam (09/12/2026): a história
 * real e os textos do cardápio por turno. A conferência antes de produção exige `true` e, no banco, nenhuma página no
 * ar com o selo "provisório" (scripts/conferir-producao.mjs).
 */
export const CONTEUDO_CONFIRMADO = false;

/**
 * Lugares no salão: a soma das cadeiras do mapa de mesas do atendente (mesas e bancadas), calculada
 * do domínio, nunca digitada. Mudou o mapa das mesas, muda aqui sozinho. No painel: a marca {lugares}.
 */
export const LUGARES_NO_SALAO = LUGARES_DA_LOJA;

/** Um dia da semana: horário em "HH:MM"; sem horário = fechado. `codigo` é o nome que o Google entende. */
export type DiaDaSemana = {
  nome: string;
  curto: string;
  codigo: "Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday" | "Saturday" | "Sunday";
  abre: string | null;
  fecha: string | null;
};

/**
 * CONFIRMADO pelo responsável (06/12/2026), igual a cerebro/empresa/operacao.md e ao RC-09. Reserva: as
 * páginas do cardápio e o "Aberto agora" leem o horário do banco (cadastro da unidade, com feriados);
 * esta lista vale para o rodapé, a página Visite e os dados para o Google.
 */
export const SEMANA: DiaDaSemana[] = [
  { nome: "Segunda", curto: "Seg", codigo: "Monday", abre: null, fecha: null },
  { nome: "Terça", curto: "Ter", codigo: "Tuesday", abre: "10:00", fecha: "23:30" },
  { nome: "Quarta", curto: "Qua", codigo: "Wednesday", abre: "10:00", fecha: "23:30" },
  { nome: "Quinta", curto: "Qui", codigo: "Thursday", abre: "10:00", fecha: "23:30" },
  { nome: "Sexta", curto: "Sex", codigo: "Friday", abre: "09:00", fecha: "23:30" },
  { nome: "Sábado", curto: "Sáb", codigo: "Saturday", abre: "09:00", fecha: "23:30" },
  { nome: "Domingo", curto: "Dom", codigo: "Sunday", abre: "09:00", fecha: "23:30" },
];

/** "10:00" vira "10h"; "23:30" vira "23h30"; "09:00" vira "9h". */
export function hora(hhmm: string): string {
  const [h, m] = hhmm.split(":");
  return `${Number(h)}h${m === "00" ? "" : m}`;
}

/** Texto do horário de um dia: "10h às 23h30" ou "fechado". */
export function horarioDoDia(d: DiaDaSemana): string {
  return d.abre && d.fecha ? `${hora(d.abre)} às ${hora(d.fecha)}` : "fechado";
}

/**
 * Horário resumido, juntando dias seguidos com o mesmo horário: "Ter a qui 10h às 23h30",
 * "Sex a dom 9h às 23h30", "Segunda fechado". Dias abertos primeiro, fechados no fim.
 */
export function horarioResumido(): { dias: string; horario: string }[] {
  const grupos: DiaDaSemana[][] = [];
  for (const d of SEMANA) {
    const ultimo = grupos.at(-1);
    if (ultimo && horarioDoDia(ultimo[0]!) === horarioDoDia(d)) ultimo.push(d);
    else grupos.push([d]);
  }
  const linhas = grupos.map((g) => {
    const primeiro = g[0]!;
    const fim = g.at(-1)!;
    const dias =
      g.length === 1
        ? primeiro.nome
        : `${primeiro.curto} a ${fim.curto.toLowerCase()}`;
    return { dias, horario: horarioDoDia(primeiro), aberto: !!primeiro.abre };
  });
  return [...linhas.filter((l) => l.aberto), ...linhas.filter((l) => !l.aberto)].map(
    ({ dias, horario }) => ({ dias, horario }),
  );
}

// PROVISÓRIO: a história real vem depois (06/12/2026). Até lá, só descreve a casa, sem fatos. Vai ao painel na E25.5.
export const HISTORIA = {
  titulo: "Café, almoço e brasa no mesmo balcão",
  resumo: "A {nome} é uma casa em {cidade} com café, almoço e brasa no mesmo balcão.",
  abertura: "Na {nome}, o café, o almoço e a brasa dividem o mesmo balcão, do começo ao fim do dia.",
};

// PROVISÓRIO: confirmar com o responsável. Vai ao painel na E25.5.
export const VALORES_DA_CASA = [
  { titulo: "Feito aqui", texto: "Pão de queijo, blend do hambúrguer e molhos preparados na nossa cozinha." },
  { titulo: "Brasa de verdade", texto: "Carne no ponto que você pediu, do executivo ao hambúrguer." },
  { titulo: "Cara de casa", texto: "Atendimento de quem lembra o seu pedido." },
];

// PROVISÓRIO: confirmar com o responsável. Vai ao painel na E25.5.
export const MISSAO_VISAO_VALORES = {
  missao:
    "Servir comida feita com cuidado, do café ao jantar, e fazer cada pessoa se sentir em casa.",
  visao: "Ser a casa preferida de Juiz de Fora para comer bem em qualquer hora do dia.",
  valores: [
    "Respeito a quem atende e a quem é atendido",
    "Ingrediente bom e receita certa",
    "Pontualidade",
    "Transparência",
  ],
};

/** Descrições para o Google das páginas que ainda não estão no painel (vão na E25.5). */
// PROVISÓRIO: confirmar com o responsável
export const DESCRICOES = {
  quemSomos: "Quem somos: a {nome}, com café, almoço e brasa no mesmo balcão em {cidade}.",
  cardapio: "Cardápio da {nome} em {cidade}: café, almoço, executivos, hambúrgueres na brasa e porções.",
};

// HIPÓTESE (a confirmar com o responsável): por quanto tempo os dados do pedido de orçamento ficam guardados.
// O mesmo prazo está na migração 0053 (coluna guardar_dados_ate). No painel: a marca {guarda_dos_dados}.
export const GUARDA_DOS_DADOS_DO_ORCAMENTO = "2 anos";

/** Nota pequena embaixo dos textos da história, enquanto não forem confirmados. Some quando vier o texto real. */
// PROVISÓRIO: confirmar com o responsável
export const NOTA_DE_TEXTO_PROVISORIO = "Texto provisório.";

/* ------------------------------------------------------------------------------------------------
 * Cardápio por turno (E25.2, entrada "2 Agora" do protótipo v20). Tudo PROVISÓRIO: textos e ordem
 * vieram do protótipo e são hipótese até o responsável confirmar. Os produtos, as categorias, o que
 * acabou e o horário vêm do sistema (vitrine do banco), nunca daqui. Vai ao painel na E25.5.
 * ---------------------------------------------------------------------------------------------- */

export type Turno = "manha" | "almoco" | "tarde" | "noite" | "fechado";

/** Endereço (slug) da categoria do almoço do dia: só aparece no turno do almoço. */
export const CATEGORIA_DO_ALMOCO = "almoco";

// PROVISÓRIO: janela do almoço quando a categoria não tem horário próprio no sistema (RC-09).
export const ALMOCO_PADRAO = { inicio: "11:00", fim: "15:00" };

// PROVISÓRIO: a partir desta hora é "noite" (o sistema não tem esse corte).
export const INICIO_DA_NOITE = "18:00";

/** Aviso "Cozinha fecha em N min" (P5) aparece nesta janela antes do último pedido. */
export const AVISO_DA_COZINHA_MINUTOS = 40;

// PROVISÓRIO: textos da faixa do turno.
export const TURNOS: Record<Turno, { saudacao: string; titulo: string; texto: string; categoria: string; botao: string; maisPedidos: string; foto: string }> = {
  manha: {
    saudacao: "Bom dia! O café está saindo.",
    titulo: "Para a manhã",
    texto: "Pão de queijo saindo do forno e café moído na hora.",
    categoria: "cafeteria",
    botao: "Ver a cafeteria",
    maisPedidos: "Mais pedidos de manhã",
    foto: "cappuccino",
  },
  almoco: {
    saudacao: "Boa tarde! O almoço está servido.",
    titulo: "Hoje no almoço",
    texto: "Pratos do dia escolhidos pela cozinha, para o horário corrido.",
    categoria: "almoco",
    botao: "Ver o almoço de hoje",
    maisPedidos: "Mais pedidos no almoço",
    foto: "strogonoff",
  },
  tarde: {
    saudacao: "Boa tarde! Hora da pausa.",
    titulo: "Café da tarde",
    texto: "Cappuccino, torta e o sorvete da 60 Sabores para dar uma pausa no dia.",
    categoria: "cafeteria",
    botao: "Ver a cafeteria",
    maisPedidos: "Mais pedidos à tarde",
    foto: "torta-chocolate-sorvete",
  },
  noite: {
    saudacao: "Boa noite! A brasa está acesa.",
    titulo: "Para a noite",
    texto: "Hambúrguer na brasa, porções para dividir e bebida gelada.",
    categoria: "hamburgueres",
    botao: "Ver os hambúrgueres",
    maisPedidos: "Mais pedidos à noite",
    foto: "cheddar-emotion-bacon",
  },
  fechado: {
    saudacao: "Estamos descansando.",
    titulo: "Veja o cardápio com calma",
    texto: "Agora a casa está fechada. Olhe tudo com calma e venha quando abrirmos.",
    categoria: "hamburgueres",
    botao: "Ver os hambúrgueres",
    maisPedidos: "Os mais pedidos da casa",
    foto: "suco-4",
  },
};

// PROVISÓRIO: as 3 categorias grandes de cada turno, na ordem (categoria que não existir é pulada).
export const PRIORIDADE_DO_TURNO: Record<Turno, string[]> = {
  manha: ["cafeteria", "bebidas", "sobremesas"],
  almoco: ["almoco", "executivos", "bebidas"],
  tarde: ["cafeteria", "sobremesas", "sorvetes"],
  noite: ["hamburgueres", "porcoes", "bar"],
  fechado: ["hamburgueres", "executivos", "cafeteria"],
};

// PROVISÓRIO
export const TITULO_DO_TURNO: Record<Turno, string> = {
  manha: "Combina com a manhã",
  almoco: "Combina com o almoço",
  tarde: "Combina com a tarde",
  noite: "Combina com a noite",
  fechado: "Os favoritos da casa",
};

// PROVISÓRIO: frase de cada categoria nas portas do cardápio (sem frase: usa a descrição do cadastro).
export const FRASE_DA_CATEGORIA: Record<string, string> = {
  almoco: "Pratos do dia, no horário do almoço.",
  executivos: "Pratos completos, servidos o dia todo.",
  hamburgueres: "Hambúrguer na brasa, com batata.",
  porcoes: "Para dividir na mesa.",
  cafeteria: "Café moído na hora, pão de queijo e salgados.",
  sobremesas: "Tortas da casa, fatia generosa.",
  bebidas: "Sucos, refrigerantes e água.",
  bar: "Caipirinhas e drinks. Maiores de 18.",
  salgados: "Salgados assados e fritos.",
};

// PROVISÓRIO: nome curto da categoria nas abas (sem nome curto: o nome do cadastro).
export const NOME_CURTO_DA_CATEGORIA: Record<string, string> = {
  almoco: "Almoço do dia",
  hamburgueres: "Hambúrgueres",
  bar: "Bar +18",
};

// PROVISÓRIO: foto da porta de cada categoria quando nenhum produto dela tem foto (public/fotos).
export const FOTO_DA_CATEGORIA: Record<string, string> = {
  almoco: "strogonoff",
  executivos: "picanha-executivo",
  hamburgueres: "cheddar-emotion-bacon",
  porcoes: "trio-mineiro",
  cafeteria: "cappuccino",
  sobremesas: "torta-red-velvet",
  bebidas: "suco-4",
  bar: "limonada-suica",
  salgados: "cafe-2",
};
export const FOTO_PADRAO_DA_CATEGORIA = "cafe-3";

/** Ligação de cada cartão "Um dia na casa" (painel, Início) com uma categoria e um turno (para o selo "Agora"). */
// PROVISÓRIO
export const CATEGORIA_DOS_MOMENTOS: { categoria: string; turnos: Turno[] }[] = [
  { categoria: "cafeteria", turnos: ["manha", "tarde"] },
  { categoria: "almoco", turnos: ["almoco"] },
  { categoria: "hamburgueres", turnos: ["noite"] },
];

/* ------------------------------------------------------------------------------------------------
 * Para empresas: as regras (os textos e as fotos estão no painel). Para empresas NUNCA mostra preço
 * (decisão 0040 item 4): o valor vai na proposta.
 * ---------------------------------------------------------------------------------------------- */

/** Cada aba de pacotes do painel (Para empresas) com o serviço que ela marca no formulário. */
export const ABAS_DE_PACOTES = [
  { codigo: "coffee", servico: "coffee_break" },
  { codigo: "almoco", servico: "almoco" },
  { codigo: "noite", servico: "noite" },
] as const satisfies readonly { codigo: string; servico: ServicoDeEmpresa }[];
export type CodigoDaAba = (typeof ABAS_DE_PACOTES)[number]["codigo"];

/** O ícone de cada um dos 3 serviços (na ordem do painel: coffee break, almoço, noite). */
export const ICONES_DOS_SERVICOS = ["cafe", "prato", "mesa"] as const;

/** As páginas de serviço (P9): endereço, página do painel, serviço do formulário, aba de pacotes e imagem de compartilhar. */
export const PAGINAS_DE_SERVICO = [
  { caminho: "/para-empresas/coffee-break", chave: "coffee-break", servico: "coffee_break", pacotes: "coffee", imagem: "para-empresas" },
  { caminho: "/para-empresas/almoco-corporativo", chave: "almoco-corporativo", servico: "almoco", pacotes: "almoco", imagem: "para-empresas" },
  { caminho: "/para-empresas/eventos", chave: "eventos", servico: "noite", pacotes: "noite", imagem: "para-empresas" },
] as const satisfies readonly { caminho: string; chave: string; servico: ServicoDeEmpresa; pacotes: CodigoDaAba; imagem: string }[];
export type PaginaDeServico = (typeof PAGINAS_DE_SERVICO)[number];

/**
 * P10: antecedência pedida para cada serviço, em dias. HIPÓTESE do responsável (protótipo v19): coffee
 * break e almoço com 2 dias, noite no salão com 7. O formulário avisa quando a data escolhida fica antes
 * disso (o pedido é aceito do mesmo jeito) e o pedido guarda o prazo usado. No painel: {prazo_coffee_break}...
 */
// PROVISÓRIO
export const PRAZOS_DE_ANTECEDENCIA: Record<ServicoDeEmpresa, number> = {
  coffee_break: 2,
  almoco: 2,
  noite: 7,
  recorrente: 2,
  outro: 2,
};

/**
 * Texto do consentimento do formulário (LGPD). Fica gravado igual no pedido, com a data. Mudou o texto?
 * Os pedidos antigos guardam o texto que a pessoa aceitou na época. O banco só aceita textos da lista
 * `empresa_consentimento` (migração 0053): por isso fica aqui, e não no painel.
 */
// PROVISÓRIO: revisar com o responsável
export const CONSENTIMENTO_DO_ORCAMENTO =
  "Aceito ser contatado sobre este orçamento pelo WhatsApp ou e-mail informados e li a política de privacidade.";

/**
 * Horário em que a casa responde os pedidos de orçamento. HIPÓTESE: horário comercial de segunda a sábado,
 * das 9h às 18h. Dentro dele: "Respondemos hoje até as 18h"; fora: no próximo dia de atendimento.
 */
// PROVISÓRIO
export const HORARIO_DE_RESPOSTA = { dias: [1, 2, 3, 4, 5, 6], inicio: "09:00", fim: "18:00" };
