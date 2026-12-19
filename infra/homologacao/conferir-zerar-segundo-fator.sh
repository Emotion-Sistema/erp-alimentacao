#!/usr/bin/env bash
# Conferência rápida da CI, sem Docker: o comando "erp zerar-segundo-fator <login>" (H6 da decisão 0011, o sócio
# investidor único que perdeu o celular). Um "docker" de mentira anota cada chamada e não faz nada.
#   1. Com um login: chama o contêiner de ferramentas da homologação (o mesmo compose e o mesmo erp.env dos outros
#      comandos), sem terminal (-T), com o script zerar-segundo-fator e o login como um argumento só.
#   2. Sem login, com dois logins, ou com um login que tem espaço, ponto e vírgula, barra, aspas ou começa com hífen:
#      mostra o uso, sai com erro e não chama o docker.
# O que o script faz dentro do contêiner (auditoria, aviso, sessões) é conferido de verdade no ensaio da homologação
# (ensaio-local.sh) e nos testes contra o PostgreSQL (apps/gestao/testes/so-socio-da-socio.teste.ts).
# Uso: bash infra/homologacao/conferir-zerar-segundo-fator.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
ERP="$PWD/infra/homologacao/erp"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
CHAMADAS="$TEMP/docker-chamado"
falha() { echo "CONFERÊNCIA DO ZERAR SEGUNDO FATOR FALHOU: $*"; exit 1; }
ok() { echo "ok: $*"; }

mkdir -p "$TEMP/bin"
cat > "$TEMP/bin/docker" <<FIM
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$CHAMADAS"
FIM
chmod 755 "$TEMP/bin/docker"
erp() { PATH="$TEMP/bin:$PATH" bash "$ERP" "$@"; }

# 1. O caminho certo.
saida="$(erp zerar-segundo-fator maria.silva 2>&1)" || falha "com um login, saiu com erro: $saida"
esperado="compose -p erp --env-file /opt/erp/segredos/erp.env -f /opt/erp/codigo/infra/homologacao/compose.yml run --rm -T ferramentas pnpm -s zerar-segundo-fator maria.silva"
[ "$(cat "$CHAMADAS")" = "$esperado" ] || falha "chamou o docker de outro jeito: $(cat "$CHAMADAS") (esperado: $esperado)"
ok "erp zerar-segundo-fator maria.silva chama o contêiner de ferramentas com o login"

# 2. O que não pode passar (cada caso é a lista de argumentos depois de "zerar-segundo-fator").
recusa() {
  rm -f "$CHAMADAS"
  local saida
  saida="$(erp zerar-segundo-fator "$@" 2>&1)" && falha "aceitou [$*]"
  grep -qF "uso: erp zerar-segundo-fator <login>" <<<"$saida" || falha "sem a mensagem de uso para [$*]: $saida"
  [ ! -e "$CHAMADAS" ] || falha "chamou o docker com [$*]: $(cat "$CHAMADAS")"
}
recusa
recusa maria.silva joao.souza
recusa "maria silva"
recusa "maria;reboot"
recusa "../maria"
recusa "maria'"
recusa "-maria"
recusa --help
recusa ""
ok "sem login, com dois, com espaço, ponto e vírgula, barra, aspas ou hífen no começo: uso, erro e nada no docker"
echo "CONFERÊNCIA DO ZERAR SEGUNDO FATOR: tudo certo."
