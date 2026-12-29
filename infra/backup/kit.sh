#!/usr/bin/env bash
# O kit de recuperação (E22, decisão 0049; E28 parte 3, decisão 0071; revisão do PR 363, item 3): as linhas do arquivo de
# segredos do sistema (/opt/erp/segredos/erp.env) que o servidor restaurado precisa IGUAIS às do servidor que sumiu.
#   ERP_CHAVE_SEGREDOS          cifra o segundo fator dos sócios, o Pix e os CPFs no banco: sem ela, ficam ilegíveis.
#   ERP_CHAVE_CLUBE             cifra e resume o CPF dos membros do Clube (decisão 0072, H9): sem ela, os CPFs ficam
#                               ilegíveis e o "um CPF por conta" deixa de reconhecer os antigos (a mesma pessoa entraria
#                               de novo e ganharia a cortesia outra vez). Revisão de segurança do Portão 3, M3.
#   ERP_CHAVE_ENTREGA           o código das entregas que estão na rua (decisão 0073): com outra, o código muda na página
#                               do cliente e o motoboy não consegue marcar Entregue sem o caixa.
#   ERP_WEB_PUSH_CHAVE_PRIVADA  o par de chaves dos avisos no celular da loja online: cada aparelho inscrito só aceita
#   ERP_WEB_PUSH_CHAVE_PUBLICA  aviso assinado com ESTE par. Com um par novo, o servidor de push recusa todos (401/403):
#                               nenhum aviso chega, o worker alerta os sócios e cada cliente teria de tocar de novo em
#                               "Avisar no celular".
# As senhas do banco e o ERP_DOMINIO ficam as do servidor novo (a restauração acerta a do superusuário; LEIA-ME.md).
# Ficam de fora de propósito: o segredo e o código do simulador do Pix (ERP_PIX_SIMULADOR_*; só da homologação, nenhum
# dado do banco depende deles: o servidor novo sorteia outros). As chaves do treino (ERP_TREINO_*) nem estão no erp.env:
# ficam no treino.env, que o kit não lê (o treino tem dados de mentira e é refeito com "erp treino zerar").
# infra/homologacao/conferir-variaveis.sh confere as duas listas contra o erp.env.
# Lido com "." pelo comando erp (erp backup kit | erp backup colar-kit) e pelos ensaios. Nunca escreve um valor na tela
# além do próprio kit pedido (o "erp backup kit").

VARIAVEIS_DO_KIT="ERP_CHAVE_SEGREDOS ERP_CHAVE_CLUBE ERP_CHAVE_ENTREGA ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA"
# As que ficam de fora do kit (veja acima): a conferência do erp.env exige que toda chave do arquivo esteja numa das duas.
# shellcheck disable=SC2034 # lida por quem carrega este arquivo (infra/homologacao/conferir-variaveis.sh)
# A chave do "Acompanhe" (decisão 0076) fica de fora de propósito: o link vale no máximo até o fim do dia, e o servidor
# restaurado com uma chave nova só deixa de abrir os links daquele dia (o comprovante seguinte já sai com o link novo).
# A do resumo do IP da loja (decisão 0053, B4) também: com uma nova, só os pedidos de antes ainda esperando o pagamento deixam
# de contar no teto por IP (por minutos; o de telefone continua).
VARIAVEIS_FORA_DO_KIT="ERP_DOMINIO ERP_SENHA_POSTGRES ERP_SENHA_DONO ERP_SENHA_APP ERP_SENHA_WORKER ERP_SENHA_SITE ERP_SENHA_SITE_ORCAMENTO ERP_SENHA_LOJA ERP_SENHA_TOTEM ERP_PIX_SIMULADOR_SEGREDO ERP_PIX_SIMULADOR_CODIGO ERP_CHAVE_ACOMPANHE ERP_CHAVE_IP_LOJA"

# linhas_do_kit <erp.env>: as linhas do kit, na ordem acima (só as que existem no arquivo).
linhas_do_kit() {
  local v
  for v in $VARIAVEIS_DO_KIT; do grep "^$v=" "$1" || true; done
}

# colar_kit <erp.env>: lê da entrada as linhas do kit (como o "erp backup kit" mostrou; até uma linha vazia ou o fim) e
# troca, no erp.env, cada uma pela do kit. As linhas "-----" do kit são puladas. O nome tem de ser EXATAMENTE um dos do kit
# (revisão do PR 363, rodada 2, item 1: "ERP_CHAVE_SEGREDOS ERP_WEB_PUSH_CHAVE_PRIVADA=x" não passa). Qualquer outra
# linha, valor com caractere estranho, o mesmo nome duas vezes ou o par do Web Push pela metade: recusa sem mexer em nada,
# com o número da linha (nada do valor vai para a tela).
# A leitura é sem eco: no terminal, o eco é desligado UMA vez para o laço inteiro (stty -echo; rodada 3, item 3: com só o
# "read -s", o eco voltava entre uma linha e a seguinte), só se a entrada for um terminal. O estado do terminal é guardado
# e devolvido no fim do laço e também se a leitura for cortada (rodada 4, item 4): no Ctrl+C e no kill, o trap devolve o
# terminal, recoloca os traps de quem chamou e manda o MESMO sinal de novo ao próprio processo (quem chamou trata como
# trataria, e o trap EXIT dele roda); se o shell sair no meio, o trap EXIT devolve o terminal e roda o EXIT de quem chamou.
# Para cada linha aceita, só o NOME vai para a tela. O arquivo novo é montado num temporário ao lado (mesma pasta,
# permissão 600) que sai em qualquer saída antes da troca (erro, Ctrl+C, kill), e a troca é um "mv" (o erp.env nunca fica
# pela metade). A confirmação lista só o que foi conferido no arquivo gravado.
_kit_devolver_terminal() {
  stty "$_KIT_TTY_ANTES" 2>/dev/null
  trap - EXIT INT TERM HUP
  eval "$_KIT_TRAPS_ANTES"
}
_kit_sinal() {
  _kit_devolver_terminal
  kill -s "$1" "$BASHPID"
}
_kit_saida() {
  local antes="$_KIT_EXIT_ANTES"
  _kit_devolver_terminal
  if [ -n "$antes" ]; then
    eval "set -- $antes"
    eval "$3"
  fi
}
colar_kit() {
  local arq="$1" linha nome valor padrao n=0 v conhecido gravadas=""
  local -A novas=()
  [ -f "$arq" ] || { echo "falta o arquivo $arq" >&2; return 1; }
  local erro="" tty_antes=""
  if [ -t 0 ] && tty_antes="$(stty -g 2>/dev/null)" && [ -n "$tty_antes" ]; then
    _KIT_TTY_ANTES="$tty_antes"
    _KIT_TRAPS_ANTES="$(trap -p EXIT INT TERM HUP)"
    _KIT_EXIT_ANTES="$(trap -p EXIT)"
    trap _kit_saida EXIT
    trap '_kit_sinal INT' INT
    trap '_kit_sinal TERM' TERM
    trap '_kit_sinal HUP' HUP
    stty -echo
  else
    tty_antes=""
  fi
  local lido fim=0
  while [ "$fim" = 0 ]; do
    # A leitura cortada (código acima de 128: um sinal com trap, um tempo esgotado) nunca grava o kit pela metade
    # (revisão do PR 363, rodada 5, item 4). Código 1 é o fim da entrada: a última linha sem quebra ainda vale.
    linha="" lido=0
    IFS= read -rs linha || lido=$?
    if [ "$lido" -gt 128 ]; then
      erro="a leitura foi cortada (código $lido) antes do fim do kit. Nada foi trocado."
      break
    fi
    if [ "$lido" != 0 ]; then
      [ -n "$linha" ] || break
      fim=1
    fi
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
      erro="a linha $n não é uma linha do kit (só ${VARIAVEIS_DO_KIT// /, }, cada uma como NOME=valor). Nada foi trocado."
      break
    fi
    if [ -n "${novas[$nome]:-}" ]; then
      erro="a linha $n repete $nome. Nada foi trocado."
      break
    fi
    novas[$nome]="$valor"
    if [ -t 0 ]; then echo "  recebida: $nome" >&2; fi
  done
  if [ -n "$tty_antes" ]; then _kit_devolver_terminal; fi
  [ -z "$erro" ] || { echo "$erro" >&2; return 1; }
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
  # Kit sem alguma linha (por exemplo, um kit antigo, de 3 linhas): grava o que veio e AVISA o que faltou e o efeito de
  # cada uma (revisão do PR 465, M1). Não recusa: quem restaura sem a linha pode não ter outra saída.
  for nome in $VARIAVEIS_DO_KIT; do
    [ -z "${novas[$nome]:-}" ] || continue
    case "$nome" in
      ERP_CHAVE_SEGREDOS) echo "AVISO: o kit não trouxe ERP_CHAVE_SEGREDOS: o segundo fator dos sócios, o Pix e os CPFs gravados no banco ficam ilegíveis." >&2 ;;
      ERP_CHAVE_CLUBE) echo "AVISO: o kit não trouxe ERP_CHAVE_CLUBE: os CPFs dos membros antigos do Clube aparecem mascarados e a mesma pessoa consegue se inscrever de novo." >&2 ;;
      ERP_CHAVE_ENTREGA) echo "AVISO: o kit não trouxe ERP_CHAVE_ENTREGA: os códigos das entregas que estão na rua mudam (o motoboy pede de novo ou o caixa libera)." >&2 ;;
      ERP_WEB_PUSH_CHAVE_PRIVADA) echo "AVISO: o kit não trouxe o par do Web Push: os avisos no celular dos aparelhos já inscritos param (cada cliente toca de novo em \"Avisar no celular\")." >&2 ;;
      ERP_WEB_PUSH_CHAVE_PUBLICA) ;;
      *) echo "AVISO: o kit não trouxe $nome." >&2 ;;
    esac
  done
}
