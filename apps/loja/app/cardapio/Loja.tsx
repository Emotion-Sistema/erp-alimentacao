"use client";

/**
 * Loja online, parte 1 (E26, decisão 0051; RC-08): o cardápio do delivery e o carrinho, no celular do cliente, sem
 * instalar nada. O carrinho fica só neste aparelho (memória do navegador); o servidor recalcula tudo a cada mudança
 * (preço, adicionais, taxa do bairro, frete grátis, mínimo, horário, pausa, limite e previsão) e a tela mostra o que o
 * servidor devolveu. "Pagar" fica desligado: o pagamento online chega na E27, e nenhum pedido online vai para a
 * cozinha antes disso.
 *
 * Aplicativo (E28 parte 2, decisão 0070):
 * - sem internet (ou com o cardápio que veio guardado no aparelho porque a rede não respondeu), o aviso aparece e o
 *   "Pagar" não sai do aparelho; preço e disponibilidade valem só os do servidor, na revisão e no "Pagar";
 * - o último endereço do convidado fica neste aparelho por 30 dias (a conta guarda o dela no servidor). Ele NÃO preenche
 *   sozinho: num celular emprestado ou de mais de uma pessoa, quem abre o cardápio depois não pode encontrar o endereço de
 *   quem pediu antes. A tela oferece o botão "Usar o último endereço (bairro Y)", só com o bairro; a rua e o número
 *   aparecem nos campos depois do toque (H5 e H6 da 0070, resposta do responsável em 18/12/2026);
 * - "Pedir de novo" (de "Meu pedido" e de "Seus pedidos"): o carrinho é montado com o que o servidor devolveu, com o aviso
 *   do que mudou de preço e do que não entrou.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { precoDaEscolha, type EscolhaNaTela, type SituacaoDoProduto } from "@erp/dominio/cardapio";
import {
  avisoDeAlergiaNoCardapio,
  enderecoDaFotoNaLoja,
  LINHAS_NO_CARRINHO,
  NOME_DA_FORMA_DE_RECEBER,
  QUANTIDADE_POR_LINHA,
  type CardapioOnline,
  type FormaDeReceber,
  type ItemDoCardapioOnline,
  type RevisaoDoPedidoOnline,
} from "@erp/dominio/loja-online";
import { textoDosPontos } from "@erp/dominio/clube-pontos";
import { CORTESIA_DADA, PREMIOS_POR_PEDIDO, PREMIOS_SO_NA_LOJA, TEXTO_DA_CORTESIA, type CortesiaDeAniversario, type PremiosDaConta } from "@erp/dominio/clube-premios";
import { PRESENTE_SO_NA_LOJA, type PresenteDeDescontoNaConta } from "@erp/dominio/clube-presentes";
import type { ClubeDaConta } from "@erp/dominio/clube-membro";
import { textoDosCentavos } from "@erp/dominio/produtos";
import type { ContaDoCliente } from "@erp/dominio/cliente-conta";
import type { RespostaDoPagar } from "@erp/dominio/loja-pagamento";
import { FORMAS_NA_ENTREGA, NOME_DA_FORMA_NA_ENTREGA, TROCO_MAXIMO_CENTAVOS, type FormaNaEntrega } from "@erp/dominio/entregas-na-entrega";
import { MOTIVO_CARRINHO_ENCERRADO } from "@erp/dominio/loja-acompanhar";
import {
  anotarNoPagar,
  chaveJaVirouPedido,
  chaveNaoServeMais,
  contaSaiuDoAparelho,
  enderecoDoConvidado,
  esquecerEnderecoDoConvidado,
  geracaoAtual,
  geracaoDaAba,
  guardarEnderecoDoConvidado,
  guardarPedido,
  haviaContaNoAparelho,
  itensParaEnviar,
  marcarContaNoAparelho,
  mesmoCarrinho,
  pegarPedidoDeNovo,
  podeGravar,
  vigiarAparelho,
  vigiarCarrinho,
  type EnderecoGuardado,
} from "../meu-pedido/guardados";
import { marcarCardapioDoAparelho, PAGAR_SEM_INTERNET, useSemInternet } from "../rede";

const GUARDADO = "emotion-loja-carrinho-v1";
const ESPERA_REVISAO_MS = 400;

/** `para`: para quem é a linha quando a conta tem alergia (Clube, parte 5 da 0072, H32); sem ele, "para mim". */
type Linha = { id: string; produtoId: number; nome: string; quantidade: number; escolha?: EscolhaNaTela; detalhe: string[]; observacao?: string; para?: "titular" | "outra" };
type Endereco = { rua: string; numero: string; complemento: string; referencia: string; cep: string };
type Cliente = { nome: string; telefone: string };
/**
 * `pagoCom`: os itens (como foram à revisão) do último "Pagar" que deu certo com este carrinho, que continua no aparelho com
 * uma chave nova (revisão do PR 401, item 1). Guardado junto, para valer também depois de voltar ao cardápio ou recarregar.
 * `montagem`: o número deste carrinho, sorteado. Muda quando começa outro (`mudarCarrinho`: esvaziou, "Pedir de novo"), e é por
 * ele que a página do pedido confirmado sabe se este é o carrinho que virou aquele pedido (`carrinhoDoPedidoSai`).
 */
type Carrinho = { chave: string; montagem: string; linhas: Linha[]; receber: FormaDeReceber; bairroId: number | null; endereco: Endereco; cliente: Cliente; pagoCom?: string | null };
type SituacaoDaConta = { conta: ContaDoCliente | null; entrarDisponivel: boolean };
type Resposta<T> = { ok: boolean; status: number; dados?: T; mensagem: string; motivo?: string };

const ENDERECO_VAZIO: Endereco = { rua: "", numero: "", complemento: "", referencia: "", cep: "" };
/** A chave do carrinho é o segredo do pedido neste aparelho: sempre sorteada pelo gerador seguro do navegador. */
const sorteio = () => {
  // randomUUID só existe em página segura (HTTPS ou localhost); o gerador de valores existe sempre.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b: Uint8Array = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};
const novaChave = () => `c-${sorteio()}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
/**
 * Cartão de TESTE (só com o provedor de simulação; E27 parte 2, decisão 0058): o formulário fictício não tem campo de
 * número; ele sorteia aqui, no navegador, um token falso ("A" aprovado, "R" recusado). No provedor real, os dados do
 * cartão vão do aparelho direto para a operadora, e só o token dela chega ao nosso servidor.
 */
const tokenDeTeste = (resultado: "A" | "R") => {
  const letras = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const b: Uint8Array = crypto.getRandomValues(new Uint8Array(24));
  return `SIMTOK${resultado}${Array.from(b, (x) => letras[x % letras.length]).join("")}`;
};
const carrinhoNovo = (): Carrinho => ({ chave: novaChave(), montagem: sorteio(), linhas: [], receber: "entrega", bairroId: null, endereco: { ...ENDERECO_VAZIO }, cliente: { nome: "", telefone: "" } });
/**
 * "Troco para quanto" em reais ("50", "100,00") para centavos inteiros (nunca número com vírgula). Vazio: nulo (sem troco).
 * Fora do formato: indefinido (a tela pede de novo). O servidor confere o resto (maior que o total, até R$ 200,00 de troco).
 */
function centavosDoTexto(t: string): number | null | undefined {
  const v = t.trim();
  if (!v) return null;
  const m = /^(\d{1,4})(?:,(\d{1,2}))?$/.exec(v);
  if (!m) return undefined;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** Nome e telefone do convidado no formato que o servidor aceita (ele confere de novo). */
const clienteParaEnviar = (c: Cliente) => {
  const nome = c.nome.trim().replace(/\s+/g, " ");
  const telefone = c.telefone.replace(/\D/g, "");
  return nome.length >= 2 && nome.length <= 80 && /^[1-9][0-9]{9,10}$/.test(telefone) ? { nome, telefone } : undefined;
};
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

async function chamar<T>(url: string, corpo?: unknown): Promise<Resposta<T>> {
  try {
    const r = await fetch(url, corpo === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });
    const j = (await r.json().catch(() => ({}))) as { mensagem?: string; motivo?: string };
    return { ok: r.ok, status: r.status, dados: r.ok ? (j as T) : undefined, mensagem: r.ok ? "" : (j.mensagem ?? "Algo deu errado. Tente de novo."), motivo: r.ok ? undefined : j.motivo };
  } catch {
    return { ok: false, status: 0, mensagem: "Sem conexão. Confira a internet e tente de novo." };
  }
}

/** O carrinho guardado neste aparelho (só o formato esperado; o resto é descartado). Sem memória: começa vazio. */
function lerGuardado(): Carrinho {
  try {
    const bruto = JSON.parse(localStorage.getItem(GUARDADO) ?? "null") as (Partial<Carrinho> & { geracao?: unknown }) | null;
    if (!bruto || typeof bruto !== "object" || typeof bruto.chave !== "string" || !Array.isArray(bruto.linhas)) return carrinhoNovo();
    // Gravado numa geração antiga (uma aba de antes da saída da conta gravou junto com ela): descartado (PR 353, 2ª rodada)
    // e APAGADO do aparelho, porque traz o endereço, o nome e o telefone de quem saiu. A aba de antes grava assim quando a
    // subida da geração, feita em outra aba, ainda não tinha chegado a ela; logo depois a subida chega, ela recarrega e
    // esta leitura, ao abrir, tira o que ficou (teste de tela "a corrida do 'Sair'", que às vezes achava a rua no aparelho).
    if ((typeof bruto.geracao === "string" ? bruto.geracao : "0") !== geracaoAtual()) {
      localStorage.removeItem(GUARDADO);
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
function guardar(c: Carrinho) {
  // Aba de antes da saída da conta (outra aba tocou "Sair", ou voltou pelo "Voltar"): não regrava o carrinho de quem saiu
  // e recarrega (revisão do PR 353, item 2).
  if (!podeGravar()) return;
  try {
    // Com a geração desta aba: se outra aba subiu a geração entre a conferência e esta gravação, a leitura descarta.
    // A chave que já virou pedido não é guardada (esta aba pode estar com a de antes do "Pagar" feito em outra).
    localStorage.setItem(GUARDADO, JSON.stringify({ ...c, chave: chaveJaVirouPedido(c.chave) ? novaChave() : c.chave, geracao: geracaoDaAba() }));
  } catch {
    /* navegador sem memória (aba anônima): o carrinho vale só nesta visita */
  }
}

/**
 * O carrinho que outra aba gravou passa a ser o desta. Só a chave desta fica, se já virou pedido e o carrinho é o mesmo: tocar em
 * Pagar aqui devolve o pedido feito na outra aba, em vez de fazer um segundo.
 */
const deOutraAba = (daqui: Carrinho, guardado: Carrinho): Carrinho =>
  mesmoCarrinho(daqui, guardado) && chaveJaVirouPedido(daqui.chave) ? { ...guardado, chave: daqui.chave } : guardado;

/** O carrinho sem os dados pessoais (endereço, nome, telefone): os itens e a chave ficam. */
const semDadosPessoais = (c: Carrinho): Carrinho => ({ ...c, bairroId: null, endereco: { ...ENDERECO_VAZIO }, cliente: { nome: "", telefone: "" } });

/** O carrinho com o último endereço do convidado (só depois do toque em "Usar o último endereço"; E28 parte 2, H5). */
const comEndereco = (c: Carrinho, e: EnderecoGuardado): Carrinho => ({
  ...c,
  bairroId: e.bairroId,
  endereco: { rua: e.rua, numero: e.numero, complemento: e.complemento, referencia: e.referencia, cep: e.cep },
});

/** O que vai à revisão, sem a chave do carrinho (para comparar o conteúdo). */
const semAChave = ({ chave: _chave, ...corpo }: { chave: string }) => JSON.stringify(corpo);

/** O que o "Pedir de novo" mostra no carrinho: o que mudou de preço e o que não entrou (o servidor disse). */
type AvisoDoPedirDeNovo = { entraram: number; mudou: { nome: string; aviso: string }[]; fora: { nome: string; quantidade: number; aviso: string }[] };

/** O endereço só vai ao servidor quando está no formato certo (o servidor confere de novo). */
function enderecoParaEnviar(e: Endereco) {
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

/** O produto tem tamanho, adicional ou combo: o aviso de alergia pode variar conforme a escolha (revisão do PR 404, item 4). */
const temEscolhas = (p: ItemDoCardapioOnline) => !!p.escolhas && (p.escolhas.tamanhos.length > 0 || p.escolhas.grupos.length > 0 || (p.escolhas.combo?.length ?? 0) > 0);

function textoDaSituacao(s: SituacaoDoProduto, voltaAs: string | null): string | null {
  if (s === "esgotado" || s === "acabou") return "Acabou por hoje";
  if (s === "fora_do_horario") return voltaAs ? `Volta às ${voltaAs}` : "Fora do horário";
  if (s === "ultimas") return "Últimas unidades";
  return null;
}
const podeVender = (s: SituacaoDoProduto) => s === "disponivel" || s === "ultimas";

export function Loja() {
  const [cardapio, setCardapio] = useState<CardapioOnline | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [carrinho, setCarrinho] = useState<Carrinho | null>(null);
  const [revisao, setRevisao] = useState<RevisaoDoPedidoOnline | null>(null);
  const [erroRevisao, setErroRevisao] = useState("");
  const [revisando, setRevisando] = useState(false);
  const [categoria, setCategoria] = useState<number | "todas">("todas");
  const [busca, setBusca] = useState("");
  const [escolhendo, setEscolhendo] = useState<ItemDoCardapioOnline | null>(null);
  const [vendo, setVendo] = useState<"cardapio" | "pedido">("cardapio");
  const [aviso, setAviso] = useState("");
  const [pagarTocado, setPagarTocado] = useState(false);
  const [pagando, setPagando] = useState(false);
  const [erroPagar, setErroPagar] = useState("");
  const [formaDePagar, setFormaDePagar] = useState<"pix" | "cartao" | "na_entrega">("pix");
  /** Pagar na entrega (E29 parte 5): como o cliente vai pagar na porta e, no dinheiro, a nota dele ("troco para quanto"). */
  const [formaNaEntrega, setFormaNaEntrega] = useState<FormaNaEntrega>("dinheiro");
  const [trocoPara, setTrocoPara] = useState("");
  // A forma que vale na tela: pagar na entrega só quando o servidor oferece (a casa ligou e é entrega); sem pagamento online,
  // é a única. O cartão só com o provedor de cartão no ambiente.
  const formaEfetiva: "pix" | "cartao" | "na_entrega" =
    revisao?.naEntrega && (formaDePagar === "na_entrega" || !cardapio?.loja.pagamentoOnline)
      ? "na_entrega"
      : formaDePagar === "cartao" && cardapio?.loja.formas.includes("cartao")
        ? "cartao"
        : "pix";
  const usarNaEntrega = formaEfetiva === "na_entrega";
  const [cartaoDeTeste, setCartaoDeTeste] = useState<"A" | "R">("A");
  const [codigoDeTeste, setCodigoDeTeste] = useState("");
  const [conta, setConta] = useState<SituacaoDaConta | null>(null);
  // Os prêmios do Clube que a pessoa escolheu trocar por pontos neste pedido (parte 4 da 0072): só os ids; os pontos e o
  // preço são do servidor (na revisão e de novo no "Pagar").
  const [premiosEscolhidos, setPremiosEscolhidos] = useState<number[]>([]);
  // Responsável, 24/12/2026: "troca só na loja". Os prêmios saíram do carrinho porque o pedido passou a ser de entrega.
  const [premiosTirados, setPremiosTirados] = useState(false);
  // A cortesia de aniversário pedida agora (H73): o texto de confirmação, ou o erro.
  const [cortesia, setCortesia] = useState<{ ok: boolean; texto: string } | null>(null);
  const [pedindoCortesia, setPedindoCortesia] = useState(false);
  // O presente de desconto do Clube escolhido para este pedido (parte 6a da 0072): só o id; o desconto é do servidor. Só na
  // retirada; um por pedido.
  const [presenteEscolhido, setPresenteEscolhido] = useState<number | null>(null);
  const [deNovo, setDeNovo] = useState<AvisoDoPedirDeNovo | null>(null);
  // O último endereço do convidado neste aparelho: só OFERECIDO (o botão mostra o bairro), nunca preenchido sozinho (H5).
  const [ultimoEndereco, setUltimoEndereco] = useState<EnderecoGuardado | null>(null);
  const semInternet = useSemInternet();
  const jaPediuDeNovo = useRef(false);
  const ultimaRevisao = useRef(0);
  const ultimoGuardado = useRef("");
  // Os itens do último "Pagar" que deu certo (revisão do PR 401, item 1; `pagoCom` do carrinho): o carrinho fica no aparelho
  // com uma chave nova e os mesmos itens; enquanto eles não mudarem, nada vai para o "guardar" (senão a aba dos sócios veria
  // um "carrinho sem compra" igual ao que foi comprado). O banco confere também (clube_carrinho_guardar).
  const pagoCom = useRef<string | null>(null);
  useEffect(() => {
    pagoCom.current = carrinho?.pagoCom ?? null;
  }, [carrinho?.pagoCom]);
  const jaPreencheu = useRef(false);

  const carregar = useCallback(async () => {
    try {
      const r = await fetch("/api/loja/cardapio", { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as CardapioOnline & { mensagem?: string };
      if (r.ok) {
        setCardapio(j);
        setErroGeral("");
        // Veio guardado no aparelho (sem rede, ou a rede não respondeu a tempo): "pode estar desatualizado" e sem "Pagar".
        marcarCardapioDoAparelho(r.headers.get("x-loja-do-aparelho") === "1");
      } else setErroGeral(j.mensagem ?? "Algo deu errado. Tente de novo.");
    } catch {
      setErroGeral("Sem internet, e este aparelho ainda não tem o cardápio guardado. Confira a internet e tente de novo.");
    }
  }, []);
  useEffect(() => {
    const desligar = vigiarAparelho();
    void carregar();
    // Uma conta esteve neste aparelho: o carrinho guardado só aparece depois que o servidor confirmar que ela continua
    // aqui (revisão do PR 353, item 3). Sem conta, aparece na hora (e nenhum item tocado antes da resposta se perde).
    const havia = haviaContaNoAparelho();
    if (!havia) setCarrinho(lerGuardado());
    // A conta deste aparelho (opcional): sem ela, o cliente pede como convidado.
    void chamar<SituacaoDaConta>("/api/loja/conta").then((r) => {
      if (r.ok && r.dados?.conta) {
        marcarContaNoAparelho();
        if (havia) setCarrinho(lerGuardado());
      } else if (r.ok && r.dados) {
        // A conta saiu deste aparelho por fora (outro aparelho tocou "Sair de todos", a sessão venceu): o carrinho dela,
        // com o endereço e a chave, não fica para o próximo (3ª rodada da revisão do PR 344, item 4). O último endereço
        // guardado no aparelho também saiu (E28 parte 2).
        if (contaSaiuDoAparelho()) setCarrinho(carrinhoNovo());
        // Convidado: o último endereço deste aparelho fica OFERECIDO no botão (não preenche sozinho; decisão 0070, H5).
        else setUltimoEndereco(enderecoDoConvidado());
      } else if (havia) setCarrinho(semDadosPessoais(lerGuardado())); // sem resposta: nada do endereço, do nome e do telefone
      else setUltimoEndereco(enderecoDoConvidado()); // sem resposta e nenhuma conta esteve aqui: o convidado
      setConta(r.ok && r.dados ? r.dados : { conta: null, entrarDisponivel: false });
    });
    // O cardápio (situação dos produtos e da loja) se atualiza sozinho a cada minuto, e na hora em que a internet volta.
    const relogio = setInterval(() => void carregar(), 60_000);
    const voltou = () => void carregar();
    window.addEventListener("online", voltou);
    return () => {
      clearInterval(relogio);
      window.removeEventListener("online", voltou);
      desligar();
    };
  }, [carregar]);

  // Com o cardápio guardado e o aparelho com rede (rede lenta, ou a internet acabou de voltar e a primeira leitura ainda
  // falhou), tenta a rede de novo a cada 5 s: voltando, o aviso some e o "Pagar" volta a funcionar. Sem rede nenhuma, não
  // tenta (o evento `online` chama na hora em que ela voltar).
  useEffect(() => {
    if (!semInternet) return;
    const t = setInterval(() => {
      if (navigator.onLine) void carregar();
    }, 5_000);
    return () => clearInterval(t);
  }, [semInternet, carregar]);

  const mudarCarrinho = useCallback((f: (c: Carrinho) => Carrinho) => {
    setCarrinho((c) => {
      if (!c) return c;
      const mudado = f(c);
      // Esvaziou: o próximo item começa outro carrinho.
      const novo = c.linhas.length > 0 && mudado.linhas.length === 0 ? { ...mudado, montagem: sorteio() } : mudado;
      guardar(novo);
      return novo;
    });
  }, []);
  // Duas abas do cardápio: a mudança feita na outra (e o carrinho comprado, que saiu) aparece nesta na hora.
  useEffect(
    () =>
      vigiarCarrinho((saiu) => {
        if (saiu) jaPreencheu.current = false; // com conta: o endereço dela volta a preencher o carrinho novo
        setCarrinho((c) => (c ? deOutraAba(c, lerGuardado()) : c));
      }),
    [],
  );

  // Logado: o endereço guardado preenche o carrinho vazio; "Pedir de novo" (?pedirDeNovo=1) traz o último carrinho.
  useEffect(() => {
    if (!cardapio || !carrinho || !conta?.conta || jaPreencheu.current) return;
    jaPreencheu.current = true;
    const c = conta.conta;
    const pedirDeNovo = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("pedirDeNovo") === "1";
    mudarCarrinho((atual) => {
      let novo = atual;
      if (c.endereco && !atual.endereco.rua && atual.bairroId === null)
        novo = {
          ...novo,
          bairroId: c.endereco.bairroId,
          endereco: { rua: c.endereco.rua, numero: c.endereco.numero, complemento: c.endereco.complemento ?? "", referencia: c.endereco.referencia ?? "", cep: c.endereco.cep ?? "" },
        };
      if (pedirDeNovo && c.carrinho?.length) {
        const linhas = c.carrinho.flatMap((i) => {
          const p = cardapio.itens.find((x) => x.id === i.produtoId);
          if (!p) return [];
          return [{ id: sorteio(), produtoId: p.id, nome: p.nome, quantidade: i.quantidade, ...(i.escolha ? { escolha: i.escolha as EscolhaNaTela } : {}), detalhe: detalheDaEscolha(p, i.escolha as EscolhaNaTela | undefined), ...(i.observacao ? { observacao: i.observacao } : {}) }];
        });
        novo = { ...novo, linhas, montagem: sorteio() };
      }
      return novo;
    });
    if (pedirDeNovo) {
      setVendo("pedido");
      try {
        window.history.replaceState(null, "", "/cardapio");
      } catch {
        /* sem histórico: só não limpa o endereço */
      }
    }
  }, [cardapio, carrinho, conta, mudarCarrinho]);

  /**
   * "Pedir de novo" (E28 parte 2, decisão 0070): chegou de "Meu pedido" ou de "Seus pedidos" (?pedirDeNovo=pedido) com os
   * itens que o servidor conferiu agora. O carrinho passa a ter SÓ esses itens (o que não está à venda fica de fora) e a
   * revisão do servidor dá o preço de agora, como sempre. O endereço é o de sempre (o último: da conta ou do aparelho).
   */
  useEffect(() => {
    if (!cardapio || !carrinho || jaPediuDeNovo.current) return;
    jaPediuDeNovo.current = true;
    if (new URLSearchParams(window.location.search).get("pedirDeNovo") !== "pedido") return;
    const p = pegarPedidoDeNovo();
    try {
      window.history.replaceState(null, "", "/cardapio");
    } catch {
      /* sem histórico: só não limpa o endereço */
    }
    if (!p) {
      setAviso("Não deu para pedir de novo aqui. Abra Meu pedido e toque em Pedir de novo outra vez.");
      return;
    }
    const entram = p.itens.flatMap((i) => (i.situacao === "indisponivel" ? [] : [i])).slice(0, LINHAS_NO_CARRINHO);
    const linhas: Linha[] = entram.map((i) => ({
      id: sorteio(),
      produtoId: i.produtoId,
      nome: i.nome,
      quantidade: Math.min(Math.max(1, i.quantidade), QUANTIDADE_POR_LINHA),
      ...(i.escolha ? { escolha: i.escolha as EscolhaNaTela } : {}),
      detalhe: i.detalhe,
      ...(i.observacao ? { observacao: i.observacao } : {}),
    }));
    const aceita = p.receber === "entrega" ? cardapio.loja.aceitaEntrega : cardapio.loja.aceitaRetirada;
    mudarCarrinho((c) => ({ ...c, linhas, montagem: sorteio(), ...(aceita ? { receber: p.receber } : {}) }));
    setDeNovo({
      entraram: linhas.length,
      mudou: entram.flatMap((i) => (i.aviso ? [{ nome: i.nome, aviso: i.aviso }] : [])),
      fora: p.itens.flatMap((i) => (i.situacao === "indisponivel" ? [{ nome: i.nome, quantidade: i.quantidade, aviso: i.aviso }] : [])),
    });
    setVendo("pedido");
  }, [cardapio, carrinho, mudarCarrinho]);

  // O pedido passou a ser de entrega (por qualquer caminho: o toque, "pedir de novo", o carrinho guardado): os prêmios do
  // Clube saem do carrinho, com o aviso (responsável, 24/12/2026: troca só para consumir ou retirar na loja).
  const receberAgora = carrinho?.receber ?? null;
  const [receberAnterior, setReceberAnterior] = useState(receberAgora);
  if (receberAnterior !== receberAgora) {
    setReceberAnterior(receberAgora);
    if (receberAgora !== "retirada" && premiosEscolhidos.length) {
      setPremiosEscolhidos([]);
      setPremiosTirados(true);
    }
    if (receberAgora !== "retirada") setPresenteEscolhido(null);
    if (receberAgora === "retirada") setPremiosTirados(false);
    setCortesia(null);
  }

  // A cada mudança do carrinho, o servidor refaz a conta (com uma pequena espera para juntar os toques).
  const logado = !!conta?.conta;
  // O presente que saiu da conta (usado em outro pedido, vencido ou encerrado) sai da escolha sozinho.
  const presentesDaConta = conta?.conta?.clube.presentes;
  const presenteValido = presenteEscolhido !== null && (presentesDaConta ?? []).some((p) => p.id === presenteEscolhido) ? presenteEscolhido : null;
  const corpoDaRevisao = useMemo(() => {
    if (!carrinho || carrinho.linhas.length === 0) return null;
    return {
      chave: carrinho.chave,
      receber: carrinho.receber,
      itens: itensParaEnviar(carrinho.linhas),
      ...(carrinho.receber === "entrega" && carrinho.bairroId !== null ? { bairroId: carrinho.bairroId } : {}),
      ...(carrinho.receber === "entrega" ? { endereco: enderecoParaEnviar(carrinho.endereco) } : {}),
      ...(!logado ? { cliente: clienteParaEnviar(carrinho.cliente) } : {}),
      ...(logado && premiosEscolhidos.length ? { premios: premiosEscolhidos.map((premioId) => ({ premioId })) } : {}),
      ...(logado && presenteValido !== null && carrinho.receber === "retirada" ? { presente: { presenteId: presenteValido } } : {}),
    };
  }, [carrinho, logado, premiosEscolhidos, presenteValido]);
  const textoDaRevisao = corpoDaRevisao ? JSON.stringify(corpoDaRevisao) : "";
  // A chave já virou um pedido (feito em outra aba, ou cuja resposta tinha se perdido) e o carrinho mudou: segue com outra.
  useEffect(() => {
    if (corpoDaRevisao && chaveNaoServeMais(corpoDaRevisao.chave, semAChave(corpoDaRevisao))) mudarCarrinho((c) => (c.chave === corpoDaRevisao.chave ? { ...c, chave: novaChave() } : c));
  }, [corpoDaRevisao, mudarCarrinho]);
  useEffect(() => {
    if (!textoDaRevisao) {
      setRevisao(null);
      setErroRevisao("");
      return;
    }
    const numero = ++ultimaRevisao.current;
    setRevisando(true);
    const t = setTimeout(async () => {
      const r = await chamar<RevisaoDoPedidoOnline>("/api/loja/revisar", JSON.parse(textoDaRevisao));
      if (numero !== ultimaRevisao.current) return;
      setRevisando(false);
      if (r.ok && r.dados) {
        setRevisao(r.dados);
        setErroRevisao("");
        // Logado: guarda o último carrinho e o endereço na conta ("pedir de novo"; só quando mudou). Com a chave do carrinho:
        // para o membro do Clube, o servidor guarda o carrinho para a aba dos sócios (decisão 0072, parte 7; o aceite diz).
        if (logado) {
          const corpo = JSON.parse(textoDaRevisao) as { chave: string; itens: unknown[]; bairroId?: number; endereco?: Record<string, string> };
          const itens = JSON.stringify(corpo.itens);
          if (pagoCom.current !== null && itens !== pagoCom.current) {
            pagoCom.current = null;
            mudarCarrinho((c) => ({ ...c, pagoCom: null }));
          }
          // Com os itens do último "Pagar" (pagoCom), o guardar vai SEM a chave: a conta lembra o endereço corrigido e o "pedir
          // de novo" (Pix vencido ou cartão recusado, a pessoa corrige só o endereço e paga de novo), mas o carrinho não vai para
          // a aba dos sócios (seria um "carrinho sem compra" igual ao comprado; o banco também descarta).
          const guardar = {
            carrinho: corpo.itens,
            ...(pagoCom.current === null ? { chave: corpo.chave } : {}),
            ...(corpo.bairroId !== undefined && corpo.endereco ? { endereco: { bairroId: corpo.bairroId, ...corpo.endereco } } : {}),
          };
          const texto = JSON.stringify(guardar);
          if (texto !== ultimoGuardado.current) {
            ultimoGuardado.current = texto;
            void chamar("/api/loja/conta/guardar", guardar);
          }
        }
      } else setErroRevisao(r.mensagem);
    }, ESPERA_REVISAO_MS);
    return () => clearTimeout(t);
    // A internet voltou (ou caiu): revisa de novo (a revisão que falhou sem rede não fica na tela).
  }, [textoDaRevisao, logado, semInternet, mudarCarrinho]);

  /**
   * "Pagar com Pix" (E27, decisão 0057): o servidor confere tudo de novo, reserva e gera o Pix; o total que a tela mostrou
   * vai junto só para conferir (o servidor nunca cobra por ele). Deu certo: o carrinho continua no aparelho com uma chave
   * nova (se o Pix vencer, paga de novo sem repetir o pedido antigo) e a tela vai para o acompanhamento do pedido.
   */
  async function pagar() {
    setPagarTocado(true);
    // Sem internet (ou com o cardápio guardado no aparelho): nada sai daqui. Pedir é sempre com o servidor (E28 parte 2).
    if (semInternet) {
      setErroPagar(PAGAR_SEM_INTERNET);
      return;
    }
    const naEntrega = usarNaEntrega;
    if (!revisao || !corpoDaRevisao || pagando || revisando || !(naEntrega ? revisao.naEntrega?.pode : revisao.podePagar)) return;
    const troco = naEntrega && formaNaEntrega === "dinheiro" ? centavosDoTexto(trocoPara) : null;
    if (troco === undefined) {
      setErroPagar("Troco para quanto: escreva só o valor da nota, como 50 ou 100,00 (ou deixe em branco).");
      return;
    }
    setPagando(true);
    setErroPagar("");
    // Convênio em que a empresa paga tudo (decisão 0059): nada é cobrado online; o pedido é confirmado na hora.
    const cartao = revisao.aPagarCentavos > 0 && formaDePagar === "cartao" && cardapio?.loja.formas.includes("cartao");
    const itensNoPagar = JSON.stringify(corpoDaRevisao.itens);
    const desfecho = await anotarNoPagar({ chave: corpoDaRevisao.chave, montagem: carrinho!.montagem, itens: itensNoPagar, corpo: semAChave(corpoDaRevisao) });
    const r = await chamar<RespostaDoPagar>("/api/loja/pedir", {
      ...corpoDaRevisao,
      // Para quem é cada linha (H32): só com alergia registrada na conta (a revisão não precisa; o "Pagar" grava no item).
      ...(alergias ? { itens: corpoDaRevisao.itens.map((it, n) => ({ ...it, para: carrinho?.linhas[n]?.para ?? "titular" })) } : {}),
      forma: naEntrega ? "na_entrega" : cartao ? "cartao" : "pix",
      ...(naEntrega ? { naEntrega: { forma: formaNaEntrega, ...(troco !== null ? { trocoParaCentavos: troco } : {}) } } : {}),
      ...(cartao && !naEntrega ? { cartaoToken: tokenDeTeste(cartaoDeTeste), ...(cardapio?.loja.cartaoPedeCodigo ? { codigoDeTeste } : {}) } : {}),
      totalVistoCentavos: revisao.totalCentavos,
      aPagarVistoCentavos: revisao.aPagarCentavos,
      // A troca: os pontos que a tela mostrou (o servidor confere com o "preço do dia" e recusa se mudou).
      ...(revisao.premios.length ? { pontosVistos: revisao.resgatePontos } : {}),
    });
    if (!r.ok || !r.dados) {
      if (r.status >= 400 && r.status < 500) desfecho("recusado");
      setPagando(false);
      setErroPagar(r.mensagem);
      // Esta chave já virou um pedido cujo link não vale mais (decisão 0068, revisão M1): chave nova, o próximo Pagar faz
      // outro pedido. Pelo motivo da resposta, nunca pelo texto.
      if (r.motivo === MOTIVO_CARRINHO_ENCERRADO) mudarCarrinho((c) => ({ ...c, chave: novaChave() }));
      return;
    }
    desfecho({ link: r.dados.acompanhar });
    pagoCom.current = itensNoPagar;
    mudarCarrinho((c) => ({ ...c, chave: novaChave(), pagoCom: itensNoPagar }));
    setPremiosEscolhidos([]);
    setPresenteEscolhido(null);
    setCortesia(null);
    // Convidado: o endereço desta entrega fica neste aparelho para a próxima (E28 parte 2, decisão 0070). Pedido da conta:
    // quem guarda é a conta, no servidor (nada no aparelho).
    const entregaDoConvidado = carrinho && !r.dados.logado && !r.dados.pedido.logado && carrinho.receber === "entrega" && carrinho.bairroId !== null;
    if (entregaDoConvidado && enderecoParaEnviar(carrinho.endereco)) guardarEnderecoDoConvidado({ bairroId: carrinho.bairroId!, ...carrinho.endereco });
    // O link fica em "Meu pedido"; ligado a uma conta, ele sai do aparelho junto com ela. Quem diz é o SERVIDOR (a conta que
    // ele usou no Pagar), não o que esta tela leu ao abrir: a conta pode ter entrado em outra aba (3ª rodada, item 3).
    guardarPedido(r.dados.acompanhar, { daConta: r.dados.pedido.logado });
    if (r.dados.logado) marcarContaNoAparelho();
    // Cartão recusado (nada cobrado) ou sem confirmação da operadora (se cobrado, volta sozinho): fica no carrinho, já com
    // uma chave nova, para tentar outro cartão ou o Pix.
    if (r.dados.pedido.situacao === "recusado" || r.dados.pedido.situacao === "sem_confirmacao") {
      setPagando(false);
      setErroPagar(r.dados.pedido.texto);
      return;
    }
    window.location.assign(`/pedido/${r.dados.acompanhar}`);
  }

  // A internet voltou: o "sem internet" do último toque em Pagar sai da tela.
  useEffect(() => {
    if (!semInternet) setErroPagar((e) => (e === PAGAR_SEM_INTERNET ? "" : e));
  }, [semInternet]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(""), 4000);
    return () => clearTimeout(t);
  }, [aviso]);

  function adicionar(p: ItemDoCardapioOnline, escolha?: EscolhaNaTela, observacao?: string) {
    const detalhe = detalheDaEscolha(p, escolha);
    mudarCarrinho((c) => {
      // O mesmo produto com a mesma escolha e observação soma na linha que já existe.
      // Só soma numa linha "para mim" (revisão do PR 404, item 1): o item novo nunca entra sem o alerta numa linha "para outra
      // pessoa"; nesse caso, linha nova (o padrão é "para mim").
      const igual = c.linhas.find(
        (l) => l.produtoId === p.id && l.para !== "outra" && JSON.stringify(l.escolha ?? null) === JSON.stringify(escolha ?? null) && (l.observacao ?? "") === (observacao ?? ""),
      );
      if (igual) return { ...c, linhas: c.linhas.map((l) => (l === igual ? { ...l, quantidade: Math.min(QUANTIDADE_POR_LINHA, l.quantidade + 1) } : l)) };
      if (c.linhas.length >= LINHAS_NO_CARRINHO) return c;
      return { ...c, linhas: [...c.linhas, { id: sorteio(), produtoId: p.id, nome: p.nome, quantidade: 1, ...(escolha ? { escolha } : {}), detalhe, ...(observacao ? { observacao } : {}) }] };
    });
    setAviso(carrinho && carrinho.linhas.length >= LINHAS_NO_CARRINHO ? `O carrinho já tem ${LINHAS_NO_CARRINHO} itens.` : `${p.nome} no carrinho.`);
  }

  const mudarQuantidade = (id: string, delta: number) =>
    mudarCarrinho((c) => ({
      ...c,
      linhas: c.linhas.flatMap((l) => (l.id !== id ? [l] : l.quantidade + delta <= 0 ? [] : [{ ...l, quantidade: Math.min(QUANTIDADE_POR_LINHA, l.quantidade + delta) }])),
    }));

  if (!cardapio || !carrinho)
    return erroGeral ? (
      <section className="lo-cartao" role="alert">
        <p>{erroGeral}</p>
        <button type="button" className="lo-botao lo-botao--secundario" onClick={() => void carregar()}>
          Tentar de novo
        </button>
      </section>
    ) : (
      <p className="lo-suave">Carregando o cardápio…</p>
    );

  const loja = cardapio.loja;
  // As alergias do membro logado (Clube, parte 5 da 0072): o aviso no cardápio (H11) e o "para quem" no carrinho (H32).
  const alergias = conta?.conta?.clube.membro?.alergias ?? null;
  const nomesDasAlergias = new Map((conta?.conta?.clube.alergenicosDaCasa ?? []).map((a) => [a.codigo, a.nome]));
  const avisoDeAlergia = (p: ItemDoCardapioOnline | undefined) =>
    alergias && p ? avisoDeAlergiaNoCardapio(p.alergenicos, alergias.alergenicos, nomesDasAlergias, temEscolhas(p)) : null;
  const mudarPara = (id: string, para: "titular" | "outra") => mudarCarrinho((c) => ({ ...c, linhas: c.linhas.map((l) => (l.id === id ? { ...l, para: para === "outra" ? "outra" : undefined } : l)) }));
  const categorias = cardapio.itens.map((p) => p.categoria).filter((c, i, l) => l.findIndex((x) => x.id === c.id) === i);
  const termo = semAcento(busca.trim());
  const vistos = cardapio.itens.filter((p) => (categoria === "todas" || p.categoria.id === categoria) && (!termo || semAcento(p.nome).includes(termo)));
  const quantos = carrinho.linhas.reduce((t, l) => t + l.quantidade, 0);
  const bairro = cardapio.bairros.find((b) => b.id === carrinho.bairroId) ?? null;
  // O botão do último endereço: convidado, com os campos ainda sem rua, e o bairro ainda atendido (o servidor confere de novo).
  const bairroDoUltimo = ultimoEndereco && !conta?.conta && !carrinho.endereco.rua.trim() ? (cardapio.bairros.find((b) => b.id === ultimoEndereco.bairroId) ?? null) : null;
  const formas = (["entrega", "retirada"] as const).filter((f) => (f === "entrega" ? loja.aceitaEntrega : loja.aceitaRetirada));
  const naRevisao = (i: number) => (revisao && revisao.itens.length === carrinho.linhas.length ? revisao.itens[i] : undefined);

  return (
    <div className={`lo lo--${vendo}`}>
      <section className={`lo-situacao ${loja.aberta && !loja.cheia ? "lo-situacao--aberta" : "lo-situacao--fechada"}`} aria-label="Situação da loja" data-testid="loja-situacao">
        <p className="lo-situacao__titulo">{loja.aberta ? (loja.cheia ? "Cozinha cheia agora" : "Aberto para pedidos") : "Fechado para pedidos agora"}</p>
        <p className="lo-situacao__texto">
          {loja.aberta ? (loja.cheia ? "Tente de novo daqui a pouco." : loja.texto) : loja.texto}
          {loja.pedidoMinimoCentavos > 0 && ` · Pedido mínimo ${textoDosCentavos(loja.pedidoMinimoCentavos)}`}
          {loja.freteGratisAcimaCentavos !== null && loja.aceitaEntrega && ` · Frete grátis a partir de ${textoDosCentavos(loja.freteGratisAcimaCentavos)}`}
        </p>
        <p className="lo-situacao__texto" data-testid="aviso-pagamento">
          {loja.avisoPagamento}
        </p>
      </section>

      <div className="lo-colunas">
        <section className="lo-cardapio" aria-labelledby="lo-cardapio-titulo">
          <h2 id="lo-cardapio-titulo" className="lo-titulo">
            Escolha os produtos
          </h2>
          <label className="lo-campo lo-campo--busca">
            <span className="lo-oculto">Procurar no cardápio</span>
            <input type="search" className="lo-entrada" placeholder="Procurar no cardápio" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </label>
          <div className="lo-chips" role="group" aria-label="Categorias">
            <button type="button" className="lo-chip" aria-pressed={categoria === "todas"} onClick={() => setCategoria("todas")}>
              Tudo
            </button>
            {categorias.map((c) => (
              <button key={c.id} type="button" className="lo-chip" aria-pressed={categoria === c.id} onClick={() => setCategoria(c.id)}>
                {c.nome}
              </button>
            ))}
          </div>
          {vistos.length === 0 ? (
            <p className="lo-suave">Nada encontrado. Procure por outro nome ou veja todas as categorias.</p>
          ) : (
            <ul className="lo-produtos" aria-label="Produtos">
              {vistos.map((p) => {
                const situacao = textoDaSituacao(p.situacao, p.voltaAs);
                const vende = podeVender(p.situacao);
                return (
                  <li key={p.id} className="lo-produto" data-testid={`produto-${p.id}`}>
                    <FotoDoProduto produto={p} />
                    <div className="lo-produto__texto">
                      <span className="lo-produto__nome">{p.nome}</span>
                      <span className="lo-produto__preco">
                        {p.escolhas?.tamanhos.length ? "a partir de " : ""}
                        {textoDosCentavos(p.precoCentavos)}
                      </span>
                      {situacao && <span className={vende ? "lo-selo" : "lo-selo lo-selo--fora"}>{situacao}</span>}
                      {avisoDeAlergia(p) && (
                        <span className={avisoDeAlergia(p)!.startsWith("Atenção") ? "lo-alergia" : "lo-alergia lo-alergia--conferencia"} data-testid={`alergia-${p.id}`}>
                          {avisoDeAlergia(p)}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="lo-botao"
                      aria-label={`Adicionar ${p.nome}`}
                      disabled={!vende}
                      onClick={() => (p.escolhas ? setEscolhendo(p) : adicionar(p))}
                    >
                      Adicionar
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="lo-pedido" aria-labelledby="lo-pedido-titulo" id="seu-pedido">
          <div className="lo-pedido__topo">
            <h2 id="lo-pedido-titulo" className="lo-titulo">
              Seu pedido
            </h2>
            <button type="button" className="lo-botao lo-botao--secundario lo-so-celular" onClick={() => setVendo("cardapio")}>
              Voltar ao cardápio
            </button>
          </div>
          {deNovo && (
            <div className="lo-de-novo" role="status" data-testid="pedir-de-novo-avisos">
              <p>
                <strong>{deNovo.entraram > 0 ? "Pedido anterior no carrinho." : "Nenhum item do pedido anterior está à venda agora."}</strong>{" "}
                {deNovo.entraram > 0 && "Os preços são os de agora; confira antes de pagar."}
              </p>
              {deNovo.mudou.length > 0 && (
                <ul aria-label="Preço que mudou" data-testid="pedir-de-novo-mudou">
                  {deNovo.mudou.map((m, i) => (
                    <li key={i}>
                      {m.nome}: {m.aviso}
                    </li>
                  ))}
                </ul>
              )}
              {deNovo.fora.length > 0 && (
                <>
                  <p>Não entraram (não estão à venda agora):</p>
                  <ul aria-label="Não entraram" data-testid="pedir-de-novo-fora">
                    {deNovo.fora.map((f, i) => (
                      <li key={i}>
                        {f.quantidade}x {f.nome}: {f.aviso}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <button type="button" className="lo-link" onClick={() => setDeNovo(null)}>
                Entendi
              </button>
            </div>
          )}
          {carrinho.linhas.length === 0 ? (
            <p className="lo-suave" data-testid="carrinho-vazio">
              O carrinho está vazio. Toque em Adicionar nos produtos.
            </p>
          ) : (
            <>
              {alergias && (
                <div className="lo-para-quem" data-testid="para-quem">
                  <p className="lo-suave">
                    Você tem alergia registrada no Clube. Em cada item, diga se é para você ou para outra pessoa: nos seus, a cozinha recebe o
                    aviso da sua alergia.
                  </p>
                  <button
                    type="button"
                    className="lo-link"
                    data-testid="tudo-para-mim"
                    onClick={() => mudarCarrinho((c) => ({ ...c, linhas: c.linhas.map((l) => ({ ...l, para: undefined })) }))}
                  >
                    Tudo para mim
                  </button>
                </div>
              )}
              <ul className="lo-linhas" aria-label="Itens do pedido">
                {carrinho.linhas.map((l, i) => {
                  const r = naRevisao(i);
                  const aviso = l.para === "outra" ? null : avisoDeAlergia(cardapio.itens.find((p) => p.id === l.produtoId));
                  return (
                    <li key={l.id} className="lo-linha" data-testid="linha-do-carrinho">
                      <div className="lo-linha__texto">
                        <span className="lo-linha__nome">{l.nome}</span>
                        {l.detalhe.length > 0 && <span className="lo-suave">{l.detalhe.join(" · ")}</span>}
                        {l.observacao && <span className="lo-suave">Obs.: {l.observacao}</span>}
                        {aviso && (
                          <span className={aviso.startsWith("Atenção") ? "lo-alergia" : "lo-alergia lo-alergia--conferencia"} data-testid="alergia-da-linha">
                            {aviso}
                          </span>
                        )}
                        {alergias && (
                          <span className="lo-para" role="radiogroup" aria-label={`Para quem é ${l.nome}`}>
                            {(
                              [
                                ["titular", "Para mim"],
                                ["outra", "Para outra pessoa"],
                              ] as const
                            ).map(([v, rotulo]) => (
                              <label key={v} className="lo-opcao">
                                <input type="radio" name={`para-${l.id}`} checked={(l.para ?? "titular") === v} onChange={() => mudarPara(l.id, v)} />
                                {rotulo}
                              </label>
                            ))}
                          </span>
                        )}
                        {r?.problema && (
                          <span className="lo-erro" role="status">
                            {r.problema}
                          </span>
                        )}
                      </div>
                      <div className="lo-linha__qtd" role="group" aria-label={`Quantidade de ${l.nome}`}>
                        <button type="button" className="lo-qtd" aria-label={l.quantidade === 1 ? `Tirar ${l.nome}` : `Diminuir ${l.nome}`} onClick={() => mudarQuantidade(l.id, -1)}>
                          −
                        </button>
                        <span aria-live="polite">{l.quantidade}</span>
                        <button type="button" className="lo-qtd" aria-label={`Aumentar ${l.nome}`} disabled={l.quantidade >= QUANTIDADE_POR_LINHA} onClick={() => mudarQuantidade(l.id, 1)}>
                          +
                        </button>
                      </div>
                      <span className="lo-linha__preco">{r && r.unitarioCentavos !== null ? textoDosCentavos(r.totalCentavos) : "—"}</span>
                    </li>
                  );
                })}
              </ul>

              {formas.length > 0 && (
                <fieldset className="lo-grupo">
                  <legend>Como você quer receber</legend>
                  {formas.map((f) => (
                    <label key={f} className="lo-opcao">
                      <input type="radio" name="receber" checked={carrinho.receber === f} onChange={() => mudarCarrinho((c) => ({ ...c, receber: f }))} />
                      {NOME_DA_FORMA_DE_RECEBER[f]}
                    </label>
                  ))}
                </fieldset>
              )}

              {carrinho.receber === "entrega" && loja.aceitaEntrega && (
                <fieldset className="lo-grupo" data-testid="endereco">
                  <legend>Endereço de entrega</legend>
                  <label className="lo-campo">
                    Bairro
                    <select
                      className="lo-entrada"
                      value={carrinho.bairroId ?? ""}
                      onChange={(e) => mudarCarrinho((c) => ({ ...c, bairroId: e.target.value ? Number(e.target.value) : null }))}
                    >
                      <option value="">Escolha o bairro</option>
                      {cardapio.bairros.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.nome} ({b.taxaCentavos ? textoDosCentavos(b.taxaCentavos) : "entrega grátis"})
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="lo-suave">Seu bairro não está na lista? Ainda não entregamos aí: escolha retirar na loja.</p>
                  {bairroDoUltimo && (
                    // Só o bairro no botão: a rua e o número aparecem nos campos depois do toque (celular emprestado, H5).
                    <button type="button" className="lo-link" data-testid="usar-ultimo-endereco" onClick={() => mudarCarrinho((c) => comEndereco(c, ultimoEndereco!))}>
                      Usar o último endereço (bairro {bairroDoUltimo.nome})
                    </button>
                  )}
                  {(
                    [
                      ["rua", "Rua", "street-address", 120],
                      ["numero", "Número (ou S/N)", "off", 10],
                      ["complemento", "Complemento (opcional)", "off", 60],
                      ["referencia", "Ponto de referência (opcional)", "off", 120],
                      ["cep", "CEP (opcional)", "postal-code", 9],
                    ] as const
                  ).map(([k, rotulo, auto, max]) => (
                    <label key={k} className="lo-campo">
                      {rotulo}
                      <input
                        className="lo-entrada"
                        value={carrinho.endereco[k]}
                        maxLength={max}
                        autoComplete={auto}
                        inputMode={k === "cep" ? "numeric" : undefined}
                        onChange={(e) => mudarCarrinho((c) => ({ ...c, endereco: { ...c.endereco, [k]: e.target.value } }))}
                      />
                    </label>
                  ))}
                  {bairro && <p className="lo-suave">Taxa de entrega em {bairro.nome}: {bairro.taxaCentavos ? textoDosCentavos(bairro.taxaCentavos) : "grátis"}.</p>}
                </fieldset>
              )}

              <fieldset className="lo-grupo" data-testid="quem-pede">
                <legend>Quem está pedindo</legend>
                {conta?.conta ? (
                  <p>
                    {conta.conta.nome}, pela sua conta. <a href="/entrar">Sua conta</a>
                  </p>
                ) : (
                  <>
                    <label className="lo-campo">
                      Seu nome
                      <input className="lo-entrada" autoComplete="name" maxLength={80} value={carrinho.cliente.nome} onChange={(e) => mudarCarrinho((c) => ({ ...c, cliente: { ...c.cliente, nome: e.target.value } }))} />
                    </label>
                    <label className="lo-campo">
                      Telefone com DDD
                      <input
                        className="lo-entrada"
                        type="tel"
                        autoComplete="tel"
                        inputMode="tel"
                        maxLength={20}
                        value={carrinho.cliente.telefone}
                        onChange={(e) => mudarCarrinho((c) => ({ ...c, cliente: { ...c.cliente, telefone: e.target.value } }))}
                      />
                    </label>
                    <p className="lo-suave">
                      {loja.pagamentoOnline
                        ? "Usamos seu nome e telefone só para este pedido: chamar você na retirada ou na entrega."
                        : "Não guardamos seu nome e telefone: eles ficam só neste aparelho, para o pedido."}{" "}
                      {conta?.entrarDisponivel && <a href="/entrar">Entrar na conta (opcional)</a>}
                    </p>
                  </>
                )}
              </fieldset>

              <section className="lo-resumo" aria-labelledby="lo-resumo-titulo" data-testid="resumo">
                <h3 id="lo-resumo-titulo" className="lo-subtitulo">
                  Revisar o pedido
                </h3>
                {erroRevisao && (
                  <p className="lo-erro" role="alert">
                    {erroRevisao}
                  </p>
                )}
                {!revisao ? (
                  <p className="lo-suave">Calculando…</p>
                ) : (
                  <>
                    {carrinho.receber === "retirada" ? (
                      <>
                        <PedirCortesia
                          cortesia={conta?.conta?.clube.cortesia ?? null}
                          resultado={cortesia}
                          pedindo={pedindoCortesia}
                          aoPedir={async () => {
                            setPedindoCortesia(true);
                            const r = await chamar<ClubeDaConta>("/api/loja/conta/clube-cortesia", {});
                            setPedindoCortesia(false);
                            const dada = conta?.conta?.clube.cortesia;
                            if (!r.ok || !r.dados) return setCortesia({ ok: false, texto: r.mensagem });
                            const clube = r.dados;
                            setConta((c) => (c?.conta ? { ...c, conta: { ...c.conta, clube } } : c));
                            setCortesia({ ok: true, texto: dada ? CORTESIA_DADA(textoDosPontos(dada.pontos), diaEMes(dada.ate)) : "" });
                          }}
                        />
                        <TrocarPontos
                          premios={conta?.conta?.clube.premios ?? null}
                          saldo={conta?.conta?.clube.pontos?.saldo ?? 0}
                          escolhidos={premiosEscolhidos}
                          aoMudar={setPremiosEscolhidos}
                        />
                        <UsarPresente presentes={presentesDaConta ?? []} escolhido={presenteValido} aoMudar={setPresenteEscolhido} />
                      </>
                    ) : (
                      (premiosTirados || (conta?.conta?.clube.premios?.podeTrocar && conta.conta.clube.premios.premios.length > 0)) && (
                        <p className="lo-aviso-forte" role="status" data-testid="premios-so-na-loja">
                          {premiosTirados ? `Os prêmios saíram do carrinho. ${PREMIOS_SO_NA_LOJA}` : PREMIOS_SO_NA_LOJA}
                        </p>
                      )
                    )}
                    {carrinho.receber !== "retirada" && (conta?.conta?.clube.presentes?.length ?? 0) > 0 && (
                      <p className="lo-aviso-forte" role="status" data-testid="presentes-so-na-loja">
                        {PRESENTE_SO_NA_LOJA}
                      </p>
                    )}
                    <dl className="lo-contas" aria-busy={revisando}>
                      <dt>Produtos</dt>
                      <dd data-testid="resumo-produtos">{textoDosCentavos(revisao.subtotalCentavos)}</dd>
                      {revisao.premios.map((p, i) => (
                        <Fragment key={`${p.premioId}-${i}`}>
                          <dt>Prêmio do Clube: {p.nome}</dt>
                          <dd data-testid="resumo-premio">{p.problema ? p.problema : textoDosCentavos(p.valorCentavos)}</dd>
                        </Fragment>
                      ))}
                      {revisao.resgateCentavos > 0 && (
                        <>
                          <dt>Troca de pontos ({textoDosPontos(revisao.resgatePontos)})</dt>
                          <dd data-testid="resumo-troca">− {textoDosCentavos(revisao.resgateCentavos)}</dd>
                        </>
                      )}
                      {revisao.receber === "entrega" && (
                        <>
                          <dt>Taxa de entrega</dt>
                          <dd data-testid="resumo-taxa">{revisao.freteGratis ? "Grátis" : revisao.bairro ? textoDosCentavos(revisao.taxaEntregaCentavos) : "Escolha o bairro"}</dd>
                        </>
                      )}
                      {revisao.desconto && (
                        <>
                          <dt>{revisao.desconto.texto}</dt>
                          <dd data-testid="resumo-desconto">− {textoDosCentavos(revisao.descontoCentavos)}</dd>
                        </>
                      )}
                      <dt className="lo-contas__total">Total</dt>
                      <dd className="lo-contas__total" data-testid="resumo-total">
                        {textoDosCentavos(revisao.totalCentavos)}
                      </dd>
                      {revisao.faturaEmpresaCentavos > 0 && (
                        <>
                          <dt>A empresa paga na fatura do mês</dt>
                          <dd data-testid="resumo-fatura">− {textoDosCentavos(revisao.faturaEmpresaCentavos)}</dd>
                          <dt className="lo-contas__total">Você paga</dt>
                          <dd className="lo-contas__total" data-testid="resumo-a-pagar">
                            {textoDosCentavos(revisao.aPagarCentavos)}
                          </dd>
                        </>
                      )}
                    </dl>
                    {revisao.resgatePontos > 0 && (
                      <p className="lo-previsao" data-testid="resumo-pontos-da-troca">
                        A troca tira {textoDosPontos(revisao.resgatePontos)} do seu saldo quando você tocar em Pagar
                        {revisao.saldoDePontos !== null ? ` (você tem ${textoDosPontos(revisao.saldoDePontos)})` : ""}. Se o pedido não for feito, os pontos voltam.
                      </p>
                    )}
                    {revisao.pontosDoClube !== null && revisao.pontosDoClube > 0 && (
                      <p className="lo-previsao" data-testid="resumo-pontos">
                        Este pedido dá {textoDosPontos(revisao.pontosDoClube)} do Clube E-MOTION, quando o pagamento for confirmado.
                      </p>
                    )}
                    {revisao.estimativa && (
                      <p className="lo-previsao" data-testid="resumo-previsao">
                        {revisao.receber === "entrega" ? "Chega em" : "Pronto para retirar em"} {revisao.estimativa.texto}, previsto para {hora(revisao.estimativa.previstoPara)}.
                      </p>
                    )}
                    {revisao.avisos.length > 0 && (
                      <ul className="lo-avisos" aria-label="Avisos do desconto" data-testid="avisos">
                        {revisao.avisos.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    )}
                    {revisao.impedimentos.length > 0 && (
                      <ul className="lo-impedimentos" aria-label="O que falta para fechar o pedido" data-testid="impedimentos">
                        {revisao.impedimentos.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    )}
                    {revisao.pronto && <p className="lo-ok">Tudo certo com o pedido.</p>}
                  </>
                )}
                {(loja.formas.includes("cartao") || revisao?.naEntrega) && revisao?.aPagarCentavos !== 0 && (
                  <fieldset className="lo-grupo" data-testid="forma-de-pagar">
                    <legend>Como pagar</legend>
                    {([...(loja.pagamentoOnline ? (["pix"] as const) : []), ...(loja.formas.includes("cartao") ? (["cartao"] as const) : []), ...(revisao?.naEntrega ? (["na_entrega"] as const) : [])] as const).map((f) => (
                      <label key={f} className="lo-opcao">
                        <input type="radio" name="forma-de-pagar" checked={formaEfetiva === f} onChange={() => setFormaDePagar(f)} data-testid={`pagar-com-${f}`} />
                        {f === "pix" ? "Pix" : f === "cartao" ? "Cartão de crédito" : "Pagar na entrega"}
                      </label>
                    ))}
                  </fieldset>
                )}
                {usarNaEntrega && revisao?.naEntrega && (
                  <fieldset className="lo-grupo" data-testid="pagar-na-entrega">
                    <legend>Como vai pagar na entrega</legend>
                    <p className="lo-suave">Nada é cobrado agora. Você paga {textoDosCentavos(revisao.totalCentavos)} ao entregador, na porta.</p>
                    {FORMAS_NA_ENTREGA.map((f) => (
                      <label key={f} className="lo-opcao">
                        <input type="radio" name="forma-na-entrega" checked={formaNaEntrega === f} onChange={() => setFormaNaEntrega(f)} data-testid={`na-entrega-${f}`} />
                        {NOME_DA_FORMA_NA_ENTREGA[f]}
                      </label>
                    ))}
                    {formaNaEntrega === "dinheiro" && (
                      <label className="lo-campo">
                        Troco para quanto? (deixe em branco se não precisa)
                        <input
                          className="lo-entrada"
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={8}
                          placeholder="Ex.: 50"
                          value={trocoPara}
                          onChange={(e) => setTrocoPara(e.target.value.replace(/[^0-9,]/g, ""))}
                          data-testid="troco-para"
                        />
                        <span className="lo-suave">O entregador leva no máximo {textoDosCentavos(TROCO_MAXIMO_CENTAVOS)} de troco.</span>
                      </label>
                    )}
                    {revisao.pontosDoClube ? <p className="lo-suave">Os pontos do Clube, por enquanto, só entram no pagamento online (Pix ou cartão).</p> : null}
                    {!revisao.naEntrega.pode && revisao.naEntrega.motivo && (
                      <p className="lo-aviso" data-testid="na-entrega-motivo">
                        {revisao.naEntrega.motivo}
                      </p>
                    )}
                  </fieldset>
                )}
                {formaEfetiva === "cartao" && loja.formas.includes("cartao") && loja.simulacao && revisao?.aPagarCentavos !== 0 && (
                  <fieldset className="lo-grupo lo-teste" data-testid="cartao-de-teste">
                    <legend>Cartão de teste</legend>
                    <p className="lo-suave">Ambiente de teste: não há campo de número de cartão e nada é cobrado. Escolha como a operadora de mentira responde.</p>
                    {(["A", "R"] as const).map((x) => (
                      <label key={x} className="lo-opcao">
                        <input type="radio" name="cartao-de-teste" checked={cartaoDeTeste === x} onChange={() => setCartaoDeTeste(x)} data-testid={`cartao-teste-${x === "A" ? "aprovado" : "recusado"}`} />
                        {x === "A" ? "Cartão de teste aprovado" : "Cartão de teste recusado"}
                      </label>
                    ))}
                    {loja.cartaoPedeCodigo && (
                      <label className="lo-campo">
                        Código de teste da homologação
                        <input className="lo-entrada" type="password" autoComplete="off" maxLength={200} value={codigoDeTeste} onChange={(e) => setCodigoDeTeste(e.target.value)} data-testid="codigo-de-teste-cartao" />
                      </label>
                    )}
                  </fieldset>
                )}
                <button
                  type="button"
                  className="lo-botao lo-botao--largo"
                  aria-disabled={!(usarNaEntrega ? revisao?.naEntrega?.pode : revisao?.podePagar) || pagando || revisando || semInternet}
                  aria-describedby="lo-aviso-pagar"
                  onClick={() => void pagar()}
                  data-testid="botao-pagar"
                >
                  {usarNaEntrega
                    ? pagando
                      ? "Enviando o pedido…"
                      : "Fazer o pedido (pagar na entrega)"
                    : revisao?.aPagarCentavos === 0 && revisao.faturaEmpresaCentavos > 0 && loja.pagamentoOnline
                    ? pagando
                      ? "Confirmando o pedido…"
                      : "Confirmar o pedido (a empresa paga)"
                    : pagando
                      ? formaDePagar === "cartao" && loja.formas.includes("cartao")
                        ? "Confirmando o cartão…"
                        : "Gerando o Pix…"
                      : !loja.pagamentoOnline
                        ? "Pagar"
                        : formaDePagar === "cartao" && loja.formas.includes("cartao")
                          ? "Pagar com cartão"
                          : "Pagar com Pix"}
                </button>
                <p id="lo-aviso-pagar" className="lo-aviso" role={pagarTocado ? "status" : undefined} data-testid="aviso-pagar">
                  {erroPagar ||
                    (semInternet ? PAGAR_SEM_INTERNET : "") ||
                    (usarNaEntrega ? "" : loja.avisoPagamento) ||
                    (revisao && !(usarNaEntrega ? revisao.naEntrega?.pode : revisao.podePagar) && pagarTocado
                      ? "Resolva o que falta acima para pagar."
                      : loja.simulacao && !usarNaEntrega
                        ? "Ambiente de teste: o pagamento é simulado e nada é cobrado."
                        : "")}
                </p>
              </section>
            </>
          )}
          <button
            type="button"
            className="lo-link"
            onClick={() => {
              const novo = carrinhoNovo();
              guardar(novo);
              setCarrinho(novo);
              try {
                localStorage.removeItem(GUARDADO);
              } catch {
                /* sem memória: nada guardado */
              }
              // O último endereço do convidado também (E28 parte 2).
              esquecerEnderecoDoConvidado();
              setUltimoEndereco(null);
              setDeNovo(null);
              setAviso("Carrinho e endereço apagados deste aparelho.");
            }}
          >
            Apagar o carrinho e o endereço deste aparelho
          </button>
        </section>
      </div>

      {quantos > 0 && vendo === "cardapio" && (
        <button type="button" className="lo-barra lo-so-celular" onClick={() => setVendo("pedido")} data-testid="barra-do-carrinho">
          Ver o pedido ({quantos}) · {revisao ? textoDosCentavos(revisao.totalCentavos) : "…"}
        </button>
      )}
      <p className="lo-toast" role="status" aria-live="polite">
        {aviso}
      </p>

      {escolhendo && (
        <Escolher
          produto={escolhendo}
          aoFechar={() => setEscolhendo(null)}
          aoConfirmar={(escolha, observacao) => {
            adicionar(escolhendo, escolha, observacao || undefined);
            setEscolhendo(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * A foto do produto no cardápio (ideia 27; decisão 0051 H13 revista), pequena e com o selo "Imagem ilustrativa", como no
 * site. Só a que o servidor mandou (a foto ativa de um produto que o site mostra, ligada pelo id). Sem foto, ou se a foto não carregar (sem internet, foto
 * tirada há pouco): nada no lugar, a linha fica como era. Tamanho fixo (não pula a tela) e só carrega perto de aparecer.
 */
function FotoDoProduto({ produto }: { produto: ItemDoCardapioOnline }) {
  const [falhou, setFalhou] = useState(false);
  if (!produto.foto || falhou) return null;
  return (
    <span className="lo-produto__foto" data-testid="foto-do-produto">
      <img
        src={enderecoDaFotoNaLoja(produto.id, produto.foto)}
        alt={produto.nome}
        width={TAMANHO_DA_FOTO}
        height={TAMANHO_DA_FOTO}
        loading="lazy"
        decoding="async"
        onError={() => setFalhou(true)}
      />
      <span className="lo-produto__selo-foto">Imagem ilustrativa</span>
    </span>
  );
}
/** Lado da foto no cardápio, em pixels de tela (o CSS usa o mesmo). */
const TAMANHO_DA_FOTO = 96;

/** Texto curto da escolha (tamanho, partes do combo, adicionais), só para a tela; o servidor devolve o dele. */
function detalheDaEscolha(p: ItemDoCardapioOnline, e?: EscolhaNaTela): string[] {
  const x = p.escolhas;
  if (!x || !e) return [];
  const saida: string[] = [];
  const t = x.tamanhos.find((t) => t.id === e.tamanhoId);
  if (t) saida.push(t.nome);
  for (const c of e.combo ?? []) {
    const parte = x.combo?.find((pt) => pt.id === c.parteId);
    const o = parte?.opcoes.find((o) => o.id === c.opcaoId);
    if (parte && o) saida.push(`${parte.nome}: ${o.nome}`);
  }
  for (const a of e.adicionais ?? []) {
    const item = x.grupos.flatMap((g) => g.itens).find((i) => i.id === a.id);
    if (item) saida.push(`+ ${a.quantidade > 1 ? `${a.quantidade}x ` : ""}${item.nome}`);
  }
  return saida;
}

/** Escolher tamanho, combo e adicionais (o obrigatório trava o botão). O preço aqui é estimativa: vale o do servidor. */
function Escolher({ produto, aoFechar, aoConfirmar }: { produto: ItemDoCardapioOnline; aoFechar: () => void; aoConfirmar: (e: EscolhaNaTela, obs: string) => void }) {
  const x = produto.escolhas!;
  const [tamanhoId, setTamanhoId] = useState<number | null>(null);
  const [combo, setCombo] = useState<Record<number, number>>({});
  const [adicionais, setAdicionais] = useState<Record<number, number>>({});
  const [obs, setObs] = useState("");
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titulo.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aoFechar]);
  const escolha: EscolhaNaTela = {
    ...(x.tamanhos.length ? { tamanhoId } : {}),
    ...(x.combo?.length ? { combo: Object.entries(combo).map(([parteId, opcaoId]) => ({ parteId: Number(parteId), opcaoId })) } : {}),
    ...(Object.keys(adicionais).length ? { adicionais: Object.entries(adicionais).map(([id, quantidade]) => ({ id: Number(id), quantidade })) } : {}),
  };
  const { unitarioCentavos, falta } = precoDaEscolha({ precoCentavos: produto.precoCentavos, escolhas: x }, escolha);
  return (
    <div className="lo-janela" role="dialog" aria-modal="true" aria-labelledby="lo-escolher-titulo">
      <form
        className="lo-cartao"
        onSubmit={(e) => {
          e.preventDefault();
          if (!falta) aoConfirmar(escolha, obs.trim());
        }}
      >
        <h2 id="lo-escolher-titulo" ref={titulo} tabIndex={-1}>
          {produto.nome}
        </h2>
        {x.tamanhos.length > 0 && (
          <fieldset className="lo-grupo">
            <legend>Tamanho</legend>
            {x.tamanhos.map((t) => (
              <label key={t.id} className="lo-opcao">
                <input type="radio" name="tamanho" checked={tamanhoId === t.id} disabled={t.esgotado} onChange={() => setTamanhoId(t.id)} />
                {t.nome}
                {t.acrescimoCentavos ? ` (+ ${textoDosCentavos(t.acrescimoCentavos)})` : ""}
                {t.esgotado ? ", acabou" : ""}
              </label>
            ))}
          </fieldset>
        )}
        {x.combo?.map((parte) => (
          <fieldset key={parte.id} className="lo-grupo">
            <legend>{parte.nome}</legend>
            {parte.opcoes.map((o) => (
              <label key={o.id} className="lo-opcao">
                <input type="radio" name={`parte-${parte.id}`} checked={combo[parte.id] === o.id} disabled={!o.vendavel} onChange={() => setCombo((c) => ({ ...c, [parte.id]: o.id }))} />
                {o.nome}
                {o.acrescimoCentavos ? ` (+ ${textoDosCentavos(o.acrescimoCentavos)})` : ""}
                {o.vendavel ? "" : ", indisponível"}
              </label>
            ))}
          </fieldset>
        ))}
        {x.grupos.map((g) => {
          const marcados = g.itens.filter((a) => adicionais[a.id]).length;
          return (
            <fieldset key={g.id} className="lo-grupo">
              <legend>
                {g.nome}
                {g.minimo > 0 ? " (obrigatório)" : ""} · até {g.maximo}
              </legend>
              {g.itens.map((a) => (
                <label key={a.id} className="lo-opcao">
                  <input
                    type="checkbox"
                    checked={!!adicionais[a.id]}
                    disabled={a.esgotado || (!adicionais[a.id] && marcados >= g.maximo)}
                    onChange={(e) =>
                      setAdicionais((s) => {
                        const n = { ...s };
                        if (e.target.checked) n[a.id] = 1;
                        else delete n[a.id];
                        return n;
                      })
                    }
                  />
                  {a.nome}
                  {a.precoCentavos ? ` (+ ${textoDosCentavos(a.precoCentavos)})` : ""}
                  {a.esgotado ? ", acabou" : ""}
                </label>
              ))}
            </fieldset>
          );
        })}
        <label className="lo-campo">
          Observação para a cozinha (opcional)
          <input className="lo-entrada" value={obs} maxLength={140} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: sem cebola" />
        </label>
        {falta && <p className="lo-suave">{falta}</p>}
        <div className="lo-acoes">
          <button type="button" className="lo-botao lo-botao--secundario" onClick={aoFechar}>
            Voltar
          </button>
          <button type="submit" className="lo-botao" disabled={!!falta}>
            Adicionar {textoDosCentavos(unitarioCentavos)}
          </button>
        </div>
      </form>
    </div>
  );
}

/** "2026-12-30" -> "30/12". */
const diaEMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * "Quero minha cortesia de aniversário" (H73 da 0072; responsável, 24/12/2026): só na semana do aniversário, num pedido para
 * retirar na loja, uma vez por ano. O servidor e o banco conferem tudo; aqui só o botão e a resposta.
 */
function PedirCortesia({
  cortesia,
  resultado,
  pedindo,
  aoPedir,
}: {
  cortesia: CortesiaDeAniversario | null;
  resultado: { ok: boolean; texto: string } | null;
  pedindo: boolean;
  aoPedir: () => void;
}) {
  if (!cortesia && !resultado) return null;
  return (
    <fieldset className="lo-grupo" data-testid="cortesia-de-aniversario">
      <legend>Cortesia de aniversário</legend>
      {cortesia && <p className="lo-suave">{TEXTO_DA_CORTESIA(textoDosPontos(cortesia.pontos), diaEMes(cortesia.ate))}</p>}
      {resultado && (
        <p className={resultado.ok ? "lo-aviso" : "lo-erro"} role={resultado.ok ? "status" : "alert"} data-testid="cortesia-resposta">
          {resultado.texto}
        </p>
      )}
      {cortesia && (
        <button type="button" className="lo-botao lo-botao--secundario" disabled={pedindo} onClick={aoPedir} data-testid="pedir-cortesia">
          {pedindo ? "Pedindo…" : "Quero minha cortesia de aniversário"}
        </button>
      )}
    </fieldset>
  );
}

/**
 * "Trocar pontos" no carrinho (parte 4 da 0072): só para membro do Clube com a troca disponível e prêmios cadastrados, e só no
 * pedido para retirar na loja (responsável, 24/12/2026: a troca nunca vai na entrega). Cada
 * toque põe 1 unidade do prêmio no pedido (no máximo PREMIOS_POR_PEDIDO); a revisão do servidor diz os pontos, o preço e se
 * o saldo cobre. A tela só escolhe.
 */
function TrocarPontos({
  premios,
  saldo,
  escolhidos,
  aoMudar,
}: {
  premios: PremiosDaConta | null;
  saldo: number;
  escolhidos: number[];
  aoMudar: (ids: number[]) => void;
}) {
  if (!premios?.podeTrocar || premios.premios.length === 0) return null;
  const cheio = escolhidos.length >= PREMIOS_POR_PEDIDO;
  return (
    <fieldset className="lo-grupo" data-testid="trocar-pontos">
      <legend>Trocar pontos por prêmio</legend>
      <p className="lo-suave">
        Seu saldo: {textoDosPontos(saldo)}. O prêmio entra no pedido sem custo, junto com os itens pagos.
      </p>
      <ul className="lo-premios">
        {premios.premios.map((p) => {
          const quantos = escolhidos.filter((x) => x === p.id).length;
          return (
            <li key={p.id} data-testid={`trocar-${p.id}`}>
              <span>
                <strong>{p.nome}</strong> {textoDosPontos(p.pontos)}
                {!p.disponivel && <span className="lo-suave"> ({p.motivo ?? "indisponível agora"})</span>}
              </span>
              {quantos > 0 && (
                <button
                  type="button"
                  className="lo-botao lo-botao--secundario"
                  onClick={() => {
                    const i = escolhidos.indexOf(p.id);
                    aoMudar(escolhidos.filter((_, k) => k !== i));
                  }}
                >
                  Tirar {quantos > 1 ? `(${quantos})` : ""}
                </button>
              )}
              <button type="button" className="lo-botao lo-botao--secundario" disabled={!p.disponivel || cheio} onClick={() => aoMudar([...escolhidos, p.id])}>
                Trocar
              </button>
            </li>
          );
        })}
      </ul>
      {cheio && <p className="lo-suave">No máximo {PREMIOS_POR_PEDIDO} prêmios por pedido.</p>}
    </fieldset>
  );
}

/**
 * "Usar um presente do Clube" (parte 6a da 0072): os presentes de desconto em produto que a conta pode usar agora, só no
 * carrinho de retirada, um por pedido. A tela só escolhe: o desconto, se ele vale e se é o maior (não soma com o do Clube)
 * são do servidor, que diz no resumo e nos avisos.
 */
function UsarPresente({ presentes, escolhido, aoMudar }: { presentes: PresenteDeDescontoNaConta[]; escolhido: number | null; aoMudar: (id: number | null) => void }) {
  if (presentes.length === 0) return null;
  return (
    <fieldset className="lo-grupo" data-testid="usar-presente">
      <legend>Usar um presente do Clube</legend>
      <p className="lo-suave">Um por pedido. Não soma com o desconto do Clube: vale o maior, e o presente que não entrar fica guardado.</p>
      <ul className="lo-premios">
        {presentes.map((p) => (
          <li key={p.id} data-testid={`presente-${p.id}`}>
            <span>
              <strong>{p.nome}</strong> {p.texto}, até {diaEMes(p.ate)}
            </span>
            {escolhido === p.id ? (
              <button type="button" className="lo-botao lo-botao--secundario" onClick={() => aoMudar(null)}>
                Não usar
              </button>
            ) : (
              <button type="button" className="lo-botao lo-botao--secundario" onClick={() => aoMudar(p.id)}>
                Usar
              </button>
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
