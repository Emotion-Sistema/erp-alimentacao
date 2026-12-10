import { LUGARES_DA_LOJA } from "@erp/dominio/mesas";
import type { ServicoDeEmpresa } from "@erp/dominio/empresas";

/*
 * O que ainda fica no código do site (decisões 0040 e 0052).
 *
 * Desde a E25.4, os textos e as fotos de Início, Para empresas, páginas de serviço, Visite, Perguntas, Privacidade e os
 * Dados da casa (nome, endereço, contatos, menu) ficam no PAINEL DO SITE (Gestão, Conteúdo do site), com rascunho,
 * prévia, publicar e versões. O que estava aqui foi para lá como versão 1 (packages/dominio/src/site-cms-inicial.ts).
 *
 * Desde a E25.5 (decisão 0054), também Quem somos (história, missão, visão e valores), os textos do cardápio por
 * turno, a Agenda e os Avisos estão no painel. Aqui sobram só
 * - as regras, que não são texto: horários, prazos, consentimento, horário de resposta e a ligação de cada aba de
 *   pacotes e de cada página de serviço com o serviço do formulário.
 * O texto pode usar as marcas {nome}, {cidade}...: o site troca pelos Dados da casa do painel.
 */

/**
 * Vira `true` só quando o responsável confirmar as regras deste arquivo marcadas PROVISÓRIO (janela do almoço sem
 * horário no sistema, início da noite, ligação dos cartões "Um dia na casa"). Os textos agora estão no painel, com o
 * selo de provisório onde dependem do dono. A conferência antes de produção exige `true` e, no banco, nenhuma página no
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

// HIPÓTESE (a confirmar com o responsável): por quanto tempo os dados do pedido de orçamento ficam guardados.
// O mesmo prazo está na migração 0053 (coluna guardar_dados_ate). No painel: a marca {guarda_dos_dados}.
export const GUARDA_DOS_DADOS_DO_ORCAMENTO = "2 anos";

/* ------------------------------------------------------------------------------------------------
 * Cardápio por turno (E25.2): as regras. Os textos de cada turno, a ordem das categorias, as frases, as
 * fotos, os destaques e os escondidos estão no painel desde a E25.5 (Cardápio no site). Os produtos, as
 * categorias, o que acabou e o horário vêm do sistema (vitrine do banco), nunca daqui.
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

/** Foto da porta de categoria sem foto no painel e sem produto com foto (public/fotos). */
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
