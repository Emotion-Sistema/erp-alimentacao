import { LUGARES_DA_LOJA } from "@erp/dominio/mesas";
import type { ServicoDeEmpresa } from "@erp/dominio/empresas";

/*
 * Conteúdo do site num arquivo só (decisão 0040). O que está marcado CONFIRMADO o responsável confirmou
 * em 06/12/2026 (endereço, e-mail, Instagram, horários, ano de abertura); o resto é PROVISÓRIO: veio do protótipo aprovado
 * (rodada 2, versão 20) e precisa ser confirmado pelo responsável. Depois passa para o painel do site
 * (CMS, E25.4 e E25.5). Mudou um dado da casa? Mude só aqui: as páginas, o rodapé, o mapa do site e os
 * dados para o Google leem deste arquivo.
 */

/**
 * Vira `true` só quando o responsável confirmar TODO o conteúdo deste arquivo. Ainda faltam (06/12/2026):
 * a história real, "Antes de vir", perguntas, privacidade e os textos do cardápio por turno.
 * A conferência antes de produção exige `true`.
 */
export const CONTEUDO_CONFIRMADO = false;

// PROVISÓRIO: confirmar com o responsável
export const NOME = "E-MOTION";

// CONFIRMADO pelo responsável (06/12/2026).
export const ENDERECO = {
  rua: "Av. Rui Barbosa, 1426",
  bairro: "Santa Terezinha",
  cep: "36046-000",
  cidade: "Juiz de Fora",
  estado: "MG",
  pais: "BR",
};

/** "Av. Rui Barbosa, 1426, Santa Terezinha, Juiz de Fora (MG), CEP 36046-000" */
export const ENDERECO_EM_UMA_LINHA = `${ENDERECO.rua}, ${ENDERECO.bairro}, ${ENDERECO.cidade} (${ENDERECO.estado}), CEP ${ENDERECO.cep}`;

/** Abre o Google Maps em nova aba, só quando a pessoa toca (nenhum mapa carrega sozinho). */
export const LINK_DO_MAPA = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  `${NOME}, ${ENDERECO.rua}, ${ENDERECO.bairro}, ${ENDERECO.cidade} - ${ENDERECO.estado}, ${ENDERECO.cep}`,
)}`;

// CONFIRMADO pelo responsável (06/12/2026)
export const WHATSAPP = {
  /** Como aparece na tela. */
  texto: "(32) 98511-6507",
  /** Só dígitos, com 55 do Brasil, para o link wa.me. */
  numero: "5532985116507",
};
export const LINK_DO_WHATSAPP = `https://wa.me/${WHATSAPP.numero}`;

// CONFIRMADO pelo responsável (06/12/2026)
export const EMAIL = "emotionjf@gmail.com";

// CONFIRMADO pelo responsável (06/12/2026)
export const INSTAGRAM = {
  usuario: "@emotionjf",
  link: "https://www.instagram.com/emotionjf/",
};

// CONFIRMADO pelo responsável (06/12/2026)
export const ANO_DE_ABERTURA = 2026;

/**
 * Lugares no salão: a soma das cadeiras do mapa de mesas do atendente (mesas e bancadas), calculada
 * do domínio, nunca digitada. Mudou o mapa das mesas, muda aqui sozinho.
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

// PROVISÓRIO: confirmar com o responsável
export const SORVETES_NA_LOJA = "Sorvetes 60 Sabores na loja.";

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
    horario: "Desde a abertura",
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
    horario: "A partir das 18h",
    foto: "cheddar-emotion-bacon",
    alt: "Hambúrguer com cheddar e bacon, com batatas fritas",
    texto:
      "Hambúrguer na brasa com blend feito aqui, porções para dividir e drinks gelados.",
    link: "Ver os hambúrgueres",
  },
];

// PROVISÓRIO: a história real vem depois (06/12/2026). Até lá, só descreve a casa, sem fatos.
export const HISTORIA = {
  titulo: "Café, almoço e brasa no mesmo balcão",
  resumo: `A ${NOME} é uma casa em ${ENDERECO.cidade} com café, almoço e brasa no mesmo balcão.`,
  abertura: `Na ${NOME}, o café, o almoço e a brasa dividem o mesmo balcão, do começo ao fim do dia.`,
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

/** Descrições curtas para o Google e a prévia no WhatsApp (uma por página). */
// PROVISÓRIO: confirmar com o responsável
export const DESCRICOES = {
  inicio: `Cafeteria, almoço executivo e hambúrguer na brasa no ${ENDERECO.bairro}, em ${ENDERECO.cidade} (${ENDERECO.estado}). Veja o cardápio, os horários e como chegar.`,
  quemSomos: `Quem somos: a ${NOME}, com café, almoço e brasa no mesmo balcão em ${ENDERECO.cidade}.`,
  visite: `Endereço, horários da semana e como chegar à ${NOME}, na ${ENDERECO.rua}, ${ENDERECO.bairro}, ${ENDERECO.cidade} (${ENDERECO.estado}).`,
  perguntas: `Como pedir, formas de pagamento na loja, alergias, Wi-Fi, eventos e nota fiscal na ${NOME}.`,
  privacidade: `Como o site da ${NOME} trata os seus dados: sem cookies de rastreamento e dados usados só para responder.`,
  cardapio: `Cardápio da ${NOME} em ${ENDERECO.cidade}: café, almoço, executivos, hambúrgueres na brasa e porções.`,
  paraEmpresas: `Coffee break, almoço corporativo e noites de hambúrguer para empresas em ${ENDERECO.cidade}, com a ${NOME}. Peça um orçamento e receba a proposta no mesmo dia.`,
  coffeeBreak: `Coffee break em ${ENDERECO.cidade} para reuniões, treinamentos e eventos: café passado na hora, pão de queijo, salgados e doces, na sua empresa ou no nosso espaço.`,
  almocoCorporativo: `Almoço corporativo em ${ENDERECO.cidade}: executivos na brasa e buffet para a equipe, entregues na empresa no horário marcado ou servidos no salão.`,
  eventos: `Espaço para eventos em ${ENDERECO.cidade}: confraternização, happy hour e aniversário da equipe à noite, com hambúrguer na brasa no salão da ${NOME}.`,
  geral: `Cafeteria, almoço e hambúrguer na brasa em ${ENDERECO.cidade} (${ENDERECO.estado}).`,
};

// HIPÓTESE (a confirmar com o responsável): por quanto tempo os dados do pedido de orçamento ficam guardados.
// O mesmo prazo está na migração 0053 (coluna guardar_dados_ate).
export const GUARDA_DOS_DADOS_DO_ORCAMENTO = "2 anos";

/*
 * Política de privacidade. Texto a revisar com o responsável antes de publicar. Cada seção: título e
 * parágrafos. Nada aqui promete o que ainda não existe (não há medição de visitas hoje).
 */
// PROVISÓRIO: confirmar com o responsável
export const PRIVACIDADE = {
  aviso: `Texto provisório, ainda em revisão com a ${NOME}.`,
  introducao: `Esta página explica, em palavras simples, o que o site da ${NOME} faz com os seus dados.`,
  secoes: [
    {
      titulo: "Cookies e rastreamento",
      paragrafos: [
        "O site não usa cookies de rastreamento nem de propaganda. Não usamos ferramentas de outras empresas para seguir o que você faz aqui.",
        "Se você ligar \"Letra grande\" ou \"Alto contraste\", essa escolha fica guardada só no seu aparelho, para a próxima visita. Ela não vem para a gente.",
      ],
    },
    {
      titulo: "Medição de visitas",
      paragrafos: [
        "Hoje o site não mede as visitas. Se um dia medirmos, será sem cookies de rastreamento e no nosso próprio sistema, sem repassar nada a outras empresas.",
      ],
    },
    {
      titulo: "Mapa e redes sociais",
      paragrafos: [
        "Nenhum mapa ou conteúdo de outra empresa carrega sozinho. O Google Maps, o WhatsApp e o Instagram só abrem quando você toca no botão, e aí valem as regras de cada um.",
      ],
    },
    {
      titulo: "Formulários",
      paragrafos: [
        "Quando você preenche um formulário do site, como um pedido de orçamento, usamos os dados só para responder ao seu pedido. Pedimos apenas o necessário e não vendemos nem repassamos os seus dados.",
        `No pedido de orçamento para empresas guardamos o nome, a empresa, o CNPJ (se você informar), o e-mail, o WhatsApp, os detalhes do evento e o texto que você aceitou, com a data. Esses dados ficam guardados por ${GUARDA_DOS_DADOS_DO_ORCAMENTO} e só a gerência da casa vê.`,
      ],
    },
    {
      titulo: "Seus direitos",
      paragrafos: [
        "Você pode pedir para ver, corrigir ou apagar os seus dados a qualquer momento, como garante a Lei Geral de Proteção de Dados (LGPD).",
      ],
    },
  ],
  contatoTitulo: "Fale com o responsável pelos dados",
};

/** Nota pequena embaixo dos textos da história, enquanto não forem confirmados. Some quando vier o texto real. */
// PROVISÓRIO: confirmar com o responsável
export const NOTA_DE_TEXTO_PROVISORIO = "Texto provisório.";

/* ------------------------------------------------------------------------------------------------
 * Cardápio por turno (E25.2, entrada "2 Agora" do protótipo v20). Tudo PROVISÓRIO: textos e ordem
 * vieram do protótipo e são hipótese até o responsável confirmar. Os produtos, as categorias, o que
 * acabou e o horário vêm do sistema (vitrine do banco), nunca daqui.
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

/** Ligação de cada cartão "Um dia na E-MOTION" com uma categoria e um turno (para o selo "Agora"). */
// PROVISÓRIO
export const CATEGORIA_DOS_MOMENTOS: { categoria: string; turnos: Turno[] }[] = [
  { categoria: "cafeteria", turnos: ["manha", "tarde"] },
  { categoria: "almoco", turnos: ["almoco"] },
  { categoria: "hamburgueres", turnos: ["noite"] },
];

/* ------------------------------------------------------------------------------------------------
 * Para empresas (E25.3, protótipo v20: empresas(), pacotesHtml(), PAC). Tudo PROVISÓRIO: pacotes, prazos,
 * condições, o que está incluso e o plano recorrente são hipóteses do responsável ("os pacotes serão
 * trocados depois"). Para empresas NUNCA mostra preço (decisão 0040 item 4): o valor vai na proposta.
 * A capacidade do salão vem do mapa de mesas (LUGARES_NO_SALAO), nunca digitada.
 * Fora de propósito: logos de empresas (só com autorização por escrito), depoimentos e "Eventos que já
 * fizemos" (ainda não há fotos reais de eventos; entram quando houver, com autorização).
 * ---------------------------------------------------------------------------------------------- */

// PROVISÓRIO: confirmar com o responsável
export const EMPRESAS_ABERTURA = {
  titulo: "Coffee break, almoço e noites de hambúrguer para a sua empresa.",
  texto:
    "Da reunião das 8h ao almoço da equipe e à confraternização à noite. Você conta o que precisa e recebe a proposta no mesmo dia.",
};

/** Nota embaixo dos pacotes e condições enquanto forem hipótese (some quando o responsável confirmar). */
// PROVISÓRIO
export const NOTA_DOS_PACOTES =
  "Pacotes, prazos e condições provisórios, a confirmar com a cozinha. Dá para montar do seu jeito no pedido de orçamento.";

export type FotoDoSite = { nome: string; alt: string; legenda: string };
export type PacoteDeEmpresa = { nome: string; para: string; itens: string[]; destaque?: boolean };
export type AbaDePacotes = {
  codigo: "coffee" | "almoco" | "noite";
  aba: string;
  servico: ServicoDeEmpresa;
  /** Fotos reais de produtos da casa (public/fotos); a legenda só diz o que está na foto. */
  fotos: FotoDoSite[];
  onde: string;
  quem: string;
  pacotes: PacoteDeEmpresa[];
};

// PROVISÓRIO: confirmar com o responsável (pacotes do protótipo v18 a v20; itens a conferir com a cozinha)
export const PACOTES: AbaDePacotes[] = [
  {
    codigo: "coffee",
    aba: "Coffee break",
    servico: "coffee_break",
    fotos: [
      { nome: "cafe-2", alt: "Pão de queijo e café com chantili", legenda: "Café e pão de queijo" },
      { nome: "cappuccino", alt: "Cappuccino com chantili e canela", legenda: "Cappuccino" },
      { nome: "torta-red-velvet", alt: "Fatia de torta red velvet", legenda: "Tortas da casa" },
    ],
    onde: "Na sua empresa ou aqui no espaço, de manhã ou à tarde.",
    quem: "A partir de 10 pessoas",
    pacotes: [
      { nome: "Essencial", para: "Para reuniões rápidas", itens: ["Café e chá", "Suco natural", "Pão de queijo", "Bolo do dia"] },
      { nome: "Completo", para: "Para treinamentos e reuniões longas", itens: ["Tudo do Essencial", "Salgados assados", "Mini sanduíches", "Frutas da estação"], destaque: true },
      { nome: "Especial", para: "Para eventos e treinamentos", itens: ["Tudo do Completo", "Cappuccino e mocha", "Doces finos", "Montagem com toalha e louça"] },
    ],
  },
  {
    codigo: "almoco",
    aba: "Almoço",
    servico: "almoco",
    fotos: [
      { nome: "picanha-executivo", alt: "Prato executivo de picanha com arroz e batatas", legenda: "Executivos na brasa" },
      { nome: "strogonoff", alt: "Strogonoff com arroz, batata palha e salada", legenda: "Pratos da casa" },
      { nome: "suco-4", alt: "Suco de laranja na mesa", legenda: "Suco natural" },
    ],
    onde: "Entregue na sua empresa no horário marcado, ou servido aqui no salão.",
    quem: "A partir de 10 pessoas",
    pacotes: [
      { nome: "Executivo", para: "Para o dia a dia da equipe", itens: ["Prato executivo do dia", "Arroz, feijão e salada", "Suco natural", "Entrega em embalagem individual"] },
      { nome: "Buffet da equipe", para: "Para reuniões e treinamentos", itens: ["Duas carnes à escolha", "Arroz, feijão e guarnições", "Salada e suco natural", "Sobremesa do dia"], destaque: true },
      { nome: "Almoço especial", para: "Para receber clientes e parceiros", itens: ["Entrada da casa", "Prato principal à escolha", "Sobremesa da casa", "Servido no salão, com mesa posta"] },
    ],
  },
  {
    codigo: "noite",
    aba: "Noite de hambúrguer",
    servico: "noite",
    fotos: [
      { nome: "cheddar-emotion-bacon", alt: "Hambúrguer com cheddar e bacon, com batatas fritas", legenda: "Hambúrguer na brasa" },
      { nome: "trio-mineiro", alt: "Porção com carnes, linguiça e batatas", legenda: "Porções para dividir" },
      { nome: "limonada-suica", alt: "Limonada suíça", legenda: "Bebidas geladas" },
    ],
    onde: "Confraternização, happy hour ou aniversário da equipe, aqui no espaço, à noite.",
    quem: `De 15 a ${LUGARES_NO_SALAO} pessoas · no nosso salão`,
    pacotes: [
      { nome: "Happy hour", para: "Para fechar a semana com a equipe", itens: ["Porções para dividir", "Mini hambúrgueres na brasa", "Refrigerante e suco", "Mesas reservadas"] },
      { nome: "Noite Burger", para: "Para confraternizações", itens: ["Hambúrguer na brasa à escolha", "Batata e porções na mesa", "Refrigerante e suco à vontade", "Sobremesa"], destaque: true },
      { nome: "Festa completa", para: "Para fim de ano e aniversários", itens: ["Tudo da Noite Burger", "Bar com caipirinhas (+18)", `Salão reservado (até ${LUGARES_NO_SALAO} lugares)`, "Música ambiente e decoração simples"] },
    ],
  },
];

// PROVISÓRIO: o protótipo dizia "Tem opção vegetariana, sem glúten e sem lactose"; até a cozinha confirmar,
// o site só convida a perguntar (nada de afirmar o que não foi conferido).
export const SELO_DOS_PACOTES = "Pergunte pelas opções vegetarianas, sem glúten e sem lactose";

// PROVISÓRIO
export const CAIXA_INDIVIDUAL = {
  titulo: "Também em caixa individual",
  texto: "Lanche fechado para cada pessoa: bom para reunião pequena, sala sem mesa ou equipe em turnos.",
  foto: { nome: "cafe-3", alt: "Bebida de café com chantili" },
};

/**
 * P10: antecedência pedida para cada serviço, em dias. HIPÓTESE do responsável (protótipo v19): coffee
 * break e almoço com 2 dias, noite no salão com 7. O formulário avisa quando a data escolhida fica antes
 * disso (o pedido é aceito do mesmo jeito) e o pedido guarda o prazo usado.
 */
// PROVISÓRIO
export const PRAZOS_DE_ANTECEDENCIA: Record<ServicoDeEmpresa, number> = {
  coffee_break: 2,
  almoco: 2,
  noite: 7,
  recorrente: 2,
  outro: 2,
};

// PROVISÓRIO: confirmar com o responsável
export const BOM_SABER: { titulo: string; itens: string[] }[] = [
  {
    titulo: "Prazos",
    itens: [
      `Coffee break e almoço: peça com ${PRAZOS_DE_ANTECEDENCIA.coffee_break} dias de antecedência`,
      `Noite no salão: ${PRAZOS_DE_ANTECEDENCIA.noite} dias`,
      "Resposta no mesmo dia útil",
      "Proposta vale 5 dias",
    ],
  },
  {
    titulo: "Para o financeiro",
    itens: ["Nota fiscal no CNPJ da empresa", "Pix ou boleto", "Faturado para clientes de plano recorrente", "Proposta em PDF para aprovação interna"],
  },
  {
    titulo: "O que está incluso",
    itens: ["Montagem e recolhimento no horário", "Louça ou descartável, você escolhe", "Reposição durante o evento", "Equipe da casa nas noites no salão"],
  },
  {
    titulo: "Restrições alimentares",
    itens: ["Vegetariano", "Sem glúten", "Sem lactose", "Avise as alergias: a cozinha separa o preparo"],
  },
];

// PROVISÓRIO: confirmar com o responsável
export const PLANO_RECORRENTE = {
  sobre: "Para todo dia",
  titulo: "Café da manhã e almoço recorrentes",
  texto:
    "Para empresas que recebem a equipe todo dia ou toda semana. Você escolhe os dias, o cardápio gira sozinho e a cobrança é mensal, com nota no CNPJ.",
  itens: ["Semanal ou mensal, sem fidelidade", "Condição especial a partir de 20 pessoas", "Troque o cardápio ou pause quando precisar"],
  foto: { nome: "cafe-2", alt: "Pão de queijo e café com chantili" },
};

// PROVISÓRIO: confirmar com o responsável. A capacidade vem do mapa de mesas.
export const SALAO_PARA_EVENTOS = {
  sobre: "Eventos à noite",
  titulo: "O salão para o seu evento",
  fotos: [
    { nome: "suco-4", alt: "Suco de laranja na mesa, com o salão e a marca ao fundo", legenda: "O salão ao fundo" },
    { nome: "cafe-3", alt: "Bebida de café com chantili na mesa", legenda: "O balcão do café" },
  ] as FotoDoSite[],
  fatos: [
    { destaque: `Até ${LUGARES_NO_SALAO}`, texto: "pessoas sentadas (pelo mapa das mesas)" },
    { destaque: "Exclusivo", texto: "salão só para o seu grupo, à noite" },
    { destaque: "Sem taxa", texto: "de espaço com pacote de noite" },
  ],
};

// PROVISÓRIO: confirmar com o responsável
export const COMO_FUNCIONA = [
  { titulo: "Você pede", texto: "Preenche o formulário abaixo em 2 minutos." },
  { titulo: "Proposta no mesmo dia", texto: "Em PDF, com itens, valores e validade." },
  { titulo: "Confirmação", texto: "Ajustamos o que precisar e fechamos a data." },
  { titulo: "No dia", texto: "Entregamos e montamos no horário, ou recebemos aqui." },
];

/**
 * Texto do consentimento do formulário (LGPD). Fica gravado igual no pedido, com a data. Mudou o texto?
 * Os pedidos antigos guardam o texto que a pessoa aceitou na época.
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

/** Páginas de cada serviço para o Google (P9): título pensado para busca, texto e perguntas. */
export type PaginaDeServico = {
  caminho: string;
  servico: ServicoDeEmpresa;
  /** Aba de pacotes que a página mostra. */
  pacotes: AbaDePacotes["codigo"];
  titulo: string;
  tituloDaBusca: string;
  descricao: string;
  imagem: string;
  abertura: string;
  topicos: { titulo: string; itens: string[] }[];
  perguntas: { pergunta: string; resposta: string }[];
  fotos: FotoDoSite[];
};

// PROVISÓRIO: confirmar com o responsável
export const PAGINAS_DE_SERVICO: PaginaDeServico[] = [
  {
    caminho: "/para-empresas/coffee-break",
    servico: "coffee_break",
    pacotes: "coffee",
    titulo: `Coffee break em ${ENDERECO.cidade}`,
    tituloDaBusca: `Coffee break em ${ENDERECO.cidade} para empresas`,
    descricao: DESCRICOES.coffeeBreak,
    imagem: "para-empresas",
    abertura:
      "Café passado na hora, pão de queijo saindo do forno, salgados e doces da casa para a reunião, o treinamento ou o evento da sua empresa. Montamos na sua empresa ou recebemos aqui.",
    topicos: [
      { titulo: "Formatos", itens: ["Café da manhã de reunião", "Intervalo de treinamento", "Café da tarde", "Caixa individual para cada pessoa"] },
      { titulo: "Onde", itens: ["Montagem na sua empresa, no horário combinado", "Ou aqui no nosso espaço"] },
    ],
    perguntas: [
      { pergunta: "Qual o mínimo de pessoas?", resposta: "Os pacotes de coffee break são a partir de 10 pessoas. Para menos, peça a caixa individual." },
      { pergunta: "Com quanto tempo de antecedência peço?", resposta: `Peça com ${PRAZOS_DE_ANTECEDENCIA.coffee_break} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender.` },
      { pergunta: "Vocês montam e recolhem?", resposta: "Sim. Montamos no horário combinado, repomos durante o evento e recolhemos no fim." },
      { pergunta: "Qual o valor?", resposta: "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido." },
    ],
    fotos: PACOTES[0]!.fotos,
  },
  {
    caminho: "/para-empresas/almoco-corporativo",
    servico: "almoco",
    pacotes: "almoco",
    titulo: `Almoço corporativo em ${ENDERECO.cidade}`,
    tituloDaBusca: `Almoço corporativo em ${ENDERECO.cidade} para equipes`,
    descricao: DESCRICOES.almocoCorporativo,
    imagem: "para-empresas",
    abertura:
      "Executivos na brasa, buffet da equipe e almoço especial para receber clientes. Entregamos na sua empresa no horário marcado, ou servimos aqui no salão.",
    topicos: [
      { titulo: "Para um dia", itens: ["Almoço da equipe numa reunião ou treinamento", "Almoço para receber clientes e parceiros"] },
      { titulo: "Para todo dia", itens: PLANO_RECORRENTE.itens },
    ],
    perguntas: [
      { pergunta: "Vocês entregam na empresa?", resposta: "Sim, no horário marcado, em embalagem individual ou para servir no local." },
      { pergunta: "Dá para ter almoço todo dia para a equipe?", resposta: "Dá: no plano recorrente você escolhe os dias, o cardápio gira sozinho e a cobrança é mensal, com nota no CNPJ." },
      { pergunta: "Com quanto tempo de antecedência peço?", resposta: `Peça com ${PRAZOS_DE_ANTECEDENCIA.almoco} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender.` },
      { pergunta: "Qual o valor?", resposta: "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido." },
    ],
    fotos: PACOTES[1]!.fotos,
  },
  {
    caminho: "/para-empresas/eventos",
    servico: "noite",
    pacotes: "noite",
    titulo: `Eventos no nosso espaço em ${ENDERECO.cidade}`,
    tituloDaBusca: `Espaço para eventos e confraternização em ${ENDERECO.cidade}`,
    descricao: DESCRICOES.eventos,
    imagem: "para-empresas",
    abertura: `Confraternização, happy hour, aniversário, lançamento ou reunião: à noite, o salão é do seu grupo, com hambúrguer na brasa, porções e bebida gelada. Até ${LUGARES_NO_SALAO} pessoas sentadas.`,
    topicos: [
      { titulo: "Tipos de evento", itens: ["Confraternização e fim de ano", "Happy hour da equipe", "Aniversário", "Lançamento e reunião"] },
      { titulo: "O que a casa oferece", itens: [`Até ${LUGARES_NO_SALAO} lugares sentados`, "Salão só para o seu grupo, à noite", "Equipe da casa servindo as mesas"] },
    ],
    perguntas: [
      { pergunta: "Quantas pessoas cabem?", resposta: `Até ${LUGARES_NO_SALAO} pessoas sentadas, contando as mesas e as bancadas do salão.` },
      { pergunta: "Com quanto tempo de antecedência reservo?", resposta: `Peça com ${PRAZOS_DE_ANTECEDENCIA.noite} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender.` },
      { pergunta: "Tem bar?", resposta: "Tem caipirinhas e drinks, só para maiores de 18 anos." },
      { pergunta: "Qual o valor?", resposta: "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido." },
    ],
    fotos: SALAO_PARA_EVENTOS.fotos,
  },
];
