/**
 * Dados fictícios do teste de tela do convênio na loja online (E27 parte 3, decisão 0059), pelo caminho de verdade (o
 * domínio, como o sócio faria). Dois modos:
 *   criar <cpf>     um convênio em que a empresa paga (10% em todos os produtos, delivery, com limite, 1 unidade por pedido
 *                   online) com uma pessoa daquele CPF;
 *   aprovar <email> a gestão aprova o pedido de vínculo da conta da loja com esse e-mail (com o código que a pessoa
 *                   informaria; só aqui o código é lido do banco).
 * Escreve o resultado em JSON na saída. Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/loja-convenio-dados.ts criar 11144477735
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import { decidirPedidoDeVinculo, entrar, salvarConvenio, salvarPessoaDoConvenio, SENHA_DE_TESTE, type Ator } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const [modo, valor] = process.argv.slice(2);
try {
  // Só aqui (dados de teste) o segundo fator do dono conta como confirmado: a tela o pede de verdade.
  const dono: Ator = { ...(await entrar(db, { login: "dono", senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" };
  if (modo === "criar") {
    const empresa = `Empresa da Loja ${randomUUID().slice(0, 5)}`;
    const convenio = await salvarConvenio(db, dono, {
      regras: {
        empresa,
        cnpj: null,
        contato: null,
        ativo: true,
        vigenciaInicio: "2026-01-01",
        vigenciaFim: null,
        desconto: { tipo: "porcento", porcento: 10 },
        categorias: null,
        dias: [0, 1, 2, 3, 4, 5, 6],
        horario: null,
        identificacao: "cpf",
        quemPaga: "empresa",
        // A empresa só paga pela loja com limite (H14 da 0059); 1 unidade por pedido online (H13, o padrão).
        limite: { periodo: "mes", tipo: "valor", valor: 1_000_000 },
        canais: ["delivery"],
        unidadesOnline: 1,
      },
    });
    await salvarPessoaDoConvenio(db, dono, { convenioId: convenio.id, nome: "Pessoa da Loja Tela", cpf: valor! });
    console.log(JSON.stringify({ convenioId: convenio.id, empresa }));
  } else if (modo === "aprovar") {
    const p = (
      await sql<{ id: number; codigo: string }>`
        SELECT p.id, p.codigo FROM cliente_convenio_pedido p JOIN cliente_dados d ON d.conta_id = p.conta_id
        WHERE d.email = ${valor} AND p.pessoa_id IS NOT NULL ORDER BY p.id DESC LIMIT 1`.execute(db)
    ).rows[0];
    if (!p) throw new Error("Pedido de vínculo não encontrado.");
    await decidirPedidoDeVinculo(db, dono, { pedidoId: p.id, aprovar: true, codigo: p.codigo });
    console.log(JSON.stringify({ aprovado: p.id }));
  } else throw new Error("uso: criar <cpf> | aprovar <email>");
} finally {
  await db.destroy();
}
