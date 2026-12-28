/**
 * Painel do site, o CMS base (E25.4, RC-07 §4 e §7, decisão 0052). Conta pura (sem banco), usada pela gestão
 * (servidor e tela) e pelo site (que confere de novo o que lê da vitrine).
 *
 * Como o conteúdo é descrito: cada página do site tem um MODELO (o desenho da página, que fica no código do site)
 * e o modelo diz quais CAMPOS a equipe muda: textos, fotos, links, listas e grupos que se repetem. O conteúdo de
 * uma versão é um objeto com esses campos; o banco guarda cada versão inteira (nada se apaga, RC-17).
 * As partes de cima de cada modelo (as "seções") são a unidade do selo "provisório" e do "o que mudou".
 *
 * Marcas: o texto pode usar {nome}, {cidade}, {lugares}... e o site troca pelo valor do sistema ou dos dados da casa
 * na hora de mostrar (o número de lugares vem do mapa das mesas, nunca digitado). Marca desconhecida é recusada.
 */

// ---------------------------------------------------------------------------------------------------------------
// 1. Os tipos de campo
// ---------------------------------------------------------------------------------------------------------------

/** Formatos especiais de texto curto, conferidos na gravação. */
export type FormatoDoTexto = "cep" | "uf" | "digitos" | "email" | "ano" | "instagram";

type Base = { rotulo: string; ajuda?: string };
export type CampoTexto = Base & {
  tipo: "texto";
  /** Máximo de letras. */
  max: number;
  /** Mínimo de letras (0 = pode ficar vazio). Padrão 1. */
  min?: number;
  /** Mais de 1: caixa de várias linhas (aceita quebra de linha; linha em branco separa parágrafos). */
  linhas?: number;
  formato?: FormatoDoTexto;
};
export type CampoFoto = Base & { tipo: "foto"; opcional?: boolean };
/** Link: endereço do próprio site ("/cardapio", "/para-empresas#orcamento") ou https:// de fora. */
export type CampoLink = Base & { tipo: "link"; opcional?: boolean };
/** Escolha entre opções fixas do modelo (o valor é a chave da opção). */
export type CampoEscolha = Base & { tipo: "escolha"; opcoes: Readonly<Record<string, string>> };
/** Dia e hora no fuso da unidade (Juiz de Fora): "2026-12-24T18:00". */
export type CampoDataHora = Base & { tipo: "datahora" };
/** Dia: "2026-12-24". */
export type CampoData = Base & { tipo: "data" };
/** Uma categoria do cardápio, pelo endereço dela ("hamburgueres"); vazio quando opcional. */
export type CampoCategoria = Base & { tipo: "categoria"; opcional?: boolean };
/**
 * Produtos do cardápio, pelo ID do produto, sem repetir. Nunca pelo endereço: ele sai do nome e muda quando o nome muda
 * ou quando sai um produto de nome igual (o "-2"); com o id, escondido continua escondido (revisão da E25.5).
 */
export type CampoProdutos = Base & { tipo: "produtos"; max: number };
export type CampoSimNao = Base & { tipo: "simnao" };
export type CampoLista = Base & { tipo: "lista"; item: CampoTexto; min: number; max: number; nomeDoItem: string };
export type CampoGrupo = Base & { tipo: "grupo"; campos: Campos };
export type CampoRepetir = Base & {
  tipo: "repetir";
  campos: Campos;
  min: number;
  max: number;
  nomeDoItem: string;
  /** Quantidade fixa (min = max): a tela não acrescenta, não tira e não muda a ordem (o desenho da página pede essa quantidade). */
};
export type TipoDeBloco = { rotulo: string; campos: Campos };
export type CampoBlocos = Base & { tipo: "blocos"; tipos: Record<string, TipoDeBloco>; max: number };
export type Campo =
  | CampoTexto
  | CampoFoto
  | CampoLink
  | CampoSimNao
  | CampoLista
  | CampoGrupo
  | CampoRepetir
  | CampoBlocos
  | CampoEscolha
  | CampoDataHora
  | CampoData
  | CampoCategoria
  | CampoProdutos;
export type Campos = Readonly<Record<string, Campo>>;

/** A foto escolhida num campo: o código da foto da biblioteca e o texto alternativo (para quem não vê a foto). */
export type FotoUsada = { codigo: string; alt: string };

export type ValorDoCampo<C> = C extends { tipo: "texto" | "datahora" | "data" | "categoria" }
  ? string
  : C extends { tipo: "escolha"; opcoes: infer O }
    ? keyof O & string
    : C extends { tipo: "produtos" }
      ? number[]
      : C extends { tipo: "foto"; opcional: true }
    ? FotoUsada | null
    : C extends { tipo: "foto" }
      ? FotoUsada
      : C extends { tipo: "link" }
        ? string
        : C extends { tipo: "simnao" }
          ? boolean
          : C extends { tipo: "lista" }
            ? string[]
            : C extends { tipo: "grupo"; campos: infer K }
              ? ValorDosCampos<K>
              : C extends { tipo: "repetir"; campos: infer K }
                ? ValorDosCampos<K>[]
                : C extends { tipo: "blocos"; tipos: infer T }
                  ? BlocoDe<T>[]
                  : never;
export type ValorDosCampos<T> = { -readonly [K in keyof T]: ValorDoCampo<T[K]> };
export type BlocoDe<T> = { [K in keyof T]: T[K] extends { campos: infer C } ? { tipo: K } & ValorDosCampos<C> : never }[keyof T];

// ---------------------------------------------------------------------------------------------------------------
// 2. Marcas ({nome}, {lugares}...)
// ---------------------------------------------------------------------------------------------------------------

/** As marcas que o texto pode usar, com o que o site põe no lugar. */
export const MARCAS: Readonly<Record<string, string>> = {
  nome: "o nome da casa (Dados da casa)",
  cidade: "a cidade (Dados da casa)",
  bairro: "o bairro (Dados da casa)",
  rua: "a rua e o número (Dados da casa)",
  estado: "a sigla do estado (Dados da casa)",
  ano: "o ano de abertura (Dados da casa)",
  lugares: "os lugares do salão, somados do mapa das mesas",
  prazo_coffee_break: "a antecedência pedida para coffee break, em dias",
  prazo_almoco: "a antecedência pedida para almoço corporativo, em dias",
  prazo_noite: "a antecedência pedida para a noite no salão, em dias",
  guarda_dos_dados: "por quanto tempo os dados do pedido de orçamento ficam guardados",
};

const REGRA_DA_MARCA = /\{([a-z_]{1,30})\}/g;

/** As marcas usadas num texto (só os nomes). */
export function marcasDoTexto(texto: string): string[] {
  return [...texto.matchAll(REGRA_DA_MARCA)].map((m) => m[1]!);
}

/** Troca as marcas pelos valores; marca sem valor fica como está (a gravação já recusou as desconhecidas). */
export function trocarMarcas(texto: string, valores: Readonly<Record<string, string | number>>): string {
  return texto.replace(REGRA_DA_MARCA, (todo, nome: string) => (nome in valores ? String(valores[nome]) : todo));
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Os modelos de página
// ---------------------------------------------------------------------------------------------------------------

const google = (titulo: string) =>
  ({
  tipo: "grupo",
  rotulo: "Busca do Google e prévia no WhatsApp",
  ajuda: `O título e a frase que aparecem no Google e quando alguém compartilha a página. ${titulo}`,
  campos: {
    titulo: { tipo: "texto", rotulo: "Título para o Google", max: 70, min: 5, ajuda: "De 5 a 70 letras. Diga o que é e onde (ex.: Coffee break em Juiz de Fora)." },
    descricao: { tipo: "texto", rotulo: "Descrição para o Google", max: 170, min: 50, linhas: 3, ajuda: "De 50 a 170 letras: o resumo que aparece embaixo do título." },
  },
  }) as const;
type ExtraDoTexto = Omit<Partial<CampoTexto>, "tipo" | "rotulo">;
const textoCurto = (rotulo: string, max = 140, extra: ExtraDoTexto = {}) => ({ tipo: "texto", rotulo, max, ...extra }) as const;
const textoLongo = (rotulo: string, max = 600, extra: ExtraDoTexto = {}) => ({ tipo: "texto", rotulo, max, linhas: 4, ...extra }) as const;
const foto = (rotulo: string) => ({ tipo: "foto", rotulo }) as const;
const fotoOpcional = (rotulo: string) => ({ tipo: "foto", rotulo, opcional: true }) as const;
const categoria = (rotulo: string, opcional = false) => ({ tipo: "categoria", rotulo, ...(opcional ? { opcional: true as const } : {}) }) as const;
const linkOpcional = (rotulo: string) => ({ tipo: "link", rotulo, opcional: true }) as const;
/** Os textos de um turno do cardápio (entrada "Agora", E25.2). */
const turnoDoCardapio = (rotulo: string) =>
  ({
    tipo: "grupo",
    rotulo,
    campos: {
      saudacao: textoCurto("Saudação", 80),
      titulo: textoCurto("Título da faixa", 60),
      texto: textoCurto("Texto da faixa", 200),
      foto: foto("Foto da faixa"),
      botao: textoCurto("Texto do botão", 40),
      categoria: categoria("O botão leva para a categoria"),
      maisPedidos: textoCurto("Título dos mais pedidos", 60),
      tituloDasCategorias: textoCurto("Título das categorias do turno", 60),
      prioridade: {
        tipo: "repetir",
        rotulo: "Categorias em destaque no turno",
        nomeDoItem: "categoria",
        min: 0,
        max: 3,
        ajuda: "Até 3 categorias que aparecem grandes e primeiro neste turno, na ordem. As outras vêm depois, na ordem do cadastro.",
        campos: { categoria: categoria("Categoria") },
      },
    },
  }) as const;
const fotosComLegenda = (rotulo: string, min: number, max: number, ajuda?: string) =>
  ({
  tipo: "repetir",
  rotulo,
  nomeDoItem: "foto",
  min,
  max,
  ...(ajuda ? { ajuda } : {}),
  campos: { foto: foto("Foto"), legenda: textoCurto("Legenda", 40, { min: 0 }) },
  }) as const;
const perguntas = (min: number, max: number) =>
  ({
  tipo: "repetir",
  rotulo: "Perguntas e respostas",
  nomeDoItem: "pergunta",
  min,
  max,
  campos: { pergunta: textoCurto("Pergunta", 120), resposta: textoLongo("Resposta", 600) },
  }) as const;
const tituloEItens = (rotulo: string, min: number, max: number, itensMax = 8) =>
  ({
  tipo: "repetir",
  rotulo,
  nomeDoItem: "bloco",
  min,
  max,
  campos: { titulo: textoCurto("Título", 60), itens: { tipo: "lista", rotulo: "Itens", item: textoCurto("Item", 120), min: 1, max: itensMax, nomeDoItem: "item" } },
  }) as const;
const abaDePacotes = (rotulo: string) =>
  ({
  tipo: "grupo",
  rotulo,
  campos: {
    aba: textoCurto("Nome da aba", 30),
    fotos: { ...fotosComLegenda("Fotos da aba", 3, 3), ajuda: "As 3 fotos do alto da aba." },
    onde: textoCurto("Onde e quando", 160),
    quem: textoCurto("Para quantas pessoas", 80),
    pacotes: {
      tipo: "repetir",
      rotulo: "Pacotes",
      nomeDoItem: "pacote",
      min: 1,
      max: 4,
      campos: {
        nome: textoCurto("Nome do pacote", 40),
        para: textoCurto("Para quem", 80),
        itens: { tipo: "lista", rotulo: "O que vai no pacote", item: textoCurto("Item", 80), min: 1, max: 8, nomeDoItem: "item" },
        destaque: { tipo: "simnao", rotulo: "Destaque (Mais pedido)" },
      },
    },
  },
  }) as const;

/** Os modelos (o desenho de cada página fica no site; aqui, o que a equipe muda nele). */
export const MODELOS = {
  geral: {
    nome: "Dados da casa, menu e rodapé",
    campos: {
      nome: textoCurto("Nome da casa", 40),
      frase: textoCurto("Frase da casa (rodapé)", 140),
      sorvetes: textoCurto("Frase dos sorvetes (rodapé)", 140),
      endereco: {
        tipo: "grupo",
        rotulo: "Endereço",
        campos: {
          rua: textoCurto("Rua e número", 80),
          bairro: textoCurto("Bairro", 60),
          cep: textoCurto("CEP", 9, { formato: "cep", ajuda: "Ex.: 36046-000." }),
          cidade: textoCurto("Cidade", 60),
          estado: textoCurto("Estado (sigla)", 2, { formato: "uf", ajuda: "Ex.: MG." }),
        },
      },
      whatsapp: {
        tipo: "grupo",
        rotulo: "WhatsApp",
        campos: {
          texto: textoCurto("Como aparece", 20, { ajuda: "Ex.: (32) 98511-6507." }),
          numero: textoCurto("Número com 55 e DDD, só os dígitos", 13, { formato: "digitos", min: 12, ajuda: "Ex.: 5532985116507. É o que vai no link do WhatsApp." }),
        },
      },
      email: textoCurto("E-mail", 80, { formato: "email" }),
      instagram: textoCurto("Instagram (usuário, sem o @)", 30, { formato: "instagram", ajuda: "Ex.: emotionjf. O link é montado sozinho." }),
      ano: textoCurto("Ano de abertura", 4, { formato: "ano" }),
      menu: {
        tipo: "repetir",
        rotulo: "Menu do topo",
        nomeDoItem: "item do menu",
        min: 1,
        max: 7,
        ajuda: "Os itens do menu do topo, na ordem. O logo já leva ao Início. O rodapé repete o menu.",
        campos: { texto: textoCurto("Texto do item", 24), link: { tipo: "link", rotulo: "Leva para" } },
      },
      google: google("Vale para a página que não tiver o seu."),
    },
  },
  inicio: {
    nome: "Início",
    campos: {
      google: google("No Início, o título vai inteiro."),
      abertura: {
        tipo: "grupo",
        rotulo: "Abertura",
        campos: { titulo: textoCurto("Frase grande", 90), texto: textoLongo("Texto", 280) },
      },
      fotosDaAbertura: { ...fotosComLegenda("Fotos da abertura", 3, 3), ajuda: "As 3 fotos ao lado da frase grande." },
      momentos: {
        tipo: "repetir",
        rotulo: "Um dia na casa",
        nomeDoItem: "momento",
        min: 3,
        max: 3,
        ajuda: "Os 3 momentos do dia. Cada um leva à categoria do cardápio do horário (manhã e tarde, almoço, noite).",
        campos: {
          titulo: textoCurto("Título", 40),
          horario: textoCurto("Horário", 40),
          foto: foto("Foto"),
          texto: textoLongo("Texto", 240),
          link: textoCurto("Texto do link", 40),
        },
      },
      paraEmpresas: {
        tipo: "grupo",
        rotulo: "Faixa Para empresas",
        ajuda: "Os 3 serviços vêm da página Para empresas.",
        campos: { texto: textoLongo("Texto", 280) },
      },
      sessentaSabores: {
        tipo: "grupo",
        rotulo: "Faixa dos sorvetes 60 Sabores",
        campos: { texto: textoLongo("Texto", 400), fotos: fotosComLegenda("Fotos", 2, 2) },
      },
      instagram: {
        tipo: "repetir",
        rotulo: "Fotos do Instagram",
        nomeDoItem: "foto",
        min: 0,
        max: 6,
        campos: { foto: foto("Foto") },
      },
      visitar: { ...fotosComLegenda("Fotos da faixa Venha nos visitar", 0, 3), ajuda: "O endereço, o horário e os botões vêm dos Dados da casa e do sistema." },
    },
  },
  visite: {
    nome: "Visite",
    campos: {
      google: google(""),
      titulo: textoCurto("Título da página", 60),
      antesDeVir: {
        tipo: "repetir",
        rotulo: "Antes de vir",
        nomeDoItem: "cartão",
        min: 1,
        max: 6,
        campos: { titulo: textoCurto("Título", 40), texto: textoLongo("Texto", 280) },
      },
      espaco: fotosComLegenda("Fotos do espaço", 0, 8),
    },
  },
  perguntas: {
    nome: "Perguntas",
    campos: {
      google: google(""),
      titulo: textoCurto("Título da página", 60),
      apoio: textoLongo("Frase embaixo do título", 200),
      perguntas: perguntas(1, 20),
    },
  },
  privacidade: {
    nome: "Política de privacidade",
    campos: {
      google: google(""),
      titulo: textoCurto("Título da página", 60),
      aviso: textoCurto("Aviso no alto (deixe vazio para tirar)", 140, { min: 0 }),
      introducao: textoLongo("Introdução", 600),
      secoes: {
        tipo: "repetir",
        rotulo: "Seções",
        nomeDoItem: "seção",
        min: 1,
        max: 12,
        campos: {
          titulo: textoCurto("Título da seção", 80),
          paragrafos: { tipo: "lista", rotulo: "Parágrafos", item: textoLongo("Parágrafo", 1200), min: 1, max: 6, nomeDoItem: "parágrafo" },
        },
      },
      contato: {
        tipo: "grupo",
        rotulo: "Contato do responsável pelos dados",
        ajuda: "O e-mail é o dos Dados da casa.",
        campos: { titulo: textoCurto("Título", 80), quem: textoCurto("Quem responde", 120) },
      },
    },
  },
  "para-empresas": {
    nome: "Para empresas",
    campos: {
      google: google(""),
      abertura: { tipo: "grupo", rotulo: "Abertura", campos: { titulo: textoCurto("Frase grande", 100), texto: textoLongo("Texto", 280) } },
      fotosDaAbertura: {
        tipo: "repetir",
        rotulo: "Fotos da abertura",
        nomeDoItem: "foto",
        min: 3,
        max: 3,
        campos: { foto: foto("Foto") },
      },
      servicos: {
        tipo: "repetir",
        rotulo: "Os 3 serviços",
        nomeDoItem: "serviço",
        min: 3,
        max: 3,
        ajuda: "Coffee break, almoço e noite, nesta ordem (o ícone de cada um é fixo). Aparecem também no Início.",
        campos: { titulo: textoCurto("Nome do serviço", 40), texto: textoCurto("Frase", 120) },
      },
      nota: textoCurto("Nota embaixo dos pacotes (deixe vazio para tirar)", 200, { min: 0 }),
      selo: textoCurto("Frase em cada pacote (restrições alimentares)", 100),
      coffee: abaDePacotes("Aba Coffee break"),
      almoco: abaDePacotes("Aba Almoço"),
      noite: abaDePacotes("Aba Noite de hambúrguer"),
      caixaIndividual: {
        tipo: "grupo",
        rotulo: "Caixa individual (na aba Coffee break)",
        campos: { titulo: textoCurto("Título", 60), texto: textoCurto("Texto", 160), foto: foto("Foto") },
      },
      bomSaber: tituloEItens("Bom saber antes de pedir", 1, 6),
      recorrente: {
        tipo: "grupo",
        rotulo: "Plano recorrente",
        campos: {
          sobre: textoCurto("Chamada pequena", 40),
          titulo: textoCurto("Título", 80),
          texto: textoLongo("Texto", 400),
          itens: { tipo: "lista", rotulo: "Itens", item: textoCurto("Item", 100), min: 1, max: 6, nomeDoItem: "item" },
          foto: foto("Foto"),
        },
      },
      salao: {
        tipo: "grupo",
        rotulo: "O salão para eventos",
        campos: {
          sobre: textoCurto("Chamada pequena", 40),
          titulo: textoCurto("Título", 80),
          fotos: fotosComLegenda("Fotos", 2, 2),
          fatos: {
            tipo: "repetir",
            rotulo: "Números do salão",
            nomeDoItem: "número",
            min: 1,
            max: 4,
            campos: { destaque: textoCurto("Destaque", 24), texto: textoCurto("Texto", 80) },
          },
        },
      },
      comoFunciona: {
        tipo: "repetir",
        rotulo: "Como funciona",
        nomeDoItem: "passo",
        min: 2,
        max: 6,
        campos: { titulo: textoCurto("Passo", 40), texto: textoCurto("Explicação", 140) },
      },
    },
  },
  servico: {
    nome: "Página de serviço",
    campos: {
      google: google("Pense em como a empresa procura (ex.: coffee break em Juiz de Fora)."),
      titulo: textoCurto("Título da página", 80),
      abertura: textoLongo("Abertura", 400),
      topicos: tituloEItens("Tópicos", 1, 4),
      perguntas: perguntas(1, 8),
    },
  },
  livre: {
    nome: "Página livre",
    campos: {
      google: google(""),
      titulo: textoCurto("Título da página", 80),
      blocos: {
        tipo: "blocos",
        rotulo: "Blocos da página",
        max: 20,
        ajuda: "Monte a página com blocos, de cima para baixo. Use Subir e Descer para mudar a ordem.",
        tipos: {
          texto: { rotulo: "Texto", campos: { titulo: textoCurto("Título do bloco (pode ficar vazio)", 80, { min: 0 }), texto: textoLongo("Texto", 2000, { linhas: 6 }) } },
          foto: { rotulo: "Foto", campos: { foto: foto("Foto"), legenda: textoCurto("Legenda", 80, { min: 0 }) } },
          galeria: { rotulo: "Galeria de fotos", campos: { titulo: textoCurto("Título (pode ficar vazio)", 80, { min: 0 }), fotos: fotosComLegenda("Fotos", 1, 8) } },
          cartoes: {
            rotulo: "Cartões",
            campos: {
              titulo: textoCurto("Título (pode ficar vazio)", 80, { min: 0 }),
              cartoes: { tipo: "repetir", rotulo: "Cartões", nomeDoItem: "cartão", min: 1, max: 6, campos: { titulo: textoCurto("Título", 60), texto: textoLongo("Texto", 280) } },
            },
          },
          perguntas: { rotulo: "Perguntas frequentes", campos: { titulo: textoCurto("Título (pode ficar vazio)", 80, { min: 0 }), perguntas: perguntas(1, 12) } },
          botao: { rotulo: "Botão", campos: { texto: textoCurto("Texto do botão", 40), link: { tipo: "link", rotulo: "Leva para" } } },
        },
      },
    },
  },
  // ---------------------------------------------------------------- E25.5 (CMS completo)
  avisos: {
    nome: "Avisos e campanhas",
    campos: {
      avisos: {
        tipo: "repetir",
        rotulo: "Avisos",
        nomeDoItem: "aviso",
        min: 0,
        max: 10,
        ajuda: "Faixa no alto do site que entra e sai sozinha na data e hora marcadas (horário da loja). Ex.: fechado no feriado, festival do hambúrguer.",
        campos: {
          texto: textoCurto("Texto do aviso", 160),
          onde: { tipo: "escolha", rotulo: "Onde aparece", opcoes: { todas: "Em todas as páginas", inicio: "Só no Início" } },
          entra: { tipo: "datahora", rotulo: "Entra em" },
          sai: { tipo: "datahora", rotulo: "Sai em" },
          link: linkOpcional("Leva para (opcional)"),
          textoDoLink: textoCurto("Texto do link (opcional)", 40, { min: 0 }),
        },
      },
    },
  },
  agenda: {
    nome: "Agenda",
    campos: {
      google: google(""),
      titulo: textoCurto("Título da página", 60),
      apoio: textoLongo("Frase embaixo do título (pode ficar vazia)", 280, { min: 0 }),
      eventos: {
        tipo: "repetir",
        rotulo: "Eventos",
        nomeDoItem: "evento",
        min: 0,
        max: 30,
        ajuda: "Cada evento sai do site sozinho depois do dia dele. Na semana do evento ele aparece também no Início.",
        campos: {
          titulo: textoCurto("Nome do evento", 80),
          data: { tipo: "data", rotulo: "Dia" },
          hora: textoCurto("Horário (pode ficar vazio)", 30, { min: 0, ajuda: "Ex.: a partir das 19h." }),
          texto: textoLongo("Texto", 600),
          foto: fotoOpcional("Foto (opcional)"),
          link: linkOpcional("Leva para (opcional)"),
        },
      },
    },
  },
  "quem-somos": {
    nome: "Quem somos",
    campos: {
      google: google(""),
      abertura: { tipo: "grupo", rotulo: "Abertura", campos: { titulo: textoCurto("Frase grande", 90), texto: textoLongo("Texto", 400) } },
      fotos: { tipo: "repetir", rotulo: "Fotos da abertura", nomeDoItem: "foto", min: 3, max: 3, campos: { foto: foto("Foto") } },
      historia: {
        tipo: "grupo",
        rotulo: "Nossa história",
        campos: {
          resumo: textoLongo("História", 1600, { linhas: 6 }),
          marcos: {
            tipo: "repetir",
            rotulo: "Linha do tempo",
            nomeDoItem: "marco",
            min: 0,
            max: 12,
            ajuda: "Os marcos da casa, com o ano (ex.: 2026, a abertura). Pode ficar vazia até a história real chegar.",
            campos: { ano: textoCurto("Ano", 4, { formato: "ano" }), texto: textoCurto("O que aconteceu", 200) },
          },
        },
      },
      missao: textoLongo("Missão", 400),
      visao: textoLongo("Visão", 400),
      valores: { tipo: "lista", rotulo: "Valores", item: textoCurto("Valor", 160), min: 1, max: 8, nomeDoItem: "valor" },
      valoresDaCasa: {
        tipo: "repetir",
        rotulo: "O jeito da casa (aparece no Início)",
        nomeDoItem: "item",
        min: 3,
        max: 3,
        campos: { titulo: textoCurto("Título", 40), texto: textoCurto("Texto", 200) },
      },
      fotosNoInicio: { tipo: "repetir", rotulo: "Fotos da história no Início", nomeDoItem: "foto", min: 2, max: 2, campos: { foto: foto("Foto") } },
    },
  },
  cardapio: {
    nome: "Cardápio no site",
    campos: {
      google: google("Os produtos, as categorias, os horários e o que acabou vêm do sistema."),
      turnos: {
        tipo: "grupo",
        rotulo: "Textos de cada turno",
        ajuda: "A faixa do alto do cardápio e a ordem das categorias mudam conforme a hora do dia.",
        campos: {
          manha: turnoDoCardapio("Manhã"),
          almoco: turnoDoCardapio("Almoço"),
          tarde: turnoDoCardapio("Tarde"),
          noite: turnoDoCardapio("Noite"),
          fechado: turnoDoCardapio("Casa fechada"),
        },
      },
      categorias: {
        tipo: "repetir",
        rotulo: "Textos e fotos das categorias",
        nomeDoItem: "categoria",
        min: 0,
        max: 40,
        ajuda: "Nome curto nas abas, frase e foto da porta de cada categoria. Categoria fora da lista usa o nome e a descrição do cadastro.",
        campos: {
          categoria: categoria("Categoria"),
          nomeCurto: textoCurto("Nome curto nas abas (pode ficar vazio)", 30, { min: 0 }),
          frase: textoCurto("Frase da categoria (pode ficar vazia)", 120, { min: 0 }),
          foto: fotoOpcional("Foto da porta (opcional; sem ela, a do primeiro produto com foto)"),
        },
      },
      destaques: { tipo: "produtos", rotulo: "Destaques da casa", max: 12, ajuda: "Ganham o selo Destaque, vêm primeiro na categoria e aparecem no alto do cardápio." },
      escondidos: { tipo: "produtos", rotulo: "Escondidos só no site", max: 200, ajuda: "Somem do site (cardápio, busca, Início e mapa do site); continuam vendendo na loja." },
    },
  },
} as const satisfies Record<string, { nome: string; campos: Campos }>;

/** Almoço da semana (S2/P11, site-almoco.ts): até quantos dias à frente dá para escolher (hoje + 13) e pratos por dia. */
export const ALMOCO_DIAS_A_FRENTE = 13;
export const ALMOCO_PRATOS_MAXIMO = 12;

export type Modelo = keyof typeof MODELOS;
export const NOMES_DOS_MODELOS = Object.keys(MODELOS) as Modelo[];
export type ConteudoDe<M extends Modelo> = ValorDosCampos<(typeof MODELOS)[M]["campos"]>;
export type ConteudoQualquer = Record<string, unknown>;

/** As páginas fixas do site (o endereço e o modelo ficam no código do site). A ordem é a da lista na gestão. */
export const PAGINAS_FIXAS = [
  { chave: "geral", modelo: "geral", endereco: null, nome: "Dados da casa, menu e rodapé" },
  { chave: "inicio", modelo: "inicio", endereco: "/", nome: "Início" },
  { chave: "para-empresas", modelo: "para-empresas", endereco: "/para-empresas", nome: "Para empresas" },
  { chave: "coffee-break", modelo: "servico", endereco: "/para-empresas/coffee-break", nome: "Coffee break" },
  { chave: "almoco-corporativo", modelo: "servico", endereco: "/para-empresas/almoco-corporativo", nome: "Almoço corporativo" },
  { chave: "eventos", modelo: "servico", endereco: "/para-empresas/eventos", nome: "Eventos no espaço" },
  { chave: "visite", modelo: "visite", endereco: "/visite", nome: "Visite" },
  { chave: "perguntas", modelo: "perguntas", endereco: "/perguntas", nome: "Perguntas" },
  { chave: "privacidade", modelo: "privacidade", endereco: "/privacidade", nome: "Política de privacidade" },
  // E25.5 (CMS completo, migração 0071)
  { chave: "quem-somos", modelo: "quem-somos", endereco: "/quem-somos", nome: "Quem somos" },
  { chave: "cardapio", modelo: "cardapio", endereco: "/cardapio", nome: "Cardápio no site" },
  { chave: "agenda", modelo: "agenda", endereco: "/agenda", nome: "Agenda" },
  { chave: "avisos", modelo: "avisos", endereco: null, nome: "Avisos e campanhas" },
] as const satisfies readonly { chave: string; modelo: Modelo; endereco: string | null; nome: string }[];
export type ChaveFixa = (typeof PAGINAS_FIXAS)[number]["chave"];

/**
 * Endereços do site que nenhuma página livre pode usar: as páginas fixas, as que ainda vão existir (RC-07 §2) e
 * os caminhos técnicos.
 */
export const ENDERECOS_RESERVADOS: readonly string[] = [
  "cardapio",
  "cardapio-foto",
  "site-foto",
  "previa",
  "para-empresas",
  "quem-somos",
  "visite",
  "perguntas",
  "privacidade",
  "termos",
  "agenda",
  "contato",
  "pedir",
  "sorvetes-60-sabores",
  "trabalhe-conosco",
  "equipe",
  "sitemap.xml",
  "robots.txt",
  "fotos",
  "marca",
  "compartilhar",
  "api",
  "_next",
  "favicon.ico",
  "gestao",
  "loja",
  "entrar",
];

/** Endereço de página livre: "/festival-do-hamburguer" (letras minúsculas sem acento, números e "-"). */
export function conferirEnderecoNovo(endereco: string): string | null {
  const m = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(endereco);
  if (!m || m[1]!.length > 60) return 'Endereço: comece com "/" e use só letras minúsculas sem acento, números e "-" (ex.: /festival-do-hamburguer), até 60 letras.';
  if (ENDERECOS_RESERVADOS.includes(m[1]!)) return "Este endereço já é de uma página do site. Escolha outro.";
  return null;
}

/** "Festival do Hambúrguer!" vira "/festival-do-hamburguer" (sugestão de endereço). */
export function enderecoSugerido(titulo: string): string {
  const base = titulo
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `/${base || "pagina"}`;
}

/** Endereços internos que um link pode usar sem a página existir no painel (as telas do sistema no site). */
export const LINKS_DO_SISTEMA: readonly string[] = ["/", "/cardapio", "/quem-somos", "/para-empresas", "/visite", "/perguntas", "/privacidade", "/agenda"];

// ---------------------------------------------------------------------------------------------------------------
// 4. Conferir e arrumar o conteúdo (gravação)
// ---------------------------------------------------------------------------------------------------------------

/** Código de foto da biblioteca: 20 letras de 0 a 9 e a a f. */
export const REGRA_DO_CODIGO_DA_FOTO = /^[0-9a-f]{20}$/;
/** Texto alternativo: de 3 a 160 letras (o leitor de tela lê inteiro). */
export const ALT_MAX = 160;

// Letras de controle (menos a quebra de linha), que nunca entram no texto.
// Faixas de letras invisíveis (espaço de largura zero, marcas de direção, separador de linha, BOM).
const INVISIVEIS: [number, number][] = [[0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff]];
const escapeU = (n: number) => `\\u${n.toString(16).padStart(4, "0")}`;
const CONTROLE = new RegExp(`[${escapeU(0)}-${escapeU(8)}${escapeU(0x0b)}-${escapeU(0x1f)}${escapeU(0x7f)}-${escapeU(0x9f)}${INVISIVEIS.map(([a, b]) => `${escapeU(a)}-${escapeU(b)}`).join("")}]`);

/** Verdadeiro se o texto tem letra de controle ou invisível (a quebra de linha não conta). */
export function temLetraDeControle(texto: string): boolean {
  return CONTROLE.test(texto);
}

const FORMATOS: Record<FormatoDoTexto, { regra: RegExp; mensagem: string }> = {
  cep: { regra: /^\d{5}-\d{3}$/, mensagem: "use o formato 00000-000" },
  uf: { regra: /^[A-Z]{2}$/, mensagem: "use as 2 letras maiúsculas do estado (ex.: MG)" },
  digitos: { regra: /^\d+$/, mensagem: "use só os dígitos" },
  email: { regra: /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i, mensagem: "e-mail inválido" },
  ano: { regra: /^(19|20)\d{2}$/, mensagem: "ano com 4 dígitos" },
  instagram: { regra: /^[A-Za-z0-9._]{1,30}$/, mensagem: "use só o usuário, sem @ e sem o endereço" },
};

/** Link aceito: interno ("/x", "/x/y", com #âncora) ou https:// de fora, sem espaço e sem aspas. */
export function linkValido(link: string): boolean {
  if (/[\s"'<>\\]/.test(link) || link.length > 300) return false;
  if (/^\/(?!\/)[a-z0-9\-/]*(#[a-z0-9-]{1,40})?$/.test(link)) return true;
  try {
    const u = new URL(link);
    return u.protocol === "https:" && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** O endereço interno de um link, sem a âncora ("/para-empresas#orcamento" vira "/para-empresas"); de fora: nulo. */
export function caminhoInterno(link: string): string | null {
  if (!link.startsWith("/")) return null;
  return link.split("#")[0]!.replace(/(.)\/+$/, "$1") || "/";
}

/** Onde juntar os erros e se é rascunho (no rascunho pode faltar coisa: vazio, foto sem escolher, lista curta). */
type Conferindo = { erros: string[]; rascunho: boolean };

function arrumarTexto(c: CampoTexto, valor: unknown, onde: string, k: Conferindo): string {
  if (valor === undefined && k.rascunho) return "";
  if (typeof valor !== "string") {
    k.erros.push(`${onde}: preencha o texto.`);
    return "";
  }
  let t = valor.replace(/\r\n?/g, "\n");
  if (CONTROLE.test(t)) {
    k.erros.push(`${onde}: tem uma letra invisível ou de controle. Apague e escreva de novo.`);
    return "";
  }
  if ((c.linhas ?? 1) > 1) {
    // Cada linha sem espaço no fim; no máximo uma linha em branco seguida (separa parágrafos).
    t = t
      .split("\n")
      .map((l) => l.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } else {
    if (t.includes("\n")) {
      k.erros.push(`${onde}: este campo é de uma linha só.`);
      return "";
    }
    t = t.replace(/\s+/g, " ").trim();
  }
  const min = c.min ?? 1;
  if (!k.rascunho && t.length < min) k.erros.push(min === 1 ? `${onde}: preencha.` : `${onde}: escreva pelo menos ${min} letras (tem ${t.length}).`);
  if (t.length > c.max) k.erros.push(`${onde}: no máximo ${c.max} letras (tem ${t.length}).`);
  if (t && c.formato && !FORMATOS[c.formato].regra.test(t)) k.erros.push(`${onde}: ${FORMATOS[c.formato].mensagem}.`);
  for (const m of marcasDoTexto(t))
    if (!Object.hasOwn(MARCAS, m)) k.erros.push(`${onde}: a marca {${m}} não existe. Marcas aceitas: ${Object.keys(MARCAS).map((x) => `{${x}}`).join(", ")}.`);
  return t;
}

function arrumarFoto(c: CampoFoto, valor: unknown, onde: string, k: Conferindo): FotoUsada | null {
  if (valor === null || valor === undefined) {
    if (!c.opcional && !k.rascunho) k.erros.push(`${onde}: escolha uma foto.`);
    return null;
  }
  if (typeof valor !== "object" || Array.isArray(valor)) {
    k.erros.push(`${onde}: foto em formato inválido.`);
    return null;
  }
  const v = valor as Record<string, unknown>;
  const sobra = Object.keys(v).filter((x) => x !== "codigo" && x !== "alt");
  if (sobra.length) k.erros.push(`${onde}: foto em formato inválido.`);
  const codigo = typeof v.codigo === "string" ? v.codigo : "";
  if (!REGRA_DO_CODIGO_DA_FOTO.test(codigo)) {
    k.erros.push(`${onde}: escolha uma foto da biblioteca.`);
    return null;
  }
  // O texto alternativo pode ficar vazio na gravação: a conferência antes de publicar barra.
  const alt = arrumarTexto({ tipo: "texto", rotulo: "", max: ALT_MAX, min: 0 }, typeof v.alt === "string" ? v.alt : "", `${onde} (texto alternativo)`, k);
  return { codigo, alt };
}

function arrumarLista<T>(valor: unknown, c: { min: number; max: number; nomeDoItem: string }, onde: string, k: Conferindo, item: (v: unknown, i: number) => T): T[] {
  if (valor === undefined && k.rascunho) return [];
  if (!Array.isArray(valor)) {
    k.erros.push(`${onde}: lista em formato inválido.`);
    return [];
  }
  if (!k.rascunho && valor.length < c.min) k.erros.push(`${onde}: pelo menos ${c.min} ${c.nomeDoItem}${c.min > 1 ? "s" : ""}.`);
  if (valor.length > c.max) k.erros.push(`${onde}: no máximo ${c.max}.`);
  return valor.slice(0, c.max).map(item);
}

function arrumarCampo(c: Campo, valor: unknown, onde: string, k: Conferindo): unknown {
  switch (c.tipo) {
    case "texto":
      return arrumarTexto(c, valor, onde, k);
    case "foto":
      return arrumarFoto(c, valor, onde, k);
    case "link": {
      const t = typeof valor === "string" ? valor.trim() : "";
      if (valor !== undefined && valor !== "" && typeof valor !== "string") k.erros.push(`${onde}: link em formato inválido.`);
      else if (!t) {
        if (!k.rascunho && !c.opcional) k.erros.push(`${onde}: diga para onde o link leva.`);
      } else if (!linkValido(t)) k.erros.push(`${onde}: use um endereço do site começando com "/" (ex.: /cardapio) ou um link https:// completo.`);
      return t;
    }
    case "simnao":
      if (typeof valor !== "boolean" && !(k.rascunho && valor === undefined)) k.erros.push(`${onde}: escolha sim ou não.`);
      return valor === true;
    case "lista":
      return arrumarLista(valor, c, onde, k, (v, i) => arrumarTexto(c.item, v, `${onde}, ${c.nomeDoItem} ${i + 1}`, k));
    case "grupo":
      return arrumarCampos(c.campos, valor, onde, k);
    case "repetir":
      return arrumarLista(valor, c, onde, k, (v, i) => arrumarCampos(c.campos, v, `${onde}, ${c.nomeDoItem} ${i + 1}`, k));
    case "escolha": {
      const t = typeof valor === "string" ? valor : "";
      if (t && Object.hasOwn(c.opcoes, t)) return t;
      if (!(k.rascunho && (valor === undefined || valor === ""))) k.erros.push(`${onde}: escolha uma das opções (${Object.values(c.opcoes).join(", ")}).`);
      return "";
    }
    case "datahora":
    case "data": {
      const t = typeof valor === "string" ? valor.trim() : "";
      if (!t) {
        if (!k.rascunho) k.erros.push(`${onde}: preencha ${c.tipo === "data" ? "o dia" : "o dia e a hora"}.`);
        return "";
      }
      if (!(c.tipo === "data" ? dataValida(t) : dataHoraValida(t))) k.erros.push(`${onde}: ${c.tipo === "data" ? "dia" : "dia e hora"} inválido.`);
      return t;
    }
    case "categoria": {
      const t = typeof valor === "string" ? valor.trim() : "";
      if (!t) {
        if (!k.rascunho && !c.opcional) k.erros.push(`${onde}: escolha a categoria.`);
        return "";
      }
      if (!REGRA_DO_ENDERECO_DO_CARDAPIO.test(t)) k.erros.push(`${onde}: categoria inválida.`);
      return t;
    }
    case "produtos": {
      if (valor === undefined && k.rascunho) return [];
      if (!Array.isArray(valor) || valor.some((x) => typeof x !== "number" || !Number.isInteger(x) || x < 1 || x > 2_147_483_647)) {
        k.erros.push(`${onde}: lista de produtos inválida.`);
        return [];
      }
      const unicos = [...new Set(valor as number[])];
      if (unicos.length > c.max) k.erros.push(`${onde}: no máximo ${c.max} produtos.`);
      return unicos.slice(0, c.max);
    }
    case "blocos":
      return arrumarLista(valor, { min: 0, max: c.max, nomeDoItem: "bloco" }, onde, k, (v, i) => {
        const tipo = v && typeof v === "object" ? (v as Record<string, unknown>).tipo : undefined;
        const t = typeof tipo === "string" && Object.hasOwn(c.tipos, tipo) ? c.tipos[tipo] : undefined;
        if (!t) {
          k.erros.push(`${onde}, bloco ${i + 1}: tipo de bloco desconhecido.`);
          return {};
        }
        return { tipo, ...arrumarCampos(t.campos, v, `${onde}, bloco ${i + 1} (${t.rotulo})`, k, ["tipo"]) };
      });
  }
}

function arrumarCampos(campos: Campos, valor: unknown, onde: string, k: Conferindo, permitidos: string[] = []): Record<string, unknown> {
  if (valor === undefined && k.rascunho) valor = {};
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
    k.erros.push(`${onde || "Conteúdo"}: formato inválido.`);
    return {};
  }
  const v = valor as Record<string, unknown>;
  const sobra = Object.keys(v).filter((x) => !Object.hasOwn(campos, x) && !permitidos.includes(x));
  if (sobra.length) k.erros.push(`${onde || "Conteúdo"}: campo desconhecido (${sobra.slice(0, 3).join(", ")}).`);
  const saida: Record<string, unknown> = {};
  for (const [chave, c] of Object.entries(campos)) saida[chave] = arrumarCampo(c, v[chave], onde ? `${onde} › ${c.rotulo}` : c.rotulo, k);
  return saida;
}

/**
 * Endereço de categoria e de produto do cardápio (site_slug, migração 0052). Dois nomes com o mesmo endereço: o mais
 * novo ganha "--2" (migração 0172; o site_slug nunca gera "--"), por isso aceita "-" ou "--" entre as partes.
 */
export const REGRA_DO_ENDERECO_DO_CARDAPIO = /^[a-z0-9]+(--?[a-z0-9]+)*$/;

/** "2026-12-24": dia que existe. */
export function dataValida(t: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === t;
}

/** "2026-12-24T18:00": dia e hora que existem (no fuso da unidade). */
export function dataHoraValida(t: string): boolean {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(t);
  return !!m && dataValida(m[1]!) && Number(m[2]) < 24 && Number(m[3]) < 60;
}

/** Tamanho máximo do conteúdo de uma página (o banco também confere). */
export const CONTEUDO_MAXIMO = 200_000;

/**
 * Confere e arruma (espaços, quebras de linha) o conteúdo de um modelo. Com erro: a lista, em português.
 * `rascunho`: pode faltar coisa (campo vazio, foto sem escolher, lista mais curta) para salvar o trabalho pela metade;
 * o tamanho máximo, os formatos, as marcas e os links continuam conferidos. Para publicar e para a prévia: completo.
 */
export function arrumarConteudo(
  modelo: Modelo,
  dados: unknown,
  opcoes: { rascunho?: boolean } = {},
): { ok: true; conteudo: ConteudoQualquer } | { ok: false; erros: string[] } {
  const k: Conferindo = { erros: [], rascunho: !!opcoes.rascunho };
  const conteudo = arrumarCampos(MODELOS[modelo].campos, dados, "", k);
  if (k.erros.length) return { ok: false, erros: [...new Set(k.erros)].slice(0, 20) };
  if (JSON.stringify(conteudo).length > CONTEUDO_MAXIMO) return { ok: false, erros: ["Conteúdo grande demais para uma página."] };
  return { ok: true, conteudo };
}

/** As seções (partes de cima) do modelo, na ordem: a unidade do selo "provisório" e do "o que mudou". */
export function secoesDoModelo(modelo: Modelo): { chave: string; rotulo: string }[] {
  return Object.entries(MODELOS[modelo].campos as Campos).map(([chave, c]) => ({ chave, rotulo: c.rotulo }));
}

// ---------------------------------------------------------------------------------------------------------------
// 5. Fotos, links e textos que o conteúdo usa
// ---------------------------------------------------------------------------------------------------------------

type Achado = { onde: string; foto?: FotoUsada; link?: string; texto?: string; categoria?: string; produtos?: number[] };

function percorrer(c: Campo, valor: unknown, onde: string, saida: Achado[]) {
  if (valor === null || valor === undefined) return;
  switch (c.tipo) {
    case "texto":
      if (typeof valor === "string") saida.push({ onde, texto: valor });
      return;
    case "foto":
      if (typeof valor === "object") saida.push({ onde, foto: valor as FotoUsada });
      return;
    case "link":
      if (typeof valor === "string") saida.push({ onde, link: valor });
      return;
    case "simnao":
    case "escolha":
    case "datahora":
    case "data":
      return;
    case "categoria":
      if (typeof valor === "string" && valor) saida.push({ onde, categoria: valor });
      return;
    case "produtos":
      if (Array.isArray(valor) && valor.length) saida.push({ onde, produtos: valor as number[] });
      return;
    case "lista":
      if (Array.isArray(valor)) valor.forEach((v, i) => typeof v === "string" && saida.push({ onde: `${onde}, ${c.nomeDoItem} ${i + 1}`, texto: v }));
      return;
    case "grupo":
      percorrerCampos(c.campos, valor, onde, saida);
      return;
    case "repetir":
      if (Array.isArray(valor)) valor.forEach((v, i) => percorrerCampos(c.campos, v, `${onde}, ${c.nomeDoItem} ${i + 1}`, saida));
      return;
    case "blocos":
      if (Array.isArray(valor))
        valor.forEach((v, i) => {
          const t = c.tipos[(v as { tipo?: string })?.tipo ?? ""];
          if (t) percorrerCampos(t.campos, v, `${onde}, bloco ${i + 1} (${t.rotulo})`, saida);
        });
      return;
  }
}

function percorrerCampos(campos: Campos, valor: unknown, onde: string, saida: Achado[]) {
  if (!valor || typeof valor !== "object") return;
  for (const [k, c] of Object.entries(campos)) percorrer(c, (valor as Record<string, unknown>)[k], onde ? `${onde} › ${c.rotulo}` : c.rotulo, saida);
}

function achados(modelo: Modelo, conteudo: ConteudoQualquer): Achado[] {
  const saida: Achado[] = [];
  percorrerCampos(MODELOS[modelo].campos, conteudo, "", saida);
  return saida;
}

/** Os códigos das fotos que o conteúdo usa (sem repetir). */
export function fotosDoConteudo(modelo: Modelo, conteudo: ConteudoQualquer): string[] {
  return [...new Set(achados(modelo, conteudo).flatMap((a) => (a.foto ? [a.foto.codigo] : [])))];
}

/** Os links internos (endereços do site) que o conteúdo usa. */
export function linksInternosDoConteudo(modelo: Modelo, conteudo: ConteudoQualquer): { onde: string; caminho: string }[] {
  return achados(modelo, conteudo).flatMap((a) => {
    const c = a.link ? caminhoInterno(a.link) : null;
    return c ? [{ onde: a.onde, caminho: c }] : [];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// 6. Conferência antes de publicar (RC-07 §4.2)
// ---------------------------------------------------------------------------------------------------------------

/** Palavras que denunciam texto de exemplo (a mesma ideia da conferência antes de produção do site). */
const PALAVRAS_DE_EXEMPLO = /(?<![\p{L}\p{N}])(exemplo|provis[óo]ri[oa]s?|lorem|ipsum|teste)(?![\p{L}\p{N}])/iu;
/** Título de seção com mais letras que isto fica grande demais no celular (aviso). */
const TITULO_LONGO_NO_CELULAR = 70;

export type ConferenciaDoSite = {
  /** O que impede publicar. */
  bloqueios: string[];
  /** O que vale olhar, mas não impede. */
  avisos: string[];
};

/**
 * Conferência antes de publicar: foto sem texto alternativo ou que não está na biblioteca e link para página
 * que não existe impedem; partes provisórias, palavras de exemplo e título longo para o celular só avisam.
 * `enderecosNoAr`: os endereços das páginas que estarão no ar (as fixas e as livres publicadas).
 */
export function conferirAntesDePublicar(
  modelo: Modelo,
  conteudo: ConteudoQualquer,
  contexto: {
    enderecosNoAr: ReadonlySet<string>;
    fotosDaBiblioteca: ReadonlySet<string>;
    provisorios: readonly string[];
    /**
     * O cardápio de agora (endereços das categorias; ids dos produtos que o site mostra e o nome de cada produto, mesmo
     * desligado), para avisar o que não está mais no site.
     */
    cardapio?: { categorias: ReadonlySet<string>; produtos: ReadonlySet<number>; nomes?: ReadonlyMap<number, string> };
  },
): ConferenciaDoSite {
  const bloqueios: string[] = [];
  const avisos: string[] = [];
  for (const a of achados(modelo, conteudo)) {
    if (a.categoria && contexto.cardapio && !contexto.cardapio.categorias.has(a.categoria))
      avisos.push(`${a.onde}: a categoria "${a.categoria}" não está no cardápio agora (sem produto, desligada ou com outro nome).`);
    if (a.produtos && contexto.cardapio) {
      const faltam = a.produtos.filter((x) => !contexto.cardapio!.produtos.has(x)).map((x) => contexto.cardapio!.nomes?.get(x) ?? `n.º ${x} (não existe)`);
      if (faltam.length) avisos.push(`${a.onde}: ${faltam.length === 1 ? "o produto" : "os produtos"} ${faltam.join(", ")} não ${faltam.length === 1 ? "está" : "estão"} no site agora (desligado ou sem categoria no site).`);
    }
    if (a.foto) {
      if (a.foto.alt.trim().length < 3) bloqueios.push(`${a.onde}: falta o texto alternativo da foto (o que aparece na foto, para quem não vê).`);
      if (!contexto.fotosDaBiblioteca.has(a.foto.codigo)) bloqueios.push(`${a.onde}: a foto não está na biblioteca.`);
    }
    if (a.link) {
      const c = caminhoInterno(a.link);
      if (c && !LINKS_DO_SISTEMA.includes(c) && !contexto.enderecosNoAr.has(c)) bloqueios.push(`${a.onde}: o link leva a ${c}, que não é uma página no ar.`);
    }
    if (a.texto) {
      if (PALAVRAS_DE_EXEMPLO.test(a.texto)) avisos.push(`${a.onde}: o texto fala em "${PALAVRAS_DE_EXEMPLO.exec(a.texto)![1]}". Confira se não é texto de exemplo.`);
      if (/T[íi]tulo|Frase grande|Pergunta/.test(a.onde.split(" › ").at(-1) ?? "") && a.texto.length > TITULO_LONGO_NO_CELULAR)
        avisos.push(`${a.onde}: título com ${a.texto.length} letras fica grande no celular (o ideal é até ${TITULO_LONGO_NO_CELULAR}).`);
    }
  }
  // Avisos com data: tem que sair depois de entrar.
  if (modelo === "avisos")
    for (const [i, x] of ((conteudo.avisos ?? []) as { entra?: string; sai?: string }[]).entries())
      if (x.entra && x.sai && x.sai <= x.entra) bloqueios.push(`Avisos, aviso ${i + 1}: a hora de sair precisa ser depois da hora de entrar.`);
  if (contexto.provisorios.length) {
    const nomes = secoesDoModelo(modelo).filter((s) => contexto.provisorios.includes(s.chave)).map((s) => s.rotulo);
    avisos.push(`Partes ainda provisórias (a confirmar com o responsável): ${nomes.join(", ")}. Elas vão ao ar com a marca de provisório e impedem a ida para produção.`);
  }
  return { bloqueios: [...new Set(bloqueios)], avisos: [...new Set(avisos)] };
}

// ---------------------------------------------------------------------------------------------------------------
// 7. O que mudou entre duas versões
// ---------------------------------------------------------------------------------------------------------------

/** O texto JSON com as chaves em ordem (o banco, em jsonb, guarda as chaves em outra ordem). */
export function jsonEstavel(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonEstavel).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${jsonEstavel((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

/** Verdadeiro se os dois conteúdos são iguais (sem olhar a ordem das chaves). */
export function mesmoConteudo(a: unknown, b: unknown): boolean {
  return jsonEstavel(a) === jsonEstavel(b);
}

/** As seções que mudaram de uma versão para outra (nomes, na ordem do modelo). Sem a de antes: todas. */
export function secoesQueMudaram(modelo: Modelo, antes: ConteudoQualquer | null, depois: ConteudoQualquer): string[] {
  return secoesDoModelo(modelo)
    .filter((s) => !antes || !mesmoConteudo(antes[s.chave], depois[s.chave]))
    .map((s) => s.rotulo);
}

// ---------------------------------------------------------------------------------------------------------------
// 8. Situação da página (lista da gestão)
// ---------------------------------------------------------------------------------------------------------------

export const SITUACOES_DA_PAGINA = ["no_ar", "rascunho", "esperando", "agendada", "fora_do_ar"] as const;
export type SituacaoDaPagina = (typeof SITUACOES_DA_PAGINA)[number];
export const NOME_DA_SITUACAO_DA_PAGINA: Readonly<Record<SituacaoDaPagina, string>> = {
  no_ar: "No ar",
  rascunho: "Rascunho não publicado",
  esperando: "Esperando publicação",
  agendada: "Publicação agendada",
  fora_do_ar: "Fora do ar",
};

/** Maior antecedência de um agendamento, em dias. */
export const AGENDAR_ATE_DIAS = 180;
/** Validade do link da prévia, em minutos. */
export const PREVIA_MINUTOS = 30;
/** Nota da versão (o que mudou, em poucas palavras): até 300 letras. */
export const NOTA_MAX = 300;
