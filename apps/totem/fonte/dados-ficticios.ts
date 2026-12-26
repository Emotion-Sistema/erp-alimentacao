/**
 * DADOS FICTÍCIOS do totem: só para ver e testar as telas. NADA aqui é real nem vai para o ar como verdade.
 * Nomes e preços copiados do protótipo (cerebro/frentes/totens-prototipo/fonte.html, cardápio de exemplo de 18/11/2026);
 * alérgenos de EXEMPLO (no sistema, quem cadastra e confere é a cozinha). Fotos do site (imagem ilustrativa).
 * Quando a fonte real entrar (T2a), este arquivo deixa de ser usado pela tela.
 */
import type { CategoriaDoTotem, GrupoDeOpcoes, NomeDoIconeDeCategoria, Turno } from "./tipos";
import { TITULO_DO_TURNO } from "./turno";

export type ProdutoFicticio = {
  id: number;
  cat: string;
  nome: string;
  preco: number;
  foto?: string;
  desc: string;
  tipo: "simples" | "burger" | "executivo" | "torta";
  tirar?: string[];
  selo?: string;
  contem: string[];
  conferido?: boolean;
  opcionais?: { nome: string; itens: string[] }[];
  veg?: boolean;
  longo?: boolean;
  esgotado?: boolean;
  leve?: boolean;
  aPartir?: boolean;
};

export const FOTO = (nome: string) => `/fotos/${nome}.webp`;

export const CATEGORIAS_FICTICIAS: (Omit<CategoriaDoTotem, "avisoDeHorario"> & { icone: NomeDoIconeDeCategoria })[] = [
  { id: "burger", nome: "Hambúrgueres", texto: "Todos com 150 g de batata frita.", icone: "hamburguer" },
  { id: "almoco", nome: "Almoço", texto: "Das 11h às 14h30. Prato do dia e executivos.", icone: "almoco" },
  { id: "porcoes", nome: "Porções", texto: "Para dividir.", icone: "porcoes" },
  { id: "cafe", nome: "Cafeteria", texto: "Cafés, salgados e lanches.", icone: "cafe" },
  { id: "doces", nome: "Sobremesas", texto: "Tortas, brownies e cookies.", icone: "doces" },
  { id: "bebidas", nome: "Bebidas", texto: "Sucos naturais de 300 ml e mais.", icone: "bebidas" },
];

export const PRODUTOS_FICTICIOS: ProdutoFicticio[] = [
  { id: 1, cat: "burger", nome: "Cheddar E-MOTION Bacon", preco: 3490, foto: "cheddar-emotion-bacon", desc: "Brioche, bife 150 g, cama de bacon, barbecue, cheddar, picles e geleia de bacon.", tipo: "burger", tirar: ["Picles", "Barbecue", "Geleia de bacon"], selo: "Mais pedido", contem: ["glúten", "lactose"] },
  { id: 2, cat: "burger", nome: "Mr. Catra", preco: 4290, foto: "mr-catra", desc: "Brioche, tiras de alcatra, peito de peru, bacon, muçarela, cream cheese e anel de cebola.", tipo: "burger", tirar: ["Peito de peru", "Anel de cebola", "Cream cheese"], contem: ["glúten", "lactose"], longo: true },
  { id: 3, cat: "burger", nome: "Hambúrguer Especial", preco: 1990, desc: "Brioche, bife artesanal 100 g, maionese caseira, alface, tomate e batata palha.", tipo: "burger", tirar: ["Alface", "Tomate", "Maionese", "Batata palha"], contem: ["glúten"] },
  { id: 4, cat: "burger", nome: "Cheese Bacon", preco: 2490, desc: "Brioche, bife 100 g, muçarela, bacon, maionese caseira, alface, tomate e batata palha.", tipo: "burger", tirar: ["Alface", "Tomate", "Maionese", "Batata palha"], contem: ["glúten", "lactose"] },
  { id: 5, cat: "burger", nome: "Australian BBQ", preco: 3490, desc: "Pão australiano, bife 150 g, duplo cheddar, cama de bacon, cebola caramelizada e barbecue.", tipo: "burger", tirar: ["Cebola caramelizada", "Barbecue"], selo: "Últimas unidades", contem: ["glúten", "lactose"] },
  { id: 10, cat: "almoco", nome: "Prato do dia: Strogonoff de frango", preco: 2300, foto: "strogonoff", desc: "Arroz, batata palha e salada. O prato do dia muda todo dia.", tipo: "simples", contem: ["lactose"] },
  { id: 11, cat: "almoco", nome: "Monte seu executivo", preco: 3990, foto: "picanha-executivo", desc: "Arroz, acompanhamento, salada e a proteína que você escolher.", tipo: "executivo", aPartir: true, contem: [], opcionais: [{ nome: "glúten", itens: ["Nhoque ao molho da casa"] }, { nome: "lactose", itens: ["Purê", "Legumes na manteiga"] }], longo: true },
  { id: 20, cat: "porcoes", nome: "Trio Mineiro", preco: 4990, foto: "trio-mineiro", desc: "300 g de torresmo, 300 g de mandioca frita e 200 g de linguiça.", tipo: "simples", contem: [], longo: true },
  { id: 21, cat: "porcoes", nome: "Batata frita com queijo e bacon", preco: 2990, desc: "400 g de batata, queijo derretido e bacon.", tipo: "simples", contem: ["lactose"] },
  { id: 22, cat: "porcoes", nome: "Bolinhos de bacalhau", preco: 2490, desc: "12 unidades.", tipo: "simples", contem: ["glúten"] },
  { id: 23, cat: "porcoes", nome: "Bolinho de feijoada", preco: 2490, desc: "12 unidades.", tipo: "simples", esgotado: true, contem: ["glúten"] },
  { id: 30, cat: "cafe", nome: "Cappuccino da casa", preco: 1190, foto: "cappuccino", desc: "Espresso, leite vaporizado e a espuma da casa.", tipo: "simples", contem: ["lactose"] },
  { id: 31, cat: "cafe", nome: "Café coado", preco: 490, foto: "cafe-2", desc: "Feito na hora.", tipo: "simples", contem: [] },
  { id: 32, cat: "cafe", nome: "Café com leite", preco: 590, foto: "cafe-3", desc: "Café coado com leite quente.", tipo: "simples", contem: ["lactose"] },
  { id: 33, cat: "cafe", nome: "Pão de queijo", preco: 200, desc: "Por unidade, saindo do forno.", tipo: "simples", contem: ["lactose"], veg: true },
  { id: 34, cat: "cafe", nome: "Coxinha com catupiry", preco: 850, desc: "Massa da casa, frango e catupiry.", tipo: "simples", contem: ["glúten", "lactose"], conferido: false },
  { id: 40, cat: "doces", nome: "Fatia de torta Red Velvet", preco: 1890, foto: "torta-red-velvet", desc: "Massa aveludada e recheio cremoso.", tipo: "torta", selo: "Últimas unidades", contem: ["glúten", "lactose"], veg: true },
  { id: 41, cat: "doces", nome: "Fatia de torta de chocolate", preco: 1890, foto: "torta-chocolate-sorvete", desc: "Chocolate intenso. Fica ótima com sorvete.", tipo: "torta", contem: ["glúten", "lactose"], veg: true },
  { id: 42, cat: "doces", nome: "Brownie com Nutella", preco: 1250, desc: "Com amendoim ou morango.", tipo: "simples", contem: ["glúten", "lactose"], veg: true },
  { id: 50, cat: "bebidas", nome: "Limonada suíça", preco: 1390, foto: "limonada-suica", desc: "300 ml, natural.", tipo: "simples", contem: ["lactose"] },
  { id: 51, cat: "bebidas", nome: "Suco natural de laranja", preco: 1190, foto: "suco-4", desc: "300 ml, espremido na hora.", tipo: "simples", contem: [] },
  // Opção leve das sugestões (H31). Preço de EXEMPLO.
  { id: 53, cat: "bebidas", nome: "Água mineral 500 ml", preco: 450, desc: "Sem gás, gelada.", tipo: "simples", leve: true, contem: [] },
  { id: 52, cat: "bebidas", nome: "Vitamina de açaí", preco: 1690, desc: "Batida com leite.", tipo: "simples", contem: ["lactose"] },
];

const op = (grupo: string, n: number, nome: string, preco: number, esgotada = false) => ({ id: `${grupo}-${n}`, nome, precoCentavos: preco, esgotada });

export const GRUPOS_DO_EXECUTIVO: GrupoDeOpcoes[] = [
  { id: "arroz", nome: "Arroz", regra: "Escolha 1", minimo: 1, maximo: 1, definePreco: false, padrao: ["arroz-1"], opcoes: [op("arroz", 1, "Arroz ao alho", 0), op("arroz", 2, "Arroz branco", 0), op("arroz", 3, "Arroz com brócolis", 0), op("arroz", 4, "Arroz piamontese", 0)] },
  { id: "acomp", nome: "Acompanhamento", regra: "Escolha 1", minimo: 1, maximo: 1, definePreco: false, padrao: ["acomp-1"], opcoes: [op("acomp", 1, "Batata frita", 0), op("acomp", 2, "Batata rústica", 0), op("acomp", 3, "Nhoque ao molho da casa", 0), op("acomp", 4, "Purê", 0, true)] },
  { id: "salada", nome: "Salada", regra: "Escolha 1", minimo: 1, maximo: 1, definePreco: false, padrao: ["salada-1"], opcoes: [op("salada", 1, "Alface, tomate e cebola", 0), op("salada", 2, "Legumes na manteiga", 0)] },
  { id: "proteina", nome: "Proteína", regra: "Escolha 1", minimo: 1, maximo: 1, definePreco: true, padrao: [], opcoes: [op("proteina", 1, "Filé de frango (Simples)", 3990), op("proteina", 2, "Picanha suína (Simples)", 3990), op("proteina", 3, "Contrafilé (Especial)", 4990), op("proteina", 4, "Medalhão de alcatra com bacon (Especial)", 4990), op("proteina", 5, "Filé mignon (Premium)", 5990), op("proteina", 6, "Picanha (Premium)", 5990)] },
  { id: "extra", nome: "Quer acrescentar?", regra: "Opcional", minimo: 0, maximo: 9, definePreco: false, padrao: [], opcoes: [op("extra", 1, "Feijão", 400), op("extra", 2, "Salada extra", 400), op("extra", 3, "Arroz especial", 400), op("extra", 4, "Proteína simples extra", 1200)] },
];

export const GRUPOS_DA_TORTA: GrupoDeOpcoes[] = [
  { id: "acompanhar", nome: "Acompanhar com", regra: "Opcional, até 2", minimo: 0, maximo: 2, definePreco: false, padrao: [], opcoes: [op("acompanhar", 1, "Sorvete (60 g)", 690), op("acompanhar", 2, "Calda quente", 690), op("acompanhar", 3, "Licor", 690)] },
];

/**
 * "Combina com": pelos mais pedidos juntos (sem IA), sempre com a opção leve (H31). A torta (40) está aqui de propósito,
 * como "a mais pedida junto": a sobremesa nunca é sugerida (adendo de 26/12/2026 da 0066) e a fonte a tira.
 */
export const COMBINA_FICTICIO = [50, 40, 21, 53];

/** H30: ordem das categorias por turno. */
export const ORDEM_POR_TURNO: Record<Turno, string[]> = {
  manha: ["cafe", "doces", "bebidas", "burger", "porcoes", "almoco"],
  almoco: ["almoco", "burger", "porcoes", "cafe", "doces", "bebidas"],
  tarde: ["cafe", "doces", "bebidas", "burger", "porcoes", "almoco"],
  noite: ["burger", "porcoes", "bebidas", "doces", "cafe", "almoco"],
};

/** Descanso por horário: textos dos turnos do site e só produtos do momento. */
export const DESCANSO_FICTICIO: Record<Turno, { titulo: string; ids: number[] }> = {
  manha: { titulo: TITULO_DO_TURNO.manha, ids: [30, 31, 51, 32] },
  almoco: { titulo: TITULO_DO_TURNO.almoco, ids: [10, 11, 50] },
  tarde: { titulo: TITULO_DO_TURNO.tarde, ids: [40, 30, 41, 50] },
  noite: { titulo: TITULO_DO_TURNO.noite, ids: [1, 2, 20] },
};

/**
 * Mesas de EXEMPLO (H90): os números padrão do mapa da loja (`packages/dominio/src/mesas.ts`, 1 a 11, a 9 é o Mesão). Na
 * fonte real, a lista vem do cadastro de mesas da unidade, com os números que a gestão escolheu.
 */
export const MESAS_FICTICIAS: readonly { numero: number; apelido: string | null }[] = Array.from({ length: 11 }, (_, i) => ({
  numero: i + 1,
  apelido: i + 1 === 9 ? "Mesão" : null,
}));
