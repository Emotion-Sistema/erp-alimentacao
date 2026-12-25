import { migrar, reverterUltima } from "./migrar";
import { urlDoBanco } from "./conexao";
import { ligarPapelDoSite, senhaLocalDaLoja, senhaLocalDoOrcamento, senhaLocalDoSite, senhaLocalDoTotem } from "./papel-do-site";

const comando = process.argv[2];
process.on("uncaughtException", (e: Error & { code?: string }) => {
  if (e.code === "ECONNREFUSED") console.error(`Banco não respondeu em ${urlDoBanco().replace(/:[^:@/]*@/, ":***@")}.`);
  else console.error(e.message);
  process.exit(1);
});
const url = urlDoBanco();
if (comando === "migrar") {
  const feitas = await migrar(url);
  if (feitas.length === 0) console.log("banco já está na última versão.");
} else if (comando === "reverter") {
  const v = await reverterUltima(url);
  console.log(v ? `revertida a ${v}` : "nada para reverter.");
} else if (comando === "papel-do-site") {
  // Desenvolvimento (scripts/dev.sh): liga o login do erp_site com ERP_SENHA_SITE (ou a senha local de
  // .env.site, fora do Git) e imprime o endereço.
  console.log(await ligarPapelDoSite(url, process.env.ERP_SENHA_SITE || senhaLocalDoSite()));
} else if (comando === "papel-do-orcamento") {
  // O mesmo para o erp_site_orcamento (migração 0053: só registra o pedido de orçamento de empresas).
  console.log(await ligarPapelDoSite(url, process.env.ERP_SENHA_SITE_ORCAMENTO || senhaLocalDoOrcamento(), "erp_site_orcamento"));
} else if (comando === "papel-da-loja") {
  // A loja pública (E27 parte 3, decisão 0059): o erp_loja, só com o que a loja online e a mesa usam. Senha de
  // ERP_SENHA_LOJA ou do mesmo .env.site; as permissões são aplicadas neste banco.
  console.log(await ligarPapelDoSite(url, process.env.ERP_SENHA_LOJA || senhaLocalDaLoja(), "erp_loja"));
} else if (comando === "papel-do-totem") {
  // O totem de autoatendimento (decisão 0066): o erp_totem, só com as funções do aparelho. Senha de ERP_SENHA_TOTEM ou do
  // mesmo .env.site; as permissões são aplicadas neste banco.
  console.log(await ligarPapelDoSite(url, process.env.ERP_SENHA_TOTEM || senhaLocalDoTotem(), "erp_totem"));
} else {
  console.error("uso: cli.ts migrar | reverter | papel-do-site | papel-do-orcamento | papel-da-loja | papel-do-totem");
  process.exit(1);
}
