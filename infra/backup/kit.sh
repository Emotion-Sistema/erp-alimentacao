#!/usr/bin/env bash
# O kit de recuperação (E22, decisão 0049; E28 parte 3, decisão 0071; revisão do PR 363, item 3): as linhas do arquivo de
# segredos do sistema (/opt/erp/segredos/erp.env) que o servidor restaurado precisa IGUAIS às do servidor que sumiu.
#   ERP_CHAVE_SEGREDOS          cifra o segundo fator dos sócios, o Pix e os CPFs no banco: sem ela, ficam ilegíveis.
#   ERP_WEB_PUSH_CHAVE_PRIVADA  o par de chaves dos avisos no celular da loja online: cada aparelho inscrito só aceita
#   ERP_WEB_PUSH_CHAVE_PUBLICA  aviso assinado com ESTE par. Com um par novo, o servidor de push recusa todos (401/403),
#                               o worker encerra as inscrições e cada cliente teria de tocar de novo em "Avisar no celular".
# As senhas do banco e o ERP_DOMINIO ficam as do servidor novo (a restauração acerta a do superusuário; LEIA-ME.md).
# Lido com "." pelo comando erp (erp backup kit | erp backup colar-kit) e pelos ensaios. Nunca escreve um valor na tela
# além do próprio kit pedido (o "erp backup kit").

VARIAVEIS_DO_KIT="ERP_CHAVE_SEGREDOS ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA"

# linhas_do_kit <erp.env>: as linhas do kit, na ordem acima (só as que existem no arquivo).
linhas_do_kit() {
  local v
  for v in $VARIAVEIS_DO_KIT; do grep "^$v=" "$1" || true; done
}

# colar_kit <erp.env>: lê da entrada as linhas do kit (como o "erp backup kit" mostrou; até uma linha vazia ou o fim) e
# troca, no erp.env, cada uma pela do kit. As linhas "-----" do kit são puladas. Qualquer outra linha, valor com caractere
# estranho, ou o par do Web Push pela metade: recusa sem mexer em nada (nada do valor vai para a tela).
colar_kit() {
  local arq="$1" linha nome valor tmp padrao
  local -A novas=()
  [ -f "$arq" ] || { echo "falta o arquivo $arq" >&2; return 1; }
  while IFS= read -r linha || [ -n "$linha" ]; do
    linha="${linha%$'\r'}"
    [ -z "$linha" ] && break
    case "$linha" in -----*) continue ;; esac
    nome="${linha%%=*}"
    valor="${linha#*=}"
    if [ "$nome" = "$linha" ] || [[ " $VARIAVEIS_DO_KIT " != *" $nome "* ]] || ! [[ "$valor" =~ ^[A-Za-z0-9+/=_-]+$ ]]; then
      echo "linha recusada: não é uma linha do kit (${VARIAVEIS_DO_KIT// /, }). Nada foi trocado." >&2
      return 1
    fi
    novas[$nome]="$valor"
  done
  [ "${#novas[@]}" -gt 0 ] || { echo "nenhuma linha do kit colada. Nada foi trocado." >&2; return 1; }
  local privada=0 publica=0
  if [ -n "${novas[ERP_WEB_PUSH_CHAVE_PRIVADA]:-}" ]; then privada=1; fi
  if [ -n "${novas[ERP_WEB_PUSH_CHAVE_PUBLICA]:-}" ]; then publica=1; fi
  if [ "$privada" != "$publica" ]; then
    echo "o par do Web Push veio pela metade (cole as duas linhas ERP_WEB_PUSH_CHAVE_*). Nada foi trocado." >&2
    return 1
  fi
  padrao="^($(printf '%s|' "${!novas[@]}" | sed 's/|$//'))="
  tmp="$(mktemp "$arq.XXXXXX")"
  chmod 600 "$tmp"
  grep -vE "$padrao" "$arq" >"$tmp" || true
  for nome in $VARIAVEIS_DO_KIT; do
    if [ -n "${novas[$nome]:-}" ]; then echo "$nome=${novas[$nome]}" >>"$tmp"; fi
  done
  mv "$tmp" "$arq"
  echo "kit colado em $arq: $(printf '%s ' "${!novas[@]}" | tr ' ' '\n' | sort | tr '\n' ' ')" >&2
}
