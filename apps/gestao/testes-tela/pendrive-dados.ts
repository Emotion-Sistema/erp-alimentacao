/**
 * Dados do teste de tela do vídeo do pendrive (E34; decisão 0080): três produtos fictícios à venda, cada um com
 * uma foto desenhada aqui (cores diferentes, nunca foto de verdade), pelo caminho de verdade (o domínio, como a tela de
 * produtos). A saída é a lista dos produtos criados (id, nome e preço). Modo:
 *   tres <sufixo>   cria a categoria "Pendrive <sufixo>" e os três produtos.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/pendrive-dados.ts tres abcd
 */
import { crc32, deflateSync } from "node:zlib";
import { criarBanco } from "@erp/banco";
import { entrar, salvarCategoria, salvarFotoDoProduto, salvarProduto, SENHA_DE_TESTE, type Ator } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
const [modo, sufixo] = process.argv.slice(2);
if (modo !== "tres" || !sufixo || !/^[a-z0-9]{2,12}$/.test(sufixo)) throw new Error("Uso: tres <sufixo>");
/** PNG desenhado aqui (sem biblioteca de imagem): a cor do produto, um prato claro no meio e uma borda branca. */
function png(L: number, A: number, cor: [number, number, number]): Buffer {
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.from(tipo, "ascii");
    const tam = Buffer.alloc(4);
    tam.writeUInt32BE(dados.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
    return Buffer.concat([tam, t, dados, crc]);
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(L, 0);
  cab.writeUInt32BE(A, 4);
  cab[8] = 8;
  cab[9] = 2;
  const raio = Math.min(L, A) * 0.35;
  const linhas: Buffer[] = [];
  for (let y = 0; y < A; y++) {
    const linha = Buffer.alloc(1 + L * 3);
    for (let x = 0; x < L; x++) {
      const borda = x < 16 || y < 16 || x >= L - 16 || y >= A - 16;
      const prato = Math.hypot(x - L / 2, y - A / 2) < raio;
      linha.set(borda ? [255, 255, 255] : prato ? [245, 234, 214] : cor, 1 + x * 3);
    }
    linhas.push(linha);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", cab), bloco("IDAT", deflateSync(Buffer.concat(linhas))), bloco("IEND", Buffer.alloc(0))]);
}

const db = criarBanco(url, 2);
try {
  // O sócio cadastra. Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
  const socio: Ator = { ...(await entrar(db, { login: "gerente.geral", senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" };
  const cat = (await salvarCategoria(db, socio, { nome: `Pendrive ${sufixo}` })).id;
  const feitos: { id: number; nome: string; precoCentavos: number }[] = [];
  const cores = [
    { nome: "Hambúrguer da casa", preco: 3290, cor: { r: 190, g: 70, b: 30 }, w: 1200, h: 900 },
    { nome: "Suco de laranja", preco: 990, cor: { r: 240, g: 160, b: 20 }, w: 800, h: 1200 },
    // Sem palavra que outro arquivo busca no cardápio (o site.spec procura "bacon" e espera só o X-Bacon da semente; CI do PR 748,
    // com os dois arquivos no mesmo pedaço da rodada).
    { nome: "Porção de batata frita com cheddar e cebola", preco: 4590, cor: { r: 120, g: 150, b: 60 }, w: 1000, h: 1000 },
  ];
  for (const c of cores) {
    const nome = `${c.nome} ${sufixo}`;
    const p = await salvarProduto(db, socio, { nome, categoriaId: cat, precoCentavos: c.preco, precoDeliveryCentavos: c.preco + 500 });
    // Um prato claro no meio, sobre a cor do produto, com borda branca: dá para ver na TV se a foto saiu inteira.
    const foto = png(c.w, c.h, [c.cor.r, c.cor.g, c.cor.b]);
    await salvarFotoDoProduto(db, socio, { produtoId: p.id, arquivo: foto.toString("base64") });
    feitos.push({ id: p.id, nome, precoCentavos: c.preco });
  }
  console.log(JSON.stringify(feitos));
} finally {
  await db.destroy();
}
