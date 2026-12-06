/*
 * Conteúdo do site num arquivo só (decisão 0040). Tudo aqui é PROVISÓRIO: veio do protótipo aprovado
 * (rodada 2, versão 20) e precisa ser confirmado pelo responsável. Depois passa para o painel do site
 * (CMS, E25.4 e E25.5). Mudou um dado da casa? Mude só aqui: as páginas, o rodapé, o mapa do site e os
 * dados para o Google leem deste arquivo.
 */

// PROVISÓRIO: confirmar com o responsável
export const NOME = "E-MOTION";

// PROVISÓRIO: confirmar com o responsável
export const ENDERECO = {
  rua: "Rua de Exemplo, 123",
  bairro: "Centro",
  cidade: "Juiz de Fora",
  estado: "MG",
  pais: "BR",
};

/** "Rua de Exemplo, 123, Centro, Juiz de Fora (MG)" */
export const ENDERECO_EM_UMA_LINHA = `${ENDERECO.rua}, ${ENDERECO.bairro}, ${ENDERECO.cidade} (${ENDERECO.estado})`;

/** Abre o Google Maps em nova aba, só quando a pessoa toca (nenhum mapa carrega sozinho). */
export const LINK_DO_MAPA = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  `${NOME}, ${ENDERECO.rua}, ${ENDERECO.bairro}, ${ENDERECO.cidade} - ${ENDERECO.estado}`,
)}`;

// PROVISÓRIO: confirmar com o responsável
export const WHATSAPP = {
  /** Como aparece na tela. */
  texto: "(32) 90000-0000",
  /** Só dígitos, com 55 do Brasil, para o link wa.me. */
  numero: "5532900000000",
};
export const LINK_DO_WHATSAPP = `https://wa.me/${WHATSAPP.numero}`;

// PROVISÓRIO: confirmar com o responsável
export const EMAIL = "contato@emotionjf.com.br";

// PROVISÓRIO: confirmar com o responsável
export const INSTAGRAM = {
  usuario: "@emotionjf",
  link: "https://www.instagram.com/emotionjf/",
};

// PROVISÓRIO: confirmar com o responsável (ano de abertura e lugares no salão)
export const ANO_DE_ABERTURA = 2019;
export const LUGARES_NO_SALAO = 60;

/** Um dia da semana: horário em "HH:MM"; sem horário = fechado. `codigo` é o nome que o Google entende. */
export type DiaDaSemana = {
  nome: string;
  curto: string;
  codigo: "Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday" | "Saturday" | "Sunday";
  abre: string | null;
  fecha: string | null;
};

// PROVISÓRIO: confirmar com o responsável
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

// PROVISÓRIO: confirmar com o responsável
export const FRASE_DA_CASA = "Coffee, Grill, Express. Café, almoço e hambúrguer na brasa em Juiz de Fora (MG).";

// PROVISÓRIO: confirmar com o responsável
export const ABERTURA = {
  titulo: "Café, almoço e brasa. Uma casa para o dia inteiro.",
  texto:
    "A E-MOTION junta no mesmo balcão o café passado na hora, o almoço caprichado e o hambúrguer na brasa. Gente daqui, cozinhando todo dia para você.",
};

// PROVISÓRIO: confirmar com o responsável
export const MOMENTOS_DO_DIA = [
  {
    titulo: "Manhã e tarde",
    horario: "A partir das 9h",
    foto: "cappuccino",
    alt: "Cappuccino com chantili e canela",
    texto:
      "Café moído na hora, pão de queijo saindo do forno, salgados, tortas e o sorvete da 60 Sabores.",
    link: "Ver a cafeteria",
  },
  {
    titulo: "Almoço",
    horario: "11h às 15h",
    foto: "strogonoff",
    alt: "Strogonoff com arroz, batata palha e salada",
    texto:
      "Pratos do dia escolhidos pela cozinha e executivos completos, prontos para o horário corrido.",
    link: "Ver os executivos",
  },
  {
    titulo: "Noite",
    horario: "18h às 23h",
    foto: "cheddar-emotion-bacon",
    alt: "Hambúrguer com cheddar e bacon, com batatas fritas",
    texto:
      "Hambúrguer na brasa com blend feito aqui, porções para dividir e drinks gelados.",
    link: "Ver os hambúrgueres",
  },
];

// PROVISÓRIO: confirmar com o responsável
export const HISTORIA = {
  titulo: "Uma casa de café que acendeu a brasa",
  resumo:
    "Começamos em 2019 como cafeteria no Centro de Juiz de Fora. Os clientes pediram almoço, e o almoço veio. Depois veio a chapa, a brasa e o hambúrguer da noite. Hoje somos uma casa só, com o mesmo cuidado do primeiro café.",
  abertura:
    "A E-MOTION nasceu para juntar no mesmo balcão o café da manhã, o almoço do dia a dia e o hambúrguer da noite, com atendimento de quem conhece o cliente pelo nome.",
  linhaDoTempo: [
    { ano: "2019", texto: "Abrimos como cafeteria no Centro." },
    { ano: "2021", texto: "Chegou o almoço executivo." },
    { ano: "2023", texto: "A chapa e a brasa: nascem os hambúrgueres." },
  ],
};

// PROVISÓRIO: confirmar com o responsável
export const VALORES_DA_CASA = [
  { titulo: "Feito aqui", texto: "Pão de queijo, blend do hambúrguer e molhos preparados na nossa cozinha." },
  { titulo: "Brasa de verdade", texto: "Carne no ponto que você pediu, do executivo ao hambúrguer." },
  { titulo: "Cara de casa", texto: "Atendimento de quem lembra o seu pedido." },
];

// PROVISÓRIO: confirmar com o responsável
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

// PROVISÓRIO: confirmar com o responsável
export const SESSENTA_SABORES =
  "Aqui dentro da E-MOTION: buffet de sorvete por quilo, com até 60 sabores e coberturas. Monte o seu no balcão da 60 Sabores. Também vai na nossa torta de chocolate.";

// PROVISÓRIO: confirmar com o responsável
export const PARA_EMPRESAS = {
  texto:
    "Coffee break, almoço da equipe e noites de hambúrguer aqui no espaço. Conte o que precisa e a gente monta a proposta.",
  servicos: [
    { icone: "cafe", titulo: "Coffee break", texto: "Para reuniões, treinamentos e eventos, na sua empresa." },
    { icone: "prato", titulo: "Almoço corporativo", texto: "Refeições para a equipe, entregues no horário combinado." },
    { icone: "mesa", titulo: "Noites de hambúrguer", texto: "Happy hour e confraternizações à noite, aqui no espaço." },
  ] as const,
};

// PROVISÓRIO: confirmar com o responsável
export const ANTES_DE_VIR = [
  { titulo: "Estacionamento", texto: "Rua com estacionamento rotativo." },
  { titulo: "Acessibilidade", texto: "Entrada no nível da rua e banheiro adaptado." },
  { titulo: "Família e pets", texto: "Cadeirão para crianças. Pets na área externa." },
];

/*
 * Perguntas frequentes (protótipo v20), sem falar de pedido pelo site, pagamento pelo site nem CEP:
 * hoje o pedido é no balcão ou pelo WhatsApp (decisão 0040, item 3).
 */
// PROVISÓRIO: confirmar com o responsável
export const PERGUNTAS: { pergunta: string; resposta: string }[] = [
  {
    pergunta: "Como faço um pedido?",
    resposta: "No balcão da loja ou pelo WhatsApp.",
  },
  {
    pergunta: "Vocês entregam no meu bairro?",
    resposta:
      "Chame a gente no WhatsApp com o seu endereço. Respondemos se conseguimos entregar e como fica.",
  },
  {
    pergunta: "Quais formas de pagamento aceitam?",
    resposta: "Na loja: Pix, cartão, dinheiro e vale-refeição.",
  },
  {
    pergunta: "Posso agendar um pedido?",
    resposta:
      "Para empresas e eventos, sim. Chame no WhatsApp e combine o dia e o horário.",
  },
  {
    pergunta: "Tem opções vegetarianas, sem glúten ou sem lactose?",
    resposta:
      "Pergunte no balcão ou no WhatsApp. A equipe diz quais pratos servem para você.",
  },
  {
    pergunta: "Como sei se um prato tem algo a que sou alérgico?",
    resposta:
      "Pergunte antes de pedir: a equipe confere os ingredientes da receita. Em caso de alergia grave, avise sempre.",
  },
  {
    pergunta: "Tem Wi-Fi?",
    resposta: "Sim, para clientes. A senha está no balcão.",
  },
  {
    pergunta: "Posso fazer aniversário aí?",
    resposta: "Pode. Veja a página Para empresas e eventos, ou chame no WhatsApp.",
  },
  {
    pergunta: "Como peço a nota fiscal?",
    resposta: "Peça no caixa, na hora de pagar. Se quiser CPF ou CNPJ na nota, avise antes.",
  },
];

// PROVISÓRIO: confirmar com o responsável (quem responde pelos dados pessoais do site)
export const RESPONSAVEL_PELOS_DADOS = {
  quem: "Responsável pelos dados pessoais da E-MOTION",
  email: EMAIL,
};
