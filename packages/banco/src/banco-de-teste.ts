// Qual banco a suíte de testes pode apagar (o globalSetup, scripts/testes-preparar.ts, apaga o esquema dele inteiro).
//
// Por quê (25/12/2026): sem DATABASE_URL_TESTE os testes caíam sozinhos no erp_teste, e a única guarda olhava só o final
// "_teste", que o erp_teste tem. Um `npx vitest` sem as variáveis apagou o banco que outras sessões usavam ao mesmo tempo.
// Agora:
//  - sem DATABASE_URL_TESTE a suíte PARA com um erro claro (fora do CI; no CI continua o erp_teste do serviço do GitHub);
//  - o erp_teste, o banco compartilhado das sessões de uma pessoa só, só com ERP_TESTE_COMPARTILHADO=1 (o `pnpm teste`
//    sem variável liga isso sozinho, em scripts/teste.sh);
//  - qualquer outro banco precisa terminar em "_teste" (como já era em recriarBancoDeTeste).

/** O banco do CI (.github/workflows/ci.yml) e o compartilhado das sessões de uma pessoa só. */
export const URL_DO_BANCO_DE_TESTE_COMPARTILHADO = "postgres://erp:erp@localhost:5432/erp_teste";
const NOME_COMPARTILHADO = "erp_teste";

type Ambiente = Record<string, string | undefined>;

const COMO_RESOLVER =
  "Use um banco só seu, por exemplo: DATABASE_URL_TESTE=postgres://erp:erp@localhost:5432/erp_<seu_nome>_teste. " +
  "Ou rode `pnpm teste` (sem variável ele usa o erp_teste compartilhado, para quando só você usa esta máquina).";

/** Nome do banco na URL (o caminho, sem a barra; sem os parâmetros depois do "?"). */
export function nomeDoBancoNaUrl(url: string): string {
  let caminho: string;
  try {
    caminho = new URL(url).pathname;
  } catch {
    throw new Error(`DATABASE_URL_TESTE não é uma URL válida do PostgreSQL. ${COMO_RESOLVER}`);
  }
  return decodeURIComponent(caminho.replace(/^\//, ""));
}

/**
 * A URL do banco que a suíte vai apagar e recriar, ou um erro que diz o que fazer. Só lê o ambiente recebido: não abre
 * conexão nenhuma (o teste da guarda chama isto sem banco).
 */
export function urlDoBancoDeTesteParaPreparar(ambiente: Ambiente): string {
  const noCi = ambiente.CI === "true";
  const url = ambiente.DATABASE_URL_TESTE?.trim() || undefined;
  if (!url) {
    if (noCi) return URL_DO_BANCO_DE_TESTE_COMPARTILHADO;
    throw new Error(`Falta DATABASE_URL_TESTE: os testes apagam o banco de teste inteiro e não escolhem um sozinhos. ${COMO_RESOLVER}`);
  }
  const nome = nomeDoBancoNaUrl(url);
  if (!/_teste$/.test(nome)) throw new Error(`Por segurança, o banco de teste precisa terminar em _teste (veio "${nome}"). ${COMO_RESOLVER}`);
  if (nome === NOME_COMPARTILHADO && !noCi && ambiente.ERP_TESTE_COMPARTILHADO !== "1") {
    throw new Error(
      `O erp_teste é o banco de teste compartilhado: outra sessão pode estar usando agora, e a suíte o apagaria. ` +
        `Se só você usa esta máquina, rode \`pnpm teste\` ou ponha ERP_TESTE_COMPARTILHADO=1. ${COMO_RESOLVER}`,
    );
  }
  return url;
}

/**
 * A URL do banco de teste dentro de um arquivo de teste. O globalSetup sempre a deixa em DATABASE_URL_TESTE; se faltar, o
 * arquivo foi rodado por fora do vitest configurado e para aqui, sem cair em banco nenhum.
 */
export function urlDoBancoDeTeste(): string {
  const url = process.env.DATABASE_URL_TESTE;
  if (!url) throw new Error(`Falta DATABASE_URL_TESTE (o globalSetup, scripts/testes-preparar.ts, deveria tê-la posto). ${COMO_RESOLVER}`);
  return url;
}
