#!/usr/bin/env bash
# Sobe o ambiente de desenvolvimento com um comando: pnpm dev
# 1) usa o PostgreSQL de DATABASE_URL (ou o local padrão); se não responder, sobe o do Docker;
# 2) aplica as migrações e os dados fictícios; 3) sobe gestão, loja, site e worker.
set -euo pipefail
cd "$(dirname "$0")/.."
export DATABASE_URL="${DATABASE_URL:-postgres://erp:erp@localhost:5432/erp}"

[ -d node_modules ] || pnpm install

if ! pnpm -s banco:migrar; then
  echo "Banco não respondeu. Subindo o PostgreSQL pelo Docker..."
  docker compose up -d --wait banco
  pnpm -s banco:migrar
fi
pnpm -s banco:semente
# Site (E25.2, migração 0052): lê o banco pelo papel erp_site, que só enxerga as visões vitrine_*.
# A senha vem de ERP_SENHA_SITE ou do arquivo local .env.site (sorteada uma vez, fora do Git): a mesma
# dos testes, então rodar os testes com o dev no ar não derruba o site.
DATABASE_URL_SITE="$(pnpm -s --filter @erp/banco papel-do-site)"
export DATABASE_URL_SITE
# Formulário Para empresas (E25.3, migração 0053): grava pelo papel erp_site_orcamento, que só executa
# registrar_orcamento (não lê nada). Senha de ERP_SENHA_SITE_ORCAMENTO ou do mesmo .env.site.
DATABASE_URL_SITE_ORCAMENTO="$(pnpm -s --filter @erp/banco papel-do-orcamento)"
export DATABASE_URL_SITE_ORCAMENTO
# Loja pública (E27 parte 3, decisão 0059): a loja online e a mesa usam o papel erp_loja, só com o que elas usam (os outros
# aplicativos continuam no DATABASE_URL). Senha de ERP_SENHA_LOJA ou do mesmo .env.site.
DATABASE_URL_LOJA="$(pnpm -s --filter @erp/banco papel-da-loja)"
export DATABASE_URL_LOJA
# Totem de autoatendimento (decisão 0066): o papel erp_totem, só com as funções do aparelho (nenhuma tabela). A tela do
# totem ainda usa a fonte fictícia e não abre o banco; DATABASE_URL_TOTEM fica pronto para a fonte real (como o
# DATABASE_URL_LOJA da loja). Senha de ERP_SENHA_TOTEM ou do mesmo .env.site.
DATABASE_URL_TOTEM="$(pnpm -s --filter @erp/banco papel-do-totem)"
export DATABASE_URL_TOTEM

# Pix integrado (decisão 0043): no desenvolvimento local, o provedor de SIMULAÇÃO (declarado aqui; sem isso fica
# desligado). Nunca em servidor exposto.
export ERP_AMBIENTE="${ERP_AMBIENTE:-desenvolvimento}"
export ERP_PIX_PROVEDOR="${ERP_PIX_PROVEDOR:-simulador}"
# Cartão da loja online (E27 parte 2, decisão 0058): o simulador (nunca em produção).
export ERP_CARTAO_PROVEDOR="${ERP_CARTAO_PROVEDOR:-simulador}"
# Emissor fiscal de simulação (E20 parte 1, decisão 0048): só aqui, nos testes e na homologação; nunca em produção.
export ERP_FISCAL_PROVEDOR="${ERP_FISCAL_PROVEDOR:-simulador}"
# Avisos no celular da loja online (E28 parte 3, decisão 0071): um par de chaves do Web Push gerado agora, a cada `pnpm dev`
# (nunca gravado). Os avisos ligados num `pnpm dev` anterior deixam de chegar (outra chave): ligue de novo na página.
if [ -z "${ERP_WEB_PUSH_CHAVE_PRIVADA:-}" ]; then
  # shellcheck source=infra/homologacao/chaves-web-push.sh
  . infra/homologacao/chaves-web-push.sh
  if par="$(chaves_web_push)"; then
    while IFS= read -r linha; do export "${linha?}"; done <<<"$par"
  fi
  unset par
fi
# Busca do CEP do Clube (decisão 0072): o simulador, sem sair da máquina (nunca em produção). A chave do Clube, no
# desenvolvimento, é a de mentira do código (ERP_CHAVE_CLUBE vazia). O mesmo para a chave do código da entrega (ERP_CHAVE_ENTREGA).
export ERP_CEP_PROVEDOR="${ERP_CEP_PROVEDOR:-simulador}"

echo
echo "Gestão: http://localhost:3000   Loja: http://localhost:3001   Site: http://localhost:3002   Totem: http://localhost:3003"
echo "Entre na gestão com um usuário fictício (ex.: administrador). Senha: senha-de-teste-123"
echo
exec pnpm -r --parallel --filter './apps/*' dev
