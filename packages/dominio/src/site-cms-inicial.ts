/**
 * Conteúdo inicial do painel do site (E25.4, decisão 0052): o que estava em `apps/site/app/conteudo.ts` (decisão 0040)
 * e nas páginas do site, passado para o CMS. A migração 0069 grava este conteúdo como a VERSÃO 1 de cada página
 * (origem "arquivo", sem autor), já publicada, para o site continuar igual. Um teste confere que a migração e este
 * arquivo dizem a mesma coisa (packages/dominio/testes/site-cms.teste.ts).
 *
 * PROVISÓRIO continua provisório: as seções listadas em `provisorios` vieram do protótipo e o responsável ainda não
 * confirmou (conteudo.ts as marcava "PROVISÓRIO"). Elas entram no painel com o selo "Provisório"; só quem publica tira
 * o selo, e página com selo impede a ida do site para produção (`pnpm --filter @erp/site conferir:producao`).
 * CONFIRMADO pelo responsável (06/12/2026): endereço, WhatsApp, e-mail, Instagram e ano de abertura.
 *
 * Fora daqui (ficam em conteudo.ts e passam ao painel na E25.5, RC-07 §7): história, missão, visão e valores,
 * os textos do cardápio por turno e as regras (prazos, horário de resposta, consentimento).
 *
 * Depois que a migração roda, ESTE ARQUIVO NÃO É O QUE O SITE MOSTRA: o site lê o painel (vitrine do banco). Só os
 * Dados da casa daqui servem de reserva se o banco nunca respondeu desde que o site subiu.
 */
import type { ConteudoDe, FotoUsada, Modelo } from "./site-cms-comum";

/** As fotos que vieram com o site (apps/site/public/fotos): código = 20 primeiras letras do sha256 do arquivo. */
export const FOTOS_DA_CASA = [
  { arquivo: "cafe-2", codigo: "55614278e1946d71e91c", sha256: "55614278e1946d71e91c7feebb0435e86992a80da1c0d695b3555c8acfe9d3d5", largura: 640, altura: 800, descricao: "Pão de queijo e café com chantili" },
  { arquivo: "cafe-3", codigo: "79ab031757a77d1b45d8", sha256: "79ab031757a77d1b45d8f7b9ff52715156434169ab7c69744543f6bc508f97c9", largura: 640, altura: 800, descricao: "Bebida de café com chantili na mesa" },
  { arquivo: "cappuccino", codigo: "7cbf344142a02495eca6", sha256: "7cbf344142a02495eca6edcc61f0b577c992c27fb81e91bdf33335775f13c1fa", largura: 640, altura: 800, descricao: "Cappuccino com chantili e canela" },
  { arquivo: "cheddar-emotion-bacon", codigo: "7137275527a6d241014a", sha256: "7137275527a6d241014acf1d6789b296fed59f8516040774a0a10a2f9abdb292", largura: 640, altura: 800, descricao: "Hambúrguer com cheddar e bacon, com batatas fritas" },
  { arquivo: "evento-3", codigo: "0a2871f88e3e21bbc588", sha256: "0a2871f88e3e21bbc588e628d4e13d0a43cadd35198474eb39a3d7973580d503", largura: 640, altura: 1138, descricao: "Hambúrguer com batatas servido no balcão" },
  { arquivo: "gelato-cassis", codigo: "ae11ef293beb0d0f5ccf", sha256: "ae11ef293beb0d0f5ccf350f0aa406c9bd98f4f3ae48f06ef3925f4a7ad78fe0", largura: 640, altura: 800, descricao: "Copo de gelato da 60 Sabores na mesa" },
  { arquivo: "limonada-suica", codigo: "156537d136444f33cb57", sha256: "156537d136444f33cb57d0f5f4a32a45bfed137dd1acc315b4d2da55d08e8cfb", largura: 640, altura: 800, descricao: "Limonada suíça" },
  { arquivo: "mr-catra", codigo: "b7b73f31459bf64dac6e", sha256: "b7b73f31459bf64dac6e1e79d4fb391da88bc63cd4959793a751f7b45295a4ac", largura: 640, altura: 800, descricao: "Hambúrguer com bacon e batatas fritas" },
  { arquivo: "picanha-executivo", codigo: "ee63ae5f8cd5e6605ca8", sha256: "ee63ae5f8cd5e6605ca8e0e39d4b715e33200abfd9137bc0abdfc752c965d4f3", largura: 640, altura: 800, descricao: "Prato executivo de picanha com arroz e batatas" },
  { arquivo: "strogonoff", codigo: "d7f0701512983a2434ad", sha256: "d7f0701512983a2434ad3a846019d3d6469a795c1c30830dc8240ebbacd1dab3", largura: 640, altura: 800, descricao: "Strogonoff com arroz, batata palha e salada" },
  { arquivo: "suco-4", codigo: "d4db391e13ba41f54da8", sha256: "d4db391e13ba41f54da890d89a95cecc1080cf08f8770958ddf3a87d75599c9d", largura: 640, altura: 800, descricao: "Suco de laranja na mesa, com o salão e a marca ao fundo" },
  { arquivo: "torta-chocolate-sorvete", codigo: "386d0a13a3d40e9aa1a2", sha256: "386d0a13a3d40e9aa1a269b86be255fbc908fc2972a88c900df866446a53f9a9", largura: 640, altura: 800, descricao: "Torta de chocolate com sorvete" },
  { arquivo: "torta-red-velvet", codigo: "9d52989e1c1daad4e0d4", sha256: "9d52989e1c1daad4e0d4a7b7bf7dd803e033ec5402a1f0f1bd9014d28baa1259", largura: 640, altura: 800, descricao: "Fatia de torta red velvet" },
  { arquivo: "trio-mineiro", codigo: "d1472b1f8e4da64b60dd", sha256: "d1472b1f8e4da64b60dd31db848c4aeb92984e5d9cbad59205a41d1069110ab6", largura: 640, altura: 800, descricao: "Porção com carnes, linguiça e batatas" },
] as const;

type ArquivoDaCasa = (typeof FOTOS_DA_CASA)[number]["arquivo"];
const f = (arquivo: ArquivoDaCasa, alt: string): FotoUsada => ({ codigo: FOTOS_DA_CASA.find((x) => x.arquivo === arquivo)!.codigo, alt });
const fl = (arquivo: ArquivoDaCasa, alt: string, legenda: string) => ({ foto: f(arquivo, alt), legenda });

const geral: ConteudoDe<"geral"> = {
  nome: "E-MOTION",
  frase: "Coffee, Grill, Express. Café, almoço e hambúrguer na brasa em Juiz de Fora (MG).",
  sorvetes: "Sorvetes 60 Sabores na loja.",
  endereco: { rua: "Av. Rui Barbosa, 1426", bairro: "Santa Terezinha", cep: "36046-000", cidade: "Juiz de Fora", estado: "MG" },
  whatsapp: { texto: "(32) 98511-6507", numero: "5532985116507" },
  email: "emotionjf@gmail.com",
  instagram: "emotionjf",
  ano: "2026",
  menu: [
    { texto: "Cardápio", link: "/cardapio" },
    { texto: "Para empresas", link: "/para-empresas" },
    { texto: "Quem somos", link: "/quem-somos" },
    { texto: "Visite", link: "/visite" },
    { texto: "Perguntas", link: "/perguntas" },
  ],
  google: {
    titulo: "{nome}: café, almoço e brasa em {cidade}",
    descricao: "Cafeteria, almoço e hambúrguer na brasa em {cidade} ({estado}).",
  },
};

const inicio: ConteudoDe<"inicio"> = {
  google: {
    titulo: "{nome}: café, almoço e hambúrguer na brasa em {cidade}",
    descricao: "Cafeteria, almoço executivo e hambúrguer na brasa no {bairro}, em {cidade} ({estado}). Veja o cardápio, os horários e como chegar.",
  },
  abertura: {
    titulo: "Café, almoço e brasa. Uma casa para o dia inteiro.",
    texto:
      "A E-MOTION junta no mesmo balcão o café passado na hora, o almoço caprichado e o hambúrguer na brasa. Gente daqui, cozinhando todo dia para você.",
  },
  fotosDaAbertura: [
    fl("suco-4", "Suco de laranja na mesa, com o salão e a marca ao fundo", "O salão ao fundo"),
    fl("cafe-3", "Bebida de café com chantili na mesa", "O balcão do café"),
    fl("evento-3", "Hambúrguer com batatas servido no balcão", "Da brasa para a mesa"),
  ],
  momentos: [
    {
      titulo: "Manhã e tarde",
      horario: "Desde a abertura",
      foto: f("cappuccino", "Cappuccino com chantili e canela"),
      texto: "Café moído na hora, pão de queijo saindo do forno, salgados, tortas e o sorvete da 60 Sabores.",
      link: "Ver a cafeteria",
    },
    {
      titulo: "Almoço",
      horario: "11h às 15h",
      foto: f("strogonoff", "Strogonoff com arroz, batata palha e salada"),
      texto: "Pratos do dia escolhidos pela cozinha e executivos completos, prontos para o horário corrido.",
      link: "Ver os executivos",
    },
    {
      titulo: "Noite",
      horario: "A partir das 18h",
      foto: f("cheddar-emotion-bacon", "Hambúrguer com cheddar e bacon, com batatas fritas"),
      texto: "Hambúrguer na brasa com blend feito aqui, porções para dividir e drinks gelados.",
      link: "Ver os hambúrgueres",
    },
  ],
  paraEmpresas: {
    texto: "Coffee break, almoço da equipe e noites de hambúrguer aqui no espaço. Conte o que precisa e a gente monta a proposta.",
  },
  sessentaSabores: {
    texto:
      "Aqui dentro da E-MOTION: buffet de sorvete por quilo, com até 60 sabores e coberturas. Monte o seu no balcão da 60 Sabores. Também vai na nossa torta de chocolate.",
    fotos: [
      fl("gelato-cassis", "Copo de gelato da 60 Sabores na mesa", "Gelato 60 Sabores"),
      fl("torta-chocolate-sorvete", "Torta de chocolate com sorvete", "Torta com sorvete"),
    ],
  },
  instagram: [
    { foto: f("cheddar-emotion-bacon", "Hambúrguer com cheddar e bacon") },
    { foto: f("cappuccino", "Cappuccino com chantili") },
    { foto: f("strogonoff", "Strogonoff com arroz e batata palha") },
    { foto: f("torta-red-velvet", "Fatia de torta red velvet com sorvete") },
    { foto: f("trio-mineiro", "Porção com carnes, linguiça e batatas") },
    { foto: f("limonada-suica", "Limonada suíça") },
  ],
  visitar: [
    fl("suco-4", "Suco de laranja na mesa, com o salão e a marca ao fundo", "O salão ao fundo"),
    fl("cafe-3", "Bebida de café com chantili na mesa", "O balcão do café"),
    fl("gelato-cassis", "Copo de gelato da 60 Sabores na mesa", "Sorvetes 60 Sabores"),
  ],
};

const visite: ConteudoDe<"visite"> = {
  google: {
    titulo: "Visite: endereço e horários",
    descricao: "Endereço, horários da semana e como chegar à {nome}, na {rua}, {bairro}, {cidade} ({estado}).",
  },
  titulo: "Venha nos visitar",
  antesDeVir: [
    { titulo: "Estacionamento", texto: "Rua com estacionamento rotativo." },
    { titulo: "Acessibilidade", texto: "Entrada no nível da rua e banheiro adaptado." },
    { titulo: "Família e pets", texto: "Cadeirão para crianças. Pets na área externa." },
  ],
  espaco: [
    fl("suco-4", "Suco de laranja na mesa, com o salão e a marca ao fundo", "O salão ao fundo"),
    fl("cafe-3", "Bebida de café com chantili na mesa", "Balcão do café"),
    fl("evento-3", "Hambúrguer com batatas servido no balcão", "Hambúrguer saindo no balcão"),
    fl("gelato-cassis", "Copo de gelato da 60 Sabores na mesa", "Sorvetes 60 Sabores"),
  ],
};

const perguntas: ConteudoDe<"perguntas"> = {
  google: {
    titulo: "Perguntas frequentes",
    descricao: "Como pedir, formas de pagamento na loja, alergias, Wi-Fi, eventos e nota fiscal na {nome}.",
  },
  titulo: "Perguntas frequentes",
  apoio: "Não achou? Fale com a gente no WhatsApp, respondemos durante o funcionamento.",
  perguntas: [
    { pergunta: "Como faço um pedido?", resposta: "No balcão da loja ou pelo WhatsApp." },
    { pergunta: "Vocês entregam no meu bairro?", resposta: "Chame a gente no WhatsApp com o seu endereço. Respondemos se conseguimos entregar e como fica." },
    { pergunta: "Quais formas de pagamento aceitam?", resposta: "Na loja: Pix, cartão, dinheiro e vale-refeição." },
    { pergunta: "Posso agendar um pedido?", resposta: "Para empresas e eventos, sim. Chame no WhatsApp e combine o dia e o horário." },
    { pergunta: "Tem opções vegetarianas, sem glúten ou sem lactose?", resposta: "Pergunte no balcão ou no WhatsApp. A equipe diz quais pratos servem para você." },
    {
      pergunta: "Como sei se um prato tem algo a que sou alérgico?",
      resposta: "Pergunte antes de pedir: a equipe confere os ingredientes da receita. Em caso de alergia grave, avise sempre.",
    },
    { pergunta: "Tem Wi-Fi?", resposta: "Sim, para clientes. A senha está no balcão." },
    { pergunta: "Posso fazer aniversário aí?", resposta: "Pode. Veja a página Para empresas e eventos, ou chame no WhatsApp." },
    { pergunta: "Como peço a nota fiscal?", resposta: "Peça no caixa, na hora de pagar. Se quiser CPF ou CNPJ na nota, avise antes." },
  ],
};

/**
 * E25.7 (decisão 0056, migração 0075): a seção "Medição de visitas" da Privacidade depois da medição própria. A
 * migração publica uma versão nova da Privacidade com ela (a versão 1 acima fica no histórico, como era). PROVISÓRIO:
 * o responsável revisa com o jurídico (a seção continua com o selo de provisório).
 */
export const PRIVACIDADE_MEDICAO_DE_VISITAS = {
  titulo: "Medição de visitas",
  paragrafos: [
    "O site conta as visitas no nosso próprio sistema, sem cookies, sem guardar o seu endereço de internet (IP) e sem identificar quem visitou. Nada disso é repassado a outras empresas.",
    "Contamos só: qual página foi aberta, de onde a visita veio, por tipo (por exemplo: busca do Google, Instagram ou endereço digitado), e quantas vezes alguém tocou nos botões de contato (WhatsApp, Instagram, mapa, e-mail ou telefone). Guardamos apenas os totais de cada dia.",
    'Se o seu navegador estiver com "Não rastrear" (Do Not Track) ou com o Controle Global de Privacidade (GPC) ligado, o site não conta a sua visita.',
  ],
} as const;

/**
 * Plano da senha para todos, PR 10 (migração 0174; revisão do PR 684, L5): a seção "Avisos no celular" da Privacidade. A
 * migração publica uma versão nova com ela. PROVISÓRIO: o responsável revisa com o jurídico.
 */
export const PRIVACIDADE_AVISOS_NO_CELULAR = {
  "titulo": "Avisos no celular",
  "paragrafos": [
    "Se você tocar em \"Avisar no celular\" na página que acompanha o seu pedido, guardamos só o que o navegador entrega para mandar o aviso: o endereço do serviço de avisos do próprio navegador (do Google, da Apple, da Mozilla ou da Microsoft) e as chaves do aparelho. Esses dados não trazem o seu nome.",
    "Usamos esses dados só para avisar sobre aquele pedido: no acompanhamento pela senha, o aviso mostra só a senha (\"Senha 047 pronta\"); no pedido feito pelo aplicativo, o primeiro nome e a etapa. Nunca para propaganda.",
    "No acompanhamento pela senha, os dados são apagados assim que o aviso sai, quando o pedido termina ou, no máximo, no fim do dia. No pedido feito pelo aplicativo, quando não há mais etapa para avisar, no máximo em 7 dias.",
    "Para parar antes, toque em \"Parar o aviso\" (ou \"Parar os avisos\") na mesma página, ou bloqueie as notificações do site nas configurações do navegador."
  ]
} as const;

const privacidade: ConteudoDe<"privacidade"> = {
  google: {
    titulo: "Política de privacidade",
    descricao: "Como o site da {nome} trata os seus dados: sem cookies de rastreamento e dados usados só para responder.",
  },
  titulo: "Política de privacidade",
  aviso: "Texto provisório, ainda em revisão com a {nome}.",
  introducao: "Esta página explica, em palavras simples, o que o site da {nome} faz com os seus dados.",
  secoes: [
    {
      titulo: "Cookies e rastreamento",
      paragrafos: [
        "O site não usa cookies de rastreamento nem de propaganda. Não usamos ferramentas de outras empresas para seguir o que você faz aqui.",
        'Se você ligar "Letra grande" ou "Alto contraste", essa escolha fica guardada só no seu aparelho, para a próxima visita. Ela não vem para a gente.',
      ],
    },
    {
      titulo: "Medição de visitas",
      paragrafos: ["Hoje o site não mede as visitas. Se um dia medirmos, será sem cookies de rastreamento e no nosso próprio sistema, sem repassar nada a outras empresas."],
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
        "No pedido de orçamento para empresas guardamos o nome, a empresa, o CNPJ (se você informar), o e-mail, o WhatsApp, os detalhes do evento e o texto que você aceitou, com a data. Esses dados ficam guardados por {guarda_dos_dados} e só a gerência da casa vê.",
      ],
    },
    {
      titulo: "Seus direitos",
      paragrafos: ["Você pode pedir para ver, corrigir ou apagar os seus dados a qualquer momento, como garante a Lei Geral de Proteção de Dados (LGPD)."],
    },
  ],
  contato: { titulo: "Fale com o responsável pelos dados", quem: "Responsável pelos dados pessoais da {nome}" },
};

const paraEmpresas: ConteudoDe<"para-empresas"> = {
  google: {
    titulo: "Para empresas",
    descricao: "Coffee break, almoço corporativo e noites de hambúrguer para empresas em {cidade}, com a {nome}. Peça um orçamento e receba a proposta no mesmo dia.",
  },
  abertura: {
    titulo: "Coffee break, almoço e noites de hambúrguer para a sua empresa.",
    texto: "Da reunião das 8h ao almoço da equipe e à confraternização à noite. Você conta o que precisa e recebe a proposta no mesmo dia.",
  },
  fotosDaAbertura: [
    { foto: f("cappuccino", "Cappuccino com chantili e canela") },
    { foto: f("picanha-executivo", "Prato executivo de picanha com arroz e batatas") },
    { foto: f("cheddar-emotion-bacon", "Hambúrguer com cheddar e bacon, com batatas fritas") },
  ],
  servicos: [
    { titulo: "Coffee break", texto: "Para reuniões, treinamentos e eventos, na sua empresa." },
    { titulo: "Almoço corporativo", texto: "Refeições para a equipe, entregues no horário combinado." },
    { titulo: "Noites de hambúrguer", texto: "Happy hour e confraternizações à noite, aqui no espaço." },
  ],
  nota: "Pacotes, prazos e condições provisórios, a confirmar com a cozinha. Dá para montar do seu jeito no pedido de orçamento.",
  selo: "Pergunte pelas opções vegetarianas, sem glúten e sem lactose",
  coffee: {
    aba: "Coffee break",
    fotos: [
      fl("cafe-2", "Pão de queijo e café com chantili", "Café e pão de queijo"),
      fl("cappuccino", "Cappuccino com chantili e canela", "Cappuccino"),
      fl("torta-red-velvet", "Fatia de torta red velvet", "Tortas da casa"),
    ],
    onde: "Na sua empresa ou aqui no espaço, de manhã ou à tarde.",
    quem: "A partir de 10 pessoas",
    pacotes: [
      { nome: "Essencial", para: "Para reuniões rápidas", itens: ["Café e chá", "Suco natural", "Pão de queijo", "Bolo do dia"], destaque: false },
      { nome: "Completo", para: "Para treinamentos e reuniões longas", itens: ["Tudo do Essencial", "Salgados assados", "Mini sanduíches", "Frutas da estação"], destaque: true },
      { nome: "Especial", para: "Para eventos e treinamentos", itens: ["Tudo do Completo", "Cappuccino e mocha", "Doces finos", "Montagem com toalha e louça"], destaque: false },
    ],
  },
  almoco: {
    aba: "Almoço",
    fotos: [
      fl("picanha-executivo", "Prato executivo de picanha com arroz e batatas", "Executivos na brasa"),
      fl("strogonoff", "Strogonoff com arroz, batata palha e salada", "Pratos da casa"),
      fl("suco-4", "Suco de laranja na mesa", "Suco natural"),
    ],
    onde: "Entregue na sua empresa no horário marcado, ou servido aqui no salão.",
    quem: "A partir de 10 pessoas",
    pacotes: [
      { nome: "Executivo", para: "Para o dia a dia da equipe", itens: ["Prato executivo do dia", "Arroz, feijão e salada", "Suco natural", "Entrega em embalagem individual"], destaque: false },
      { nome: "Buffet da equipe", para: "Para reuniões e treinamentos", itens: ["Duas carnes à escolha", "Arroz, feijão e guarnições", "Salada e suco natural", "Sobremesa do dia"], destaque: true },
      { nome: "Almoço especial", para: "Para receber clientes e parceiros", itens: ["Entrada da casa", "Prato principal à escolha", "Sobremesa da casa", "Servido no salão, com mesa posta"], destaque: false },
    ],
  },
  noite: {
    aba: "Noite de hambúrguer",
    fotos: [
      fl("cheddar-emotion-bacon", "Hambúrguer com cheddar e bacon, com batatas fritas", "Hambúrguer na brasa"),
      fl("trio-mineiro", "Porção com carnes, linguiça e batatas", "Porções para dividir"),
      fl("limonada-suica", "Limonada suíça", "Bebidas geladas"),
    ],
    onde: "Confraternização, happy hour ou aniversário da equipe, aqui no espaço, à noite.",
    quem: "De 15 a {lugares} pessoas · no nosso salão",
    pacotes: [
      { nome: "Happy hour", para: "Para fechar a semana com a equipe", itens: ["Porções para dividir", "Mini hambúrgueres na brasa", "Refrigerante e suco", "Mesas reservadas"], destaque: false },
      { nome: "Noite Burger", para: "Para confraternizações", itens: ["Hambúrguer na brasa à escolha", "Batata e porções na mesa", "Refrigerante e suco à vontade", "Sobremesa"], destaque: true },
      {
        nome: "Festa completa",
        para: "Para fim de ano e aniversários",
        itens: ["Tudo da Noite Burger", "Bar com caipirinhas (+18)", "Salão reservado (até {lugares} lugares)", "Música ambiente e decoração simples"],
        destaque: false,
      },
    ],
  },
  caixaIndividual: {
    titulo: "Também em caixa individual",
    texto: "Lanche fechado para cada pessoa: bom para reunião pequena, sala sem mesa ou equipe em turnos.",
    foto: f("cafe-3", "Bebida de café com chantili"),
  },
  bomSaber: [
    {
      titulo: "Prazos",
      itens: ["Coffee break e almoço: peça com {prazo_coffee_break} dias de antecedência", "Noite no salão: {prazo_noite} dias", "Resposta no mesmo dia útil", "Proposta vale 5 dias"],
    },
    { titulo: "Para o financeiro", itens: ["Nota fiscal no CNPJ da empresa", "Pix ou boleto", "Faturado para clientes de plano recorrente", "Proposta em PDF para aprovação interna"] },
    { titulo: "O que está incluso", itens: ["Montagem e recolhimento no horário", "Louça ou descartável, você escolhe", "Reposição durante o evento", "Equipe da casa nas noites no salão"] },
    { titulo: "Restrições alimentares", itens: ["Vegetariano", "Sem glúten", "Sem lactose", "Avise as alergias: a cozinha separa o preparo"] },
  ],
  recorrente: {
    sobre: "Para todo dia",
    titulo: "Café da manhã e almoço recorrentes",
    texto:
      "Para empresas que recebem a equipe todo dia ou toda semana. Você escolhe os dias, o cardápio gira sozinho e a cobrança é mensal, com nota no CNPJ.",
    itens: ["Semanal ou mensal, sem fidelidade", "Condição especial a partir de 20 pessoas", "Troque o cardápio ou pause quando precisar"],
    foto: f("cafe-2", "Pão de queijo e café com chantili"),
  },
  salao: {
    sobre: "Eventos à noite",
    titulo: "O salão para o seu evento",
    fotos: [
      fl("suco-4", "Suco de laranja na mesa, com o salão e a marca ao fundo", "O salão ao fundo"),
      fl("cafe-3", "Bebida de café com chantili na mesa", "O balcão do café"),
    ],
    fatos: [
      { destaque: "Até {lugares}", texto: "pessoas sentadas (pelo mapa das mesas)" },
      { destaque: "Exclusivo", texto: "salão só para o seu grupo, à noite" },
      { destaque: "Sem taxa", texto: "de espaço com pacote de noite" },
    ],
  },
  comoFunciona: [
    { titulo: "Você pede", texto: "Preenche o formulário abaixo em 2 minutos." },
    { titulo: "Proposta no mesmo dia", texto: "Em PDF, com itens, valores e validade." },
    { titulo: "Confirmação", texto: "Ajustamos o que precisar e fechamos a data." },
    { titulo: "No dia", texto: "Entregamos e montamos no horário, ou recebemos aqui." },
  ],
};

const OS_VALORES = { pergunta: "Qual o valor?", resposta: "Depende do pacote e do número de pessoas. O valor vem na proposta, no mesmo dia do pedido." };

const coffeeBreak: ConteudoDe<"servico"> = {
  google: {
    titulo: "Coffee break em {cidade} para empresas",
    descricao:
      "Coffee break em {cidade} para reuniões, treinamentos e eventos: café passado na hora, pão de queijo, salgados e doces, na sua empresa ou no nosso espaço.",
  },
  titulo: "Coffee break em {cidade}",
  abertura:
    "Café passado na hora, pão de queijo saindo do forno, salgados e doces da casa para a reunião, o treinamento ou o evento da sua empresa. Montamos na sua empresa ou recebemos aqui.",
  topicos: [
    { titulo: "Formatos", itens: ["Café da manhã de reunião", "Intervalo de treinamento", "Café da tarde", "Caixa individual para cada pessoa"] },
    { titulo: "Onde", itens: ["Montagem na sua empresa, no horário combinado", "Ou aqui no nosso espaço"] },
  ],
  perguntas: [
    { pergunta: "Qual o mínimo de pessoas?", resposta: "Os pacotes de coffee break são a partir de 10 pessoas. Para menos, peça a caixa individual." },
    {
      pergunta: "Com quanto tempo de antecedência peço?",
      resposta: "Peça com {prazo_coffee_break} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender.",
    },
    { pergunta: "Vocês montam e recolhem?", resposta: "Sim. Montamos no horário combinado, repomos durante o evento e recolhemos no fim." },
    OS_VALORES,
  ],
};

const almocoCorporativo: ConteudoDe<"servico"> = {
  google: {
    titulo: "Almoço corporativo em {cidade} para equipes",
    descricao: "Almoço corporativo em {cidade}: executivos na brasa e buffet para a equipe, entregues na empresa no horário marcado ou servidos no salão.",
  },
  titulo: "Almoço corporativo em {cidade}",
  abertura:
    "Executivos na brasa, buffet da equipe e almoço especial para receber clientes. Entregamos na sua empresa no horário marcado, ou servimos aqui no salão.",
  topicos: [
    { titulo: "Para um dia", itens: ["Almoço da equipe numa reunião ou treinamento", "Almoço para receber clientes e parceiros"] },
    { titulo: "Para todo dia", itens: ["Semanal ou mensal, sem fidelidade", "Condição especial a partir de 20 pessoas", "Troque o cardápio ou pause quando precisar"] },
  ],
  perguntas: [
    { pergunta: "Vocês entregam na empresa?", resposta: "Sim, no horário marcado, em embalagem individual ou para servir no local." },
    {
      pergunta: "Dá para ter almoço todo dia para a equipe?",
      resposta: "Dá: no plano recorrente você escolhe os dias, o cardápio gira sozinho e a cobrança é mensal, com nota no CNPJ.",
    },
    {
      pergunta: "Com quanto tempo de antecedência peço?",
      resposta: "Peça com {prazo_almoco} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender.",
    },
    OS_VALORES,
  ],
};

const eventos: ConteudoDe<"servico"> = {
  google: {
    titulo: "Espaço para eventos e confraternização em {cidade}",
    descricao: "Espaço para eventos em {cidade}: confraternização, happy hour e aniversário da equipe à noite, com hambúrguer na brasa no salão da {nome}.",
  },
  titulo: "Eventos no nosso espaço em {cidade}",
  abertura:
    "Confraternização, happy hour, aniversário, lançamento ou reunião: à noite, o salão é do seu grupo, com hambúrguer na brasa, porções e bebida gelada. Até {lugares} pessoas sentadas.",
  topicos: [
    { titulo: "Tipos de evento", itens: ["Confraternização e fim de ano", "Happy hour da equipe", "Aniversário", "Lançamento e reunião"] },
    { titulo: "O que a casa oferece", itens: ["Até {lugares} lugares sentados", "Salão só para o seu grupo, à noite", "Equipe da casa servindo as mesas"] },
  ],
  perguntas: [
    { pergunta: "Quantas pessoas cabem?", resposta: "Até {lugares} pessoas sentadas, contando as mesas e as bancadas do salão." },
    {
      pergunta: "Com quanto tempo de antecedência reservo?",
      resposta: "Peça com {prazo_noite} dias. Se a data estiver mais perto, mande o pedido do mesmo jeito: respondemos se conseguimos atender.",
    },
    { pergunta: "Tem bar?", resposta: "Tem caipirinhas e drinks, só para maiores de 18 anos." },
    OS_VALORES,
  ],
};

// ---------------------------------------------------------------------------------------------------------------
// E25.5 (CMS completo, migração 0071): o que ainda estava em apps/site/app/conteudo.ts. Continua PROVISÓRIO: a história,
// a abertura e o jeito da casa dependem do dono (nada inventado: é o mesmo texto que já estava no site, só descrevendo
// a casa) e os textos do cardápio por turno vieram do protótipo.
// A missão, a visão e os valores são os OFICIAIS desde a migração 0119 (abaixo); a 0071 gravou os provisórios.
// ---------------------------------------------------------------------------------------------------------------

/**
 * A missão, a visão e os valores que a migração 0071 gravou como PROVISÓRIOS na versão 1 do Quem somos. A 0119 só os
 * troca pelos oficiais se a página ainda tiver exatamente este texto (um teste confere que a 0071 e a 0119 dizem o mesmo).
 */
export const CULTURA_PROVISORIA_DA_0071 = {
  missao: "Servir comida feita com cuidado, do café ao jantar, e fazer cada pessoa se sentir em casa.",
  visao: "Ser a casa preferida de Juiz de Fora para comer bem em qualquer hora do dia.",
  valores: ["Respeito a quem atende e a quem é atendido", "Ingrediente bom e receita certa", "Pontualidade", "Transparência"],
} satisfies Pick<ConteudoDe<"quem-somos">, "missao" | "visao" | "valores">;

/**
 * A cultura OFICIAL da casa (documento "Definição da Cultura", consultoria de gestão de pessoas, enviado pelo responsável
 * em 25/12/2026; cerebro/empresa/cultura.md), palavra por palavra. Cada valor é "Título: texto" (o site põe o título em
 * negrito). A migração 0119 grava este texto no Quem somos que ainda estiver com o provisório da 0071.
 */
export const CULTURA_OFICIAL = {
  missao:
    "Servir lanches e refeições saborosas, bem preparadas, com ingredientes frescos, acessíveis ao dia a dia e com um atendimento acolhedor que faz o cliente se sentir em casa.",
  visao: "Ser referência em atendimento diferenciado e sabores que cativam a fidelidade dos clientes.",
  valores: [
    "Respeito: valorizar todas as pessoas, respeitando as diferenças, as normas e os procedimentos.",
    "Trabalho em equipe: colaborar, compartilhar conhecimentos e assumir coletivamente a responsabilidade pelos resultados.",
    "Ética e transparência: agir com honestidade, integridade e coerência em todas as situações.",
    "Cordialidade: tratar clientes, colegas e parceiros com educação, empatia e gentileza.",
    "Excelência: buscar continuamente a qualidade dos produtos, serviços, processos e atendimento.",
    "Responsabilidade e comprometimento: cumprir os compromissos assumidos, cuidar dos recursos da empresa e contribuir para os resultados.",
    "Aprendizado contínuo: ter humildade para aprender, maturidade para receber feedback e disposição para evoluir.",
    "Sustentabilidade: agir com consciência ambiental, responsabilidade social e equilíbrio econômico.",
  ],
} satisfies Pick<ConteudoDe<"quem-somos">, "missao" | "visao" | "valores">;

const quemSomos: ConteudoDe<"quem-somos"> = {
  google: { titulo: "Quem somos", descricao: "Quem somos: a {nome}, com café, almoço e brasa no mesmo balcão em {cidade}. Conheça a casa." },
  abertura: {
    titulo: "Café, almoço e brasa no mesmo balcão.",
    texto: "Na {nome}, o café, o almoço e a brasa dividem o mesmo balcão, do começo ao fim do dia.",
  },
  fotos: [
    { foto: f("picanha-executivo", "Prato executivo de picanha com arroz e batatas") },
    { foto: f("cappuccino", "Cappuccino com chantili e canela") },
    { foto: f("mr-catra", "Hambúrguer com bacon e batatas fritas") },
  ],
  historia: { resumo: "A {nome} é uma casa em {cidade} com café, almoço e brasa no mesmo balcão.", marcos: [] },
  ...CULTURA_OFICIAL,
  valoresDaCasa: [
    { titulo: "Feito aqui", texto: "Pão de queijo, blend do hambúrguer e molhos preparados na nossa cozinha." },
    { titulo: "Brasa de verdade", texto: "Carne no ponto que você pediu, do executivo ao hambúrguer." },
    { titulo: "Cara de casa", texto: "Atendimento de quem lembra o seu pedido." },
  ],
  fotosNoInicio: [{ foto: f("cafe-2", "Pão de queijo e café com chantili") }, { foto: f("picanha-executivo", "Prato executivo de picanha com arroz e batatas") }],
};

const turno = (
  saudacao: string,
  titulo: string,
  texto: string,
  foto: FotoUsada,
  botao: string,
  categoria: string,
  maisPedidos: string,
  tituloDasCategorias: string,
  prioridade: string[],
) => ({ saudacao, titulo, texto, foto, botao, categoria, maisPedidos, tituloDasCategorias, prioridade: prioridade.map((c) => ({ categoria: c })) });

const descricaoDaCasa = (arquivo: ArquivoDaCasa) => FOTOS_DA_CASA.find((x) => x.arquivo === arquivo)!.descricao;
const categoriaDoCardapio = (categoria: string, nomeCurto: string, frase: string, arquivo: ArquivoDaCasa) => ({ categoria, nomeCurto, frase, foto: f(arquivo, descricaoDaCasa(arquivo)) });

const cardapio: ConteudoDe<"cardapio"> = {
  google: { titulo: "Cardápio", descricao: "Cardápio da {nome} em {cidade}: café, almoço, executivos, hambúrgueres na brasa e porções." },
  turnos: {
    manha: turno("Bom dia! O café está saindo.", "Para a manhã", "Pão de queijo saindo do forno e café moído na hora.", f("cappuccino", "Cappuccino com chantili e canela"), "Ver a cafeteria", "cafeteria", "Mais pedidos de manhã", "Combina com a manhã", ["cafeteria", "bebidas", "sobremesas"]),
    almoco: turno("Boa tarde! O almoço está servido.", "Hoje no almoço", "Pratos do dia escolhidos pela cozinha, para o horário corrido.", f("strogonoff", "Strogonoff com arroz, batata palha e salada"), "Ver o almoço de hoje", "almoco", "Mais pedidos no almoço", "Combina com o almoço", ["almoco", "executivos", "bebidas"]),
    tarde: turno("Boa tarde! Hora da pausa.", "Café da tarde", "Cappuccino, torta e o sorvete da 60 Sabores para dar uma pausa no dia.", f("torta-chocolate-sorvete", "Torta de chocolate com sorvete"), "Ver a cafeteria", "cafeteria", "Mais pedidos à tarde", "Combina com a tarde", ["cafeteria", "sobremesas", "sorvetes"]),
    noite: turno("Boa noite! A brasa está acesa.", "Para a noite", "Hambúrguer na brasa, porções para dividir e bebida gelada.", f("cheddar-emotion-bacon", "Hambúrguer com cheddar e bacon, com batatas fritas"), "Ver os hambúrgueres", "hamburgueres", "Mais pedidos à noite", "Combina com a noite", ["hamburgueres", "porcoes", "bar"]),
    fechado: turno("Estamos descansando.", "Veja o cardápio com calma", "Agora a casa está fechada. Olhe tudo com calma e venha quando abrirmos.", f("suco-4", "Suco de laranja na mesa, com o salão e a marca ao fundo"), "Ver os hambúrgueres", "hamburgueres", "Os mais pedidos da casa", "Os favoritos da casa", ["hamburgueres", "executivos", "cafeteria"]),
  },
  categorias: [
    categoriaDoCardapio("almoco", "Almoço do dia", "Pratos do dia, no horário do almoço.", "strogonoff"),
    categoriaDoCardapio("executivos", "", "Pratos completos, servidos o dia todo.", "picanha-executivo"),
    categoriaDoCardapio("hamburgueres", "Hambúrgueres", "Hambúrguer na brasa, com batata.", "cheddar-emotion-bacon"),
    categoriaDoCardapio("porcoes", "", "Para dividir na mesa.", "trio-mineiro"),
    categoriaDoCardapio("cafeteria", "", "Café moído na hora, pão de queijo e salgados.", "cappuccino"),
    categoriaDoCardapio("sobremesas", "", "Tortas da casa, fatia generosa.", "torta-red-velvet"),
    categoriaDoCardapio("bebidas", "", "Sucos, refrigerantes e água.", "suco-4"),
    categoriaDoCardapio("bar", "Bar +18", "Caipirinhas e drinks. Maiores de 18.", "limonada-suica"),
    categoriaDoCardapio("salgados", "", "Salgados assados e fritos.", "cafe-2"),
  ],
  destaques: [],
  escondidos: [],
};

const agenda: ConteudoDe<"agenda"> = {
  google: { titulo: "Agenda", descricao: "Agenda da {nome} em {cidade}: música, festivais e datas especiais. Veja o que vem por aí na casa." },
  titulo: "Agenda da casa",
  apoio: "",
  eventos: [],
};

const avisos: ConteudoDe<"avisos"> = { avisos: [] };

export type ConteudoInicial = { chave: string; modelo: Modelo; conteudo: Record<string, unknown>; provisorios: string[] };

/**
 * A versão 1 de cada página fixa. `provisorios`: as seções que o conteudo.ts marcava PROVISÓRIO (as fotos reais da casa
 * e os títulos que já estavam fixos nas páginas não eram provisórios).
 */
export const CONTEUDO_INICIAL: readonly ConteudoInicial[] = [
  { chave: "geral", modelo: "geral", conteudo: geral, provisorios: ["nome", "frase", "sorvetes", "google"] },
  { chave: "inicio", modelo: "inicio", conteudo: inicio, provisorios: ["google", "abertura", "momentos", "paraEmpresas", "sessentaSabores"] },
  {
    chave: "para-empresas",
    modelo: "para-empresas",
    conteudo: paraEmpresas,
    provisorios: ["google", "abertura", "servicos", "nota", "selo", "coffee", "almoco", "noite", "caixaIndividual", "bomSaber", "recorrente", "salao", "comoFunciona"],
  },
  { chave: "coffee-break", modelo: "servico", conteudo: coffeeBreak, provisorios: ["google", "titulo", "abertura", "topicos", "perguntas"] },
  { chave: "almoco-corporativo", modelo: "servico", conteudo: almocoCorporativo, provisorios: ["google", "titulo", "abertura", "topicos", "perguntas"] },
  { chave: "eventos", modelo: "servico", conteudo: eventos, provisorios: ["google", "titulo", "abertura", "topicos", "perguntas"] },
  { chave: "visite", modelo: "visite", conteudo: visite, provisorios: ["google", "antesDeVir"] },
  { chave: "perguntas", modelo: "perguntas", conteudo: perguntas, provisorios: ["google", "perguntas"] },
  { chave: "privacidade", modelo: "privacidade", conteudo: privacidade, provisorios: ["google", "aviso", "introducao", "secoes", "contato"] },
  // E25.5 (migração 0071). A abertura, a história e o jeito da casa dependem do dono: provisórios. As fotos são reais.
  // A missão, a visão e os valores são os oficiais (migração 0119; a versão 1 da 0071 tinha os provisórios, com o selo).
  { chave: "quem-somos", modelo: "quem-somos", conteudo: quemSomos, provisorios: ["google", "abertura", "historia", "valoresDaCasa"] },
  { chave: "cardapio", modelo: "cardapio", conteudo: cardapio, provisorios: ["google", "turnos", "categorias"] },
  { chave: "agenda", modelo: "agenda", conteudo: agenda, provisorios: ["google"] },
  { chave: "avisos", modelo: "avisos", conteudo: avisos, provisorios: [] },
];

/** O cardápio no site da versão 1: a reserva quando o painel não respondeu (os produtos vêm da vitrine). */
export const CARDAPIO_INICIAL: ConteudoDe<"cardapio"> = cardapio;

/** Os Dados da casa da versão 1: a reserva do site quando o banco nunca respondeu (ver o comentário do alto). */
export const GERAL_INICIAL: ConteudoDe<"geral"> = geral;
