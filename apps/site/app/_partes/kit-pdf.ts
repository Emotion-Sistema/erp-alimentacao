/**
 * Kit para empresas em PDF (E25.7, decisão 0056; RC-07 §3.3): gerado no próprio site com os MESMOS textos e fotos da
 * página Para empresas publicada no painel (e os contatos dos Dados da casa). Nada de preço (decisão 0040, item 4: o
 * valor vai na proposta). Nada de serviço de fora: pdf-lib (só JavaScript) e as fotos refeitas pelo sharp.
 *
 * A4 em pé, letra Helvetica (já vem em todo leitor de PDF; só caracteres do alfabeto latino). O texto que tem selo de
 * provisório no painel leva a nota "Texto provisório." no rodapé, como na página.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import sharp from "sharp";
import type { ConteudoDe, FotoUsada } from "@erp/dominio/site-cms";
import { lerFotoDoSite } from "./conteudo-do-site";
import { ENDERECO_DO_SITE } from "./endereco-do-site";
import { enderecoEmUmaLinha, type Site } from "./site";

const A4 = { largura: 595.28, altura: 841.89 };
const MARGEM = 48;
const LARGURA_UTIL = A4.largura - 2 * MARGEM;
// Paleta Espuma e Brasa (tema-do-site.css): escuro do protótipo, brasa funda, creme e âmbar.
const COR = {
  escuro: rgb(0x2a / 255, 0x17 / 255, 0x10 / 255),
  texto: rgb(0x35 / 255, 0x1e / 255, 0x17 / 255),
  apoio: rgb(0x5a / 255, 0x3a / 255, 0x28 / 255),
  brasa: rgb(0x9c / 255, 0x3b / 255, 0x0a / 255),
  creme: rgb(0xf2 / 255, 0xe7 / 255, 0xd8 / 255),
  ambar: rgb(0xf6 / 255, 0xa5 / 255, 0x2b / 255),
  claro: rgb(0xff / 255, 0xf7 / 255, 0xea / 255),
};

/** Letras que a Helvetica do PDF (WinAnsi) escreve; o resto vira um parecido ou some. */
const WIN_ANSI_EXTRAS = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const TROCAS: Record<string, string> = { "→": "->", "←": "<-", "✓": "-", " ": " ", " ": " " };
export function textoDoPdf(t: string): string {
  let saida = "";
  for (const ch of t.normalize("NFC")) {
    const c = ch.codePointAt(0)!;
    if (ch === "\n" || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRAS.includes(ch)) saida += ch;
    else if (TROCAS[ch] !== undefined) saida += TROCAS[ch];
  }
  return saida;
}

/** A pasta das fotos que vieram com o site: o site roda de apps/site (produção) ou da raiz do repositório (testes). */
function pastaDasFotosDaCasa(): string | null {
  for (const p of [join(process.cwd(), "public", "fotos"), join(process.cwd(), "apps", "site", "public", "fotos")]) if (existsSync(p)) return p;
  return null;
}

let avisouEm = 0;
function registrar(mensagem: string, erro: unknown) {
  if (Date.now() - avisouEm < 60_000) return;
  avisouEm = Date.now();
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem, erro: erro instanceof Error ? erro.message : String(erro) }));
}

/** Os bytes de uma foto do painel: a que veio com o site (public/fotos) ou a enviada (banco). Falhou: registra e segue sem ela. */
async function bytesDaFoto(site: Site, f: FotoUsada): Promise<Buffer | null> {
  const src = site.foto(f).src;
  try {
    const daCasa = /^\/fotos\/([a-z0-9-]+)\.webp$/.exec(src);
    if (daCasa) {
      const pasta = pastaDasFotosDaCasa();
      if (!pasta) throw new Error("pasta public/fotos do site não encontrada");
      return await readFile(join(pasta, `${daCasa[1]}.webp`));
    }
    const enviada = /^\/site-foto\/([0-9a-f]{20})$/.exec(src);
    if (enviada) return await lerFotoDoSite(enviada[1]!);
    throw new Error(`foto em endereço inesperado: ${src}`);
  } catch (e) {
    registrar("kit para empresas: uma foto não entrou no PDF", e);
    return null;
  }
}

/** Folhas, texto que quebra linha, listas e fotos recortadas na medida. */
class Folhas {
  private pagina!: PDFPage;
  private y = 0;
  numero = 0;
  constructor(
    private doc: PDFDocument,
    private letra: PDFFont,
    private negrito: PDFFont,
    private rodape: string,
  ) {}

  nova() {
    this.pagina = this.doc.addPage([A4.largura, A4.altura]);
    this.numero++;
    this.y = A4.altura - MARGEM;
    this.pagina.drawRectangle({ x: 0, y: 0, width: A4.largura, height: 30, color: COR.creme });
    this.pagina.drawText(textoDoPdf(this.rodape), { x: MARGEM, y: 11, size: 8, font: this.letra, color: COR.apoio });
    const n = String(this.numero);
    this.pagina.drawText(n, { x: A4.largura - MARGEM - this.letra.widthOfTextAtSize(n, 8), y: 11, size: 8, font: this.letra, color: COR.apoio });
  }

  /** Garante espaço; sem espaço, folha nova. */
  cabe(altura: number) {
    if (this.y - altura < 48) this.nova();
  }

  pular(altura: number) {
    this.y -= altura;
  }

  get folha() {
    return this.pagina;
  }
  get topo() {
    return this.y;
  }

  /** As linhas de um texto na largura dada (quebra nas palavras; parágrafos por "\n"). */
  linhas(texto: string, tamanho: number, fonte: PDFFont, largura: number): string[] {
    const saida: string[] = [];
    for (const paragrafo of textoDoPdf(texto).split(/\n+/)) {
      let linha = "";
      for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
        const tentativa = linha ? `${linha} ${palavra}` : palavra;
        if (fonte.widthOfTextAtSize(tentativa, tamanho) <= largura || !linha) linha = tentativa;
        else {
          saida.push(linha);
          linha = palavra;
        }
      }
      if (linha) saida.push(linha);
    }
    return saida;
  }

  texto(t: string, o: { tamanho?: number; negrito?: boolean; cor?: ReturnType<typeof rgb>; x?: number; largura?: number; depois?: number } = {}) {
    const tamanho = o.tamanho ?? 10.5;
    const fonte = o.negrito ? this.negrito : this.letra;
    const altura = tamanho * 1.35;
    for (const l of this.linhas(t, tamanho, fonte, o.largura ?? LARGURA_UTIL - ((o.x ?? MARGEM) - MARGEM))) {
      this.cabe(altura);
      this.pagina.drawText(l, { x: o.x ?? MARGEM, y: this.y - tamanho, size: tamanho, font: fonte, color: o.cor ?? COR.texto });
      this.y -= altura;
    }
    this.y -= o.depois ?? 4;
  }

  titulo(t: string, tamanho = 18) {
    this.cabe(tamanho * 3);
    this.pular(6);
    this.texto(t, { tamanho, negrito: true, cor: COR.escuro, depois: 6 });
  }

  lista(itens: readonly string[], recuo = 12) {
    for (const item of itens) {
      this.cabe(14);
      this.pagina.drawCircle({ x: MARGEM + recuo - 7, y: this.y - 6.5, size: 1.8, color: COR.brasa });
      this.texto(item, { x: MARGEM + recuo, depois: 1 });
    }
    this.pular(4);
  }

  imagem(img: PDFImage, largura: number, altura: number, x = MARGEM) {
    this.cabe(altura + 6);
    this.pagina.drawImage(img, { x, y: this.y - altura, width: largura, height: altura });
    this.y -= altura + 10;
  }
}

/** Foto recortada na medida (em pontos; o arquivo vai com o dobro de pixels para sair nítida). */
async function fotoNaMedida(doc: PDFDocument, bytes: Buffer | null, largura: number, altura: number): Promise<PDFImage | null> {
  if (!bytes) return null;
  try {
    const jpg = await sharp(bytes).resize(Math.round(largura * 2), Math.round(altura * 2), { fit: "cover", position: "attention" }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    return await doc.embedJpg(jpg);
  } catch (e) {
    registrar("kit para empresas: uma foto não pôde ser refeita para o PDF", e);
    return null;
  }
}

/** O PDF do kit. Nulo: a página Para empresas não está no ar (ou o banco nunca respondeu). */
export async function montarKit(site: Site): Promise<Uint8Array | null> {
  const c = site.pagina("para-empresas", "para-empresas");
  if (!c) return null;
  const g = site.geral;
  const doc = await PDFDocument.create();
  doc.setTitle(textoDoPdf(`Kit para empresas - ${g.nome}`));
  doc.setAuthor(textoDoPdf(g.nome));
  doc.setSubject("Coffee break, almoço e noite para empresas");
  doc.setLanguage("pt-BR");
  doc.setCreator(textoDoPdf(`${g.nome} (site)`));
  doc.setProducer("pdf-lib");
  const letra = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const provisorio = site.provisoria("para-empresas");
  const rodape = `${g.nome} - ${ENDERECO_DO_SITE.replace(/^https:\/\//, "")}/para-empresas - valores na proposta${provisorio ? " - Texto provisório." : ""}`;
  const f = new Folhas(doc, letra, negrito, rodape);

  // Capa: faixa escura com o nome, a frase grande e a foto da abertura.
  f.nova();
  const faixa = 250;
  f.folha.drawRectangle({ x: 0, y: A4.altura - faixa, width: A4.largura, height: faixa, color: COR.escuro });
  f.folha.drawText("KIT PARA EMPRESAS", { x: MARGEM, y: A4.altura - 70, size: 10, font: negrito, color: COR.ambar });
  f.folha.drawText(textoDoPdf(g.nome), { x: MARGEM, y: A4.altura - 104, size: 30, font: negrito, color: COR.claro });
  let yCapa = A4.altura - 140;
  for (const l of f.linhas(c.abertura.titulo, 17, negrito, LARGURA_UTIL)) {
    f.folha.drawText(l, { x: MARGEM, y: yCapa, size: 17, font: negrito, color: COR.claro });
    yCapa -= 22;
  }
  for (const l of f.linhas(c.abertura.texto, 10.5, letra, LARGURA_UTIL).slice(0, 4)) {
    f.folha.drawText(l, { x: MARGEM, y: yCapa - 4, size: 10.5, font: letra, color: COR.creme });
    yCapa -= 14;
  }
  f.pular(faixa - 30);
  const fotosCapa = await Promise.all(c.fotosDaAbertura.slice(0, 3).map(async (x) => fotoNaMedida(doc, await bytesDaFoto(site, x.foto), (LARGURA_UTIL - 16) / 3, 170)));
  const larguraCapa = (LARGURA_UTIL - 16) / 3;
  f.cabe(176);
  fotosCapa.forEach((img, i) => img && f.folha.drawImage(img, { x: MARGEM + i * (larguraCapa + 8), y: f.topo - 170, width: larguraCapa, height: 170 }));
  f.pular(186);

  f.titulo("O que fazemos para empresas", 15);
  for (const s of c.servicos) {
    f.texto(s.titulo, { negrito: true, tamanho: 11.5, cor: COR.brasa, depois: 0 });
    f.texto(s.texto, { depois: 8 });
  }

  // Contatos (também no fim): quem recebe o kit liga ou pede o orçamento.
  const contatos = () => {
    f.titulo("Fale com a gente", 13);
    f.texto(`WhatsApp: ${g.whatsapp.texto}`, { depois: 0 });
    f.texto(`E-mail: ${g.email}`, { depois: 0 });
    f.texto(`Endereço: ${enderecoEmUmaLinha(site)}`, { depois: 0 });
    f.texto(`Pedido de orçamento: ${ENDERECO_DO_SITE}/para-empresas#orcamento`, { negrito: true, cor: COR.brasa, depois: 8 });
  };
  contatos();

  // Pacotes de cada serviço (sem preço: o valor vai na proposta).
  const abas: { chave: "coffee" | "almoco" | "noite"; aba: ConteudoDe<"para-empresas">["coffee"] }[] = [
    { chave: "coffee", aba: c.coffee },
    { chave: "almoco", aba: c.almoco },
    { chave: "noite", aba: c.noite },
  ];
  for (const { chave, aba } of abas) {
    f.nova();
    f.titulo(`Pacotes de ${aba.aba.toLowerCase()}`, 18);
    f.texto(aba.onde, { cor: COR.apoio, depois: 0 });
    f.texto(aba.quem, { cor: COR.apoio, depois: 8 });
    const larguraFoto = (LARGURA_UTIL - 16) / 3;
    const fotos = await Promise.all(aba.fotos.slice(0, 3).map(async (x) => fotoNaMedida(doc, await bytesDaFoto(site, x.foto), larguraFoto, 120)));
    f.cabe(126);
    fotos.forEach((img, i) => img && f.folha.drawImage(img, { x: MARGEM + i * (larguraFoto + 8), y: f.topo - 120, width: larguraFoto, height: 120 }));
    f.pular(132);
    for (const p of aba.pacotes) {
      f.cabe(60);
      f.texto(`${p.nome}${p.destaque ? "  (mais pedido)" : ""}`, { negrito: true, tamanho: 12.5, cor: COR.brasa, depois: 0 });
      f.texto(p.para, { cor: COR.apoio, depois: 2 });
      f.lista(p.itens);
    }
    f.texto(c.selo, { tamanho: 9.5, cor: COR.apoio, depois: 2 });
    if (chave === "coffee") {
      f.titulo(c.caixaIndividual.titulo, 13);
      f.texto(c.caixaIndividual.texto);
    }
  }
  if (c.nota) {
    f.pular(4);
    f.texto(c.nota, { tamanho: 9.5, cor: COR.apoio });
  }

  // Como funciona, bom saber, plano recorrente e o salão.
  f.nova();
  f.titulo("Como funciona", 18);
  c.comoFunciona.forEach((p, i) => {
    f.texto(`${i + 1}. ${p.titulo}`, { negrito: true, tamanho: 11.5, depois: 0 });
    f.texto(p.texto, { x: MARGEM + 14, depois: 6 });
  });
  for (const b of c.bomSaber) {
    f.titulo(b.titulo, 13);
    f.lista(b.itens);
  }
  f.titulo(c.recorrente.titulo, 13);
  f.texto(c.recorrente.texto);
  f.lista(c.recorrente.itens);
  f.titulo(c.salao.titulo, 13);
  f.lista(c.salao.fatos.map((x) => `${x.destaque}: ${x.texto}`));
  contatos();
  return doc.save();
}
