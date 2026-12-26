/**
 * Loja online (E26, decisões 0051 e 0053): os formatos que o servidor aceita do público, num lugar só (revisão do
 * pedido, carrinho e endereço guardados na conta do cliente, identificação leve). Formato estrito: campo a mais é recusado.
 */
import { z } from "zod";
import { ErroDeRegra } from "./erros";
import { QUANTIDADE_POR_LINHA } from "./loja-online-comum";
import { esquemaEscolha } from "./pedidos";
import { semInvisiveis } from "./texto-invisivel";

const MAIOR_ID = 2_147_483_647;

export function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

/** Sem caractere de controle, invisível nem de direção (Portão 3, B3): a mesma conferência da mesa e do totem. */
export const semControle = semInvisiveis;
export const id = (mensagem: string) => z.number({ error: mensagem }).int(mensagem).positive(mensagem).max(MAIOR_ID, mensagem);
export const texto = (rotulo: string, min: number, max: number) =>
  z
    .string({ error: `${rotulo}: texto inválido.` })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(min, min <= 1 ? `Preencha ${rotulo.toLowerCase()}.` : `${rotulo}: pelo menos ${min} letras.`)
        .max(max, `${rotulo}: no máximo ${max} letras.`)
        .refine(semControle, `${rotulo}: caractere inválido.`),
    );
/** Texto opcional: vazio vira "sem". */
export const textoOpcional = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo}: texto inválido.` })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(z.string().max(max, `${rotulo}: no máximo ${max} letras.`).refine(semControle, `${rotulo}: caractere inválido.`))
    .optional()
    .transform((v) => (v ? v : undefined));

// ---------------------------------------------------------------- item, endereço e cliente

export const esquemaItem = z
  .object(
    {
      produtoId: id("Produto não encontrado."),
      quantidade: z
        .number({ error: "Quantidade inválida." })
        .int("Quantidade inteira.")
        .min(1, `Quantidade de 1 a ${QUANTIDADE_POR_LINHA}.`)
        .max(QUANTIDADE_POR_LINHA, `Quantidade de 1 a ${QUANTIDADE_POR_LINHA}.`),
      escolha: esquemaEscolha.optional(),
      observacao: textoOpcional("Observação", 140),
      /**
       * Para quem é o item (Clube, parte 5 da 0072, H32): só conta quando a conta logada tem alergia registrada; sem ele, o
       * titular (na dúvida, a cozinha é avisada). Nenhum dado da outra pessoa: só "outra".
       */
      para: z.enum(["titular", "outra"], { error: "Para quem é o item: você ou outra pessoa." }).optional(),
    },
    { error: "Item em formato inválido." },
  )
  .strict();

export const esquemaEndereco = z
  .object(
    {
      rua: texto("Rua", 2, 120),
      numero: z
        .string({ error: "Número inválido." })
        .trim()
        .min(1, "Preencha o número (ou S/N).")
        .max(10, "Número: no máximo 10 letras.")
        .regex(/^[0-9A-Za-z /-]+$/, "Número: só números, letras, espaço, / e -."),
      complemento: textoOpcional("Complemento", 60),
      referencia: textoOpcional("Ponto de referência", 120),
      cep: z
        .string({ error: "CEP inválido." })
        .trim()
        .optional()
        .transform((v) => (v ? v : undefined))
        .refine((v) => v === undefined || /^\d{5}-?\d{3}$/.test(v), "CEP: 8 números (ex.: 36010-000).")
        .transform((v) => (v ? `${v.replace("-", "").slice(0, 5)}-${v.replace("-", "").slice(5)}` : undefined)),
    },
    { error: "Endereço em formato inválido." },
  )
  .strict();

/** E-mail: minúsculas, sem espaço; o formato simples que o banco também confere. */
export const esquemaEmail = z
  .string({ error: "E-mail inválido." })
  .trim()
  .toLowerCase()
  .max(120, "E-mail: no máximo 120 letras.")
  .regex(/^[^@\s\p{Cc}]+@[^@\s\p{Cc}]+\.[^@\s\p{Cc}]+$/u, "E-mail inválido: confira (ex.: nome@exemplo.com).")
  // Sem caractere invisível nem de direção (Portão 3, B3, revisão do PR 486): o mesmo e-mail com um "largura zero" no meio
  // seria outra conta e outro limite por e-mail.
  .refine(semInvisiveis, "E-mail inválido: confira (ex.: nome@exemplo.com).")
  .refine((v) => v.length >= 6, "E-mail inválido: confira (ex.: nome@exemplo.com).");

/** Telefone com DDD: guarda só os números (10 ou 11). */
export const esquemaTelefone = z
  .string({ error: "Telefone inválido." })
  .max(30, "Telefone inválido.")
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => /^[1-9][0-9]{9,10}$/.test(v), "Telefone: o DDD e o número (10 ou 11 números).");

/** Identificação leve de quem pede sem conta (RC-08: nome e telefone). Não é guardada no servidor na E26. */
export const esquemaCliente = z.object({ nome: texto("Nome", 2, 80), telefone: esquemaTelefone }, { error: "Nome e telefone em formato inválido." }).strict();
