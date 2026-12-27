import { createECDH } from "node:crypto";
import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";
import { senhaLocalDaLoja, senhaLocalDoOrcamento, senhaLocalDoSite, senhaLocalDoTotem } from "../../../packages/banco/src/papel-do-site";

/** O Chromium da sessão na nuvem (ou o de CHROMIUM_PATH); sem ele, o que o Playwright instala. */
const NAVEGADOR = process.env.CHROMIUM_PATH || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);

// Portas dos servidores de teste: PORTA_TELA troca as três (gestão, loja = +1, site = +2), para
// rodar ao lado de outro processo que já usa as de sempre (3100, 3101, 3102).
const PORTA = Number(process.env.PORTA_TELA ?? 3100);
const PORTA_LOJA = PORTA + 1;
const PORTA_SITE = PORTA + 2;
/** O papel do worker na conferência pedida pela loja (Portão 3, M2; conferente.ts): a loja não confirma pagamento. */
const PORTA_CONFERENTE = PORTA + 5;
export const URL_GESTAO = `http://localhost:${PORTA}`;
export const URL_LOJA = `http://localhost:${PORTA_LOJA}`;
/** O código de teste do "Simular pagamento" da loja (homologação; E27, decisão 0057): de mentira, só para teste. */
export const CODIGO_DO_SIMULADOR = "codigo-de-teste-da-tela";
export const URL_SITE = `http://localhost:${PORTA_SITE}`;
// Banco dos testes de tela: dá para trocar (ex.: revisão em paralelo), mas sempre um "_teste".
export const BANCO = process.env.DATABASE_URL_TELA ?? "postgres://erp:erp@localhost:5432/erp_tela_teste";
if (!/\/[a-z0-9_]+_teste$/.test(BANCO)) throw new Error("DATABASE_URL_TELA precisa apontar para um banco terminado em _teste");
// Senha do papel do site (erp_site, migração 0052): a senha local de .env.site (sorteada uma vez, fora
// do Git), a mesma do `pnpm dev` e do `pnpm teste`. O preparar-banco liga o login com ela.
process.env.ERP_SENHA_SITE ||= senhaLocalDoSite();
// Formulário Para empresas (E25.3, migração 0053): papel erp_site_orcamento, que só registra o pedido.
process.env.ERP_SENHA_SITE_ORCAMENTO ||= senhaLocalDoOrcamento();
// Loja pública (E27 parte 3, decisão 0059): papel erp_loja, só com o que a loja online e a mesa usam.
process.env.ERP_SENHA_LOJA ||= senhaLocalDaLoja();
// Totem de autoatendimento (decisão 0066): papel erp_totem, só as funções do aparelho. O teste dos totens pareia por ele.
process.env.ERP_SENHA_TOTEM ||= senhaLocalDoTotem();
// Chave de mentira dos segredos (só teste), a MESMA no servidor e nos testes que gravam direto pelo domínio: o CPF do
// funcionário (decisão 0063) é cifrado e resumido com ela; com chaves diferentes, a tela mostraria "CPF ilegível".
export const CHAVE_DE_TESTE = Buffer.alloc(32, 7).toString("base64");
process.env.ERP_CHAVE_SEGREDOS ||= CHAVE_DE_TESTE;
// Código da entrega (E29 parte 2, decisão 0073): a chave própria das entregas, de mentira, a MESMA na gestão, na loja e nos
// testes que gravam pelo domínio (o Saí feito por loja-acompanhar-dados.ts cria o código com ela).
process.env.ERP_CHAVE_ENTREGA ||= Buffer.alloc(32, 4).toString("base64");
// O link do "Acompanhe" (decisão 0076): a chave própria, de mentira, a MESMA na gestão (que dá o link) e nos programas de dados
// que dão o link pelo domínio (eles herdam este ambiente). Os servidores também herdariam (o Playwright soma o process.env ao
// `env` de cada um): por isso a loja recebe a variável VAZIA abaixo, como no servidor, onde ela não a tem (só confere o resumo).
process.env.ERP_CHAVE_ACOMPANHE ||= Buffer.alloc(32, 6).toString("base64");
// Avisos no celular (E28 parte 3, decisão 0071): um par de chaves do Web Push gerado NA HORA, a cada rodada (nunca o de um
// servidor). Fica no ambiente do processo: os testes (outro processo, que herda o ambiente) usam o mesmo par. A loja recebe só
// a pública; a privada fica com o teste, que faz o papel do worker (o worker não roda nos testes de tela).
if (!process.env.ERP_WEB_PUSH_CHAVE_PRIVADA) {
  let e = createECDH("prime256v1");
  while (e.generateKeys() && e.getPrivateKey().length !== 32) e = createECDH("prime256v1");
  process.env.ERP_WEB_PUSH_CHAVE_PRIVADA = e.getPrivateKey().toString("base64url");
  process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = e.getPublicKey().toString("base64url");
}
const comPapel = (papel: string, senha: string) => {
  const u = new URL(BANCO);
  u.username = papel;
  u.password = senha;
  return u.href;
};
const BANCO_DO_SITE = comPapel("erp_site", process.env.ERP_SENHA_SITE!);
const BANCO_DO_ORCAMENTO = comPapel("erp_site_orcamento", process.env.ERP_SENHA_SITE_ORCAMENTO!);
const BANCO_DA_LOJA = comPapel("erp_loja", process.env.ERP_SENHA_LOJA!);
/** O banco de tela pelo papel do totem (erp_totem, com login de verdade): o lado do aparelho no teste dos totens. */
export const BANCO_DO_TOTEM = comPapel("erp_totem", process.env.ERP_SENHA_TOTEM!);

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Todos os testes usam o mesmo banco: um de cada vez e na ordem dos arquivos.
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORTA}`,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    trace: "off",
    // Retrato da página só quando o teste falha (barato; o CI guarda junto com o error-context.md).
    screenshot: "only-on-failure",
    // O Chromium INTEIRO, em todo lugar (22/12/2026): sem `channel`, o Playwright roda os testes sem janela no "headless
    // shell", em que a permissão de notificações não vale (Notification.permission diz "denied" mesmo dada e o service
    // worker não consegue mostrar o aviso). Era só no CI (a sessão na nuvem usa o Chromium inteiro pelo caminho abaixo):
    // os testes dos avisos no celular nunca passavam lá. Na sessão, CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell
    // reproduz o CI antigo.
    ...(NAVEGADOR ? {} : { channel: "chromium" }),
    launchOptions: {
      // Na sessão na nuvem usa o Chromium já instalado; no CI, o que o Playwright instala (o inteiro, pelo `channel`).
      executablePath: NAVEGADOR,
      args: ["--no-sandbox"],
    },
  },
  webServer: [
    {
      command:
        "pnpm exec tsx apps/gestao/testes-tela/preparar-banco.ts && pnpm --filter @erp/gestao build && pnpm --filter @erp/gestao exec next start -p " +
        PORTA,
      cwd: "../../..",
      env: {
        DATABASE_URL: BANCO,
        ERP_SENHA_SITE: process.env.ERP_SENHA_SITE!,
        ERP_SENHA_SITE_ORCAMENTO: process.env.ERP_SENHA_SITE_ORCAMENTO!,
        ERP_SENHA_LOJA: process.env.ERP_SENHA_LOJA!,
        ERP_SENHA_TOTEM: process.env.ERP_SENHA_TOTEM!,
        ERP_CHAVE_SEGREDOS: process.env.ERP_CHAVE_SEGREDOS! /* chave de mentira, só para teste */,
        ERP_CHAVE_ENTREGA: process.env.ERP_CHAVE_ENTREGA! /* chave de mentira, só para teste */,
        ERP_CHAVE_ACOMPANHE: process.env.ERP_CHAVE_ACOMPANHE! /* chave de mentira, só para teste */,
        // Pix integrado (decisão 0043): o servidor de teste roda como a homologação, com o provedor de simulação.
        ERP_AMBIENTE: "homologacao",
        ERP_PIX_PROVEDOR: "simulador",
        // Cartão da loja online (E27 parte 2, decisão 0058): o provedor de simulação.
        ERP_CARTAO_PROVEDOR: "simulador",
        // A maquininha do totem (decisão 0066, Totem T5-2b): o simulador do cartão presencial, para ligar a maquininha na gestão.
        ERP_CARTAO_PRESENCIAL_PROVEDOR: "simulador",
        // Núcleo fiscal (decisão 0048): o emissor de simulação, também só como na homologação.
        ERP_FISCAL_PROVEDOR: "simulador",
        // Aviso no celular do motoboy (E29 parte 4): só a chave pública, como na homologação (a privada fica com o teste).
        ERP_WEB_PUSH_CHAVE_PUBLICA: process.env.ERP_WEB_PUSH_CHAVE_PUBLICA!,
      },
      url: `http://localhost:${PORTA}/api/saude`,
      timeout: 300_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
    {
      command: `pnpm --filter @erp/loja build && pnpm --filter @erp/loja exec next start -p ${PORTA_LOJA}`,
      cwd: "../../..",
      // Comanda pela mesa (RC-20): a loja usa o mesmo banco dos testes, pelo papel restrito dela (erp_loja, decisão 0059),
      // como na homologação. Loja online (E26): o cardápio sem memória no servidor (os testes pausam e mudam regras e
      // conferem na hora). Conta do cliente (E26 parte 2): o código de entrada pelo simulador, como na homologação.
      env: {
        DATABASE_URL: BANCO_DA_LOJA,
        LOJA_CACHE_SEGUNDOS: "0",
        ERP_AMBIENTE: "homologacao",
        ERP_CODIGO_ENVIO: "simulador",
        // Pagamento online (E27): o Pix de simulação, com o segredo só do simulador e o código de teste da homologação.
        ERP_PIX_PROVEDOR: "simulador",
        // Cartão da loja online (E27 parte 2, decisão 0058): o provedor de simulação.
        ERP_CARTAO_PROVEDOR: "simulador",
        ERP_PIX_SIMULADOR_SEGREDO: "segredo-de-mentira-do-simulador-so-para-teste-de-tela",
        ERP_PIX_SIMULADOR_CODIGO: CODIGO_DO_SIMULADOR,
        // Avisos no celular: só a chave pública (a privada fica com o teste, no papel do worker).
        ERP_WEB_PUSH_CHAVE_PUBLICA: process.env.ERP_WEB_PUSH_CHAVE_PUBLICA!,
        // Clube E-MOTION (decisão 0072): a chave própria do Clube (de mentira, só para teste; a loja roda como produção e
        // sem ela o Clube fica indisponível) e a busca do CEP de simulação, como na homologação de teste.
        ERP_CHAVE_CLUBE: Buffer.alloc(32, 8).toString("base64"),
        // O código da entrega (E29 parte 2): a mesma chave de mentira da gestão (a loja mostra o código; a gestão confere).
        ERP_CHAVE_ENTREGA: process.env.ERP_CHAVE_ENTREGA!,
        // O "Acompanhe" (decisão 0076): a loja NÃO tem a chave do link (só confere o resumo); vazia por cima da herdada.
        ERP_CHAVE_ACOMPANHE: "",
        ERP_CEP_PROVEDOR: "simulador",
        // Como no servidor (atrás do Caddy): a loja usa o IP do cabeçalho. Em produção, sem IP, o "Pagar" fica
        // indisponível (decisão 0057); os testes que pagam mandam um IP fictício.
        CONFIAR_PROXY: "1",
      },
      url: `http://localhost:${PORTA_LOJA}/`,
      timeout: 300_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
    {
      command: `pnpm --filter @erp/site build && pnpm --filter @erp/site exec next start -p ${PORTA_SITE}`,
      cwd: "../../..",
      // Vitrine sem memória: cada visita lê o banco (os testes mudam preço e horário e conferem na hora).
      // O formulário Para empresas tem limite próprio (5 por minuto por endereço); nos testes, alto, e o teste
      // do limite confere a conta em apps/site/testes.
      env: {
        DATABASE_URL_SITE: BANCO_DO_SITE,
        DATABASE_URL_SITE_ORCAMENTO: BANCO_DO_ORCAMENTO,
        VITRINE_CACHE_SEGUNDOS: "0",
        SITE_LIMITE_POR_MINUTO: "100000",
        ORCAMENTO_LIMITE_POR_MINUTO: "100000",
        // Como no servidor (atrás do Caddy): o site lê o endereço do X-Forwarded-For só com esta trava (Portão 3, B6).
        CONFIAR_PROXY: "1",
        // Medição própria (E25.7): grava as somas a cada 2 s (no ar, a cada minuto) para a tela conferir na hora.
        MEDICAO_A_CADA_SEGUNDOS: "2",
      },
      url: `http://localhost:${PORTA_SITE}/`,
      timeout: 300_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
    {
      // A conferência PEDIDA pela loja (Portão 3, M2): no cartão logo depois de cobrar e no "Simular pagamento", a loja pede
      // e o worker consulta o provedor e confirma. O worker inteiro não roda nos testes de tela; esta volta faz só esta
      // parte, no papel erp_worker. Só depois da gestão responder (o banco de tela já recriado).
      command:
        `node -e 'const u=process.argv[1];(async()=>{for(let i=0;i<900;i++){try{if((await fetch(u)).ok)process.exit(0)}catch{}await new Promise(r=>setTimeout(r,1000))}process.exit(1)})()' http://localhost:${PORTA}/api/saude` +
        " && pnpm exec tsx apps/gestao/testes-tela/conferente.ts",
      cwd: "../../..",
      env: { DATABASE_URL: BANCO, ERP_AMBIENTE: "homologacao", PORTA_DO_CONFERENTE: String(PORTA_CONFERENTE) },
      url: `http://127.0.0.1:${PORTA_CONFERENTE}/`,
      timeout: 900_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
  ],
});
