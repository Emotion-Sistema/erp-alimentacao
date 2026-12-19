#!/usr/bin/env bash
# O kit de recuperação (E22, decisão 0049; E28 parte 3, decisão 0071; revisão do PR 363, item 3): as linhas do arquivo de
# segredos do sistema (/opt/erp/segredos/erp.env) que o servidor restaurado precisa IGUAIS às do servidor que sumiu.
#   ERP_CHAVE_SEGREDOS          cifra o segundo fator dos sócios, o Pix e os CPFs no banco: sem ela, ficam ilegíveis.
#   ERP_WEB_PUSH_CHAVE_PRIVADA  o par de chaves dos avisos no celular da loja online: cada aparelho inscrito só aceita
#   ERP_WEB_PUSH_CHAVE_PUBLICA  aviso assinado com ESTE par. Com um par novo, o servidor de push recusa todos (401/403):
#                               nenhum aviso chega, o worker alerta os sócios e cada cliente teria de tocar de novo em
#                               "Avisar no celular".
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
# troca, no erp.env, cada uma pela do kit. As linhas "-----" do kit são puladas. O nome tem de ser EXATAMENTE um dos três
# (revisão do PR 363, rodada 2, item 1: "ERP_CHAVE_SEGREDOS ERP_WEB_PUSH_CHAVE_PRIVADA=x" não passa). Qualquer outra
# linha, valor com caractere estranho, o mesmo nome duas vezes ou o par do Web Push pela metade: recusa sem mexer em nada,
# com o número da linha (nada do valor vai para a tela). A leitura é sem eco (read -s): no terminal, o que se cola não
# aparece; para cada linha aceita, só o NOME vai para a tela. O arquivo novo é montado num temporário ao lado (mesma
# pasta, permissão 600) que sai em qualquer saída antes da troca (erro, Ctrl+C, kill), e a troca é um "mv" (o erp.env
# nunca fica pela metade). A confirmação lista só o que foi conferido no arquivo gravado.
colar_kit() {
  local arq="$1" linha nome valor padrao n=0 v conhecido gravadas=""
  local -A novas=()
  [ -f "$arq" ] || { echo "falta o arquivo $arq" >&2; return 1; }
  while IFS= read -rs linha || [ -n "$linha" ]; do
    n=$((n + 1))
    linha="${linha%$'\r'}"
    [ -z "$linha" ] && break
    case "$linha" in -----*) continue ;; esac
    nome="${linha%%=*}"
    valor="${linha#*=}"
    conhecido=0
    if [ "$nome" != "$linha" ]; then
      for v in $VARIAVEIS_DO_KIT; do [ "$nome" = "$v" ] && conhecido=1; done
    fi
    if [ "$conhecido" != 1 ] || ! [[ "$valor" =~ ^[A-Za-z0-9+/=_-]+$ ]]; then
      echo "a linha $n não é uma linha do kit (só ${VARIAVEIS_DO_KIT// /, }, cada uma como NOME=valor). Nada foi trocado." >&2
      return 1
    fi
    if [ -n "${novas[$nome]:-}" ]; then
      echo "a linha $n repete $nome. Nada foi trocado." >&2
      return 1
    fi
    novas[$nome]="$valor"
    if [ -t 0 ]; then echo "  recebida: $nome" >&2; fi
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
  # Num subshell: o trap é só dele (não troca o de quem chamou, como o EXIT dos ensaios). O bash roda o EXIT também
  # quando morre por sinal (Ctrl+C, kill): o conferir-variaveis.sh testa com um kill no meio.
  if ! (
    tmp=""
    trap 'rm -f "$tmp"' EXIT
    tmp="$(mktemp "$arq.XXXXXX")" || exit 1
    chmod 600 "$tmp" || exit 1
    grep -vE "$padrao" "$arq" >"$tmp" || [ $? = 1 ] || exit 1
    for nome in $VARIAVEIS_DO_KIT; do
      if [ -n "${novas[$nome]:-}" ]; then echo "$nome=${novas[$nome]}" >>"$tmp" || exit 1; fi
    done
    mv "$tmp" "$arq" || exit 1
  ); then
    echo "não deu para gravar $arq. Nada foi trocado." >&2
    return 1
  fi
  for nome in $VARIAVEIS_DO_KIT; do
    if [ -n "${novas[$nome]:-}" ] && grep -qxF "$nome=${novas[$nome]}" "$arq"; then gravadas+="$nome "; fi
  done
  [ "$(wc -w <<<"$gravadas")" = "${#novas[@]}" ] || { echo "o kit não ficou inteiro em $arq: confira o arquivo." >&2; return 1; }
  echo "kit colado em $arq: ${gravadas% }" >&2
}
