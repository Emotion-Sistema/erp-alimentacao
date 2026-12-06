/**
 * Para empresas (E25.3, RC-07 §3.3): o que o site e a gestão dividem sobre o pedido de orçamento.
 * Conta pura (sem banco), usada no servidor do site antes de gravar e na tela da gestão. O banco confere
 * tudo de novo na função registrar_orcamento (migração 0053): o que o site valida não é a proteção.
 */

export const SERVICOS_DE_EMPRESA = ["coffee_break", "almoco", "noite", "recorrente", "outro"] as const;
export type ServicoDeEmpresa = (typeof SERVICOS_DE_EMPRESA)[number];

export const NOME_DO_SERVICO: Readonly<Record<ServicoDeEmpresa, string>> = {
  coffee_break: "Coffee break",
  almoco: "Almoço corporativo",
  noite: "Noite de hambúrguer",
  recorrente: "Plano recorrente",
  outro: "Outro",
};

export const LUGARES_DO_EVENTO = ["na_empresa", "no_espaco"] as const;
export type LugarDoEvento = (typeof LUGARES_DO_EVENTO)[number];
export const NOME_DO_LUGAR: Readonly<Record<LugarDoEvento, string>> = {
  na_empresa: "Na minha empresa",
  no_espaco: "No espaço E-MOTION",
};

export const SITUACOES_DO_ORCAMENTO = ["novo", "em_conversa", "proposta_enviada", "fechado", "perdido"] as const;
export type SituacaoDoOrcamento = (typeof SITUACOES_DO_ORCAMENTO)[number];
export const NOME_DA_SITUACAO_DO_ORCAMENTO: Readonly<Record<SituacaoDoOrcamento, string>> = {
  novo: "Novo",
  em_conversa: "Em conversa",
  proposta_enviada: "Proposta enviada",
  fechado: "Fechado",
  perdido: "Perdido",
};

/** Limites dos campos (os mesmos da migração 0053). */
export const LIMITES_DO_ORCAMENTO = {
  pessoasMin: 1,
  pessoasMax: 1000,
  textoCurto: 120,
  detalhes: 1000,
  email: 200,
  pacote: 60,
  motivo: 300,
  /** A data vai de hoje até hoje + 400 dias. */
  diasAFrente: 400,
} as const;

/** CNPJ com dígito verificador (14 números; todos iguais não vale). */
export function cnpjValido(digitos: string): boolean {
  if (!/^\d{14}$/.test(digitos) || /^(\d)\1+$/.test(digitos)) return false;
  const conta = (n: number, pesos: number[]) => {
    const s = pesos.reduce((t, p, i) => t + Number(digitos[i]) * p, 0) % 11;
    return (s < 2 ? 0 : 11 - s) === Number(digitos[n]);
  };
  return conta(12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) && conta(13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}

/** Dias inteiros de `de` até `ate` (datas "AAAA-MM-DD"). */
export function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);
}

/** "AAAA-MM-DD" + n dias. */
export function somarDias(data: string, n: number): string {
  return new Date(Date.parse(`${data}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** A data de hoje ("AAAA-MM-DD") no fuso da loja. */
export function hojeNoFuso(fuso: string, agora = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(agora);
  const v = (t: string) => p.find((x) => x.type === t)!.value;
  return `${v("year")}-${v("month")}-${v("day")}`;
}

/** O pedido já conferido, pronto para registrar_orcamento. */
export type PedidoDeOrcamento = {
  chave: string;
  servico: ServicoDeEmpresa;
  pacote: string | null;
  data: string;
  horario: string | null;
  pessoas: number;
  onde: LugarDoEvento;
  detalhes: string | null;
  empresa: string;
  cnpj: string | null;
  nome: string;
  email: string | null;
  whatsapp: string | null;
};

export type CampoDoOrcamento = "servico" | "data" | "horario" | "pessoas" | "onde" | "detalhes" | "empresa" | "cnpj" | "nome" | "email" | "whatsapp" | "consentimento" | "chave";

export type ConferenciaDoOrcamento =
  | { ok: true; pedido: PedidoDeOrcamento }
  | { ok: false; erros: Partial<Record<CampoDoOrcamento, string>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/**
 * Tem caractere invisível? Controles C0 e C1, DEL, hífen invisível (U+00AD), espaços de largura zero e
 * marcas de direção (U+200B a U+200F), separadores de linha e embutidos de direção (U+2028 a U+202E),
 * U+2060 a U+206F e BOM (U+FEFF). Com `quebraDeLinha`, aceita tabulação e quebra de linha (os detalhes
 * podem ter várias linhas). É a MESMA lista de empresa_texto_limpo no banco (migração 0053).
 */
export function temCaractereDeControle(texto: string, quebraDeLinha = false): boolean {
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    if (c < 0x20) {
      if (quebraDeLinha && (c === 0x09 || c === 0x0a || c === 0x0d)) continue;
      return true;
    }
    if ((c >= 0x7f && c <= 0x9f) || c === 0xad || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff)
      return true;
  }
  return false;
}

/**
 * E-mail aceito (já em minúsculas): letras sem acento, números e . _ + - antes do @; domínio com ponto.
 * Nada de espaço, ? & # % nem caractere invisível (vira link mailto: na gestão). A MESMA regra de
 * empresa_email_valido no banco (migração 0053).
 */
export function emailValido(email: string): boolean {
  return email.length >= 6 && email.length <= LIMITES_DO_ORCAMENTO.email && /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email);
}
const CONTROLE = { test: (v: string) => temCaractereDeControle(v, true) };
const CONTROLE_EM_LINHA = { test: (v: string) => temCaractereDeControle(v) };

const texto = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const ehDe = <T extends string>(lista: readonly T[], v: string): v is T => (lista as readonly string[]).includes(v);

/**
 * Confere os campos do formulário (como chegam: textos). Devolve o pedido limpo ou uma mensagem por campo,
 * em linguagem simples. `hoje` é a data de hoje no fuso da loja.
 */
export function conferirPedidoDeOrcamento(campos: Record<string, unknown>, hoje: string): ConferenciaDoOrcamento {
  const L = LIMITES_DO_ORCAMENTO;
  const erros: Partial<Record<CampoDoOrcamento, string>> = {};

  const chave = texto(campos.chave);
  if (!UUID.test(chave)) erros.chave = "O formulário expirou. Recarregue a página e envie de novo.";

  const servico = texto(campos.servico);
  if (!ehDe(SERVICOS_DE_EMPRESA, servico)) erros.servico = "Escolha o que você precisa.";

  const pacoteBruto = texto(campos.pacote);
  const pacote = pacoteBruto && pacoteBruto.length <= L.pacote && !CONTROLE_EM_LINHA.test(pacoteBruto) ? pacoteBruto : null;

  const data = texto(campos.data);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(`${data}T00:00:00Z`)) || somarDias(data, 0) !== data) erros.data = "Escolha a data do evento.";
  else if (diasEntre(hoje, data) < 0) erros.data = "Escolha uma data de hoje em diante.";
  else if (diasEntre(hoje, data) > L.diasAFrente) erros.data = "Escolha uma data dentro dos próximos 12 meses.";

  const horarioBruto = texto(campos.horario);
  const horario = horarioBruto || null;
  if (horario && !/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) erros.horario = "Horário inválido. Exemplo: 09:00.";

  const pessoasTexto = texto(campos.pessoas);
  const pessoas = /^\d{1,5}$/.test(pessoasTexto) ? Number(pessoasTexto) : NaN;
  if (!Number.isInteger(pessoas) || pessoas < L.pessoasMin || pessoas > L.pessoasMax) erros.pessoas = `Informe quantas pessoas, de ${L.pessoasMin} a ${L.pessoasMax}.`;

  const onde = texto(campos.onde);
  if (!ehDe(LUGARES_DO_EVENTO, onde)) erros.onde = "Diga onde vai ser.";

  const detalhesBruto = typeof campos.detalhes === "string" ? campos.detalhes.replace(/\r\n/g, "\n").trim() : "";
  if (detalhesBruto.length > L.detalhes) erros.detalhes = `Use no máximo ${L.detalhes} caracteres.`;
  else if (CONTROLE.test(detalhesBruto)) erros.detalhes = "Tire os caracteres especiais do texto.";

  const empresa = texto(campos.empresa);
  if (empresa.length < 2 || empresa.length > L.textoCurto || CONTROLE_EM_LINHA.test(empresa)) erros.empresa = "Informe o nome da empresa.";

  const cnpjDigitos = texto(campos.cnpj).replace(/\D/g, "");
  if (texto(campos.cnpj) && !cnpjValido(cnpjDigitos)) erros.cnpj = "CNPJ inválido: confira os 14 números (ou deixe em branco).";

  const nome = texto(campos.nome);
  if (nome.length < 2 || nome.length > L.textoCurto || CONTROLE_EM_LINHA.test(nome)) erros.nome = "Informe o seu nome.";

  const email = texto(campos.email).toLowerCase();
  if (email && !emailValido(email)) erros.email = "E-mail inválido. Exemplo: nome@empresa.com.br.";

  const zapBruto = texto(campos.whatsapp);
  const whatsapp = zapBruto.replace(/\D/g, "");
  if (zapBruto && !/^\d{10,13}$/.test(whatsapp)) erros.whatsapp = "WhatsApp inválido: DDD e número. Exemplo: (32) 99999-0000.";
  if (!email && !zapBruto) erros.whatsapp = "Informe o WhatsApp ou o e-mail para a resposta.";

  if (texto(campos.consentimento) !== "sim") erros.consentimento = "Marque que aceita ser contatado sobre este orçamento.";

  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return {
    ok: true,
    pedido: {
      chave: chave.toLowerCase(),
      servico: servico as ServicoDeEmpresa,
      pacote,
      data,
      horario,
      pessoas,
      onde: onde as LugarDoEvento,
      detalhes: detalhesBruto || null,
      empresa,
      cnpj: cnpjDigitos || null,
      nome,
      email: email || null,
      whatsapp: whatsapp || null,
    },
  };
}

/** Link do WhatsApp (wa.me) com uma mensagem pronta; o envio é feito pela pessoa. */
export function linkDoWhatsApp(numero: string, mensagem: string): string {
  // Número sem o 55 do Brasil: acrescenta.
  const n = numero.length <= 11 ? `55${numero}` : numero;
  return `https://wa.me/${n}?text=${encodeURIComponent(mensagem)}`;
}

/** Link de e-mail (mailto) com assunto pronto. */
export function linkDoEmail(email: string, assunto: string): string {
  // O endereço vai codificado (cada parte; o @ fica): nem um e-mail estranho que tenha escapado consegue
  // acrescentar destinatário, cópia ou corpo ao link (?cc=, &body=, #).
  const arroba = email.lastIndexOf("@");
  const endereco = arroba > 0 ? `${encodeURIComponent(email.slice(0, arroba))}@${encodeURIComponent(email.slice(arroba + 1))}` : encodeURIComponent(email);
  return `mailto:${endereco}?subject=${encodeURIComponent(assunto)}`;
}
