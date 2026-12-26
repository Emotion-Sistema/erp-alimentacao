/**
 * O carrinho do cardápio: o formato, a chave sorteada, o que fica guardado NESTE aparelho (só o formato esperado volta) e os
 * dados do convidado no formato que o servidor aceita. As regras de quando o carrinho sai ficam em `../meu-pedido/guardados`.
 */
import type { EscolhaNaTela } from "@erp/dominio/cardapio";
import { LINHAS_NO_CARRINHO, QUANTIDADE_POR_LINHA, type FormaDeReceber } from "@erp/dominio/loja-online";
import { CARRINHO, chaveDoPedidoComEstesItens, geracaoAtual, geracaoDaAba, itensParaEnviar, mesmoCarrinho, podeGravar, type EnderecoGuardado } from "../meu-pedido/guardados";

/** `para`: para quem é a linha quando a conta tem alergia (Clube, parte 5 da 0072, H32); sem ele, "para mim". */
export type Linha = { id: string; produtoId: number; nome: string; quantidade: number; escolha?: EscolhaNaTela; detalhe: string[]; observacao?: string; para?: "titular" | "outra" };
type Endereco = { rua: string; numero: string; complemento: string; referencia: string; cep: string };
type Cliente = { nome: string; telefone: string };
/**
 * `pagoCom`: os itens (como foram à revisão) do último "Pagar" que deu certo com este carrinho, que continua no aparelho com
 * uma chave nova (revisão do PR 401, item 1). Guardado junto, para valer também depois de voltar ao cardápio ou recarregar.
 * `montagem`: o número deste carrinho, sorteado. Muda quando começa outro (`mudarCarrinho`: esvaziou, "Pedir de novo"), e é por
 * ele que a página do pedido confirmado sabe se este é o carrinho que virou aquele pedido (`carrinhoDoPedidoSai`).
 */
export type Carrinho = { chave: string; montagem: string; linhas: Linha[]; receber: FormaDeReceber; bairroId: number | null; endereco: Endereco; cliente: Cliente; pagoCom?: string | null };

const ENDERECO_VAZIO: Endereco = { rua: "", numero: "", complemento: "", referencia: "", cep: "" };
/** A chave do carrinho é o segredo do pedido neste aparelho: sempre sorteada pelo gerador seguro do navegador. */
export const sorteio = () => {
  // randomUUID só existe em página segura (HTTPS ou localhost); o gerador de valores existe sempre.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b: Uint8Array = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};
export const novaChave = () => `c-${sorteio()}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
export const carrinhoNovo = (): Carrinho => ({ chave: novaChave(), montagem: sorteio(), linhas: [], receber: "entrega", bairroId: null, endereco: { ...ENDERECO_VAZIO }, cliente: { nome: "", telefone: "" } });

/** Nome e telefone do convidado no formato que o servidor aceita (ele confere de novo). */
export const clienteParaEnviar = (c: Cliente) => {
  const nome = c.nome.trim().replace(/\s+/g, " ");
  const telefone = c.telefone.replace(/\D/g, "");
  return nome.length >= 2 && nome.length <= 80 && /^[1-9][0-9]{9,10}$/.test(telefone) ? { nome, telefone } : undefined;
};

/** O carrinho guardado neste aparelho (só o formato esperado; o resto é descartado). Sem memória: começa vazio. */
export function lerGuardado(): Carrinho {
  try {
    const bruto = JSON.parse(localStorage.getItem(CARRINHO) ?? "null") as (Partial<Carrinho> & { geracao?: unknown }) | null;
    if (!bruto || typeof bruto !== "object" || typeof bruto.chave !== "string" || !Array.isArray(bruto.linhas)) return carrinhoNovo();
    // Gravado numa geração antiga (uma aba de antes da saída da conta gravou junto com ela): descartado (PR 353, 2ª rodada)
    // e APAGADO do aparelho, porque traz o endereço, o nome e o telefone de quem saiu. A aba de antes grava assim quando a
    // subida da geração, feita em outra aba, ainda não tinha chegado a ela; logo depois a subida chega, ela recarrega e
    // esta leitura, ao abrir, tira o que ficou (teste de tela "a corrida do 'Sair'", que às vezes achava a rua no aparelho).
    if ((typeof bruto.geracao === "string" ? bruto.geracao : "0") !== geracaoAtual()) {
      localStorage.removeItem(CARRINHO);
      return carrinhoNovo();
    }
    const linhas = bruto.linhas
      .filter((l): l is Linha => !!l && typeof l.id === "string" && Number.isSafeInteger(l.produtoId) && Number.isSafeInteger(l.quantidade) && typeof l.nome === "string")
      .slice(0, LINHAS_NO_CARRINHO)
      .map((l) => ({
        ...l,
        quantidade: Math.min(Math.max(1, l.quantidade), QUANTIDADE_POR_LINHA),
        detalhe: Array.isArray(l.detalhe) ? l.detalhe.filter((d) => typeof d === "string") : [],
        // "Para quem" não volta do aparelho (revisão do PR 404, item 1): a conta pode ter mudado; reabrir volta a "para mim"
        // (na dúvida, a cozinha é avisada).
        para: undefined,
      }));
    const e = (bruto.endereco ?? {}) as Partial<Endereco>;
    const texto = (v: unknown) => (typeof v === "string" ? v.slice(0, 120) : "");
    const cl = (bruto.cliente ?? {}) as Partial<Cliente>;
    return {
      chave: /^[A-Za-z0-9_-]{8,100}$/.test(bruto.chave) ? bruto.chave : novaChave(),
      montagem: typeof bruto.montagem === "string" && /^[A-Za-z0-9-]{8,64}$/.test(bruto.montagem) ? bruto.montagem : sorteio(),
      linhas,
      receber: bruto.receber === "retirada" ? "retirada" : "entrega",
      bairroId: Number.isSafeInteger(bruto.bairroId) ? (bruto.bairroId as number) : null,
      endereco: { rua: texto(e.rua), numero: texto(e.numero), complemento: texto(e.complemento), referencia: texto(e.referencia), cep: texto(e.cep) },
      cliente: { nome: texto(cl.nome).slice(0, 80), telefone: texto(cl.telefone).slice(0, 20) },
      pagoCom: typeof bruto.pagoCom === "string" && bruto.pagoCom.length <= 20_000 ? bruto.pagoCom : null,
    };
  } catch {
    return carrinhoNovo();
  }
}
export function guardar(c: Carrinho) {
  // Aba de antes da saída da conta (outra aba tocou "Sair", ou voltou pelo "Voltar"): não regrava o carrinho de quem saiu
  // e recarrega (revisão do PR 353, item 2).
  if (!podeGravar()) return;
  try {
    // Com a geração desta aba: se outra aba subiu a geração entre a conferência e esta gravação, a leitura descarta.
    localStorage.setItem(CARRINHO, JSON.stringify({ ...c, geracao: geracaoDaAba() }));
  } catch {
    /* navegador sem memória (aba anônima): o carrinho vale só nesta visita */
  }
}

/**
 * O carrinho que outra aba gravou passa a ser o desta. Só a chave desta fica, se o carrinho é o mesmo e foi com estes itens que ela
 * virou pedido: tocar em Pagar aqui devolve o pedido feito na outra aba, em vez de fazer um segundo. A chave de um pedido com
 * outros itens não fica: esconderia a do pedido que a outra aba está fazendo agora.
 */
export const deOutraAba = (daqui: Carrinho, guardado: Carrinho): Carrinho =>
  mesmoCarrinho(daqui, guardado) && chaveDoPedidoComEstesItens(daqui.chave, JSON.stringify(itensParaEnviar(daqui.linhas))) ? { ...guardado, chave: daqui.chave } : guardado;

/** O carrinho sem os dados pessoais (endereço, nome, telefone): os itens e a chave ficam. */
export const semDadosPessoais = (c: Carrinho): Carrinho => ({ ...c, bairroId: null, endereco: { ...ENDERECO_VAZIO }, cliente: { nome: "", telefone: "" } });

/** O carrinho com o último endereço do convidado (só depois do toque em "Usar o último endereço"; E28 parte 2, H5). */
export const comEndereco = (c: Carrinho, e: EnderecoGuardado): Carrinho => ({
  ...c,
  bairroId: e.bairroId,
  endereco: { rua: e.rua, numero: e.numero, complemento: e.complemento, referencia: e.referencia, cep: e.cep },
});

/** O endereço só vai ao servidor quando está no formato certo (o servidor confere de novo). */
export function enderecoParaEnviar(e: Endereco) {
  const rua = e.rua.trim().replace(/\s+/g, " ");
  const numero = e.numero.trim();
  if (rua.length < 2 || !numero || !/^[0-9A-Za-z /-]{1,10}$/.test(numero)) return undefined;
  const cep = e.cep.trim();
  return {
    rua: rua.slice(0, 120),
    numero,
    ...(e.complemento.trim() ? { complemento: e.complemento.trim().slice(0, 60) } : {}),
    ...(e.referencia.trim() ? { referencia: e.referencia.trim().slice(0, 120) } : {}),
    ...(/^\d{5}-?\d{3}$/.test(cep) ? { cep } : {}),
  };
}
