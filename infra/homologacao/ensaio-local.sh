#!/usr/bin/env bash
# Ensaio da homologação numa máquina qualquer com Docker (CI e sessão do Claude), sem tocar
# em servidor nenhum: mesma imagem, mesmo compose, mesmo Caddy, com o domínio "localhost"
# (o Caddy usa certificado próprio). Confere: migrações com papéis separados, saúde com a
# versão, HTTPS com cabeçalhos, login de verdade pelo proxy (origem e cookie Secure) e que
# o aplicativo não apaga nem muda o esquema. Uso: bash infra/homologacao/ensaio-local.sh
# Sem "comando | grep -q" nem "| head" (com pipefail, quem para cedo mata o comando anterior com SIGPIPE e a linha falha
# mesmo com o resultado certo; foi o "login pelo proxy" falso de 16/12): a saída vai para variável.
# Duas obras na mesma máquina: cada uma com o seu ERP_ENSAIO_PROJETO (padrão erp-ensaio) e ERP_VERSAO_ENSAIO (padrão
# eeee..., o nome da imagem montada).
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSAO="${ERP_VERSAO_ENSAIO:-$(printf '%040d' 0 | tr 0 e)}"   # um "commit" de mentira, 40 caracteres
PROJETO="${ERP_ENSAIO_PROJETO:-erp-ensaio}"
TEMP="$(mktemp -d)"
trap 'ERP_VERSAO="$VERSAO" docker compose -p "$PROJETO" --env-file "$TEMP/erp.env" -f infra/homologacao/compose.yml --profile ferramentas down -v >/dev/null 2>&1 || true; rm -rf "$TEMP"' EXIT
# Portas livres agora (a máquina do CI pode ter 80/443 ocupadas). As URLs continuam as de sempre:
# o curl conecta nessas portas com --connect-to, sem mudar o endereço nem o Host.
porta_livre() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
PORTA_HTTP=$(porta_livre)
PORTA_HTTPS=$(porta_livre)
# Avisos no celular (decisão 0071): o par de chaves do Web Push gerado na hora, como o atualizar.sh faz no servidor.
# shellcheck source=infra/homologacao/chaves-web-push.sh
. infra/homologacao/chaves-web-push.sh
cat > "$TEMP/erp.env" <<FIM
ERP_DOMINIO=localhost
ERP_SENHA_POSTGRES=$(openssl rand -hex 24)
ERP_SENHA_DONO=$(openssl rand -hex 24)
ERP_SENHA_APP=$(openssl rand -hex 24)
ERP_SENHA_WORKER=$(openssl rand -hex 24)
ERP_SENHA_SITE=$(openssl rand -hex 24)
ERP_SENHA_SITE_ORCAMENTO=$(openssl rand -hex 24)
ERP_SENHA_LOJA=$(openssl rand -hex 24)
ERP_SENHA_TOTEM=$(openssl rand -hex 24)
ERP_CHAVE_SEGREDOS=$(openssl rand -base64 32)
ERP_PIX_SIMULADOR_SEGREDO=$(openssl rand -hex 32)
ERP_PIX_SIMULADOR_CODIGO=$(openssl rand -hex 8)
$(chaves_web_push)
ERP_CHAVE_CLUBE=$(openssl rand -base64 32)
ERP_CHAVE_ENTREGA=$(openssl rand -base64 32)
ERP_CHAVE_ACOMPANHE=$(openssl rand -base64 32)
ERP_CHAVE_IP_LOJA=$(openssl rand -base64 32)
ERP_CADDY_EXTRA=$TEMP/caddy
ERP_PORTA_HTTP=$PORTA_HTTP
ERP_PORTA_HTTPS=$PORTA_HTTPS
FIM
mkdir -p "$TEMP/caddy"
# As variáveis do erp.env valem só pelo arquivo, como no servidor. Uma exportada no terminal (ex.: a senha local paralela
# ERP_SENHA_TOTEM=senha-local-paralela-totem das obras, docs/06) passaria por cima do --env-file no compose, e o ensaio
# conferiria com a senha do arquivo um papel que o banco ligou com a outra.
while IFS='=' read -r nome _; do [ -n "$nome" ] && unset "$nome"; done < "$TEMP/erp.env"
compose() { ERP_VERSAO="$VERSAO" docker compose -p "$PROJETO" --env-file "$TEMP/erp.env" -f infra/homologacao/compose.yml "$@"; }
falha() { echo "ENSAIO FALHOU: $*"; compose logs --tail 40 || true; exit 1; }
ok() { echo "ok: $*"; }

# ERP_CA_EXTRA: só onde a rede passa por proxy com certificado próprio (sessão do Claude).
extra=()
if [ -n "${ERP_CA_EXTRA:-}" ]; then
  extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
fi
# ERP_ENSAIO_ESPELHO (ex.: mirror.gcr.io/library/, o do CI): a imagem base do Node e as do compose (banco e Caddy) vêm
# do espelho, não do Docker Hub (recusas e limite de consultas, 16/12/2026). Sem ela, tudo igual ao servidor.
if [ -n "${ERP_ENSAIO_ESPELHO:-}" ]; then
  extra+=(--build-arg "IMAGEM_NODE=$ERP_ENSAIO_ESPELHO$(sed -n 's/^ARG IMAGEM_NODE=//p' infra/homologacao/Dockerfile)")
fi
# Banco e Caddy baixados antes, com tentativas (o compose baixaria uma vez só; 429 do espelho em 16/12/2026), e a
# montagem também com tentativas. Se todas falharem, o ensaio fica vermelho.
# shellcheck source=infra/homologacao/ensaio-comum.sh
. infra/homologacao/ensaio-comum.sh
mapfile -t imagens < <(ensaio_imagens_de infra/homologacao/compose.yml)
ensaio_baixar "${imagens[@]}" || falha "baixar as imagens do banco e do Caddy (o registro recusou em todas as tentativas)"
ensaio_tentar "montar a imagem erp-app:$VERSAO" docker build -q "${extra[@]}" -t "erp-app:$VERSAO" -f infra/homologacao/Dockerfile . >/dev/null \
  || falha "montar a imagem (todas as tentativas falharam)"
compose up -d --wait banco
compose run --rm migrar || falha "migrações"
compose run --rm migrar >/dev/null || falha "migrações de novo (idempotente)"
ok "migrações aplicadas duas vezes com papéis separados"

sql() { compose exec -T banco psql -U postgres -d erp -tA -v ON_ERROR_STOP=1 -c "$1"; }
# Cada papel entra PELA REDE, pelo nome "banco" (como os aplicativos entram, com a senha conferida por scram-sha-256), e
# com a SUA senha do erp.env. Nunca por 127.0.0.1: na imagem do PostgreSQL, o 127.0.0.1 de dentro do próprio contêiner
# entra sem conferir a senha (trust), e o ensaio provaria a permissão do papel, mas não a senha (revisão do PR 439).
# As senhas vão ao psql pelo AMBIENTE ("-e PGPASSWORD" só com o nome: o docker copia o valor do ambiente deste
# comando), nunca na linha de comando, que qualquer um vê no "ps" (revisão do PR 439, P2).
como_papel() { # $1 = papel; $2 = nome da senha no erp.env; $3 = comando SQL
  PGPASSWORD="$(grep "^$2=" "$TEMP/erp.env" | cut -d= -f2)" compose exec -T -e PGPASSWORD banco psql -h banco -U "$1" -d erp -tA -v ON_ERROR_STOP=1 -c "$3"
}
# O papel entra com a senha do erp.env (e é ele mesmo quem entrou) e, com a senha errada, é recusado PELA SENHA.
senha_do_papel_conferida() { # $1 = papel; $2 = a sua função como_*
  local saida
  [ "$("$2" "SELECT current_user")" = "$1" ] || falha "o papel $1 não entrou com a senha do erp.env"
  if saida="$(compose exec -T -e PGPASSWORD=senha-errada-do-ensaio banco psql -h banco -U "$1" -d erp -tA -c "SELECT 1" 2>&1)"; then
    falha "o papel $1 entrou com a senha errada"
  fi
  grep -q "password authentication failed" <<<"$saida" || falha "o papel $1 com a senha errada foi recusado por outro motivo ($saida)"
  ok "o papel $1 entra pela rede só com a sua senha do erp.env (a senha errada é recusada)"
}
como_app() { como_papel erp_app ERP_SENHA_APP "$1"; }
senha_do_papel_conferida erp_app como_app
como_app "SELECT count(*) FROM auditoria" >/dev/null || falha "aplicativo não lê"
como_app "DELETE FROM sessao" 2>/dev/null && falha "aplicativo conseguiu apagar"
como_app "CREATE TABLE intrusa (x int)" 2>/dev/null && falha "aplicativo conseguiu criar tabela"
como_app "SELECT * FROM migracao_aplicada" 2>/dev/null && falha "aplicativo leu o controle de migrações"
como_app "UPDATE unidade_medida SET fator = 900 WHERE codigo = 'kg'" 2>/dev/null && falha "aplicativo mudou uma unidade padrão"
# Decisão 0062 (revisão): o histórico da chave do desconto de funcionário só pelo gatilho; o aplicativo só lê.
como_app "SELECT count(*) FROM funcionario_desconto_chave_mudanca" >/dev/null || falha "aplicativo não lê o histórico da chave do desconto"
como_app "INSERT INTO funcionario_desconto_chave_mudanca (usuario_id, antes, depois, por) SELECT 1, false, true, 1 WHERE false" 2>/dev/null && falha "aplicativo gravou direto no histórico da chave do desconto"
[ "$(sql "SELECT rolsuper FROM pg_roles WHERE rolname = 'erp_dono'")" = f ] || falha "dono do esquema é superusuário"
# Aparelho liberado pelo QR (migração 0152, decisão 0075): a gestão marca só o uso e o encerramento do QR (nunca o resumo nem
# o prazo) e não muda o portão (só inserção).
como_app "UPDATE aparelho_qr SET resumo = resumo WHERE false" 2>/dev/null && falha "aplicativo mudou o resumo do QR de liberação"
como_app "UPDATE aparelho_qr SET expira_em = expira_em WHERE false" 2>/dev/null && falha "aplicativo mudou o prazo do QR de liberação"
como_app "UPDATE aparelho_portao SET exigir = exigir WHERE false" 2>/dev/null && falha "aplicativo mudou o portão dos aparelhos"
ok "aplicativo lê e grava, mas não apaga, não cria tabela, não vê as migrações e não muda as unidades padrão"

# Site (E25.2, migração 0052): o papel erp_site lê só as visões vitrine_*, nunca uma tabela.
como_site() { como_papel erp_site ERP_SENHA_SITE "$1"; }
senha_do_papel_conferida erp_site como_site
como_site "SELECT count(*) FROM vitrine_produto" >/dev/null || falha "site não lê a vitrine"
como_site "SELECT count(*) FROM vitrine_categoria" >/dev/null || falha "site não lê as categorias da vitrine"
como_site "SELECT count(*) FROM vitrine_equipe" >/dev/null || falha "site não lê a equipe autorizada (E25.6)"
for t in produto usuario pedido estoque_saldo site_vitrine_calculo site_produto_publico equipe_autorizacao equipe_foto equipe_no_site equipe_modelo_autorizacao fin_lancamento_sem_caixa fin_sem_caixa_inicio fin_sem_caixa_fato fin_taxa fin_taxa_versao fin_recebivel fin_recebivel_previsto fin_recebivel_inicio fin_recebivel_fato fin_conta_pagar_resumo fin_compra_sem_prazo_aviso fin_compra_sem_valor_aviso fin_extrato_modelo fin_extrato_importacao fin_extrato_linha fin_extrato_estorno fin_extrato_linha_valida fin_conciliacao fin_conciliacao_linha fin_conciliacao_item fin_conciliacao_desfeita fin_conciliacao_vigente estoque_entrada_pago fin_cartao_fatura fin_cartao_fatura_item fin_cartao_fatura_fechamento fin_compra_pago_desfeita_aviso; do
  como_site "SELECT 1 FROM $t LIMIT 1" 2>/dev/null && falha "site conseguiu ler a tabela interna $t"
done
como_site "INSERT INTO site_preco_mudanca (pagina, ligado, por) VALUES ('inicio', true, 1)" 2>/dev/null && falha "site conseguiu gravar"
como_site "SELECT registrar_orcamento('ensaio', 'outro', NULL, current_date + 3, NULL, 10, 'na_empresa', NULL, 'Empresa do ensaio', NULL, 'Pessoa do ensaio', 'ensaio@ensaio.test', NULL, 'Aceito ser contatado sobre este orçamento', 2)" 2>/dev/null && falha "o papel de leitura do site conseguiu registrar orçamento"
ok "site lê só a vitrine: nenhuma tabela interna, nada de gravar"

# Formulário Para empresas (E25.3, migração 0053): o papel erp_site_orcamento só executa registrar_orcamento.
como_orcamento() { como_papel erp_site_orcamento ERP_SENHA_SITE_ORCAMENTO "$1"; }
senha_do_papel_conferida erp_site_orcamento como_orcamento
for t in empresa_orcamento empresa_orcamento_situacao aviso usuario vitrine_produto; do
  como_orcamento "SELECT 1 FROM $t LIMIT 1" 2>/dev/null && falha "o papel do orçamento conseguiu ler $t"
done
como_orcamento "INSERT INTO empresa_orcamento_situacao (orcamento_id, situacao, pelo_site) VALUES (1, 'novo', true)" 2>/dev/null && falha "o papel do orçamento gravou direto numa tabela"
ok "papel do orçamento não lê nem grava nenhuma tabela direto (a função só roda depois do primeiro acesso)"

# Loja pública (E27 parte 3, decisão 0059): o papel erp_loja lê e grava só o que a loja online e a mesa usam.
como_loja() { como_papel erp_loja ERP_SENHA_LOJA "$1"; }
senha_do_papel_conferida erp_loja como_loja
como_loja "SELECT count(*) FROM produto" >/dev/null || falha "a loja não lê o cardápio"
como_loja "SELECT count(*) FROM loja_pedido" >/dev/null || falha "a loja não lê os pedidos online"
for t in auditoria sessao caixa_sessao caixa_config fin_lancamento fin_conta fin_conta_saldo_inicial fin_categoria fin_conta_pagar fin_conta_pagar_versao fin_conta_pagar_parcela fin_conta_pagar_cancelamento fin_conta_pagar_anexo fin_conta_pagar_aprovacao fin_conta_pagar_baixa fin_conta_pagar_baixa_comprovante fin_conta_pagar_baixa_estorno fin_conta_pagar_aviso fin_conta_pagar_compra fin_conta_pagar_compra_acerto fin_compra_inicio estoque_entrada_vencimento estoque_entrada_item_informado fin_compra_tentativa fin_compra_falha_aviso fin_despesa_fixa fin_despesa_fixa_versao fin_despesa_fixa_rateio fin_despesa_fixa_aprovacao fin_conta_pagar_despesa_fixa fin_despesa_fixa_falha fin_compra_demora_aviso fin_motoboy_inicio fin_conta_pagar_motoboy fin_conta_pagar_motoboy_acerto fin_automatico_tentativa fin_automatico_aviso convenio_fatura_quitacao empresa_orcamento loja_estorno aparelho_conhecido aparelho_qr aparelho_portao fin_socio_movimento fin_socio_movimento_estorno fin_lancamento_sem_caixa fin_sem_caixa_inicio fin_sem_caixa_fato fin_taxa fin_taxa_versao fin_recebivel fin_recebivel_previsto fin_recebivel_inicio fin_recebivel_fato fin_conta_pagar_resumo fin_compra_sem_prazo_aviso fin_compra_sem_valor_aviso fin_extrato_modelo fin_extrato_importacao fin_extrato_linha fin_extrato_estorno fin_extrato_linha_valida fin_conciliacao fin_conciliacao_linha fin_conciliacao_item fin_conciliacao_desfeita fin_conciliacao_vigente estoque_entrada_pago fin_cartao_fatura fin_cartao_fatura_item fin_cartao_fatura_fechamento fin_compra_pago_desfeita_aviso; do
  # A consulta tem de ser RECUSADA por falta de permissão: um erro por outro motivo (a tabela com o nome errado, que não existe)
  # passaria em silêncio (revisão do PR 775, L1).
  if saida="$(como_loja "SELECT * FROM $t LIMIT 1" 2>&1)"; then falha "a loja conseguiu ler a tabela interna $t"; fi
  grep -qE "permission denied|permissão negada" <<<"$saida" || falha "a loja: a consulta à tabela $t falhou por outro motivo ($saida)"
done
como_loja "SELECT totp_segredo FROM usuario LIMIT 1" 2>/dev/null && falha "a loja leu o segundo fator"
como_loja "SELECT senha_hash FROM usuario LIMIT 1" 2>/dev/null && falha "a loja leu o resumo da senha da equipe"
como_loja "SELECT login FROM usuario LIMIT 1" 2>/dev/null && falha "a loja leu o login da equipe"
# Decisão 0063: a loja não lê a matrícula nem o CPF da equipe, nem gasta número de matrícula.
como_loja "SELECT matricula FROM usuario LIMIT 1" 2>/dev/null && falha "a loja leu a matrícula da equipe"
como_loja "SELECT * FROM usuario_cpf LIMIT 1" 2>/dev/null && falha "a loja leu o CPF da equipe"
como_loja "SELECT nextval('usuario_matricula_seq')" 2>/dev/null && falha "a loja gastou um número de matrícula"
# Decisão 0061: o código de uso único do funcionário só pelas funções; a loja não lê os códigos nem grava vínculo direto.
como_loja "SELECT * FROM loja_codigo_funcionario LIMIT 1" 2>/dev/null && falha "a loja leu os códigos dos funcionários"
como_loja "SELECT * FROM loja_codigo_tentativa LIMIT 1" 2>/dev/null && falha "a loja leu as tentativas de código"
como_loja "INSERT INTO cliente_funcionario (conta_id, usuario_id) SELECT 1, 1 WHERE false" 2>/dev/null && falha "a loja conseguiu gravar vínculo de funcionário direto"
# Decisão 0062: a chave "Desconto de funcionário" só pela função estreita; a loja não lê nem grava a chave nem o histórico.
como_loja "SELECT * FROM funcionario_desconto_chave LIMIT 1" 2>/dev/null && falha "a loja leu a chave do desconto de funcionário"
como_loja "SELECT * FROM funcionario_desconto_chave_mudanca LIMIT 1" 2>/dev/null && falha "a loja leu o histórico da chave do desconto"
como_loja "UPDATE funcionario_desconto_chave SET ligado = true WHERE false" 2>/dev/null && falha "a loja conseguiu mudar a chave do desconto"
como_loja "INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por) SELECT 1, true, 'gerencia', 1 WHERE false" 2>/dev/null && falha "a loja conseguiu gravar a chave do desconto"
como_loja "SELECT funcionario_tem_desconto(1)" 2>/dev/null && falha "a loja executou a regra do desconto direto"
# Revisão da 0062: em pedido_desconto a loja só grava o convênio do próprio pedido online (o gatilho recusa o resto).
saida_desconto="$(como_loja "INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por) VALUES (2147483647, 'porcento', 90, 'Ensaio', 1, 'ensaio-loja-desconto', 1)" 2>&1 || true)"
grep -q "só grava o desconto do convênio" <<<"$saida_desconto" || falha "a loja gravou desconto direto no pedido sem o gatilho da 0080"
# Migração 0175: a loja não marca a conta paga ("quitada") nem a reabre direto; a do resto zero do convênio, só pela função
# estreita loja_conta_quitada_na_fatura (que recusa pedido que não é online pago inteiro na fatura da empresa).
como_loja "INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) SELECT 1, 'quitada', 0, 1 WHERE false" 2>/dev/null && falha "a loja conseguiu gravar a conta paga direto"
saida_quitada="$(como_loja "SELECT loja_conta_quitada_na_fatura(2147483647)" 2>&1 || true)"
grep -q "só marca a conta paga do pedido online pago inteiro" <<<"$saida_quitada" || falha "a função da conta paga da loja aceitou um pedido que não existe"

# Sondagem do papel da loja, B1 a B6 (migração 0198): na outbox, só os 4 eventos do envio do próprio pedido online; nos avisos,
# só os tipos da loja (o gatilho recusa antes de qualquer outra conferência).
saida_outbox="$(como_loja "INSERT INTO outbox_evento (tipo, agregado, agregado_id) VALUES ('caixa.fechamento_conferido', 'caixa_sessao', '1')" 2>&1 || true)"
grep -q "não grava este evento na fila interna" <<<"$saida_outbox" || falha "a loja gravou um evento do caixa na fila interna sem o gatilho da 0198"
saida_aviso="$(como_loja "INSERT INTO aviso (unidade_id, para_cargos, tipo, texto) VALUES (1, '{motoboy}', 'entrega.saida_nova', 'Ensaio')" 2>&1 || true)"
grep -q "não grava este aviso" <<<"$saida_aviso" || falha "a loja gravou um aviso da entrega sem o gatilho da 0198"
# Revisão do PR 715 (B1): a loja não escolhe o número nem a hora na outbox e nos avisos (só as colunas do código).
[ "$(sql "SELECT has_table_privilege('erp_loja', 'aviso', 'INSERT') OR has_table_privilege('erp_loja', 'outbox_evento', 'INSERT') OR has_column_privilege('erp_loja', 'aviso', 'id', 'INSERT') OR has_column_privilege('erp_loja', 'outbox_evento', 'id', 'INSERT') OR has_column_privilege('erp_loja', 'aviso', 'criado_em', 'INSERT') OR has_column_privilege('erp_loja', 'outbox_evento', 'criado_em', 'INSERT')")" = f ] || falha "a loja escolhe o id ou a hora da outbox ou dos avisos"
[ "$(sql "SELECT has_column_privilege('erp_loja', 'aviso', 'tipo', 'INSERT') AND has_column_privilege('erp_loja', 'outbox_evento', 'tipo', 'INSERT')")" = t ] || falha "a loja não grava a outbox ou os avisos pelas colunas"
# Segurança S3 (migração 0203): nenhum papel público (loja, totem, site) insere em tabela inteira, no id (identidade) ou na
# hora que o banco preenche, nem tem permissão em sequência (nextval gastava os números; setval mudava o próximo).
[ "$(sql "SELECT count(*) FROM pg_class c CROSS JOIN unnest(ARRAY['erp_loja', 'erp_totem', 'erp_site', 'erp_site_orcamento']) r
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND has_table_privilege(r, c.oid, 'INSERT')")" = 0 ] \
  || falha "um papel público insere numa tabela inteira (escolhe o id e a hora)"
[ "$(sql "SELECT count(*) FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum CROSS JOIN unnest(ARRAY['erp_loja', 'erp_totem', 'erp_site', 'erp_site_orcamento']) r
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND (a.attidentity <> '' OR pg_get_expr(d.adbin, d.adrelid) ~* '(nextval|now\\(|clock_timestamp|current_timestamp)')
    AND has_column_privilege(r, c.oid, a.attnum, 'INSERT')")" = 0 ] || falha "um papel público insere no id ou na hora do banco"
[ "$(sql "SELECT count(*) FROM pg_class c CROSS JOIN unnest(ARRAY['erp_loja', 'erp_totem', 'erp_site', 'erp_site_orcamento']) r
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
    AND (has_sequence_privilege(r, c.oid, 'USAGE') OR has_sequence_privilege(r, c.oid, 'UPDATE') OR has_sequence_privilege(r, c.oid, 'SELECT'))")" = 0 ] \
  || falha "um papel público tem permissão numa sequência"
como_loja "INSERT INTO auditoria (id, usuario_id, acao, resultado) OVERRIDING SYSTEM VALUE SELECT 2147483000, 1, 'ensaio', 'recusado' WHERE false" 2>/dev/null \
  && falha "a loja escolheu o id da auditoria"
como_loja "INSERT INTO estoque_movimento (id, tipo, autor_id) OVERRIDING SYSTEM VALUE SELECT 2147483000, 'consumo', 1 WHERE false" 2>/dev/null \
  && falha "a loja escolheu o id do movimento de estoque"
como_loja "SELECT nextval('pedido_id_seq')" 2>/dev/null && falha "a loja gastou um número de pedido"
como_loja "INSERT INTO auditoria (usuario_id, acao, resultado) SELECT 1, 'ensaio', 'recusado' WHERE false" >/dev/null || falha "a loja não grava a auditoria pelas colunas"
# Segurança S4 (migração 0208): a loja só grava no estoque a baixa do envio do próprio pedido online, com a chave da rodada
# dele (a chave de uma rodada que não é dela prendia o envio do balcão ou o mandava à cozinha sem baixar); nem saldo direto.
saida_baixa="$(como_loja "INSERT INTO estoque_movimento (tipo, motivo, autor_id, chave, assinatura, origem_tipo, origem_id) VALUES ('consumo', 'venda', 1, 'pedido_rodada:1:1', 'x', 'pedido', '1')" 2>&1 || true)"
grep -q "só grava no estoque a baixa do envio do próprio pedido online" <<<"$saida_baixa" || falha "a loja gravou a baixa de uma rodada que não é dela sem o gatilho da 0208"
saida_reserva="$(como_loja "INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (2147483647, 'solta', 1)" 2>&1 || true)"
grep -q "só solta ou converte a reserva do próprio pedido online" <<<"$saida_reserva" || falha "a loja soltou uma reserva que não é dela sem o gatilho da 0208"
# Revisão da 0061: os vínculos só se apagam pela função da exclusão a pedido (nem com o parâmetro da exclusão ligado).
for t in cliente_funcionario cliente_funcionario_fim cliente_convenio_pedido cliente_convenio_decisao cliente_convenio_fim; do
  como_loja "SET erp.exclusao_lgpd = 'sim'; DELETE FROM $t WHERE false" 2>/dev/null && falha "a loja conseguiu apagar em $t"
done
[ "$(sql "SELECT count(*) FROM pg_roles WHERE rolname = 'erp_loja' AND 'log_parameter_max_length=0' = ANY (rolconfig)")" = 1 ] || falha "a loja sem log_parameter_max_length=0"
como_loja "SELECT sal FROM convenio LIMIT 1" 2>/dev/null && falha "a loja leu o sal do convênio"
como_loja "SELECT * FROM convenio_pessoa_versao LIMIT 1" 2>/dev/null && falha "a loja leu a lista de pessoas do convênio"
como_loja "DELETE FROM pedido" 2>/dev/null && falha "a loja conseguiu apagar pedido"
como_loja "TRUNCATE limite_publico" 2>/dev/null && falha "a loja conseguiu truncar"
como_loja "UPDATE produto SET preco_centavos = 1 WHERE false" 2>/dev/null && falha "a loja conseguiu mudar preço"
como_loja "CREATE TABLE intrusa (x int)" 2>/dev/null && falha "a loja conseguiu criar tabela"
# 2ª rodada da 0083: nem tabela temporária (uma com o nome de uma tabela do sistema enganava os gatilhos).
como_loja "CREATE TEMP TABLE intrusa_temporaria (x int)" 2>/dev/null && falha "a loja conseguiu criar tabela temporária"
[ "$(sql "SELECT has_database_privilege('erp_loja', current_database(), 'TEMP')")" = f ] || falha "a loja tem permissão de tabela temporária"
# Decisão 0065 (migração 0082): a loja faz a previsão com quem entrou nos tablets só pela função que devolve números.
for t in estacao estacao_presenca estacao_tela; do
  como_loja "SELECT * FROM $t LIMIT 1" 2>/dev/null && falha "a loja leu $t (quem está nos tablets)"
done
como_loja "SELECT count(*) FROM capacidade_por_quem_entrou(1)" >/dev/null || falha "a loja não conta quem entrou nos tablets (previsão)"
# Avisos no celular (migração 0087, decisão 0071): a loja liga e encerra a inscrição, mas não lê o endereço nem as chaves do
# aparelho, nem os avisos enviados; não muda nem apaga. A gestão só encerra (a exclusão a pedido da conta).
como_loja "SELECT id, ref, loja_pedido_id, sessao_id, endpoint_resumo FROM loja_aviso_inscricao LIMIT 1" >/dev/null || falha "a loja não acha a inscrição dos avisos"
for coluna in endpoint p256dh auth etapa_inicial; do
  como_loja "SELECT $coluna FROM loja_aviso_inscricao LIMIT 1" 2>/dev/null && falha "a loja leu $coluna da inscrição dos avisos"
done
como_loja "SELECT * FROM loja_aviso_envio LIMIT 1" 2>/dev/null && falha "a loja leu os avisos enviados"
como_loja "UPDATE loja_aviso_inscricao SET limpa_em = now() WHERE false" 2>/dev/null && falha "a loja conseguiu mudar a inscrição dos avisos"
como_loja "DELETE FROM loja_aviso_inscricao_fim WHERE false" 2>/dev/null && falha "a loja conseguiu apagar o fim de uma inscrição"
como_app "SELECT endpoint, p256dh, auth FROM loja_aviso_inscricao LIMIT 1" 2>/dev/null && falha "a gestão leu o endereço ou as chaves do aparelho"
como_app "SELECT * FROM loja_aviso_envio LIMIT 1" 2>/dev/null && falha "a gestão leu os avisos enviados"
# Fotos do cardápio (migração 0096, ideia 27): a loja lê a foto só pela visão loja_foto (a regra do site); da tabela, só qual é
# a foto ativa. Nem o arquivo, nem quem enviou, nem o resumo, nem as visões do site.
como_loja "SELECT count(*) FROM loja_foto" >/dev/null || falha "a loja não lê as fotos do cardápio (loja_foto)"
como_loja "SELECT id, produto_id, ativa FROM produto_foto LIMIT 1" >/dev/null || falha "a loja não confere qual é a foto ativa"
for coluna in conteudo enviada_por sha256; do
  como_loja "SELECT $coluna FROM produto_foto LIMIT 1" 2>/dev/null && falha "a loja leu $coluna da foto do produto"
done
como_loja "SELECT * FROM vitrine_foto LIMIT 1" 2>/dev/null && falha "a loja leu a vitrine do site"
ok "loja pública (erp_loja) lê o cardápio, não escolhe id nem hora nem gasta números (nem o totem, nem o site), não grava evento interno fora do envio do próprio pedido nem aviso fora dos dela, não lê as tabelas internas, o login, a senha, o segundo fator, a matrícula nem o CPF da equipe, os códigos do funcionário, a chave do desconto nem a lista do convênio, nem o arquivo ou o autor da foto fora da visão das fotos; não grava vínculo nem chave direto, não apaga, não trunca, não muda preço"

# Migração 0243 (E30 PR 6b): pôr um valor na fatura do cartão é só dos gatilhos (ninguém executa fin_cartao_fatura_incluir);
# fechar a fatura e gravar o "já pago" da entrada, só o worker (fin_cartao_fatura_fechar e fin_compra_pagar_na_entrada).
# Funções (migração 0053 e papeis.ts): PUBLIC não executa nenhuma; aplicativo e worker executam todas, menos as do Clube
# que são de um caminho só (migração 0097, H44 e H55 da 0072): entrar no Clube é da loja; liberar e recusar a entrada, da
# gestão; vencer as entradas sem conferência, do worker. Migração 0098: pedir a cortesia de aniversário (e saber se ela está
# à disposição) é da loja; refazer a comparação, só dos gatilhos; "Está certo" e "Tirar do Clube", da gestão; o presente de
# aniversário de uma conta, ninguém chama direto (só a cortesia pedida). Migração 0100 (parte 7 da 0072): guardar o
# carrinho do membro é da loja; apagar os carrinhos vencidos, do worker. Migração 0102: o alerta de alergia dos tickets, só a
# gestão (as telas da produção); a limpeza do "para quem", só o worker; a entrada no Clube da conta, só a loja. Migração 0104: a tentativa do código da entrega, só a gestão. Cada papel do
# site, só as
# suas; os papéis do site com erro "terse" no registro (sem a linha com dados pessoais).
# Migração 0123 (senha do dia, PR T2b): dar a senha é só do gatilho (ninguém executa pedido_senha_dar); ler a senha do
# próprio pedido é só do totem (totem_senha_do_pedido); o totem não lê as tabelas da senha.
# Migração 0147 (senha do dia no pedido do app, H130 a H137 da 0066): ler a senha do pedido do link é só da loja
# (loja_senha_do_pedido); a gestão e o worker leem a tabela e não executam a função.
# Migração 0158 (o "Acompanhe" público, decisão 0076): ler o pedido pelo link público é só da loja (acompanhe_do_link); a
# regra com o instante (acompanhe_do_link_em), de nenhum papel.
funcoes() { sql "SELECT coalesce(string_agg(p.proname, ',' ORDER BY p.proname), '') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND $1"; }
[ "$(funcoes "has_function_privilege('public', p.oid, 'EXECUTE')")" = "" ] || falha "alguma função executa para PUBLIC"
[ "$(funcoes "NOT has_function_privilege('erp_app', p.oid, 'EXECUTE')")" = "acompanhe_aviso_ligar,acompanhe_aviso_parar,acompanhe_do_link,acompanhe_do_link_em,clube_alteracao_reconferir,clube_avisos_de_vencimento,clube_campanha_resumo,clube_carrinho_guardar,clube_carrinhos_vencer,clube_codigo_comanda_livre,clube_codigo_comanda_novo,clube_codigos_comanda_limpar,clube_comanda_ganha_pontos_hoje,clube_conta_tem_pedido_pago,clube_cortesia_disponivel,clube_cortesia_pedir,clube_entrada_conferir,clube_entrada_da_sessao,clube_entradas_vencer,clube_mesa_da_sessao,clube_mesa_ligar,clube_mesa_para_outra,clube_mesa_presente,clube_mesa_presente_da_sessao,clube_mesa_previa,clube_mesa_sessao,clube_mesa_trocar,clube_ofertas_descadastrar,clube_presente_aniversario,clube_presente_sentimos_falta_dar,clube_presentes_candidatas,fin_cartao_fatura_fechar,fin_cartao_fatura_incluir,fin_compra_pagar_na_entrada,loja_clube_apagar_cadastro,loja_clube_cadastro,loja_clube_guardar_alergias,loja_clube_mudar_endereco,loja_clube_mudar_ofertas,loja_clube_tem_alergia,loja_clube_tirar_alergias,loja_conta_anonimizar_pedidos,loja_conta_apagar_dados,loja_conta_dados,loja_conta_entrar,loja_conta_guardar_carrinho,loja_conta_guardar_endereco,loja_conta_mudar_dados,loja_conta_quitada_na_fatura,loja_na_entrega_da_conta,loja_na_entrega_resolvido,loja_na_entrega_suspensa,loja_na_entrega_telefone_conferir,loja_na_entrega_telefone_prazo,loja_na_entrega_telefone_venceu,loja_na_entrega_telefones_vencer,loja_pedido_anonimizar,loja_pedido_anonimizavel,loja_pedido_parado_prazo,loja_pedidos_anonimizar,loja_senha_do_pedido,loja_sessao_da_conta,painel_acesso_recusado,painel_do_token,painel_fila,painel_pareamento_tentar,painel_pareamento_usar,pedido_item_para_quem_limpar,pedido_item_tira_observacao,pedido_senha_dar,producao_descricao_sem_observacao,totem_acesso_recusado,totem_acompanhe_link,totem_batimento,totem_cartao_terminal,totem_chamado_abrir,totem_cobranca_pago_visto,totem_combina_com,totem_conta_arrumar,totem_conta_autorizacao_situacao,totem_conta_autorizar,totem_conta_codigo_novo,totem_conta_conectar,totem_conta_conexao_do_totem,totem_conta_conexao_vale,totem_conta_confirmacao_do_celular,totem_conta_confirmar,totem_conta_do_celular,totem_conta_encerrar,totem_conta_entradas,totem_conta_pedir_confirmacao,totem_conta_premios,totem_conta_previa,totem_conta_sair_celular,totem_conta_saldo_para_trocar,totem_conta_sessao,totem_conta_situacao,totem_conta_ultimo_pedido,totem_do_token,totem_ficha_divergente_avisar,totem_pareamento_tentar,totem_pareamento_usar,totem_repetir_itens,totem_senha_do_pedido,totem_sinal_vigiar,totem_sinal_vigiar_em" ] || falha "aplicativo sem EXECUTE em alguma função (ou com uma que é só da loja ou do worker)"
# O worker (Segurança S11, achado da revisão do PR 790): das SECURITY DEFINER (fora as de gatilho), só as da lista dele
# (FUNCOES_DO_WORKER); das comuns, todas menos as que são só da gestão ou do totem.
[ "$(funcoes "p.prosecdef AND p.prorettype <> 'trigger'::regtype AND has_function_privilege('erp_worker', p.oid, 'EXECUTE')")" = "capacidade_por_quem_entrou,cartao_presencial_mp_linha,cartao_presencial_simulador_cancelar,cartao_presencial_simulador_consultar,clube_avisos_de_vencimento,clube_carrinhos_vencer,clube_codigos_comanda_limpar,clube_entradas_vencer,clube_membro_ativo,clube_mesa_descontos,clube_pontos_vencer,clube_presente_item_do_pedido,clube_presente_sentimos_falta_dar,clube_presentes_candidatas,clube_recebe_ofertas,empresa_orcamento_limpar,fin_cartao_fatura_fechar,fin_compra_pagar_na_entrada,loja_autor_tecnico,loja_convenio_pessoa_ativa,loja_estorno_confirmar,loja_fatura_online_confere,loja_funcionario_da_conta,loja_na_entrega_telefones_vencer,loja_pedidos_anonimizar,mesa_chamados_em_aberto,pedido_item_para_quem_limpar,totem_autor_tecnico,totem_sinal_vigiar" ] || falha "o worker executa outra função SECURITY DEFINER (ou perdeu uma das dele)"
[ "$(funcoes "NOT p.prosecdef AND p.prorettype <> 'trigger'::regtype AND NOT has_function_privilege('erp_worker', p.oid, 'EXECUTE')")" = "clube_campanha_resumo,clube_codigo_comanda_livre,clube_comanda_ganha_pontos_hoje,clube_pode_enviar_campanhas,producao_descricao_sem_observacao,totem_conta_arrumar,totem_conta_conexao_do_totem,totem_conta_conexao_vale,totem_conta_saldo_para_trocar,totem_conta_sessao,totem_repetir_itens,totem_sinal_vigiar_em" ] || falha "o worker sem EXECUTE numa função comum (ou com uma que é só da gestão ou do totem)"
[ "$(funcoes "has_function_privilege('erp_site_orcamento', p.oid, 'EXECUTE')")" = "registrar_orcamento,site_contar" ] || falha "papel do orçamento executa outra função"
[ "$(funcoes "has_function_privilege('erp_site', p.oid, 'EXECUTE')")" = "site_cardapio_da_previa,site_foto_da_previa,site_fotos_da_previa,site_ler_previa,site_situacao_da_categoria,site_slug" ] || falha "papel do site executa outra função"
# A loja pública (decisões 0059, 0061 e 0062): só as que ela chama; SECURITY DEFINER, só as estreitas (nunca a confirmação da
# devolução nem as do site; nenhuma devolve dado de senha da equipe).
# Decisão 0065 (migração 0082): capacidade_por_quem_entrou, só números (quantas pessoas em cada tipo), para a previsão.
# Decisão 0072 (migração 0090, Clube): clube_membro_ativo e clube_versao_vigente (o desconto do app; desde a 0133,
# clube_membro_ativo é SECURITY DEFINER e só devolve o número do membro) e loja_conta_apagar_clube (SECURITY DEFINER: a exclusão a pedido apaga o cadastro do Clube da conta já apagada).
# Migração 0094 (pontos do Clube): clube_pontos_lotes (só lê o extrato) e clube_pontos_vencer (SECURITY DEFINER: grava só o
# vencimento devido da conta, conferido pelo banco).
# Migração 0178 (pendência do PR 393): clube_pontos_algum_vencido (só lê o extrato e devolve sim ou não; não é SECURITY
# DEFINER), no lugar da cópia do SQL que o domínio tinha (algumLoteVencido).
# Migração 0097 (H44 e H55 da 0072): clube_entrada_conferir (SECURITY DEFINER: a única porta de entrada no Clube; compara
# com as outras contas do Clube sem devolver nada delas e grava a entrada para conferir ou o membro desta conta),
# clube_conta_em_conferencia (SECURITY DEFINER: só se a própria conta tem entrada esperando).
# Migração 0098 (H73 da 0072): clube_cortesia_disponivel (SECURITY DEFINER: só a data da cortesia da própria conta) e
# clube_cortesia_pedir (SECURITY DEFINER: só a cortesia desta conta, na semana, conferida pelo banco). A loja
# não executa mais clube_presente_aniversario.
# Migração 0100 (parte 7 da 0072): clube_carrinho_guardar (SECURITY DEFINER: só o carrinho desta conta, só de membro ativo,
# só o produto e a quantidade; não devolve nada).
# Migração 0106 (parte 5b da 0072; revisão do PR 408): clube_codigo_comanda_novo (SECURITY DEFINER: recebe o segredo da
# sessão, acha a conta no banco, sorteia o código e grava só o resumo; não devolve nada da conta).
# Migração 0112 (parte 5e da 0072): o Clube no QR da mesa. clube_mesa_ligar, clube_mesa_trocar e clube_mesa_para_outra
# (SECURITY DEFINER: recebem o segredo do celular da mesa e o da sessão da conta, acham tudo pelo resumo no banco e conferem
# que o item é do membro do celular; revisão do PR 419, B5), clube_mesa_da_sessao (só o próprio celular), clube_mesa_previa
# (só os números e as unidades dos itens do membro no próprio celular, 3ª rodada), clube_mesa_presente e
# clube_mesa_presente_da_sessao (0115, H198: escolher o presente e ler o do próprio celular, amarradas aos segredos) e
# clube_mesa_descontos (o desconto de cada item, sem dizer de quem é).
# Migração 0133 (Portão 3, M1): as funções da sessão da loja (loja_sessao_da_conta, loja_conta_*, loja_clube_*), SECURITY
# DEFINER: recebem o segredo da sessão do aparelho, calculam o resumo no banco e mexem só na conta daquela sessão; e
# loja_na_entrega_da_conta (só dois sim ou não, sem o telefone). A gestão e o worker não executam nenhuma.
# Migração 0175: loja_conta_quitada_na_fatura (SECURITY DEFINER: só a conta paga do pedido online pago inteiro na fatura da
# empresa, já enviado, uma vez; a loja não insere a conta paga direto). A gestão e o worker não executam.
# Migração 0096 (fotos do cardápio): site_slug, porque a visão loja_foto lê a do site e o PostgreSQL confere as funções de uma
# visão em quem consulta. Só troca letras de um texto (sem tabela, sem SECURITY DEFINER).
[ "$(funcoes "has_function_privilege('erp_loja', p.oid, 'EXECUTE')")" = "acompanhe_aviso_ligar,acompanhe_aviso_parar,acompanhe_do_link,capacidade_por_quem_entrou,clube_carrinho_guardar,clube_codigo_comanda_novo,clube_conta_em_conferencia,clube_cortesia_disponivel,clube_cortesia_pedir,clube_entrada_conferir,clube_entrada_da_sessao,clube_membro_ativo,clube_mesa_da_sessao,clube_mesa_descontos,clube_mesa_ligar,clube_mesa_para_outra,clube_mesa_presente,clube_mesa_presente_da_sessao,clube_mesa_previa,clube_mesa_trocar,clube_ofertas_descadastrar,clube_pontos_algum_vencido,clube_pontos_lotes,clube_pontos_vencer,clube_recebe_ofertas,clube_versao_vigente,fim_do_aviso,hoje_na_loja,loja_autor_tecnico,loja_clube_apagar_cadastro,loja_clube_cadastro,loja_clube_guardar_alergias,loja_clube_mudar_endereco,loja_clube_mudar_ofertas,loja_clube_tem_alergia,loja_clube_tirar_alergias,loja_codigo_tentar,loja_codigo_usar,loja_conta_anonimizar_pedidos,loja_conta_apagar_clube,loja_conta_apagar_dados,loja_conta_apagar_vinculos,loja_conta_dados,loja_conta_entrar,loja_conta_esta_apagada,loja_conta_guardar_carrinho,loja_conta_guardar_endereco,loja_conta_mudar_dados,loja_conta_quitada_na_fatura,loja_convenio_para_conferir,loja_convenio_pessoa_ativa,loja_convenio_pessoa_do_resumo,loja_fatura_online_confere,loja_funcionario_da_conta,loja_na_entrega_da_conta,loja_senha_do_pedido,loja_sessao_da_conta,mesa_chamado_situacao,mesa_chamados_em_aberto,mesa_sem_entrar_em_aberto,pedido_autor_e_do_totem,site_slug,situacao_de_venda,totem_conta_autorizar,totem_conta_conectar,totem_conta_confirmacao_do_celular,totem_conta_do_celular,totem_conta_previa,totem_conta_sair_celular,turno_em" ] || falha "papel da loja executa outra função"
[ "$(funcoes "p.prosecdef AND has_function_privilege('erp_loja', p.oid, 'EXECUTE')")" = "acompanhe_aviso_ligar,acompanhe_aviso_parar,acompanhe_do_link,capacidade_por_quem_entrou,clube_carrinho_guardar,clube_codigo_comanda_novo,clube_conta_em_conferencia,clube_cortesia_disponivel,clube_cortesia_pedir,clube_entrada_conferir,clube_entrada_da_sessao,clube_membro_ativo,clube_mesa_da_sessao,clube_mesa_descontos,clube_mesa_ligar,clube_mesa_para_outra,clube_mesa_presente,clube_mesa_presente_da_sessao,clube_mesa_previa,clube_mesa_trocar,clube_ofertas_descadastrar,clube_pontos_vencer,clube_recebe_ofertas,loja_autor_tecnico,loja_clube_apagar_cadastro,loja_clube_cadastro,loja_clube_guardar_alergias,loja_clube_mudar_endereco,loja_clube_mudar_ofertas,loja_clube_tem_alergia,loja_clube_tirar_alergias,loja_codigo_tentar,loja_codigo_usar,loja_conta_anonimizar_pedidos,loja_conta_apagar_clube,loja_conta_apagar_dados,loja_conta_apagar_vinculos,loja_conta_dados,loja_conta_entrar,loja_conta_esta_apagada,loja_conta_guardar_carrinho,loja_conta_guardar_endereco,loja_conta_mudar_dados,loja_conta_quitada_na_fatura,loja_convenio_para_conferir,loja_convenio_pessoa_ativa,loja_convenio_pessoa_do_resumo,loja_fatura_online_confere,loja_funcionario_da_conta,loja_na_entrega_da_conta,loja_senha_do_pedido,loja_sessao_da_conta,mesa_chamado_situacao,mesa_chamados_em_aberto,mesa_sem_entrar_em_aberto,pedido_autor_e_do_totem,totem_conta_autorizar,totem_conta_conectar,totem_conta_confirmacao_do_celular,totem_conta_do_celular,totem_conta_previa,totem_conta_sair_celular" ] || falha "papel da loja executa outra função do sistema (SECURITY DEFINER)"
[ "$(sql "SELECT count(*) FROM pg_roles WHERE rolname IN ('erp_site', 'erp_site_orcamento', 'erp_loja') AND 'log_error_verbosity=terse' = ANY (rolconfig)")" = 3 ] || falha "papéis do site e da loja sem registro de erro curto"
# Totem de autoatendimento (decisão 0066): o papel erp_totem entra com a senha do servidor (ERP_SENHA_TOTEM, a do erp.env;
# desde o PR do totem na homologação). O aparelho (migração 0118, PR T1a): as quatro funções estreitas (SECURITY DEFINER). O
# pedido (migração 0120, PR T2a): o cardápio, a reserva e a cobrança do PRÓPRIO pedido, com as tabelas do cardápio inteiras, as
# do pedido por coluna (sem dado de outras pessoas: chave, nome, observação, descrição do ticket, Pix dos outros) e as funções
# do próprio pedido (SECURITY DEFINER). Nunca: Pago, baixa, ticket, outbox, a auditoria direto (a recusa de acesso vai pela
# função, com o autor técnico), o contador limite_tentativa, apagar ou tabela temporária. Desde a 0124 (PR T3b), as quatro
# funções da conta do app (QR, situação, "Sou eu" e desconectar) e, desde a 0121 (PR T1b), a batida.
# Desde a 0157 (a porta da TV, decisão 0077): as cinco da TV de retirada (painel_pareamento_tentar e _usar, painel_do_token,
# painel_acesso_recusado e painel_fila), SECURITY DEFINER; nem a gestão nem o worker as executam.
tabelas_do_totem() { sql "SELECT coalesce(string_agg(c.relname, ',' ORDER BY c.relname), '') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p') AND has_table_privilege('erp_totem', c.oid, '$1')"; }
[ "$(sql "SELECT rolcanlogin FROM pg_roles WHERE rolname = 'erp_totem'")" = t ] || falha "papel do totem ausente ou sem login (ERP_SENHA_TOTEM)"
# Entrando de verdade, pela senha (como_papel, lá em cima: pela rede, como o contêiner do totem entra; senha errada não
# entra): é o erp_totem, executa a função do aparelho e não lê nem grava o que não é dele (cada recusa POR PERMISSÃO, como as
# do Clube abaixo).
como_totem() { como_papel erp_totem ERP_SENHA_TOTEM "$1"; }
senha_do_papel_conferida erp_totem como_totem
[ "$(como_totem "SELECT count(*) FROM totem_do_token(repeat('0', 64))")" = 0 ] || falha "o totem não executa a função do aparelho"
for consulta in "SELECT count(*) FROM totem" "SELECT count(*) FROM totem_codigo" "SELECT count(*) FROM totem_tentativa" "SELECT count(*) FROM totem_conta_codigo" "SELECT count(*) FROM totem_conta_conexao" "SELECT chave FROM loja_pedido LIMIT 1" \
  "SELECT count(*) FROM auditoria" "SELECT login FROM usuario LIMIT 1" "SELECT count(*) FROM limite_tentativa" "SELECT count(*) FROM pedido_pagamento" \
  "SELECT copia_e_cola FROM loja_pagamento LIMIT 1" "SELECT observacao FROM pedido_item LIMIT 1" "INSERT INTO auditoria (acao, resultado) SELECT 'x', 'x' WHERE false" \
  "UPDATE totem SET nome = nome WHERE false" "DELETE FROM limite_tentativa WHERE false" "CREATE TEMP TABLE intrusa_do_totem (x int)"; do
  if saida="$(como_totem "$consulta" 2>&1)"; then falha "o totem conseguiu: $consulta"; fi
  grep -qE "permission denied|permissão negada" <<<"$saida" || falha "o totem foi recusado por outro motivo ($saida): $consulta"
done
# site_slug (PR A3, H215): a visão loja_foto a usa (só troca letras de um texto; sem tabela, sem SECURITY DEFINER), como na loja.
[ "$(funcoes "has_function_privilege('erp_totem', p.oid, 'EXECUTE')")" = "capacidade_por_quem_entrou,cartao_presencial_mp_enviar,cartao_presencial_mp_gravar_ordem,cartao_presencial_mp_linha,cartao_presencial_mp_pedir,cartao_presencial_simulador_cancelar,cartao_presencial_simulador_consultar,cartao_presencial_simulador_iniciar,hoje_na_loja,loja_autor_tecnico,painel_acesso_recusado,painel_do_token,painel_fila,painel_pareamento_tentar,painel_pareamento_usar,site_slug,situacao_de_venda,totem_acesso_recusado,totem_acompanhe_link,totem_alvo_proprio,totem_autor_tecnico,totem_batimento,totem_cartao_terminal,totem_chamado_abrir,totem_chave_usada,totem_cobranca,totem_cobranca_pago_visto,totem_combina_com,totem_conta_autorizacao_situacao,totem_conta_codigo_novo,totem_conta_confirmar,totem_conta_encerrar,totem_conta_entradas,totem_conta_pedir_confirmacao,totem_conta_premios,totem_conta_situacao,totem_conta_ultimo_pedido,totem_do_token,totem_ficha_divergente_avisar,totem_pareamento_tentar,totem_pareamento_usar,totem_pedido_confere,totem_pedidos_na_hora,totem_senha_do_pedido,turno_em" ] || falha "papel do totem executa outra função"
[ "$(funcoes "p.prosecdef AND has_function_privilege('erp_totem', p.oid, 'EXECUTE')")" = "capacidade_por_quem_entrou,cartao_presencial_mp_enviar,cartao_presencial_mp_gravar_ordem,cartao_presencial_mp_linha,cartao_presencial_mp_pedir,cartao_presencial_simulador_cancelar,cartao_presencial_simulador_consultar,cartao_presencial_simulador_iniciar,loja_autor_tecnico,painel_acesso_recusado,painel_do_token,painel_fila,painel_pareamento_tentar,painel_pareamento_usar,totem_acesso_recusado,totem_acompanhe_link,totem_alvo_proprio,totem_autor_tecnico,totem_batimento,totem_cartao_terminal,totem_chamado_abrir,totem_chave_usada,totem_cobranca,totem_cobranca_pago_visto,totem_combina_com,totem_conta_autorizacao_situacao,totem_conta_codigo_novo,totem_conta_confirmar,totem_conta_encerrar,totem_conta_entradas,totem_conta_pedir_confirmacao,totem_conta_premios,totem_conta_situacao,totem_conta_ultimo_pedido,totem_do_token,totem_ficha_divergente_avisar,totem_pareamento_tentar,totem_pareamento_usar,totem_pedido_confere,totem_pedidos_na_hora,totem_senha_do_pedido" ] || falha "papel do totem executa outra função do sistema (SECURITY DEFINER)"
# Segurança S3 (migração 0203): nem a estoque_reserva_linha inteira (só por coluna, como as outras).
[ "$(tabelas_do_totem INSERT)" = "" ] || falha "o totem insere numa tabela inteira"
[ "$(tabelas_do_totem UPDATE)" = "" ] || falha "o totem muda outra tabela inteira"
for privilegio in DELETE TRUNCATE; do
  [ "$(tabelas_do_totem $privilegio)" = "" ] || falha "o totem tem $privilegio em alguma tabela"
done
for t in totem totem_codigo totem_tentativa pedido_senha pedido_senha_dia pedido_pagamento pedido_pagamento_estorno estoque_movimento outbox_evento producao_ticket_item auditoria sessao cliente_dados loja_pedido_contato loja_pedido_link totem_conta_autorizacao clube_resgate_item clube_premio_versao aparelho_conhecido aparelho_qr aparelho_portao totem_terminal cartao_presencial_simulador_cobranca cartao_presencial_simulador_fim cartao_presencial_simulador_marca fin_lancamento_sem_caixa fin_sem_caixa_inicio fin_sem_caixa_fato fin_taxa fin_taxa_versao fin_recebivel fin_recebivel_previsto fin_recebivel_inicio fin_recebivel_fato fin_conta_pagar_resumo fin_compra_sem_prazo_aviso fin_compra_sem_valor_aviso fin_extrato_modelo fin_extrato_importacao fin_extrato_linha fin_extrato_estorno fin_extrato_linha_valida fin_conciliacao fin_conciliacao_linha fin_conciliacao_item fin_conciliacao_desfeita fin_conciliacao_vigente estoque_entrada_pago fin_cartao_fatura fin_cartao_fatura_item fin_cartao_fatura_fechamento fin_compra_pago_desfeita_aviso; do
  [ "$(sql "SELECT has_table_privilege('erp_totem', '$t', 'SELECT') OR has_table_privilege('erp_totem', '$t', 'INSERT')")" = f ] || falha "o totem lê ou grava $t inteira"
done
# A foto do totem (PR A3, H215): só pela visão estreita loja_foto (a da loja online); nunca a visão do site, a lista dos produtos do
# site, nem o arquivo ou quem enviou na tabela produto_foto.
[ "$(sql "SELECT has_table_privilege('erp_totem', 'loja_foto', 'SELECT') AND NOT (has_table_privilege('erp_totem', 'vitrine_foto', 'SELECT') OR has_table_privilege('erp_totem', 'site_produto_publico', 'SELECT') OR has_column_privilege('erp_totem', 'produto_foto', 'enviada_por', 'SELECT') OR has_column_privilege('erp_totem', 'produto_foto', 'conteudo', 'SELECT') OR has_column_privilege('erp_totem', 'produto_foto', 'sha256', 'SELECT'))")" = t ] || falha "o totem sem a visão loja_foto, ou lendo a foto por outro caminho (vitrine_foto, site_produto_publico, produto_foto.enviada_por, conteudo ou sha256)"
[ "$(sql "SELECT has_column_privilege('erp_totem', 'loja_pedido', 'chave', 'SELECT') OR has_column_privilege('erp_totem', 'pedido', 'nome', 'SELECT') OR has_column_privilege('erp_totem', 'pedido_item', 'observacao', 'SELECT') OR has_column_privilege('erp_totem', 'producao_ticket_item', 'descricao', 'SELECT') OR has_column_privilege('erp_totem', 'loja_pagamento', 'copia_e_cola', 'SELECT') OR has_column_privilege('erp_totem', 'loja_pagamento', 'txid', 'SELECT') OR has_column_privilege('erp_totem', 'usuario', 'login', 'SELECT') OR has_column_privilege('erp_totem', 'usuario', 'senha_hash', 'SELECT') OR has_column_privilege('erp_totem', 'pausa_venda', 'motivo', 'SELECT') OR has_column_privilege('erp_totem', 'estoque_linha', 'observacao', 'SELECT') OR has_column_privilege('erp_totem', 'estoque_contagem_fim', 'valores', 'SELECT') OR has_column_privilege('erp_totem', 'estoque_item', 'quantidade', 'INSERT') OR has_column_privilege('erp_totem', 'estoque_item', 'valor_centavos', 'INSERT') OR has_column_privilege('erp_totem', 'pedido_item', 'chave', 'SELECT') OR has_column_privilege('erp_totem', 'estoque_reserva', 'em', 'INSERT') OR has_column_privilege('erp_totem', 'pedido_rodada_evento', 'em', 'INSERT') OR has_column_privilege('erp_totem', 'estoque_reserva_fim', 'em', 'INSERT') OR has_column_privilege('erp_totem', 'pedido_rodada', 'criada_em', 'INSERT') OR has_column_privilege('erp_totem', 'pedido_item', 'lancado_em', 'INSERT') OR has_column_privilege('erp_totem', 'pedido_item', 'lancado_em', 'UPDATE') OR has_column_privilege('erp_totem', 'loja_pedido', 'conta_id', 'SELECT') OR has_column_privilege('erp_totem', 'loja_pedido', 'conta_id', 'INSERT') OR has_column_privilege('erp_totem', 'loja_pedido', 'totem_conexao_id', 'SELECT') OR has_column_privilege('erp_totem', 'loja_pedido', 'totem_autorizacao_id', 'SELECT') OR has_column_privilege('erp_totem', 'loja_pedido', 'desconto_tipo', 'SELECT') OR has_table_privilege('erp_totem', 'totem_conta_autorizacao', 'UPDATE')")" = f ] || falha "o totem lê dado dos outros (chave, nome, observação, Pix, login, senha, motivo da pausa, observação do estoque, valores da contagem, a conta do pedido) ou cria estoque com quantidade, lê a chave dos lançamentos, grava o horário da reserva e do histórico ou grava a conta do pedido (só o banco, pela conexão; 0141)"
[ "$(sql "SELECT has_table_privilege('erp_totem', 'limite_tentativa', 'DELETE') OR has_table_privilege('erp_totem', 'limite_tentativa', 'SELECT') OR has_table_privilege('erp_totem', 'auditoria', 'INSERT')")" = f ] || falha "o totem mexe no contador de tentativas ou grava na auditoria direto"
[ "$(sql "SELECT has_database_privilege('erp_totem', current_database(), 'TEMP')")" = f ] || falha "o totem tem permissão de tabela temporária"
[ "$(sql "SELECT has_column_privilege('erp_app', 'totem', 'token_resumo', 'SELECT') OR has_column_privilege('erp_app', 'totem_codigo', 'resumo', 'SELECT') OR has_column_privilege('erp_app', 'totem_codigo', 'criado_em', 'INSERT') OR has_table_privilege('erp_app', 'totem_tentativa', 'SELECT') OR has_table_privilege('erp_worker', 'totem', 'SELECT')")" = f ] || falha "a gestão lê o resumo do token ou do código, grava a hora do código, ou o worker lê os totens"
# O Pix do totem pago e sem confirmação (migração 0167, decisão 0066, H270 a H274): o worker lê só o número e o nome do totem (o
# texto do aviso), nunca o token; grava o fato e marca o aviso; a gestão só grava o fato; a loja e o totem não tocam na tabela.
[ "$(sql "SELECT has_column_privilege('erp_worker', 'totem', 'token_resumo', 'SELECT') OR has_column_privilege('erp_worker', 'totem_pago_visto', 'visto_em', 'UPDATE') OR has_column_privilege('erp_app', 'totem_pago_visto', 'aviso_id', 'UPDATE') OR has_table_privilege('erp_app', 'totem_pago_visto', 'DELETE') OR has_table_privilege('erp_worker', 'totem_pago_visto', 'DELETE') OR has_table_privilege('erp_loja', 'totem_pago_visto', 'SELECT') OR has_table_privilege('erp_totem', 'totem_pago_visto', 'SELECT')")" = f ] || falha "o worker lê o token do totem, alguém muda a hora do Pix pago visto, a gestão marca o aviso, alguém apaga o fato, ou a loja ou o totem leem a tabela"
[ "$(sql "SELECT has_column_privilege('erp_worker', 'totem', 'nome', 'SELECT') AND has_column_privilege('erp_worker', 'totem_pago_visto', 'aviso_id', 'UPDATE') AND has_column_privilege('erp_worker', 'totem_pago_visto', 'origem', 'INSERT') AND has_column_privilege('erp_worker', 'totem_pago_visto', 'pago_em', 'INSERT') AND has_column_privilege('erp_app', 'totem_pago_visto', 'origem', 'INSERT') AND has_column_privilege('erp_app', 'totem_pago_visto', 'pago_em', 'INSERT')")" = t ] || falha "o worker sem o nome do totem ou sem marcar o aviso do Pix pago visto, ou a gestão sem gravar o fato"
# Os erros da conferência dos pagamentos online (migração 0195; revisão do PR 719, L7): só o worker, só nas colunas que usa.
[ "$(sql "SELECT has_any_column_privilege('erp_app', 'loja_pagamento_erro', 'SELECT') OR has_any_column_privilege('erp_app', 'loja_pagamento_erro', 'INSERT') OR has_any_column_privilege('erp_app', 'loja_pagamento_erro', 'UPDATE') OR has_any_column_privilege('erp_loja', 'loja_pagamento_erro', 'SELECT') OR has_any_column_privilege('erp_totem', 'loja_pagamento_erro', 'SELECT') OR has_table_privilege('erp_worker', 'loja_pagamento_erro', 'DELETE') OR has_column_privilege('erp_worker', 'loja_pagamento_erro', 'primeira_em', 'UPDATE')")" = f ] || falha "a gestão, a loja ou o totem mexem nos erros da conferência online, ou o worker apaga ou muda a primeira hora"
[ "$(sql "SELECT has_column_privilege('erp_worker', 'loja_pagamento_erro', 'loja_pagamento_id', 'INSERT') AND has_column_privilege('erp_worker', 'loja_pagamento_erro', 'seguidos', 'UPDATE') AND has_column_privilege('erp_worker', 'loja_pagamento_erro', 'desistiu_em', 'UPDATE') AND has_column_privilege('erp_worker', 'loja_pagamento_erro', 'seguidos', 'SELECT')")" = t ] || falha "o worker sem contar, zerar ou desistir nos erros da conferência online"
# As colunas do totem que o worker lê são EXATAMENTE o número e o nome (nada do pareamento, do token ou dos códigos).
[ "$(sql "SELECT coalesce(string_agg(column_name, ',' ORDER BY column_name), '') FROM information_schema.column_privileges WHERE grantee = 'erp_worker' AND table_schema = 'public' AND table_name = 'totem' AND privilege_type = 'SELECT'")" = "id,nome" ] || falha "o worker lê do totem outras colunas além do número e do nome"
# A TV de retirada (migração 0157, decisão 0077): o mesmo molde do totem. A gestão não lê o resumo do token nem o do código,
# não grava a hora do código nem o pareamento, não lê as tentativas; o worker, a loja e o próprio papel do totem não leem as
# tabelas da TV (o totem só pelas cinco funções painel_*, nas listas acima).
[ "$(sql "SELECT has_column_privilege('erp_app', 'painel_tv', 'token_resumo', 'SELECT') OR has_column_privilege('erp_app', 'painel_tv', 'pareado_em', 'UPDATE') OR has_column_privilege('erp_app', 'painel_tv_codigo', 'resumo', 'SELECT') OR has_column_privilege('erp_app', 'painel_tv_codigo', 'sal', 'SELECT') OR has_column_privilege('erp_app', 'painel_tv_codigo', 'criado_em', 'INSERT') OR has_table_privilege('erp_app', 'painel_tv_tentativa', 'SELECT') OR has_table_privilege('erp_worker', 'painel_tv', 'SELECT') OR has_table_privilege('erp_loja', 'painel_tv', 'SELECT') OR has_table_privilege('erp_totem', 'painel_tv', 'SELECT') OR has_table_privilege('erp_totem', 'painel_tv_tentativa', 'INSERT')")" = f ] || falha "a gestão lê o resumo do token ou do código da TV, grava a hora do código ou o pareamento, ou outro papel lê as tabelas da TV"
[ "$(sql "SELECT has_column_privilege('erp_app', 'painel_tv', 'nome', 'SELECT') AND has_column_privilege('erp_app', 'painel_tv', 'revogado_em', 'UPDATE') AND has_column_privilege('erp_app', 'painel_tv_codigo', 'resumo', 'INSERT')")" = t ] || falha "a gestão sem as colunas da TV que ela usa (cadastrar, gerar o código, revogar)"
# Batimento do totem (migração 0121, PR T1b): a vigia do sinal só pela função do worker (nenhuma tabela do totem); a gestão só
# lê a última conexão.
# A regra com o instante (totem_sinal_vigiar_em) não é de nenhum papel (revisão do PR 440, B1: nas listas acima).
[ "$(sql "SELECT has_function_privilege('erp_worker', 'totem_sinal_vigiar()', 'EXECUTE') AND has_column_privilege('erp_app', 'totem_conexao', 'ultima_em', 'SELECT') AND has_column_privilege('erp_app', 'totem_sem_sinal', 'fim_em', 'SELECT')")" = t ] || falha "o worker sem a vigia do sinal ou a gestão sem a última conexão ou o fim do episódio"
[ "$(sql "SELECT has_table_privilege('erp_worker', 'totem_conexao', 'SELECT') OR has_table_privilege('erp_worker', 'totem_sem_sinal', 'SELECT') OR has_table_privilege('erp_worker', 'totem_sem_sinal_lembrete', 'SELECT') OR has_table_privilege('erp_app', 'totem_conexao', 'UPDATE') OR has_table_privilege('erp_app', 'totem_sem_sinal', 'INSERT') OR has_table_privilege('erp_app', 'totem_sem_sinal_lembrete', 'SELECT') OR has_function_privilege('erp_worker', 'totem_sinal_vigiar_em(timestamptz)', 'EXECUTE') OR has_function_privilege('erp_totem', 'totem_sinal_vigiar_em(timestamptz)', 'EXECUTE')")" = f ] || falha "o worker lê as tabelas do sinal do totem, a gestão grava nelas, ou alguém executa a vigia com instante"
ok "papel do totem (erp_totem) entra só com a senha do servidor, com as funções do aparelho e do próprio pedido, as tabelas do cardápio e as do pedido por coluna (sem dado dos outros); a gestão não lê os resumos do totem nem grava a hora do código"
# 2ª rodada da 0083: toda função que a loja alcança (as que ela executa, os gatilhos das tabelas que ela grava e os
# gatilhos adiados) com o caminho de busca fixo, as temporárias por último.
[ "$(funcoes "p.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('sql', 'plpgsql'))
  AND NOT coalesce('search_path=pg_catalog, public, pg_temp' = ANY (p.proconfig), false)
  AND (has_function_privilege('erp_loja', p.oid, 'EXECUTE') OR p.oid IN (SELECT t.tgfoid FROM pg_trigger t WHERE NOT t.tgisinternal
    AND (t.tgdeferrable OR has_any_column_privilege('erp_loja', t.tgrelid, 'INSERT') OR has_any_column_privilege('erp_loja', t.tgrelid, 'UPDATE')
         OR has_table_privilege('erp_loja', t.tgrelid, 'DELETE'))))")" = "" ] || falha "função que a loja alcança sem o caminho de busca fixo"
ok "funções: nenhuma para PUBLIC; aplicativo e worker todas; papéis do site e da loja só as suas; as que a loja alcança com o caminho de busca fixo"

compose run --rm -T ferramentas node_modules/.bin/tsx -e '
  import("./packages/dominio/src/index.ts").then(async (d) => {
    const { criarBanco } = await import("./packages/banco/src/index.ts");
    const db = criarBanco(undefined, 1);
    await d.prepararPrimeiroAcesso(db, { empresa: "Empresa do ensaio", unidade: "Loja do ensaio", nome: "Dono do ensaio", login: "dono.ensaio", senha: "senha-do-ensaio-123" });
    await db.destroy();
  })' || falha "primeiro acesso"
ok "primeiro acesso criou o dono"

# H6 da decisão 0011: o sócio investidor único que perdeu o celular. O que "erp zerar-segundo-fator <login>" roda
# (conferir-zerar-segundo-fator.sh confere a chamada), aqui de verdade, no contêiner de ferramentas, com o papel do
# aplicativo: o segredo sai, a sessão aberta cai, a auditoria registra (sem autor, pelo terminal) e o sócio é avisado.
sql "UPDATE usuario SET totp_segredo = 'segredo-do-ensaio' WHERE login = 'dono.ensaio'" >/dev/null
sql "INSERT INTO sessao (id, usuario_id, expira_em) SELECT 'sessao-do-ensaio', id, now() + interval '1 hour' FROM usuario WHERE login = 'dono.ensaio'" >/dev/null
zerar="$(compose run --rm -T ferramentas pnpm -s zerar-segundo-fator dono.ensaio 2>&1)" || { echo "$zerar"; falha "zerar o segundo fator pelo terminal"; }
grep -qF 'Pronto: o segundo fator de Dono do ensaio (login "dono.ensaio") foi zerado' <<<"$zerar" || { echo "$zerar"; falha "zerar: sem a mensagem de pronto"; }
[ "$(sql "SELECT totp_segredo IS NULL FROM usuario WHERE login = 'dono.ensaio'")" = t ] || falha "zerar: o segredo ficou"
[ "$(sql "SELECT revogada_em IS NOT NULL FROM sessao WHERE id = 'sessao-do-ensaio'")" = t ] || falha "zerar: a sessão aberta não caiu"
[ "$(sql "SELECT count(*) FROM auditoria WHERE acao = 'segundo_fator.reiniciar' AND resultado = 'permitido' AND usuario_id IS NULL AND detalhes->>'via' = 'terminal_do_servidor'")" = 1 ] || falha "zerar: sem a auditoria"
[ "$(sql "SELECT count(*) FROM aviso WHERE tipo = 'usuarios.socio_investidor' AND prioridade = 'urgente' AND texto LIKE '%pelo terminal do servidor%' AND para_usuario_id = (SELECT id FROM usuario WHERE login = 'dono.ensaio')")" = 1 ] || falha "zerar: sem o aviso ao sócio"
nao="$(compose run --rm -T ferramentas pnpm -s zerar-segundo-fator ninguem.aqui 2>&1)" && { echo "$nao"; falha "zerar: aceitou um login que não existe"; }
grep -qF 'Não há ninguém com o login "ninguem.aqui"' <<<"$nao" || { echo "$nao"; falha "zerar: outra mensagem para o login que não existe"; }
ok "erp zerar-segundo-fator no contêiner: segredo zerado, sessão encerrada, auditoria e aviso; login inexistente recusado"

# Pessoas de teste (erp pessoas-de-teste; conferir-pessoas-de-teste.sh confere a chamada), aqui de verdade, no contêiner de
# ferramentas, com o papel do aplicativo: a declaração ERP_AMBIENTE=homologacao e a chave dos segredos do compose, o CPF
# fictício cifrado, a auditoria pelo terminal e o aviso ao sócio pelo programador. A senha (só deste ensaio) vai pela
# entrada, duas vezes, porque aqui não há terminal; no servidor ela é perguntada sem eco. A segunda vez não muda nada.
SENHA_PESSOAS="senha-so-do-ensaio-$RANDOM-pessoas"
pessoas_de_teste() { printf '%s\n%s\n' "$1" "$2" | compose run --rm -T "${@:3}" ferramentas pnpm -s pessoas-de-teste 2>&1; }
pessoas="$(pessoas_de_teste "$SENHA_PESSOAS" "$SENHA_PESSOAS")" || { echo "$pessoas"; falha "pessoas de teste pelo terminal"; }
grep -qF "Senha de todos: a que você digitou" <<<"$pessoas" || { echo "$pessoas"; falha "pessoas de teste: sem o resumo"; }
grep -qF "$SENHA_PESSOAS" <<<"$pessoas" && falha "pessoas de teste: a senha apareceu na saída"
[ "$(sql "SELECT count(*) FROM usuario u WHERE u.login LIKE 'teste.%' AND u.ativo AND NOT u.senha_provisoria AND EXISTS (SELECT 1 FROM usuario_cpf c WHERE c.usuario_id = u.id AND c.ate IS NULL)")" = 12 ] || falha "pessoas de teste: não nasceram as 12, com CPF"
[ "$(sql "SELECT count(*) FROM usuario_perfil p JOIN usuario u ON u.id = p.usuario_id WHERE u.login LIKE 'teste.%' AND p.criado_por = u.id")" = 12 ] || falha "pessoas de teste: cargo sem autor (o programador nasceria fora da quarentena)"
[ "$(sql "SELECT count(*) FROM auditoria WHERE detalhes->>'comando' = 'erp pessoas-de-teste' AND usuario_id IS NULL AND detalhes->>'via' = 'terminal_do_servidor'")" = 14 ] || falha "pessoas de teste: auditoria diferente de 12 cadastros e 2 códigos"
[ "$(sql "SELECT count(*) FROM aviso WHERE tipo = 'usuarios.socio_investidor' AND texto LIKE '%erp pessoas-de-teste%' AND para_usuario_id = (SELECT id FROM usuario WHERE login = 'dono.ensaio')")" = 1 ] || falha "pessoas de teste: sem o aviso ao sócio pelo programador"
de_novo="$(pessoas_de_teste "$SENHA_PESSOAS" "$SENHA_PESSOAS")" || { echo "$de_novo"; falha "pessoas de teste: a segunda vez"; }
[ "$(grep -c 'já existia, já estava certo' <<<"$de_novo")" = 12 ] || { echo "$de_novo"; falha "pessoas de teste: a segunda vez mudou alguma coisa"; }
[ "$(sql "SELECT count(*) FROM auditoria WHERE detalhes->>'comando' = 'erp pessoas-de-teste'")" = 14 ] || falha "pessoas de teste: a segunda vez gravou auditoria"
nao="$(pessoas_de_teste "$SENHA_PESSOAS" "outra-senha-qualquer")" && { echo "$nao"; falha "pessoas de teste: aceitou duas senhas diferentes"; }
grep -qF "As duas senhas não são iguais" <<<"$nao" || { echo "$nao"; falha "pessoas de teste: outra mensagem para as senhas diferentes"; }
nao="$(pessoas_de_teste "curta" "curta")" && { echo "$nao"; falha "pessoas de teste: aceitou senha curta"; }
nao="$(pessoas_de_teste "$SENHA_PESSOAS" "$SENHA_PESSOAS" -e ERP_AMBIENTE=producao)" && { echo "$nao"; falha "pessoas de teste: aceitou com ERP_AMBIENTE=producao"; }
grep -qF "nunca vão para a produção" <<<"$nao" || { echo "$nao"; falha "pessoas de teste: outra mensagem na produção"; }
ok "erp pessoas-de-teste no contêiner: 12 pessoas com CPF e cargo com autor, auditoria e aviso; senha fora da saída; a segunda vez não muda nada; recusa senhas diferentes, senha curta e a produção"

# Decisão 0063 (revisão do PR 320), com o papel do aplicativo: o autor técnico da loja não vira pessoa (sem senha, sem
# cargo, sem CPF, sem mudar de login), não há login só de números (é a matrícula) e o worker não lê o CPF da equipe.
recusado() { # $1 = trecho esperado no erro; $2 = comando SQL como o aplicativo
  local erro
  if erro="$(como_app "$2" 2>&1)"; then falha "aceitou: $2"; fi
  grep -q -- "$1" <<<"$erro" || falha "recusado por outro motivo ($erro): $2"
}
recusado usuario_tecnico_nao_entra "UPDATE usuario SET ativo = true, desligado_em = NULL, senha_hash = 'x' WHERE login = 'sistema.loja_online'"
recusado "não muda de login" "UPDATE usuario SET login = 'sistema.outro' WHERE login = 'sistema.loja_online'"
recusado "não é pessoa" "INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) SELECT id, 'supervisor', (SELECT min(id) FROM unidade) FROM usuario WHERE login = 'sistema.loja_online'"
recusado "não é pessoa" "INSERT INTO usuario_cpf (usuario_id, cpf_resumo, cpf_cifrado, por) SELECT id, repeat('a', 64), 'v1.a.b.c', id FROM usuario WHERE login = 'sistema.loja_online'"
recusado usuario_login_com_letra "INSERT INTO usuario (nome, login) VALUES ('Ensaio', '4321')"
como_worker() { como_papel erp_worker ERP_SENHA_WORKER "$1"; }
senha_do_papel_conferida erp_worker como_worker
como_worker "SELECT count(*) FROM usuario" >/dev/null || falha "worker não lê a equipe"
como_worker "SELECT count(*) FROM usuario_cpf" 2>/dev/null && falha "o worker leu o CPF da equipe"
# Segurança S9 (revisão do PR 775): de `usuario`, coluna por coluna, o que cada papel lê. A senha, o código de entrada e o
# segundo fator só a gestão (erp_app); o worker só id, nome, login e ativo (COLUNAS_DE_USUARIO_DO_WORKER) e não grava; a loja e
# o totem só id, nome e ativo; os papéis do site, nada.
colunas_lidas() { # $1 = papel; $2 = tabela
  sql "SELECT coalesce(string_agg(a.attname, ',' ORDER BY a.attname), '') FROM pg_attribute a WHERE a.attrelid = 'public.$2'::regclass
    AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege('$1', a.attrelid, a.attnum, 'SELECT')"
}
[ "$(colunas_lidas erp_worker usuario)" = "ativo,id,login,nome" ] || falha "o worker lê de usuario: $(colunas_lidas erp_worker usuario)"
[ "$(colunas_lidas erp_loja usuario)" = "ativo,id,nome" ] || falha "a loja lê de usuario: $(colunas_lidas erp_loja usuario)"
[ "$(colunas_lidas erp_totem usuario)" = "ativo,id,nome" ] || falha "o totem lê de usuario: $(colunas_lidas erp_totem usuario)"
for papel in erp_site erp_site_orcamento; do
  [ "$(colunas_lidas "$papel" usuario)" = "" ] || falha "o papel $papel lê de usuario: $(colunas_lidas "$papel" usuario)"
done
for c in senha_hash codigo_hash totp_segredo totp_pendente totp_ultimo_passo; do
  [ "$(sql "SELECT has_column_privilege('erp_app', 'usuario', '$c', 'SELECT')")" = t ] || falha "a gestão não lê usuario.$c (o login precisa)"
  como_worker "SELECT $c FROM usuario LIMIT 1" 2>/dev/null && falha "o worker leu usuario.$c"
done
[ "$(sql "SELECT has_table_privilege('erp_worker', 'usuario', 'INSERT') OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'usuario'::regclass
  AND a.attnum > 0 AND has_column_privilege('erp_worker', a.attrelid, a.attnum, 'UPDATE'))")" = f ] || falha "o worker grava em usuario"
como_worker "SELECT id, nome, login, ativo FROM usuario LIMIT 1" >/dev/null || falha "o worker não lê o que os avisos e as tarefas usam da equipe"
# Os outros segredos que o worker não usa (SEGREDOS_FORA_DO_WORKER): fora do SELECT dele; as outras colunas, lidas.
for par in convenio:sal convenio_pessoa_versao:cpf_resumo convenio_pessoa_versao:codigo_resumo convenio_pessoa_versao:resumo_parametros \
  loja_codigo_funcionario:resumo loja_codigo_funcionario:sal estacao:token_hash site_previa:token_sha256 caixa_autorizacao_pedido:resumo \
  cliente_codigo:codigo_resumo cliente_codigo:aparelho_resumo cliente_codigo:email_resumo cliente_sessao:resumo loja_pedido_link:resumo \
  mesa_qr:resumo mesa_sessao:resumo; do
  t="${par%%:*}"; c="${par#*:}"
  [ "$(sql "SELECT has_column_privilege('erp_worker', '$t', '$c', 'SELECT')")" = f ] || falha "o worker lê o segredo $t.$c"
  [ "$(sql "SELECT count(*) FROM pg_attribute a WHERE a.attrelid = 'public.$t'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname <> '$c' AND has_column_privilege('erp_worker', a.attrelid, a.attnum, 'SELECT')")" -gt 0 ] || falha "o worker não lê mais nada de $t"
done
# Onde o worker grava (Segurança S11 e S11b): a lista exata, tabela por tabela (operação, ou as colunas quando é só por coluna),
# a mesma de ESCRITAS_DO_WORKER (papeis-regras.ts): uma tabela nova nasce sem escrita para ele. Em identidade, sessão e
# permissão, só a limpeza dos códigos, o fim do código de funcionário e o "enviado" do celular da mesa; nos contadores de
# tentativa, só apagar os velhos; no dinheiro, só o que as tarefas dele lançam.
escritas_do_worker() { sql "SELECT string_agg(t || ':' || ops, E'\\n' ORDER BY t) FROM (SELECT c.relname AS t, string_agg(CASE WHEN has_table_privilege('erp_worker', c.oid, p) THEN p ELSE p || '(' || (SELECT string_agg(a.attname, ',' ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege('erp_worker', c.oid, a.attnum, p)) || ')' END, ' ' ORDER BY p) AS ops FROM pg_class c CROSS JOIN unnest(ARRAY['DELETE','INSERT','UPDATE']) p WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND (has_table_privilege('erp_worker', c.oid, p) OR (p <> 'DELETE' AND has_any_column_privilege('erp_worker', c.oid, p))) GROUP BY c.relname) x"; }
ESCRITAS_DO_WORKER="$(cat <<'FIM'
acompanhe_aviso_envio:INSERT UPDATE
acompanhe_aviso_inscricao:UPDATE
auditoria:INSERT
aviso:INSERT
aviso_destino:UPDATE
aviso_subida:INSERT
caixa_sessao:UPDATE(id)
caixa_vigia_alerta:INSERT
cartao_presencial_mp_devolucao:INSERT
cartao_presencial_mp_devolucao_pedida:INSERT
cartao_presencial_simulador_cobranca:UPDATE
cartao_presencial_simulador_fim:INSERT
cartao_presencial_simulador_marca:INSERT
cartao_simulador_cobranca:INSERT
categoria:UPDATE(id)
cliente_codigo:DELETE
clube_aviso_envio:UPDATE
clube_ofertas_inscricao:UPDATE
clube_ofertas_inscricao_fim:INSERT
equipe_aviso_envio:INSERT UPDATE
equipe_aviso_inscricao:UPDATE
estimativa_alerta:INSERT
estoque_item:INSERT UPDATE
estoque_lote:INSERT
estoque_lote_aviso:INSERT
estoque_movimento:INSERT
estoque_movimento_item:INSERT
estoque_movimento_linha:INSERT
estoque_reposicao_estado:INSERT UPDATE
estoque_reposicao_evento:INSERT
estoque_reserva:UPDATE
estoque_reserva_fim:INSERT
estoque_saldo:INSERT UPDATE
etiqueta_produto:UPDATE
etiqueta_sequencia:INSERT UPDATE
fin_automatico_aviso:INSERT(alvo,aviso_id,origem,tipo)
fin_automatico_tentativa:INSERT(alvo,erro,origem)
fin_compra_demora_aviso:INSERT(aviso_id,movimento_id)
fin_compra_falha_aviso:INSERT(aviso_id,movimento_id)
fin_compra_pago_desfeita_aviso:INSERT(aviso_id,movimento_id)
fin_compra_sem_prazo_aviso:INSERT(aviso_id,conta_id)
fin_compra_sem_valor_aviso:INSERT(aviso_id,movimento_id)
fin_compra_tentativa:INSERT(erro,movimento_id)
fin_conta_pagar:INSERT(criado_por,origem,unidade_id) UPDATE
fin_conta_pagar_aprovacao:INSERT(conta_id,por,versao)
fin_conta_pagar_aviso:INSERT(aviso_id,conta_id,dia,falta_centavos,parcela,tipo,vencimento,versao)
fin_conta_pagar_cancelamento:INSERT(conta_id,motivo,por)
fin_conta_pagar_compra:INSERT(conta_id,movimento_id)
fin_conta_pagar_compra_acerto:INSERT(acao,aviso_id,conta_id,movimento_id)
fin_conta_pagar_despesa_fixa:INSERT(automatica,conta_id,despesa_aprovacao_id,despesa_id,despesa_versao_id,mes)
fin_conta_pagar_motoboy:INSERT(conta_id,geracao,prestacao_id)
fin_conta_pagar_motoboy_acerto:INSERT(acao,ajuste_id,aviso_id,conta_id)
fin_conta_pagar_parcela:INSERT(linha_digitavel,numero,valor_centavos,vencimento,versao_id)
fin_conta_pagar_resumo:INSERT(atrasadas,aviso_id,dia,falta_centavos,unidade_id,vencem_hoje)
fin_conta_pagar_versao:INSERT(categoria_id,chave,competencia,conta_id,descricao,fornecedor_id,motivo,parcelas,por,valor_centavos,versao)
fin_despesa_fixa:UPDATE
fin_despesa_fixa_falha:INSERT(aviso_id,despesa_id,erro,mes)
fin_lancamento:INSERT(evento_id,motivo,natureza,origem_id,origem_tipo,unidade_id,versao)
fin_lancamento_linha:INSERT(bandeira,canal,competencia,forma,lancamento_id,quantidade,tipo,valor_centavos)
fin_lancamento_sem_caixa:INSERT(canal,forma,lancamento_id,pagamento_id,tipo,valor_centavos)
fin_recebivel:INSERT(bandeira,bruto_centavos,dia_da_venda,dia_do_fato,fato,fato_id,forma,lancamento_id,maquininha,unidade_id)
fin_recebivel_previsto:INSERT(data_prevista,liquido_centavos,motivo,recebivel_id,taxa_centavos,taxa_id,taxa_versao,versao)
fiscal_documento:INSERT UPDATE
fiscal_documento_evento:INSERT
fiscal_documento_situacao:INSERT UPDATE
fiscal_envio:INSERT
fiscal_resposta:INSERT
fiscal_simulador_cancelamento:INSERT UPDATE
fiscal_simulador_cenario:INSERT UPDATE
fiscal_simulador_chamada:INSERT
fiscal_simulador_nota:INSERT
funcionario_conta_aviso:INSERT
limite_tentativa:DELETE
loja_aviso_envio:INSERT UPDATE
loja_aviso_inscricao:UPDATE
loja_aviso_inscricao_fim:INSERT
loja_codigo_funcionario:UPDATE(encerrado_em,encerramento)
loja_estorno:UPDATE
loja_estorno_evento:INSERT
loja_pagamento:UPDATE
loja_pagamento_erro:INSERT(loja_pagamento_id) UPDATE(desistiu_em,seguidos,total,ultima_em)
mesa_chamado_degrau:INSERT
mesa_sessao_evento:INSERT(por,sessao_id,tipo)
outbox_evento:INSERT UPDATE
outbox_falha:INSERT
outbox_tratado:INSERT
pedido:UPDATE
pedido_conta_evento:INSERT
pedido_fim:INSERT
pedido_item:INSERT UPDATE
pedido_item_consumo:INSERT
pedido_pagamento:INSERT
pedido_pagamento_estorno:INSERT
pedido_rodada:INSERT UPDATE
pedido_rodada_evento:INSERT
pedido_rodada_liberacao:INSERT
pix_aviso:INSERT
pix_cobranca:UPDATE
pix_simulador_cobranca:INSERT UPDATE
pix_simulador_pagamento:INSERT
processo_batimento:INSERT UPDATE
producao_ticket:INSERT
producao_ticket_alerta:INSERT
producao_ticket_envio:INSERT
producao_ticket_item:INSERT
producao_ticket_parado:INSERT
produto:UPDATE(id)
produto_sem_venda:INSERT
produto_sem_venda_fim:INSERT
produto_sem_venda_ronda:INSERT UPDATE
produto_tempo_calculo:INSERT
produto_tempo_medido:INSERT
retirada:INSERT UPDATE
retirada_evento:INSERT
rodada_estimativa:INSERT
simulador_devolucao:INSERT
site_vitrine_calculo:INSERT UPDATE
sorvete_estado:INSERT UPDATE
sorvete_estado_evento:INSERT
sorvete_pote_aviso:INSERT
sorvete_sabor:UPDATE(id)
sorvete_sabor_mudanca:INSERT
tipo_producao:UPDATE(id)
totem_pago_visto:INSERT(loja_pagamento_id,origem,pago_em) UPDATE(aviso_id)
FIM
)"
[ "$(escritas_do_worker)" = "$ESCRITAS_DO_WORKER" ] || falha "o worker grava onde não devia (ou perdeu uma escrita): $(diff <(echo "$ESCRITAS_DO_WORKER") <(escritas_do_worker) | head -20 | tr '\n' ' ')"
# Segurança S11b (migração 0238), com o login do worker: os contadores de tentativa, só os de mais de 2 dias (o gatilho); a
# devolução online, só a confirmação da tarefa dele, com o autor técnico da loja online (nunca em nome de outra pessoa).
[ "$(sql "SELECT count(*) FROM pg_trigger WHERE tgname IN ('limite_tentativa_worker_so_os_velhos', 'caixa_sessao_do_worker_so_trava') AND tgenabled = 'O'")" = 2 ] \
  || falha "falta o gatilho dos contadores de tentativa ou o do caixa do worker (0238)"
como_worker "SELECT id FROM caixa_sessao WHERE false FOR SHARE" >/dev/null || falha "o worker não trava o caixa da cobrança Pix (a conferência do Pix do caixa)"
como_worker "UPDATE limite_tentativa SET contagem = 0 WHERE false" 2>/dev/null && falha "o worker zera contador de tentativa"
como_worker "INSERT INTO limite_tentativa (chave, janela, contagem) SELECT 'x', now(), 1 WHERE false" 2>/dev/null && falha "o worker cria contador de tentativa"
if saida="$(como_worker "SELECT loja_estorno_confirmar(-1, 'X1', 100, 1, 'pessoa', (SELECT min(id) FROM usuario))" 2>&1)"; then
  falha "o worker confirmou a devolução em nome de uma pessoa"
fi
grep -q "só confirma a devolução da tarefa dele" <<<"$saida" || falha "a devolução pelo worker recusada por outro motivo ($saida)"
ok "worker: grava só onde a lista diz; contadores de tentativa e devolução online só pela tarefa dele (S11b)"
# Segurança S11c (migração 0242), com o login do worker: nem um Pago de caixa, nem uma entrada de estoque, nem auditoria em
# nome de uma pessoa (o gatilho recusa antes de qualquer outra regra; o pedido -1 não existe e nada é gravado).
for cmd in "INSERT INTO pedido_pagamento (pedido_id, forma, valor_centavos, chave, por) VALUES (-1, 'dinheiro', 100, 'ensaio-s11c-pago', (SELECT min(id) FROM usuario))" \
  "INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES ('entrada', (SELECT id FROM usuario WHERE login = 'sistema.loja_online'), 'pedido', '1')" \
  "INSERT INTO auditoria (usuario_id, acao, resultado) VALUES ((SELECT min(id) FROM usuario WHERE login NOT LIKE 'sistema.%'), 'caixa.abrir', 'permitido')"; do
  if saida="$(como_worker "$cmd" 2>&1)"; then falha "o worker gravou: $cmd"; fi
  grep -q "O worker só" <<<"$saida" || falha "o worker recusado por outro motivo ($saida): $cmd"
done
como_worker "SELECT id FROM produto WHERE false FOR UPDATE" >/dev/null || falha "o worker não trava o produto"
ok "worker: Pago, estorno, fim do pedido, auditoria, estoque e cardápio só como as tarefas dele (S11c)"
# B1 da revisão do PR 790: nem pelas funções. O sal do convênio e a busca pelo resumo do CPF são só da loja.
for f in "loja_convenio_para_conferir(integer, text)" "loja_convenio_pessoa_do_resumo(integer, text, text, text)"; do
  [ "$(sql "SELECT has_function_privilege('erp_worker', '$f'::regprocedure, 'EXECUTE')")" = f ] || falha "o worker executa $f (o sal do convênio)"
done
ok "segredos da equipe e dos resumos: cada papel lê só as colunas dele (conferido coluna por coluna)"
# O nome do celular da mesa (Segurança S8f, migração 0228; 2ª revisão do PR 810): a comparação do banco depende de UTF-8 e
# do lower certo fora do ASCII (o padrão da imagem postgres:16).
[ "$(sql "SELECT pg_encoding_to_char(encoding) FROM pg_database WHERE datname = current_database()")" = "UTF8" ] || falha "o banco não está em UTF-8"
[ "$(sql "SELECT lower('Ø') = 'ø' AND loja_mesa_nome_para_comparar('  ÁNA  Ø ') = 'ana ø' AND loja_mesa_tem_invisivel(chr(65279) || 'Ana')")" = "t" ] || falha "o banco não compara os nomes da mesa como o código (lower, acentos, invisíveis)"
ok "o banco em UTF-8 compara os nomes da mesa como o código"
# Segurança S11a-2 (migração 0235): as 3 escritas de identidade do worker olham a linha (um gatilho só para ele em cada uma); as
# limpezas do Clube recusam prazo menor que 30 dias, com o login dele; uma função nova do dono não chega ao worker antes da
# reaplicação das permissões (o padrão gravado no banco, ALTER DEFAULT PRIVILEGES, não tem o worker).
[ "$(sql "SELECT string_agg(c.relname || ':' || t.tgname, ',' ORDER BY c.relname, t.tgname) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND pg_get_triggerdef(t.oid) LIKE '%WHEN ((CURRENT_USER = ''erp_worker''::name))%'")" = \
  "auditoria:auditoria_a_regra_do_worker,caixa_sessao:caixa_sessao_do_worker_so_trava,categoria:categoria_a_regra_do_worker,cliente_codigo:cliente_codigo_worker_so_os_velhos,estoque_item:estoque_item_a_regra_do_worker,estoque_item:worker_estoque_no_fim,estoque_movimento:estoque_movimento_a_regra_do_worker,estoque_movimento_item:estoque_movimento_item_a_regra_do_worker,estoque_movimento_linha:estoque_movimento_linha_a_regra_do_worker,estoque_movimento_linha:worker_estoque_no_fim,estoque_saldo:worker_estoque_no_fim,limite_tentativa:limite_tentativa_worker_so_os_velhos,loja_codigo_funcionario:loja_codigo_funcionario_worker_so_vencido,mesa_sessao_evento:mesa_sessao_evento_worker_so_enviado,pedido_fim:pedido_fim_a_regra_do_worker,pedido_pagamento:pedido_pagamento_a_regra_do_worker,pedido_pagamento_estorno:pedido_pagamento_estorno_a_regra_do_worker,produto:produto_a_regra_do_worker,sorvete_sabor:sorvete_sabor_a_regra_do_worker,tipo_producao:tipo_producao_a_regra_do_worker" ] \
  || falha "os gatilhos do worker não são exatamente os da 0235, da 0238 e da 0242 (caixa, código de entrada, contadores, código de funcionário, celular da mesa, Pago, estorno, fim do pedido, auditoria, estoque com o saldo no fim da transação e cardápio)"
for f in "clube_entradas_vencer(29)" "pedido_item_para_quem_limpar(29)"; do
  if saida="$(como_worker "SELECT $f" 2>&1)"; then falha "o worker adiantou a limpeza: $f"; fi
  grep -q "Prazo" <<<"$saida" || falha "o worker em $f recusado por outro motivo ($saida)"
done
[ "$(sql "SELECT count(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) a WHERE d.defaclrole = 'erp_dono'::regrole AND a.grantee = 'erp_worker'::regrole")" = 0 ] \
  || falha "o padrão das funções novas do dono ainda dá EXECUTE ao worker"
[ "$(sql "SELECT count(*) FROM pg_default_acl d CROSS JOIN aclexplode(d.defaclacl) a WHERE d.defaclrole = 'erp_dono'::regrole AND d.defaclobjtype = 'f' AND a.grantee = 'erp_app'::regrole")" = 1 ] \
  || falha "o padrão das funções novas do dono não dá EXECUTE à gestão"
ok "worker: as escritas de identidade olham a linha, as limpezas do Clube têm o prazo mínimo e as funções novas nascem sem ele (S11a-2)"
for t in aparelho_conhecido aparelho_qr aparelho_portao; do
  como_worker "SELECT count(*) FROM $t" 2>/dev/null && falha "o worker leu $t (aparelho liberado, migração 0152)"
done
# Decisão 0072, parte 3 (revisão do PR 381): o extrato de pontos do Clube só pelas funções e gatilhos do banco (SECURITY
# DEFINER); o aplicativo e o worker só leem.
for papel in como_app como_worker; do
  "$papel" "SELECT count(*) FROM clube_ponto_movimento" >/dev/null || falha "$papel: não lê o extrato de pontos do Clube"
  "$papel" "INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, por) SELECT 1, 'resgate', -1, 1 WHERE false" 2>/dev/null && falha "$papel: gravou direto no extrato de pontos do Clube"
  "$papel" "UPDATE clube_ponto_movimento SET pontos = 1 WHERE false" 2>/dev/null && falha "$papel: mudou o extrato de pontos do Clube"
done
# Decisão 0072 (migração 0201, "Ganha no próximo"): a marca das boas-vindas adiadas só pelos gatilhos do banco; o aplicativo e
# o worker só leem.
for papel in como_app como_worker; do
  "$papel" "SELECT count(*) FROM clube_boas_vindas_adiada" >/dev/null || falha "$papel: não lê as boas-vindas adiadas do Clube"
  "$papel" "INSERT INTO clube_boas_vindas_adiada (loja_pedido_id, conta_id) SELECT 1, 1 WHERE false" 2>/dev/null && falha "$papel: gravou direto as boas-vindas adiadas do Clube"
done
# Decisão 0072, parte 4 (migração 0095): as versões dos prêmios só o banco grava (gatilho do catálogo); os itens de prêmio
# do pedido só a loja grava no "Pagar" (o banco confere); o valor de referência do ponto é só da gestão (o worker e a loja
# nem leem). A loja continua sem nenhuma função nova (a troca e a troca desfeita são gatilhos SECURITY DEFINER).
for papel in como_app como_worker; do
  "$papel" "INSERT INTO clube_premio_versao (premio_id, numero, nome, pontos, ativo) SELECT 1, 1, 'x', 1, true WHERE false" 2>/dev/null && falha "$papel: gravou direto uma versão de prêmio do Clube"
  "$papel" "INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) SELECT 1, 1, 1, 1, 1, 1 WHERE false" 2>/dev/null && falha "$papel: gravou direto um item de prêmio do Clube"
done
como_worker "SELECT count(*) FROM clube_ponto_referencia" 2>/dev/null && falha "o worker leu o valor de referência do ponto"
como_worker "UPDATE clube_premio SET pontos = pontos WHERE false" 2>/dev/null && falha "o worker mudou um prêmio do Clube"
como_worker "UPDATE clube_presente SET ligado = ligado WHERE false" 2>/dev/null && falha "o worker mudou um presente do Clube"
como_worker "INSERT INTO clube_premio (nome, pontos) SELECT 'x', 1 WHERE false" 2>/dev/null && falha "o worker criou um prêmio do Clube"
como_worker "SELECT count(*) FROM clube_premio, clube_presente" >/dev/null || falha "o worker não lê os prêmios e presentes do Clube"
como_app "SELECT count(*) FROM clube_ponto_referencia" >/dev/null || falha "a gestão não lê o valor de referência do ponto"
como_loja "SELECT count(*) FROM clube_ponto_referencia" 2>/dev/null && falha "a loja leu o valor de referência do ponto"
como_loja "SELECT por FROM clube_premio_versao LIMIT 1" 2>/dev/null && falha "a loja leu quem gravou a versão do prêmio"
como_loja "SELECT id, premio_id, nome, pontos, produto_id, ativo FROM clube_premio_versao LIMIT 1" >/dev/null || falha "a loja não lê os prêmios do Clube"
como_loja "SELECT mensagem FROM clube_presente LIMIT 1" 2>/dev/null && falha "a loja leu a mensagem do presente"
como_loja "INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por) SELECT 1, 'resgate', -1, 1, 1 WHERE false" 2>/dev/null && falha "a loja gravou direto no extrato de pontos do Clube"
# Migração 0097 (H44 da 0072): o cadastro guardado para a conferência da entrada no Clube, ninguém lê; a gestão lê a lista
# (sem dado pessoal) e decide só pelas funções; o worker não lê nada dela e só vence pelo prazo; a loja só sabe se a própria
# conta tem uma entrada esperando. Cada recusa tem de ser POR PERMISSÃO (revisão 2 do PR 396, item 3): outro erro (uma função
# com a assinatura errada, uma tabela que não existe) não prova nada e faz o ensaio falhar.
sem_permissao() {
  local papel="$1" consulta="$2" mensagem="$3" saida
  if saida="$("$papel" "$consulta" 2>&1)"; then falha "$mensagem"; fi
  grep -qE "permission denied|permissão negada" <<<"$saida" || falha "$mensagem: recusado por outro motivo ($saida)"
}
for papel in como_app como_worker como_loja; do
  sem_permissao "$papel" "SELECT count(*) FROM clube_entrada_conferencia_dados" "$papel: leu o cadastro guardado para a conferência do Clube"
done
como_app "SELECT count(*) FROM clube_entrada_conferencia, clube_entrada_conferencia_conta, clube_entrada_decisao" >/dev/null || falha "a gestão não lê as entradas para conferir"
sem_permissao como_app "INSERT INTO clube_entrada_decisao (conferencia_id, decisao) SELECT 1, 'vencida' WHERE false" "a gestão gravou direto uma decisão da conferência"
sem_permissao como_app "SELECT clube_entrada_conferir(0, repeat('0', 64), 'v1.a.b.c', current_date, '00000000', '{}'::jsonb, false, null, null, '2026-12-24', null, null) WHERE false" "a gestão executa a entrada no Clube da loja"
sem_permissao como_worker "SELECT count(*) FROM clube_entrada_conferencia" "o worker leu as entradas para conferir"
sem_permissao como_worker "SELECT clube_entrada_liberar(0, 0, null) WHERE false" "o worker executa liberar a entrada no Clube"
como_loja "SELECT clube_conta_em_conferencia(0)" >/dev/null || falha "a loja não sabe se a conta tem entrada esperando"
sem_permissao como_loja "SELECT id, conta_id FROM clube_entrada_conferencia LIMIT 1" "a loja leu a tabela das entradas para conferir"
sem_permissao como_loja "SELECT count(*) FROM clube_entrada_conferencia_conta" "a loja leu com quem a entrada bateu"
# A entrada no Clube só pela função (revisão do PR 396, item 2): ninguém insere o membro nem o cadastro do Clube direto.
sem_permissao como_loja "INSERT INTO clube_membro (conta_id) SELECT 0 WHERE false" "a loja inseriu direto um membro do Clube"
sem_permissao como_loja "INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco) SELECT 0, '', '', current_date, '', '{}' WHERE false" "a loja inseriu direto o cadastro do Clube"
# Portão 3, M1 (migração 0133): os dados pessoais da conta e do Clube (o CPF cifrado, as alergias) a loja não lê, não muda e
# não apaga direto: só pelas funções que recebem o segredo da sessão e mexem só na conta dela. A sessão nasce só pela função
# de entrar; da sessão, a loja só grava o fim. Um segredo inventado não acha conta nenhuma.
for t in cliente_dados clube_membro_dados clube_membro_alergia; do
  sem_permissao como_loja "SELECT count(*) FROM $t" "a loja leu $t (dados pessoais de todas as contas)"
  sem_permissao como_loja "DELETE FROM $t WHERE false" "a loja apagou direto em $t"
done
sem_permissao como_loja "SELECT min(email), min(telefone) FROM cliente_dados" "a loja leu o e-mail e o telefone das contas (sonda S1)"
sem_permissao como_loja "UPDATE cliente_dados SET email = email WHERE false" "a loja trocou direto o e-mail de uma conta"
sem_permissao como_loja "UPDATE clube_membro_dados SET ofertas = ofertas WHERE false" "a loja mudou direto o cadastro do Clube"
sem_permissao como_loja "UPDATE clube_membro_alergia SET outra = outra WHERE false" "a loja mudou direto as alergias"
sem_permissao como_loja "INSERT INTO cliente_sessao (conta_id, resumo, expira_em) SELECT 0, sha256('x'), now() WHERE false" "a loja criou sessão de conta direto"
sem_permissao como_loja "UPDATE cliente_sessao SET conta_id = conta_id WHERE false" "a loja apontou uma sessão para outra conta"
sem_permissao como_loja "INSERT INTO cliente_conta DEFAULT VALUES" "a loja criou conta direto"
como_loja "UPDATE cliente_sessao SET encerrada_em = now() WHERE false" >/dev/null || falha "a loja não encerra a sessão da conta"
[ "$(como_loja "SELECT count(*) FROM loja_conta_dados('$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | cut -c1-43)')")" = 0 ] || falha "a loja achou uma conta com um segredo inventado"
[ "$(como_loja "SELECT count(*) FROM loja_clube_cadastro('$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | cut -c1-43)')")" = 0 ] || falha "a loja achou um cadastro do Clube com um segredo inventado"
for f in "loja_conta_dados('x')" "loja_clube_cadastro('x')" "loja_sessao_da_conta('x')"; do
  sem_permissao como_app "SELECT * FROM $f" "a gestão executa a função da sessão da loja $f"
  sem_permissao como_worker "SELECT * FROM $f" "o worker executa a função da sessão da loja $f"
done
ok "Portão 3, M1: a loja não lê, não muda e não apaga os dados pessoais das contas nem do Clube direto; não cria nem desvia sessão; com segredo inventado, nada"
sem_permissao como_app "INSERT INTO clube_membro (conta_id) SELECT 0 WHERE false" "a gestão inseriu direto um membro do Clube"
# Migração 0098 (decisões do responsável, 24/12/2026): as alterações do Clube para conferir, só os gatilhos gravam; a gestão
# lê e decide pelas funções; o worker e a loja não leem; a cortesia de aniversário só a loja pede, e o presente de
# aniversário de uma conta ninguém chama direto.
como_app "SELECT count(*) FROM clube_alteracao_conferencia, clube_alteracao_conferencia_conta, clube_alteracao_decisao" >/dev/null || falha "a gestão não lê as alterações para conferir"
sem_permissao como_app "INSERT INTO clube_alteracao_decisao (alteracao_id, decisao) SELECT 1, 'saiu' WHERE false" "a gestão gravou direto uma decisão da alteração"
sem_permissao como_app "SELECT clube_alteracao_reconferir(0, 'endereco') WHERE false" "a gestão executa a reconferência"
sem_permissao como_app "SELECT clube_cortesia_pedir(0) WHERE false" "a gestão pede a cortesia de aniversário"
for papel in como_worker como_loja; do
  sem_permissao "$papel" "SELECT count(*) FROM clube_alteracao_conferencia" "$papel: leu as alterações do Clube para conferir"
done
sem_permissao como_worker "SELECT clube_cortesia_pedir(0) WHERE false" "o worker pede a cortesia de aniversário"
sem_permissao como_worker "SELECT clube_alteracao_tirar(0, 0, null) WHERE false" "o worker tira alguém do Clube"
for papel in como_app como_worker como_loja; do
  sem_permissao "$papel" "SELECT clube_presente_aniversario(0) WHERE false" "$papel: executa o presente de aniversário direto"
done
como_loja "SELECT clube_cortesia_disponivel(0)" >/dev/null || falha "a loja não sabe se a conta tem cortesia de aniversário"
# Migração 0102 (parte 5a da 0072): o "para quem" de cada item só a loja grava (e lê, para a cópia dos dados); a gestão e o
# worker não leem (diria quem tem alergia); o alerta na cozinha só pela função estreita, que só a gestão executa.
for papel in como_app como_worker; do
  sem_permissao "$papel" "SELECT count(*) FROM pedido_item_para_quem" "$papel: leu para quem é cada item (alergia)"
done
como_app "SELECT count(*) FROM producao_alertas_de_alergia(ARRAY[]::bigint[])" >/dev/null || falha "a gestão não lê o alerta de alergia dos tickets"
for papel in como_worker como_loja; do
  sem_permissao "$papel" "SELECT count(*) FROM producao_alertas_de_alergia(ARRAY[]::bigint[])" "$papel: leu o alerta de alergia dos tickets"
done
como_loja "INSERT INTO pedido_item_para_quem (pedido_item_id, para) SELECT 0, 'titular' WHERE false" >/dev/null || falha "a loja não grava para quem é cada item"
sem_permissao como_loja "UPDATE pedido_item_para_quem SET para = 'outra' WHERE false" "a loja mudou para quem é um item"
sem_permissao como_loja "DELETE FROM pedido_item_para_quem WHERE false" "a loja apagou para quem é um item"
sem_permissao como_app "SELECT pedido_item_para_quem_limpar(30) WHERE false" "a gestão executa a limpeza do para quem"
sem_permissao como_app "SELECT * FROM clube_entrada_da_sessao('x')" "a gestão leu a entrada no Clube de uma conta"
# Migração 0100 (parte 7 da 0072): os carrinhos dos membros. A gestão só lê; a loja só guarda pela função; o worker só apaga
# os vencidos pela função; ninguém grava nem apaga direto.
como_app "SELECT count(*) FROM clube_carrinho" >/dev/null || falha "a gestão não lê os carrinhos do Clube"
sem_permissao como_app "INSERT INTO clube_carrinho (conta_id, chave, itens) SELECT 0, 'xxxxxxxx', '[]' WHERE false" "a gestão gravou direto um carrinho do Clube"
sem_permissao como_app "SELECT clube_carrinhos_vencer() WHERE false" "a gestão apaga os carrinhos vencidos"
sem_permissao como_app "SELECT clube_carrinho_guardar(0, 'xxxxxxxx', '[]') WHERE false" "a gestão guarda carrinho do Clube"
for papel in como_worker como_loja; do
  sem_permissao "$papel" "SELECT count(*) FROM clube_carrinho" "$papel: leu os carrinhos do Clube"
done
sem_permissao como_loja "DELETE FROM clube_carrinho WHERE false" "a loja apagou direto um carrinho do Clube"
sem_permissao como_worker "SELECT clube_carrinho_guardar(0, 'xxxxxxxx', '[]') WHERE false" "o worker guarda carrinho do Clube"
como_worker "SELECT clube_carrinhos_vencer() WHERE false" >/dev/null || falha "o worker não apaga os carrinhos vencidos do Clube"
# Migração 0108 (parte 6b da 0072): as campanhas. A gestão envia só pela função (nunca grava o disparo nem o aviso) e nunca lê o
# endereço do aparelho nem o código do descadastro; a loja liga o aparelho e descadastra pela função, sem ler o endereço; o
# worker manda os avisos, sem enviar campanha nem criar aviso direto. A chave do aviso antes de vencer fica travada no banco.
sem_permissao como_app "SELECT endpoint FROM clube_ofertas_inscricao LIMIT 1" "a gestão leu o endereço do aparelho das ofertas"
sem_permissao como_app "SELECT descadastro FROM clube_aviso_envio LIMIT 1" "a gestão leu o código do descadastro"
sem_permissao como_app "INSERT INTO clube_campanha_disparo (campanha_id, por, destinatarios, aparelhos, pulados) SELECT 0, 0, 0, 0, 0 WHERE false" "a gestão gravou direto um disparo de campanha"
sem_permissao como_app "SELECT clube_avisos_de_vencimento(0) WHERE false" "a gestão cria os avisos de vencimento"
como_app "SELECT clube_campanha_previa(0)" >/dev/null || falha "a gestão não vê a prévia da campanha"
sem_permissao como_worker "SELECT clube_campanha_enviar(0, 0, 0, '') WHERE false" "o worker envia campanha"
como_app "SELECT clube_pode_enviar_campanhas(0)" >/dev/null || falha "a gestão não confere quem envia campanha (o gatilho da chave precisa)"
sem_permissao como_worker "INSERT INTO clube_aviso_envio (tipo, campanha_id, inscricao_id, conta_id, descadastro) SELECT 'campanha', 0, 0, 0, repeat('a', 64) WHERE false" "o worker criou um aviso do Clube direto"
como_worker "SELECT count(*) FROM clube_aviso_envio, clube_ofertas_inscricao" >/dev/null || falha "o worker não lê os avisos do Clube"
sem_permissao como_loja "SELECT endpoint FROM clube_ofertas_inscricao LIMIT 1" "a loja leu o endereço do aparelho das ofertas"
sem_permissao como_loja "SELECT count(*) FROM clube_aviso_envio" "a loja leu os avisos do Clube"
como_loja "SELECT clube_ofertas_descadastrar('x')" >/dev/null || falha "a loja não descadastra pela notificação"
[ "$(sql "SELECT count(*) FROM clube_chave WHERE chave = 'aviso_vencimento' AND ligada")" = 0 ] || falha "o aviso antes de vencer está ligado antes da resposta do jurídico"
# Migração 0107 (parte 6a da 0072): os presentes de desconto em produto. A gestão cria e encerra e lê os usos; o uso só o
# banco grava (gatilhos); a loja lê os presentes sem quem criou, o fim sem quem e os usos; o worker não lê nada.
como_app "SELECT count(*) FROM clube_presente_desconto, clube_presente_desconto_fim, clube_presente_uso" >/dev/null || falha "a gestão não lê os presentes de desconto do Clube"
sem_permissao como_app "INSERT INTO clube_presente_uso (presente_id, conta_id, loja_pedido_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb) SELECT 0, 0, 0, 0, 1, 1, 1 WHERE false" "a gestão gravou direto um uso de presente do Clube"
sem_permissao como_app "UPDATE clube_presente_uso SET desfeito_em = now() WHERE false" "a gestão desfez direto um uso de presente do Clube"
sem_permissao como_worker "SELECT count(*) FROM clube_presente_desconto" "o worker leu os presentes de desconto do Clube"
como_loja "SELECT id, nome, alvo, produto_id, categoria_id, percentual_pb, vale_ate, criado_em FROM clube_presente_desconto LIMIT 1" >/dev/null || falha "a loja não lê os presentes de desconto do Clube"
sem_permissao como_loja "SELECT criado_por FROM clube_presente_desconto LIMIT 1" "a loja leu quem criou o presente de desconto"
sem_permissao como_loja "SELECT motivo FROM clube_presente_desconto_fim LIMIT 1" "a loja leu o motivo do fim do presente de desconto"
sem_permissao como_loja "SELECT loja_pedido_id FROM clube_presente_uso LIMIT 1" "a loja leu o pedido de um uso de presente do Clube"
como_loja "SELECT presente_id, conta_id, desfeito_em FROM clube_presente_uso LIMIT 1" >/dev/null || falha "a loja não lê os usos de presente da conta"
sem_permissao como_loja "INSERT INTO clube_presente_uso (presente_id, conta_id, loja_pedido_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb) SELECT 0, 0, 0, 0, 1, 1, 1 WHERE false" "a loja gravou direto um uso de presente do Clube"
# Entregas do motoboy (migração 0099, decisão 0073; revisão do PR 399, B3): a gestão grava; o worker só lê; a loja lê só o
# pedido, a tentativa, o passo e a hora (nem a saída, nem o motivo do "não entregue").
como_app "INSERT INTO entrega_evento (entrega_id, tipo, por) SELECT 0, 'aceita', 0 WHERE false" >/dev/null || falha "a gestão não grava os passos da entrega"
como_worker "SELECT count(*) FROM entrega_saida, entrega, entrega_evento" >/dev/null || falha "o worker não lê as entregas"
for t in "entrega_saida (unidade_id, motoboy_id, criada_por) SELECT 0, 0, 0" "entrega (saida_id, pedido_id, ordem, tentativa) SELECT 0, 0, 1, 1" "entrega_evento (entrega_id, tipo, por) SELECT 0, 'aceita', 0"; do
  sem_permissao como_worker "INSERT INTO $t WHERE false" "o worker gravou nas entregas ($t)"
done
como_loja "SELECT e.id, e.pedido_id, e.tentativa, x.entrega_id, x.tipo, x.em FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id LIMIT 1" >/dev/null || falha "a loja não lê a entrega para a página do pedido"
sem_permissao como_loja "SELECT motivo FROM entrega_evento LIMIT 1" "a loja leu o motivo do não entregue"
sem_permissao como_loja "SELECT count(*) FROM entrega_saida" "a loja leu a saída (quem é o motoboy)"
como_app "SELECT count(*) FROM entrega_pedido_aberto" >/dev/null || falha "a gestão não lê a lista dos pedidos de entrega abertos"
sem_permissao como_app "INSERT INTO entrega_pedido_aberto (pedido_id, unidade_id) SELECT 0, 0 WHERE false" "a gestão gravou direto na lista dos pedidos de entrega abertos"
sem_permissao como_worker "SELECT count(*) FROM entrega_pedido_aberto" "o worker leu a lista dos pedidos de entrega abertos"
# Prestação de contas do motoboy e a regra de quanto ele recebe (migração 0105, decisão 0073, E29 parte 3): dinheiro. A gestão
# lê e grava (só inserção, os gatilhos conferem); a loja não lê nada. O worker não lê a regra e, desde a 0219 (E30 PR 8), só LÊ a
# prestação (para o devido da conta a pagar do motoboy): não grava nela.
como_app "SELECT count(*) FROM entrega_regra_versao, entrega_regra_bairro, entrega_prestacao, entrega_prestacao_item, entrega_prestacao_diaria, entrega_prestacao_ajuste" >/dev/null || falha "a gestão não lê a prestação de contas"
como_app "INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado) SELECT 0, 0, 'entregue' WHERE false" >/dev/null || falha "a gestão não grava a prestação de contas"
for t in entrega_regra_versao entrega_regra_bairro; do
  sem_permissao como_worker "SELECT count(*) FROM $t" "o worker leu a regra do motoboy ($t)"
done
como_worker "SELECT count(*) FROM entrega_prestacao, entrega_prestacao_item, entrega_prestacao_diaria, entrega_prestacao_ajuste" >/dev/null || falha "o worker não lê a prestação de contas (a conta a pagar do motoboy, 0219)"
sem_permissao como_worker "INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por) SELECT 0, 1, 'x', gen_random_uuid(), 0 WHERE false" "o worker gravou na prestação de contas"
for t in entrega_regra_versao entrega_regra_bairro entrega_prestacao entrega_prestacao_item entrega_prestacao_diaria entrega_prestacao_ajuste; do
  sem_permissao como_loja "SELECT count(*) FROM $t" "a loja leu a prestação de contas ($t)"
done
# Migração 0106 (parte 5b da 0072): o Clube na comanda só pelas funções da gestão; a loja pede o código só pela função.
sem_permissao como_app "INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por) SELECT 0, 0, 0, 0 WHERE false" "a gestão identificou um membro direto, sem o código"
sem_permissao como_worker "SELECT count(*) FROM pedido_clube" "o worker leu as comandas do Clube"
sem_permissao como_worker "SELECT clube_comanda_identificar(0, '', 0) WHERE false" "o worker identifica na comanda"
sem_permissao como_loja "SELECT count(*) FROM clube_codigo_comanda" "a loja leu os códigos do Clube"
sem_permissao como_loja "SELECT clube_comanda_identificar(0, '', 0) WHERE false" "a loja identifica na comanda"
# Migração 0111 (ajuste 5c): o teto do dia é ajudante do banco (nenhum papel o chama direto); a marca de pontos só pelas
# funções (a gestão não muda a comanda identificada).
sem_permissao como_app "SELECT clube_comanda_ganha_pontos_hoje(0, 0) WHERE false" "a gestão chamou o teto do dia direto"
sem_permissao como_worker "SELECT clube_comanda_ganha_pontos_hoje(0, 0) WHERE false" "o worker chamou o teto do dia direto"
sem_permissao como_app "UPDATE pedido_clube SET ganha_pontos = true WHERE false" "a gestão mudou a marca de pontos da comanda"
sem_permissao como_loja "INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) SELECT 0, repeat('0', 64), now() WHERE false" "a loja gravou direto um código do Clube"
como_loja "SELECT clube_codigo_comanda_novo('x') WHERE false" >/dev/null || falha "a loja não pede o código do Clube pela função"
sem_permissao como_app "SELECT count(*) FROM clube_codigo_comanda" "a gestão leu os códigos do Clube"
sem_permissao como_app "SELECT clube_codigo_comanda_novo('x') WHERE false" "a gestão pede código do Clube"
como_worker "SELECT clube_codigos_comanda_limpar() WHERE false" >/dev/null || falha "o worker não limpa os códigos do Clube vencidos"
# Migração 0112 (parte 5e da 0072): o Clube no QR da mesa. Ninguém grava direto o celular ligado nem o dono do item (só a
# função da loja e o gatilho do envio); a loja só pelas funções; o worker não lê nada.
sem_permissao como_app "INSERT INTO mesa_sessao_clube (sessao_id, pedido_id, conta_id) SELECT 0, 0, 0 WHERE false" "a gestão ligou um celular da mesa ao Clube direto"
sem_permissao como_app "INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, desconto_pb) SELECT 0, 0, 0, 0 WHERE false" "a gestão gravou o desconto do Clube num item direto"
sem_permissao como_app "SELECT clube_mesa_ligar('x', 'y') WHERE false" "a gestão liga o celular da mesa ao Clube"
sem_permissao como_worker "SELECT count(*) FROM mesa_sessao_clube" "o worker leu os celulares do Clube"
sem_permissao como_worker "SELECT clube_mesa_membros(0) WHERE false" "o worker lê os membros da mesa"
sem_permissao como_loja "SELECT count(*) FROM mesa_sessao_clube" "a loja leu os celulares do Clube de todas as mesas"
sem_permissao como_loja "SELECT count(*) FROM pedido_item_clube" "a loja leu o dono dos itens"
sem_permissao como_loja "SELECT count(*) FROM mesa_sessao_clube_acesso" "a loja leu as sessões da conta nos celulares do Clube"
sem_permissao como_app "INSERT INTO mesa_sessao_clube_pontos (link_id, rodada_id, ganha_pontos) SELECT 0, 0, true WHERE false" "a gestão gravou a marca de pontos de um celular do Clube"
sem_permissao como_app "SELECT clube_mesa_para_outra('x', 'y', 0) WHERE false" "a gestão marca o para outra pessoa pelo celular da mesa"
sem_permissao como_app "INSERT INTO pedido_item_clube_limite (pedido_item_id, quantidade) SELECT 0, 1 WHERE false" "a gestão gravou o limite do membro num item"
sem_permissao como_loja "SELECT count(*) FROM pedido_item_clube_limite" "a loja leu o limite do membro nos itens"
sem_permissao como_app "SELECT clube_mesa_previa('x') WHERE false" "a gestão lê a prévia do celular da mesa"
# Migração 0115 (H198): o presente do Clube pelo celular da mesa. A gestão lê a escolha e nunca grava; a loja só pelas funções.
sem_permissao como_app "INSERT INTO mesa_sessao_clube_presente (link_id, presente_id) SELECT 0, 0 WHERE false" "a gestão gravou a escolha do presente do celular da mesa"
sem_permissao como_loja "SELECT count(*) FROM mesa_sessao_clube_presente" "a loja leu as escolhas de presente das mesas"
sem_permissao como_app "SELECT clube_mesa_presente('x', 'y', 0) WHERE false" "a gestão escolhe o presente pelo celular da mesa"
como_app "SELECT count(*) FROM mesa_sessao_clube_presente" >/dev/null || falha "a gestão não lê as escolhas de presente da mesa"
como_loja "SELECT clube_mesa_presente('x', 'y', 0) WHERE false" >/dev/null || falha "a loja não escolhe o presente pela função"
sem_permissao como_loja "SELECT clube_mesa_membros(0) WHERE false" "a loja lê os membros da mesa"
como_loja "SELECT clube_mesa_ligar('x', 'y') WHERE false" >/dev/null || falha "a loja não liga o celular da mesa ao Clube pela função"
como_app "SELECT clube_mesa_membros(0) WHERE false" >/dev/null || falha "a gestão não lê os membros da mesa pela função"
ok "autor técnico da loja sem senha, cargo nem CPF; login só de números recusado; worker sem o CPF da equipe; extrato de pontos só lido pelo aplicativo e pelo worker; prêmios, itens de prêmio, valor de referência, entradas e alterações para conferir, cortesia de aniversário, carrinhos, alergias no pedido e comanda do Clube com o mínimo de cada papel; entregas e prestação de contas do motoboy gravadas só pela gestão; o Clube no QR da mesa só pelas funções"

# Código da entrega (migração 0104, decisão 0073, E29 parte 2): o banco guarda só o sal e o resumo. A gestão lê o sal (nunca o
# resumo), grava o código no Saí e só tenta o código pela função (não insere tentativa direto); o worker não lê nada nem
# executa a tentativa; a loja lê só o sal (nem o resumo, nem as tentativas, nem as liberações, nem a função).
como_app "SELECT entrega_id, sal, criado_em FROM entrega_codigo LIMIT 1" >/dev/null || falha "a gestão não lê o sal do código da entrega"
sem_permissao como_app "SELECT resumo FROM entrega_codigo LIMIT 1" "a gestão leu o resumo do código da entrega"
sem_permissao como_app "INSERT INTO entrega_codigo_tentativa (entrega_id, chave, acertou, por) SELECT 1, gen_random_uuid(), true, 1 WHERE false" "a gestão gravou direto uma tentativa do código"
sem_permissao como_app "UPDATE entrega_codigo_liberacao SET motivo = motivo WHERE false" "a gestão mudou uma liberação do código"
como_app "SELECT count(*) FROM entrega_codigo_tentativa, entrega_codigo_liberacao" >/dev/null || falha "a gestão não lê as tentativas e as liberações do código"
for t in entrega_codigo entrega_codigo_tentativa entrega_codigo_liberacao; do
  sem_permissao como_worker "SELECT count(*) FROM $t" "o worker leu $t"
done
sem_permissao como_worker "SELECT * FROM entrega_codigo_tentar(0, NULL, gen_random_uuid(), 0, NULL)" "o worker executa a tentativa do código"
como_loja "SELECT entrega_id, sal FROM entrega_codigo LIMIT 1" >/dev/null || falha "a loja não lê o sal do código (a página do pedido)"
sem_permissao como_loja "SELECT resumo FROM entrega_codigo LIMIT 1" "a loja leu o resumo do código da entrega"
sem_permissao como_loja "SELECT count(*) FROM entrega_codigo_tentativa" "a loja leu as tentativas do código"
sem_permissao como_loja "SELECT count(*) FROM entrega_codigo_liberacao" "a loja leu as liberações do código"
sem_permissao como_loja "SELECT * FROM entrega_codigo_tentar(0, NULL, gen_random_uuid(), 0, NULL)" "a loja executa a tentativa do código"
ok "código da entrega: a gestão lê o sal e tenta só pela função; o worker não lê nada; a loja lê só o sal"

# E29 parte 4 (migração 0109, decisão 0073): o problema na entrega e a retirada do iFood só de inserção (a gestão grava e lê;
# ninguém muda); o worker só lê o problema; o aviso no celular da equipe: a gestão grava a inscrição e o fim, sem ler o
# endereço nem as chaves do aparelho, nem os envios; o worker lê, termina e esvazia (não cria) e anda os envios; a loja lê
# só a saída e a ordem da parada (a previsão do cliente), nunca a saída em si.
como_app "INSERT INTO entrega_problema (entrega_id, motivo, chave, por) SELECT 0, 'moto', gen_random_uuid(), 0 WHERE false" >/dev/null || falha "a gestão não grava o problema na entrega"
sem_permissao como_app "UPDATE entrega_problema SET motivo = motivo WHERE false" "a gestão mudou um problema na entrega"
como_app "INSERT INTO entrega_ifood_retirada (unidade_id, codigo, entregador, chave, por) SELECT 0, 'AB', 'Fulano', gen_random_uuid(), 0 WHERE false" >/dev/null || falha "a gestão não registra a retirada do iFood"
sem_permissao como_app "UPDATE entrega_ifood_retirada SET codigo = codigo WHERE false" "a gestão mudou uma retirada do iFood"
como_worker "SELECT count(*) FROM entrega_problema" >/dev/null || falha "o worker não lê o problema na entrega"
sem_permissao como_worker "INSERT INTO entrega_problema (entrega_id, motivo, chave, por) SELECT 0, 'moto', gen_random_uuid(), 0 WHERE false" "o worker gravou um problema na entrega"
sem_permissao como_worker "SELECT count(*) FROM entrega_ifood_retirada" "o worker leu a retirada do iFood"
como_app "SELECT id, usuario_id, sessao_id, endpoint_resumo, fim_em FROM equipe_aviso_inscricao LIMIT 1" >/dev/null || falha "a gestão não lê a inscrição do aviso da equipe"
sem_permissao como_app "SELECT endpoint FROM equipe_aviso_inscricao LIMIT 1" "a gestão leu o endereço do aparelho da equipe"
sem_permissao como_app "SELECT count(*) FROM equipe_aviso_envio" "a gestão leu os envios do aviso da equipe"
como_worker "SELECT endpoint, p256dh, auth FROM equipe_aviso_inscricao LIMIT 1" >/dev/null || falha "o worker não lê a inscrição do aviso da equipe"
sem_permissao como_worker "INSERT INTO equipe_aviso_inscricao (usuario_id, sessao_id, endpoint_resumo) SELECT 0, '', decode('00', 'hex') WHERE false" "o worker criou uma inscrição do aviso da equipe"
como_worker "INSERT INTO equipe_aviso_envio (inscricao_id, aviso_id) SELECT 0, 0 WHERE false" >/dev/null || falha "o worker não cria os envios do aviso da equipe"
como_loja "SELECT saida_id, ordem FROM entrega LIMIT 1" >/dev/null || falha "a loja não lê a parada (a previsão do cliente)"
sem_permissao como_loja "SELECT count(*) FROM entrega_problema" "a loja leu o problema na entrega"
sem_permissao como_loja "SELECT count(*) FROM equipe_aviso_inscricao" "a loja leu o aviso da equipe"
ok "parte 4 das entregas: problema e iFood só de inserção, aviso da equipe com o mínimo de cada papel, a loja só com a parada"
# Pagar na entrega (migração 0110, decisão 0073, E29 parte 5): dinheiro. A loja grava o pedido para pagar na entrega (no
# "Pagar"); a gestão só lê esse pedido e grava (só inserção) o que o motoboy recebeu e a falta registrada pelo caixa; o worker
# não lê nada disso; a loja nunca lê o recebimento do motoboy nem a falta.
como_app "SELECT count(*) FROM loja_pedido_na_entrega, entrega_recebimento, entrega_recebimento_falta" >/dev/null || falha "a gestão não lê o pagar na entrega"
como_app "INSERT INTO entrega_recebimento (entrega_id, pedido_id, forma, valor_centavos, por) SELECT 0, 0, 'pix', 1, 0 WHERE false" >/dev/null || falha "a gestão não grava o que o motoboy recebeu"
como_app "INSERT INTO entrega_recebimento_falta (entrega_id, justificativa, por) SELECT 0, 'x', 0 WHERE false" >/dev/null || falha "a gestão não grava a falta do motoboy"
sem_permissao como_app "INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) SELECT 0, 'pix', 1, 0 WHERE false" "a gestão gravou um pedido para pagar na entrega"
sem_permissao como_app "UPDATE entrega_recebimento SET forma = forma WHERE false" "a gestão mudou o que o motoboy recebeu"
sem_permissao como_app "UPDATE entrega_recebimento_falta SET justificativa = justificativa WHERE false" "a gestão mudou a falta do motoboy"
for t in loja_pedido_na_entrega entrega_recebimento entrega_recebimento_falta entrega_recebimento_forma_diferente loja_na_entrega_liberacao loja_na_entrega_cancelamento loja_na_entrega_decisao; do
  sem_permissao como_worker "SELECT count(*) FROM $t" "o worker leu $t"
done
como_app "INSERT INTO loja_na_entrega_liberacao (loja_pedido_id, motivo, por) SELECT 0, 'x', 0 WHERE false" >/dev/null || falha "a gestão não grava a liberação dos sócios"
sem_permissao como_app "UPDATE entrega_recebimento_forma_diferente SET justificativa = justificativa WHERE false" "a gestão mudou a justificativa da forma diferente"
sem_permissao como_loja "SELECT count(*) FROM loja_na_entrega_liberacao" "a loja leu as liberações dos sócios"
# Migração 0113 (H79): a decisão dos sócios sobre o "Outro motivo", só de inserção pela gestão; nem a loja nem o worker leem.
como_app "INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) SELECT 0, true, 'x', 0 WHERE false" >/dev/null || falha "a gestão não grava a decisão dos sócios"
sem_permissao como_app "UPDATE loja_na_entrega_decisao SET motivo = motivo WHERE false" "a gestão mudou a decisão dos sócios"
sem_permissao como_loja "SELECT count(*) FROM loja_na_entrega_decisao" "a loja leu a decisão dos sócios"
como_loja "SELECT * FROM loja_na_entrega_da_conta(0, NULL)" >/dev/null || falha "a loja não pergunta se a conta está suspensa"
# Migração 0143 (LGPD): o resumo do telefone a loja só grava; ninguém lê (nem a loja, nem a gestão, nem o worker); a loja não
# executa a função da suspensão direto (só a da revisão do carrinho).
como_loja "INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) SELECT 0, NULL WHERE false" >/dev/null || falha "a loja não grava o resumo do telefone"
sem_permissao como_loja "SELECT count(*) FROM loja_na_entrega_telefone" "a loja leu o resumo do telefone"
sem_permissao como_app "SELECT count(*) FROM loja_na_entrega_telefone" "a gestão leu o resumo do telefone"
sem_permissao como_worker "SELECT count(*) FROM loja_na_entrega_telefone" "o worker leu o resumo do telefone"
# O prazo máximo do resumo (H32): o worker roda a volta; o registro de prazo ninguém lê.
como_worker "SELECT loja_na_entrega_telefones_vencer(1)" >/dev/null || falha "o worker não tira os resumos vencidos"
sem_permissao como_app "SELECT loja_na_entrega_telefones_vencer(1)" "a gestão tirou resumos vencidos"
sem_permissao como_worker "SELECT count(*) FROM loja_na_entrega_telefone_vencido" "o worker leu o registro de prazo"
sem_permissao como_app "SELECT count(*) FROM loja_na_entrega_telefone_vencido" "a gestão leu o registro de prazo"
sem_permissao como_loja "SELECT loja_na_entrega_suspensa(0, NULL, NULL)" "a loja perguntou a suspensão de um telefone"
como_loja "INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) SELECT 0, 'pix', 1, 0 WHERE false" >/dev/null || falha "a loja não grava o pedido para pagar na entrega"
sem_permissao como_loja "SELECT count(*) FROM entrega_recebimento" "a loja leu o que o motoboy recebeu"
sem_permissao como_loja "SELECT count(*) FROM entrega_recebimento_falta" "a loja leu a falta do motoboy"
ok "pagar na entrega: a loja grava o pedido; a gestão lê e grava só o recebimento e a falta (só inserção); o worker não lê nada"
compose up -d gestao loja site totem worker caddy
curlk() { curl -sk --connect-to "$1:443:127.0.0.1:$PORTA_HTTPS" "${@:2}"; }
for _ in $(seq 1 60); do
  saude="$(curlk gestao.localhost "https://gestao.localhost/api/saude" || true)"
  grep -q "\"versao\":\"$VERSAO\"" <<<"$saude" && break
  sleep 2
done
saude="$(curlk gestao.localhost "https://gestao.localhost/api/saude" || true)"
grep -q "\"versao\":\"$VERSAO\"" <<<"$saude" || falha "saúde pelo HTTPS"
ok "saúde pelo HTTPS mostra a versão"

cab="$(curlk gestao.localhost -D - -o /dev/null https://gestao.localhost/)"
grep -qi '^x-robots-tag: noindex' <<<"$cab" || falha "sem X-Robots-Tag"
grep -qi '^strict-transport-security' <<<"$cab" || falha "sem HSTS"
grep -qi '^x-powered-by' <<<"$cab" && falha "mostra X-Powered-By"
# Cada app pelo HTTPS com novas tentativas, como a saúde da gestão acima (CI do PR 486, 26/12/2026: "site não abriu"). A
# gestão responder não quer dizer que os outros endereços já respondem: num volume novo, o Caddy ainda pode estar criando
# (ou recriando) o certificado local de um deles, e antes cada app era testado uma vez só.
esperar_https() {
  local codigo=""
  for _ in $(seq 1 60); do
    codigo="$(curlk "$1" -o /dev/null -w '%{http_code}' "https://$1/" || true)"
    [ "$codigo" = 200 ] && return 0
    sleep 2
  done
  echo "$1 respondeu ${codigo:-nada} depois de 2 minutos" >&2
  return 1
}
for app in loja site totem; do
  esperar_https "$app.localhost" || falha "$app não abriu"
done
# Totem (decisão 0066): a tela pelo HTTPS, com os cabeçalhos do Caddy e a página do totem (o título dela); o contêiner fica
# "healthy" (a saúde do compose) e recebeu o papel restrito, nunca o do aplicativo (conferido lá dentro: a senha não sai).
pagina_totem="$(curlk totem.localhost -D - https://totem.localhost/)"
grep -qi '^x-robots-tag: noindex' <<<"$pagina_totem" || falha "o totem sem X-Robots-Tag"
grep -qi '^strict-transport-security' <<<"$pagina_totem" || falha "o totem sem HSTS"
grep -qi '^x-powered-by' <<<"$pagina_totem" && falha "o totem mostra X-Powered-By"
grep -qF 'E-MOTION: autoatendimento' <<<"$pagina_totem" || falha "o endereço do totem não mostrou a página do totem"
# Montado com a fonte REAL (decisão 0066, H201: argumento TOTEM_FONTE do Dockerfile, padrão servidor), nunca a de exemplo; e a
# rota real responde, recusando quem não é totem pareado (sem o cookie do aparelho: 401).
grep -qF '<meta name="erp-totem-fonte" content="servidor"' <<<"$pagina_totem" || falha "o totem da homologação não foi montado com a fonte real"
[ "$(curlk totem.localhost -o /dev/null -w '%{http_code}' https://totem.localhost/api/totem/cardapio)" = 401 ] || falha "a rota do totem não recusou quem não é totem pareado"
# O "Acompanhe" de exemplo deste app não existe na montagem real (revisão do PR 639, L6): 404.
[ "$(curlk totem.localhost -o /dev/null -w '%{http_code}' https://totem.localhost/acompanhe/codigo-qualquer)" = 404 ] || falha "o Acompanhe de exemplo do totem respondeu na montagem real"
for _ in $(seq 1 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q totem)" 2>/dev/null || true)" = healthy ] && break
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q totem)")" = healthy ] || falha "o contêiner do totem não ficou healthy"
compose exec -T totem sh -c 'case "$DATABASE_URL" in postgres://erp_totem:?*@banco:5432/erp) exit 0 ;; esac; exit 1' \
  || falha "o totem não recebeu o papel erp_totem"
[ "$(curl -s -o /dev/null -w '%{http_code}' --connect-to "gestao.localhost:80:127.0.0.1:$PORTA_HTTP" http://gestao.localhost/)" = 308 ] || falha "HTTP não manda para HTTPS"
# A loja lê o banco pelo papel dela (decisão 0059): o cardápio da loja online responde.
[ "$(curlk loja.localhost -o /dev/null -w '%{http_code}' https://loja.localhost/api/loja/cardapio)" = 200 ] || falha "a loja não leu o cardápio pelo papel erp_loja"
ok "cabeçalhos de segurança, loja, site e totem no ar (totem healthy, com o papel erp_totem e a fonte real), HTTP vai para HTTPS; a loja lê pelo papel erp_loja"

corpo='{"login":"dono.ensaio","senha":"senha-do-ensaio-123"}'
r="$(curlk gestao.localhost -D - -o "$TEMP/resp" -H 'content-type: application/json' -H 'origin: https://gestao.localhost' -d "$corpo" https://gestao.localhost/api/sessao)"
[[ "${r%%$'\n'*}" == *" 200"* ]] || { echo "${r%%$'\n'*}"; cat "$TEMP/resp"; falha "login pelo proxy"; }
cookie="$(grep -i '^set-cookie: __Host-erp_sessao=' <<<"$r" || true)"
grep -q 'Secure' <<<"$cookie" || falha "cookie de sessão sem Secure ou sem o prefixo __Host-"
grep -q '"segundoFator":"pendente"' "$TEMP/resp" || falha "dono entrou sem pedir o segundo fator"
# Portão 3 (revisão do PR 467): com o segundo fator pendente, o aparelho ainda não fica conhecido (o cookie só sai depois
# do código certo).
aparelho="$(grep -i '^set-cookie: __Host-erp_aparelho=' <<<"$r" || true)"
[ -z "$aparelho" ] || falha "o aparelho ficou conhecido antes do segundo fator"
r="$(curlk gestao.localhost -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -H 'origin: https://outro-site.exemplo' -d "$corpo" https://gestao.localhost/api/sessao)"
[ "$r" = 403 ] || falha "login de outra origem não foi recusado ($r)"
ok "login pelo HTTPS: cookie Secure, segundo fator pedido (sem aparelho conhecido antes dele), outra origem recusada"
# Portão 3 (A2): corpo grande demais recebe 413 (o Caddy corta acima de 12 MB, o request_body do bloco comum; a gestão
# recusa antes pelo tamanho declarado), e o login acima de 4 KB é recusado pela gestão.
head -c $((13 * 1024 * 1024)) /dev/zero > "$TEMP/grande"
r="$(curlk gestao.localhost -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -H 'origin: https://gestao.localhost' --data-binary @"$TEMP/grande" https://gestao.localhost/api/sessao)"
[ "$r" = 413 ] || falha "corpo de 13 MB não foi recusado ($r)"
head -c $((64 * 1024)) /dev/zero > "$TEMP/medio"
r="$(curlk gestao.localhost -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -H 'origin: https://gestao.localhost' --data-binary @"$TEMP/medio" https://gestao.localhost/api/sessao)"
[ "$r" = 413 ] || falha "corpo de 64 KB no login não foi recusado pela gestão ($r)"
rm -f "$TEMP/grande" "$TEMP/medio"
ok "corpo grande demais: 413 (13 MB, e o login acima de 4 KB)"

ip="$(sql "SELECT ip FROM sessao ORDER BY criada_em DESC LIMIT 1")"
[ -n "$ip" ] || falha "IP de quem entrou não chegou pelo proxy"
ok "IP de quem entrou registrado (veio do Caddy)"

servicos="$(compose ps --status running --services)"
grep -qx worker <<<"$servicos" || falha "worker parado"
# O worker cria a fila quando começa; com a máquina carregada pode levar alguns segundos (espera como a da saúde).
for _ in $(seq 1 60); do
  sql "SELECT count(*) FROM fila.job" >/dev/null 2>&1 && break
  sleep 2
done
sql "SELECT count(*) FROM fila.job" >/dev/null || falha "worker não criou a fila"
ok "worker de pé com a fila no esquema próprio"
# Avisos no celular (decisão 0071): a loja mostra só a chave pública (a mesma do arquivo de segredos), a privada não chega à
# loja, o worker liga os avisos com o par e nenhuma das duas chaves aparece nos registros.
publica="$(grep '^ERP_WEB_PUSH_CHAVE_PUBLICA=' "$TEMP/erp.env" | cut -d= -f2)"
privada="$(grep '^ERP_WEB_PUSH_CHAVE_PRIVADA=' "$TEMP/erp.env" | cut -d= -f2)"
[ "${#publica}" = 87 ] && [ "${#privada}" = 43 ] || falha "as chaves do Web Push não foram geradas"
grep -q "\"chave\":\"$publica\"" <<<"$(curlk loja.localhost https://loja.localhost/api/loja/avisos)" || falha "a loja não mostrou a chave pública do Web Push"
compose exec -T loja printenv ERP_WEB_PUSH_CHAVE_PRIVADA >/dev/null 2>&1 && falha "a chave privada do Web Push chegou à loja"
# O aviso no celular do motoboy (E29 parte 4, decisão 0073): a gestão recebe só a pública (a mesma), nunca a privada.
[ "$(compose exec -T gestao printenv ERP_WEB_PUSH_CHAVE_PUBLICA 2>/dev/null)" = "$publica" ] || falha "a gestão não recebeu a chave pública do Web Push"
compose exec -T gestao printenv ERP_WEB_PUSH_CHAVE_PRIVADA >/dev/null 2>&1 && falha "a chave privada do Web Push chegou à gestão"
# O link do "Acompanhe" (decisão 0076): a chave própria na gestão e no totem (quem dá o link); a loja só confere o resumo e não a recebe.
[ "$(compose exec -T gestao printenv ERP_CHAVE_ACOMPANHE 2>/dev/null)" = "$(grep '^ERP_CHAVE_ACOMPANHE=' "$TEMP/erp.env" | cut -d= -f2-)" ] || falha "a gestão não recebeu a chave do Acompanhe"
[ "$(compose exec -T totem printenv ERP_CHAVE_ACOMPANHE 2>/dev/null)" = "$(grep '^ERP_CHAVE_ACOMPANHE=' "$TEMP/erp.env" | cut -d= -f2-)" ] || falha "o totem não recebeu a chave do Acompanhe (decisão 0076, adendo do totem)"
compose exec -T loja printenv ERP_CHAVE_ACOMPANHE >/dev/null 2>&1 && falha "a chave do Acompanhe chegou à loja"
[ "$(compose exec -T loja printenv ERP_CHAVE_IP_LOJA 2>/dev/null)" = "$(grep '^ERP_CHAVE_IP_LOJA=' "$TEMP/erp.env" | cut -d= -f2-)" ] || falha "a loja não recebeu a chave do resumo do IP (decisão 0053, B4)"
for servico in gestao worker totem; do
  compose exec -T "$servico" printenv ERP_CHAVE_IP_LOJA >/dev/null 2>&1 && falha "a chave do resumo do IP chegou ao serviço $servico (só a loja a recebe)"
done
for _ in $(seq 1 30); do
  compose logs worker 2>/dev/null | grep -q "avisos no celular ligados" && break
  sleep 2
done
compose logs worker 2>/dev/null | grep -q "avisos no celular ligados" || falha "o worker não ligou os avisos no celular"
compose logs 2>/dev/null | grep -qF -e "$privada" -e "$publica" && falha "uma chave do Web Push apareceu nos registros"
unset privada
ok "avisos no celular: a loja só tem a chave pública, o worker liga com o par, nenhuma chave nos registros"
echo "ENSAIO DA HOMOLOGAÇÃO: tudo certo."
