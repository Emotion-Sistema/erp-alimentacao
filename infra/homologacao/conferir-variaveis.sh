#!/usr/bin/env bash
# Conferência rápida da CI (decisão 0067), sem Docker: toda variável exigida com ":?" no compose da homologação e no do
# treino precisa ser criada no servidor, senão o "compose up" recusa o arquivo inteiro e a versão não sobe.
#  - Servidor ANTIGO: roda o atualizar.sh de verdade, numa pasta temporária, com o erp.env que todo servidor tem desde
#    o primeiro dia; ele cria as senhas que faltam e para no "git fetch" (não há código ali). Confere o erp.env.
#    O mesmo com o treino.sh ("erp treino atualizar") e um treino.env antigo, com um docker de mentira.
#  - Servidor NOVO: o preparar-servidor.sh (só roda como root num Ubuntu) tem de escrever cada variável.
# Uso: bash infra/homologacao/conferir-variaveis.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
AQUI="$PWD/infra/homologacao"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
erros=0
falta() { echo "FALTA: $*"; erros=$((erros + 1)); }

# As que todo servidor tem desde o primeiro preparar-servidor.sh. NUNCA aumente estas listas: variável nova vai para o
# atualizar.sh (ou o treino.sh, "também num treino.env antigo") E para o preparar-servidor.sh.
ORIGINAIS_HOMOLOGACAO="ERP_DOMINIO ERP_SENHA_POSTGRES ERP_SENHA_DONO ERP_SENHA_APP ERP_SENHA_WORKER ERP_CHAVE_SEGREDOS"
ORIGINAIS_TREINO="ERP_DOMINIO ERP_TREINO_SENHA_POSTGRES ERP_TREINO_SENHA_DONO ERP_TREINO_SENHA_APP ERP_TREINO_SENHA_WORKER ERP_TREINO_CHAVE_SEGREDOS"
# ERP_VERSAO não é segredo: quem chama o compose passa a versão.
exigidas() { grep -oE '\$\{[A-Za-z0-9_]+:\?' "$1" | sed -E 's/^\$\{//; s/:\?$//' | grep -vx ERP_VERSAO | sort -u; }
antigo() { for v in "$@"; do echo "$v=valor-antigo"; done; }

# 1. Servidor antigo: o atualizador. Um docker de mentira que recusa tudo e o comando erp numa pasta temporária: se um
#    dia o atualizador chamar o docker antes do "git fetch", nada de verdade é tocado nesta máquina.
mkdir -p "$TEMP/homologacao/segredos" "$TEMP/docker-recusa" "$TEMP/bin"
printf '#!/usr/bin/env bash\nexit 1\n' > "$TEMP/docker-recusa/docker"
chmod 755 "$TEMP/docker-recusa/docker"
# shellcheck disable=SC2086
antigo $ORIGINAIS_HOMOLOGACAO > "$TEMP/homologacao/segredos/erp.env"
saida="$(PATH="$TEMP/docker-recusa:$PATH" ERP_RAIZ="$TEMP/homologacao" ERP_BIN="$TEMP/bin" bash "$AQUI/atualizar.sh" 2>&1)" && { echo "$saida"; echo "o atualizar.sh devia parar no git fetch"; exit 1; }
# O git diz que não achou a pasta do código: sinal de que o atualizador chegou ao fetch (as senhas vêm antes).
grep -qF "$TEMP/homologacao/codigo" <<<"$saida" || { echo "$saida"; echo "o atualizar.sh parou antes do git fetch (mensagem acima)"; exit 1; }
while read -r v; do
  grep -q "^$v=" "$TEMP/homologacao/segredos/erp.env" || falta "$v: exigida em infra/homologacao/compose.yml e o atualizar.sh não cria num servidor antigo"
  grep -qE "^$v=|'\^$v='" "$AQUI/preparar-servidor.sh" || falta "$v: exigida em infra/homologacao/compose.yml e o preparar-servidor.sh não cria"
done < <(exigidas "$AQUI/compose.yml")
# Avisos no celular (decisão 0071): as chaves do Web Push são opcionais no compose (sem elas, os avisos ficam desligados e
# nada mais para), então não entram na lista acima; mas o atualizador e o preparo do servidor têm de criá-las.
for v in ERP_WEB_PUSH_CHAVE_PRIVADA:43 ERP_WEB_PUSH_CHAVE_PUBLICA:87; do
  valor="$(sed -n "s/^${v%%:*}=//p" "$TEMP/homologacao/segredos/erp.env")"
  [ "${#valor}" = "${v##*:}" ] || falta "${v%%:*}: o atualizar.sh não criou (ou criou com outro tamanho) num servidor antigo"
done
grep -q 'chaves_web_push >> "$RAIZ/segredos/erp.env"' "$AQUI/preparar-servidor.sh" || falta "ERP_WEB_PUSH_CHAVE_*: o preparar-servidor.sh não cria"

# 1a. Servidor novo: roda de verdade o pedaço dos segredos do preparar-servidor.sh numa pasta vazia (só escreve o erp.env). Tudo
#     o que os compose exigem e o par do Web Push já saem no arquivo inicial. De novo, num servidor já preparado: não troca nada.
{
  echo 'set -euo pipefail; passo() { :; }'
  sed -n '/^passo "Segredos do servidor/,/^dominio=/p' "$AQUI/preparar-servidor.sh"
} > "$TEMP/segredos-do-preparo.sh"
# Num bash próprio: com "|| falta" na frente, o "set -e" de um subshell não valeria e um erro no meio passaria.
preparo() { RAIZ="$TEMP/$1" AQUI="$AQUI" ERP_IP=203.0.113.9 bash "$TEMP/segredos-do-preparo.sh"; }
mkdir -p "$TEMP/servidor-novo"
preparo servidor-novo || falta "o pedaço dos segredos do preparar-servidor.sh parou num servidor novo"
do_novo="$TEMP/servidor-novo/segredos/erp.env"
for v in $(exigidas "$AQUI/compose.yml") ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA; do
  [ "$(grep -cE "^$v=.+" "$do_novo")" = 1 ] || falta "$v: o preparar-servidor.sh não cria (ou cria mais de uma vez) num servidor novo"
done
[ "$(stat -c %a "$do_novo")" = 600 ] || falta "o erp.env do servidor novo ficou sem a permissão 600"
antes_do_segundo="$(sha256sum "$do_novo")"
preparo servidor-novo || falta "o pedaço dos segredos do preparar-servidor.sh parou num servidor já preparado"
[ "$(sha256sum "$do_novo")" = "$antes_do_segundo" ] || falta "o preparar-servidor.sh trocou segredo de um servidor já preparado"

# 1a-2. Servidor ANTIGO com restauração pendente (estado/restauracao-pendente): o atualizar.sh para antes de criar qualquer chave,
#     então o preparo tem de criar as que faltam; senão o compose recusa tudo, até o "erp backup proteger", que tira a pendência.
#     O que já existia não muda. As senhas que o restaurar.sh exige (e manda buscar no preparo) ficam lá.
pendente="$TEMP/pendente"
mkdir -p "$pendente/segredos" "$pendente/estado"
# shellcheck disable=SC2086
antigo $ORIGINAIS_HOMOLOGACAO ERP_SENHA_SITE > "$pendente/segredos/erp.env"
cp "$pendente/segredos/erp.env" "$TEMP/pendente-antes.env"
echo "restauração de teste" > "$pendente/estado/restauracao-pendente"
PATH="$TEMP/docker-recusa:$PATH" ERP_RAIZ="$pendente" ERP_BIN="$TEMP/bin" bash "$AQUI/atualizar.sh" >/dev/null 2>&1 || falta "o atualizar.sh não parou limpo com a restauração pendente"
preparo pendente || falta "o pedaço dos segredos do preparar-servidor.sh parou num servidor com restauração pendente"
exigidas_ao_restaurar="$(sed -n 's/^for v in \(ERP_SENHA_[A-Z_ ]*\); do$/\1/p' "$PWD/infra/backup/restaurar.sh")"
[ -n "$exigidas_ao_restaurar" ] || falta "não achei no restaurar.sh as senhas que ele exige (mudou a forma do for?)"
for v in $(exigidas "$AQUI/compose.yml") $exigidas_ao_restaurar ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA; do
  [ "$(grep -cE "^$v=.+" "$pendente/segredos/erp.env")" = 1 ] || falta "$v: com a restauração pendente, o preparar-servidor.sh não cria (ou cria mais de uma vez) num servidor antigo"
done
[ "$(head -n "$(wc -l < "$TEMP/pendente-antes.env")" "$pendente/segredos/erp.env")" = "$(cat "$TEMP/pendente-antes.env")" ] || falta "o preparar-servidor.sh trocou o que o servidor com restauração pendente já tinha"

# 1b. O kit de recuperação (revisão do PR 363, item 3; Portão 3, M3): leva as chaves dos segredos, do Clube e da entrega e o
#     par do Web Push; colado num servidor novo (que o preparo criou com chaves novas), deixa todas iguais às do original e
#     não mexe em mais nada. Toda variável do erp.env que o atualizar.sh e o preparar-servidor.sh criam está no kit ou na
#     lista do que fica de fora de propósito (VARIAVEIS_FORA_DO_KIT): chave nova esquecida no kit para a CI.
# shellcheck source=infra/backup/kit.sh
. "$PWD/infra/backup/kit.sh"
original="$TEMP/homologacao/segredos/erp.env"
for v in ERP_CHAVE_SEGREDOS ERP_CHAVE_CLUBE ERP_CHAVE_ENTREGA ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA; do
  linhas_do_kit "$original" | grep -q "^$v=" || falta "$v: não vai no kit de recuperação (infra/backup/kit.sh)"
done
# Do servidor antigo (atualizar.sh) e do novo (preparar-servidor.sh): cada nome do erp.env está no kit ou fora de propósito.
nomes_do_erp_env="$( { sed -n 's/^\(ERP_[A-Z0-9_]*\)=.*/\1/p' "$original"; grep -oE '^ERP_[A-Z0-9_]+=' "$AQUI/preparar-servidor.sh" | tr -d =; grep -oE "\^ERP_[A-Z0-9_]+=" "$AQUI/preparar-servidor.sh" | tr -d '^='; } | sort -u)"
[ "$(wc -l <<<"$nomes_do_erp_env")" -ge 15 ] || falta "a lista de nomes do erp.env saiu curta demais: $(tr '\n' ' ' <<<"$nomes_do_erp_env")"
for v in $nomes_do_erp_env; do
  # shellcheck disable=SC2086
  case " $VARIAVEIS_DO_KIT $VARIAVEIS_FORA_DO_KIT " in *" $v "*) ;; *) falta "$v: está no erp.env e não está no kit nem na lista do que fica de fora (infra/backup/kit.sh)" ;; esac
done
grep -q 'linhas_do_kit "$RAIZ/segredos/erp.env"' "$AQUI/erp" || falta "o 'erp backup kit' não mostra as linhas do kit (infra/backup/kit.sh)"
novo="$TEMP/novo.env"
# shellcheck source=infra/homologacao/chaves-web-push.sh
. "$AQUI/chaves-web-push.sh"
{ echo "ERP_DOMINIO=novo.exemplo"; echo "ERP_SENHA_POSTGRES=senha-do-novo"; echo "ERP_CHAVE_SEGREDOS=chave-do-novo"; chaves_web_push; } >"$novo"
{ echo "----- só estas linhas -----"; linhas_do_kit "$original"; echo "-----"; } | colar_kit "$novo" 2>/dev/null || falta "colar_kit recusou o kit do original"
[ "$(linhas_do_kit "$novo")" = "$(linhas_do_kit "$original")" ] || falta "colar_kit: as chaves do servidor novo não ficaram iguais às do original"
grep -qx 'ERP_SENHA_POSTGRES=senha-do-novo' "$novo" && grep -qx 'ERP_DOMINIO=novo.exemplo' "$novo" || falta "colar_kit mexeu no que não é do kit"
[ "$(stat -c %a "$novo")" = 600 ] || falta "colar_kit: o erp.env ficou sem a permissão 600"
antes="$(sha256sum "$novo")"
for ruim in "ERP_SENHA_POSTGRES=trocada" "ERP_WEB_PUSH_CHAVE_PRIVADA=$(linhas_do_kit "$original" | sed -n 's/^ERP_WEB_PUSH_CHAVE_PRIVADA=//p')" 'ERP_CHAVE_SEGREDOS=x;rm -rf /' "texto qualquer"; do
  printf '%s\n' "$ruim" | colar_kit "$novo" 2>/dev/null && falta "colar_kit aceitou uma linha que não devia: ${ruim%%=*}"
done
[ "$(sha256sum "$novo")" = "$antes" ] || falta "colar_kit mexeu no arquivo ao recusar"
# Revisão do PR 363, rodada 2, item 1: o nome tem de ser EXATAMENTE um dos do kit. Um nome com espaço feito de nomes do kit
# (antes passava, dizia "kit colado" e não gravava nada), espaço antes ou depois, o mesmo nome duas vezes, ou uma linha
# ruim depois de uma boa: falha, diz qual linha, e o arquivo não muda.
privada_do_kit="$(linhas_do_kit "$original" | sed -n 's/^ERP_WEB_PUSH_CHAVE_PRIVADA=//p')"
for ruim in "ERP_CHAVE_SEGREDOS ERP_WEB_PUSH_CHAVE_PRIVADA=abc" "ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA=abc" \
  " ERP_CHAVE_SEGREDOS=abc" "ERP_CHAVE_SEGREDOS =abc" "ERP_CHAVE_SEGREDOS=abc"$'\n'"ERP_CHAVE_SEGREDOS=def" \
  "ERP_CHAVE_SEGREDOS=abc"$'\n'"ERP_SENHA_APP=trocada"; do
  if saida="$(printf '%s\n' "$ruim" | colar_kit "$novo" 2>&1)"; then
    falta "colar_kit aceitou: $(head -1 <<<"$ruim" | cut -c1-40)"
  fi
  grep -qE '^a linha [0-9]+ ' <<<"$saida" || falta "colar_kit recusou sem dizer qual linha: $saida"
  ! grep -qF "$privada_do_kit" <<<"$saida" || falta "colar_kit mostrou um valor na tela"
done
[ "$(sha256sum "$novo")" = "$antes" ] || falta "colar_kit mexeu no arquivo ao recusar um nome que não é exatamente do kit"
# A confirmação lista só o que foi gravado (conferido no arquivo).
saida="$({ echo "----- só estas linhas -----"; linhas_do_kit "$original"; echo "-----"; } | colar_kit "$novo" 2>&1)" || falta "colar_kit recusou o kit inteiro"
[ "$saida" = "kit colado em $novo: ERP_CHAVE_SEGREDOS ERP_CHAVE_CLUBE ERP_CHAVE_ENTREGA ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA" ] || falta "colar_kit: confirmação errada: $saida"
saida="$(echo "ERP_CHAVE_SEGREDOS=c2VncmVkby1kby1raXQ=" | colar_kit "$novo" 2>&1)" || falta "colar_kit recusou só a chave dos segredos"
[ "$(head -1 <<<"$saida")" = "kit colado em $novo: ERP_CHAVE_SEGREDOS" ] || falta "colar_kit: a confirmação listou o que não foi colado: $saida"
# Revisão do PR 465, M1: kit pela metade é aceito, mas AVISA cada linha que faltou e o efeito (o Clube e a entrega também).
grep -q "AVISO: o kit não trouxe ERP_CHAVE_CLUBE: os CPFs dos membros antigos do Clube aparecem mascarados e a mesma pessoa consegue se inscrever de novo" <<<"$saida" || falta "colar_kit: sem ERP_CHAVE_CLUBE, não avisou o efeito: $saida"
grep -q "AVISO: o kit não trouxe ERP_CHAVE_ENTREGA: os códigos das entregas que estão na rua mudam" <<<"$saida" || falta "colar_kit: sem ERP_CHAVE_ENTREGA, não avisou o efeito: $saida"
grep -q "AVISO: o kit não trouxe o par do Web Push" <<<"$saida" || falta "colar_kit: sem o par do Web Push, não avisou: $saida"
! grep -q "não trouxe ERP_CHAVE_SEGREDOS" <<<"$saida" || falta "colar_kit avisou da chave dos segredos, que veio"
# Um kit antigo, de 3 linhas (segredos e o par do Web Push): aceito, com o aviso do Clube e da entrega, e nada do resto.
saida="$({ echo "----- só estas linhas -----"; linhas_do_kit "$original" | grep -E '^(ERP_CHAVE_SEGREDOS|ERP_WEB_PUSH_CHAVE_)'; echo "-----"; } | colar_kit "$novo" 2>&1)" || falta "colar_kit recusou o kit antigo de 3 linhas"
[ "$(grep -c '^AVISO: ' <<<"$saida")" = 2 ] && grep -q "ERP_CHAVE_CLUBE" <<<"$saida" && grep -q "ERP_CHAVE_ENTREGA" <<<"$saida" || falta "colar_kit: o kit antigo de 3 linhas não avisou só do Clube e da entrega: $saida"
# O kit inteiro: nenhum aviso.
saida="$({ echo "----- só estas linhas -----"; linhas_do_kit "$original"; echo "-----"; } | colar_kit "$novo" 2>&1)" || falta "colar_kit recusou o kit inteiro"
! grep -q '^AVISO: ' <<<"$saida" || falta "colar_kit avisou com o kit inteiro: $saida"
echo "ERP_CHAVE_SEGREDOS=c2VncmVkby1kby1raXQ=" | colar_kit "$novo" 2>/dev/null || falta "colar_kit recusou só a chave dos segredos (2)"
grep -qx 'ERP_CHAVE_SEGREDOS=c2VncmVkby1kby1raXQ=' "$novo" || falta "colar_kit não gravou a chave dos segredos"
# Item 3: o temporário ao lado do erp.env sai em qualquer saída antes da troca (o "mv" falhou; um kill no meio).
antes="$(sha256sum "$novo")"
# Um "mv" que falha e um "chmod" que mata quem o chamou (o kill no meio), só no PATH desta chamada.
mkdir -p "$TEMP/mv-falha" "$TEMP/chmod-mata"
printf '#!/usr/bin/env bash\nexit 1\n' >"$TEMP/mv-falha/mv"
printf '#!/usr/bin/env bash\nkill -TERM "$PPID"\n' >"$TEMP/chmod-mata/chmod"
command chmod 755 "$TEMP/mv-falha/mv" "$TEMP/chmod-mata/chmod"
echo "ERP_CHAVE_SEGREDOS=b3V0cmE=" | PATH="$TEMP/mv-falha:$PATH" colar_kit "$novo" 2>/dev/null && falta "colar_kit disse ok com o mv falhando"
echo "ERP_CHAVE_SEGREDOS=b3V0cmE=" | PATH="$TEMP/chmod-mata:$PATH" colar_kit "$novo" 2>/dev/null && falta "colar_kit disse ok depois de um kill no meio"
[ "$(sha256sum "$novo")" = "$antes" ] || falta "colar_kit mexeu no erp.env sem conseguir trocar"
sobras="$(find "$TEMP" -maxdepth 1 -name 'novo.env.*' | wc -l)"
[ "$sobras" = 0 ] || falta "colar_kit deixou $sobras temporário(s) do erp.env para trás"
# Item 2 (e rodadas 3 e 4): no terminal, nada do que se cola aparece; o eco fica desligado no laço INTEIRO (também entre
# uma linha e a seguinte) e volta no fim; só "recebida: NOME". Um terminal de mentira (pty), sem espera fixa e sem
# depender da sorte: antes de cada linha manda um XOFF (Ctrl+S), então o "recebida" do kit fica PARADO na escrita, que é
# exatamente o intervalo entre uma leitura e a seguinte; o teste espera o processo parar ali (/proc/<pid>/syscall), olha o
# estado do terminal (termios) e só então solta (XON, Ctrl+Q).
python3 - "$PWD/infra/backup/kit.sh" "$novo" "$(linhas_do_kit "$original")" "$privada_do_kit" <<'PY' || falta "colar_kit: no terminal, o eco não ficou desligado o tempo todo, o que foi colado apareceu, ou o terminal não voltou ao normal"
import os, platform, pty, re, select, sys, termios, time
kit, arq, linhas, segredo = sys.argv[1:5]
ESCREVER = {"x86_64": "1", "aarch64": "64"}.get(platform.machine())
pid, fd = pty.fork()
if pid == 0:
    os.execvp("bash", ["bash", "-c", '. "$0"; colar_kit "$1"; echo "codigo=$?"; stty -a', kit, arq])
saida = b""
def ler(ate):
    global saida
    r, _, _ = select.select([fd], [], [], max(0, ate - time.time()))
    if r:
        try:
            saida += os.read(fd, 4096)
        except OSError:
            return False
    return True
def esperar(condicao, prazo=10):
    ate = time.time() + prazo
    while time.time() < ate:
        if condicao():
            return True
        if not ler(min(ate, time.time() + 0.02)):
            return condicao()
    return condicao()
def parado_escrevendo():
    if ESCREVER is None:
        time.sleep(1)
        return True
    try:
        return open(f"/proc/{pid}/syscall").read().split()[0] == ESCREVER
    except (OSError, IndexError):
        time.sleep(1)
        return True
sem_eco = lambda: not (termios.tcgetattr(fd)[3] & termios.ECHO)
ok = esperar(sem_eco)
for linha in linhas.split("\n"):
    nome = linha.split("=", 1)[0]
    os.write(fd, b"\x13" + (linha + "\n").encode())
    ok = ok and esperar(parado_escrevendo) and sem_eco()
    os.write(fd, b"\x11")
    ok = ok and esperar(lambda: f"recebida: {nome}".encode() in saida)
os.write(fd, b"\n")
esperar(lambda: b"codigo=" in saida and b"speed" in saida.split(b"codigo=")[-1])
while ler(time.time() + 0.5) and select.select([fd], [], [], 0.2)[0]:
    pass
try:
    os.waitpid(pid, 0)
except ChildProcessError:
    pass
texto = saida.decode(errors="replace")
depois = texto.split("codigo=")[-1]
ok = ok and segredo not in texto and "kit colado" in texto and depois.startswith("0") and re.search(r"(?<![-\w])echo(?![\w])", depois) is not None
sys.exit(0 if ok else 1)
PY
# Rodada 5, item 4: a leitura cortada no meio (código acima de 128: aqui, um sinal com trap no modo POSIX, em que o read
# volta na hora) não grava o kit pela metade, mesmo com uma linha boa já lida.
antes="$(sha256sum "$novo")"
mkfifo "$TEMP/kit.fifo"
{ echo "ERP_CHAVE_SEGREDOS=bGlkYS1hbnRlcy1kby1jb3J0ZQ=="; sleep 4; } >"$TEMP/kit.fifo" &
escritor=$!
if bash -c 'set -o posix; . "$1"; trap ":" USR1; { sleep 1; kill -USR1 $$; } & colar_kit "$2" <"$3"' _ "$PWD/infra/backup/kit.sh" "$novo" "$TEMP/kit.fifo" 2>"$TEMP/cortada.txt"; then
  falta "colar_kit gravou depois de a leitura ser cortada: $(cat "$TEMP/cortada.txt")"
fi
kill "$escritor" 2>/dev/null || true
wait "$escritor" 2>/dev/null || true
grep -q "a leitura foi cortada (código 138)" "$TEMP/cortada.txt" || falta "colar_kit não disse que a leitura foi cortada: $(cat "$TEMP/cortada.txt")"
[ "$(sha256sum "$novo")" = "$antes" ] || falta "colar_kit mexeu no erp.env com a leitura cortada"
# Rodada 4, item 4: Ctrl+C e kill no meio da colagem. O terminal volta com eco, o trap EXIT de quem chamou roda, o
# processo morre pelo MESMO sinal (não segue como se nada fosse) e o erp.env não muda.
antes="$(sha256sum "$novo")"
python3 - "$PWD/infra/backup/kit.sh" "$novo" "$(linhas_do_kit "$original" | head -1)" <<'PY' || falta "colar_kit: Ctrl+C ou kill no meio não devolveram o terminal, pularam o trap de quem chamou ou não morreram pelo sinal"
import os, platform, pty, re, select, signal, sys, termios, time
kit, arq, linha = sys.argv[1:4]
LER = {"x86_64": "0", "aarch64": "63"}.get(platform.machine())
# O sinal só vai com o bash PARADO na leitura da próxima linha (/proc/<pid>/syscall). Logo depois do "recebida" ele ainda
# pode estar entre a escrita e a leitura: o bash guarda o sinal, entra na leitura e só o trata na tecla seguinte (quem usa
# aperta Ctrl+C de novo). Era 1 falha em 50 com a máquina ocupada (CI de 26/12/2026).
def parado_lendo(pid):
    if LER is None:
        time.sleep(1)
        return True
    try:
        return open(f"/proc/{pid}/syscall").read().split()[:2] == [LER, "0x0"]
    except (OSError, IndexError):
        time.sleep(1)
        return True
def caso(como):
    status_final = [None]
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp("bash", ["bash", "-c", 'trap "echo; echo SAIDA-DO-CHAMADOR; stty -a" EXIT; . "$0"; colar_kit "$1"; echo NAO-CHEGA', kit, arq])
    saida = b""
    ate = time.time() + 10
    while time.time() < ate and termios.tcgetattr(fd)[3] & termios.ECHO:
        time.sleep(0.02)
    if termios.tcgetattr(fd)[3] & termios.ECHO:
        return False
    os.write(fd, (linha + "\n").encode())
    while time.time() < ate and b"recebida" not in saida:
        if select.select([fd], [], [], 0.05)[0]:
            saida += os.read(fd, 4096)
    while time.time() < ate and not parado_lendo(pid):
        time.sleep(0.01)
    if como == "ctrl-c":
        os.write(fd, b"\x03")
        sinal = signal.SIGINT
    else:
        os.kill(pid, signal.SIGTERM)
        sinal = signal.SIGTERM
    while time.time() < ate:
        if select.select([fd], [], [], 0.2)[0]:
            try:
                b = os.read(fd, 4096)
            except OSError:
                break
            if not b:
                break
            saida += b
        else:
            fim = os.waitpid(pid, os.WNOHANG)
            if fim != (0, 0):
                status_final[0] = fim[1]
                pid = None
                break
    if pid:
        # Saiu do laço pela tela fechada (o processo acabou) ou pelo prazo (continua vivo: o sinal foi engolido; falha,
        # sem deixar o processo para trás).
        for _ in range(50):
            fim = os.waitpid(pid, os.WNOHANG)
            if fim != (0, 0):
                status_final[0] = fim[1]
                break
            time.sleep(0.1)
        else:
            os.kill(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
            return False
    status = status_final[0]
    texto = saida.decode(errors="replace")
    depois = texto.split("SAIDA-DO-CHAMADOR")[-1]
    morreu_pelo_sinal = status is not None and os.WIFSIGNALED(status) and os.WTERMSIG(status) == sinal
    return ("SAIDA-DO-CHAMADOR" in texto and "NAO-CHEGA" not in texto and morreu_pelo_sinal
            and re.search(r"(?<![-\w])echo(?![\w])", depois) is not None)
sys.exit(0 if caso("ctrl-c") and caso("kill") else 1)
PY
[ "$(sha256sum "$novo")" = "$antes" ] || falta "colar_kit mexeu no erp.env depois do Ctrl+C ou do kill"

# 2. Treino antigo: o treino.sh cria as senhas antes de qualquer compose; o docker de mentira só diz que a rede existe
#    e recusa o resto, e o treino.sh para logo depois das senhas.
mkdir -p "$TEMP/treino/segredos" "$TEMP/treino/estado" "$TEMP/bin"
echo "ERP_DOMINIO=exemplo.test" > "$TEMP/treino/segredos/erp.env"
echo "versao-de-mentira" > "$TEMP/treino/estado/atual"
# shellcheck disable=SC2086
antigo $ORIGINAIS_TREINO > "$TEMP/treino/segredos/treino.env"
printf '#!/usr/bin/env bash\n[ "${1:-} ${2:-}" = "network inspect" ] && exit 0\nexit 1\n' > "$TEMP/bin/docker"
chmod 755 "$TEMP/bin/docker"
PATH="$TEMP/bin:$PATH" ERP_RAIZ="$TEMP/treino" bash "$AQUI/treino/treino.sh" atualizar >/dev/null 2>&1 || true
while read -r v; do
  grep -q "^$v=" "$TEMP/treino/segredos/treino.env" || falta "$v: exigida em infra/homologacao/treino/compose.yml e o treino.sh não cria num treino.env antigo"
done < <(exigidas "$AQUI/treino/compose.yml")
# Avisos no celular no treino (decisão 0071, H8 revista em 19/12: "Treino deve simular tudo"): o treino.sh cria o par do
# Web Push DO TREINO num treino.env antigo (opcional no compose, por isso fora da lista acima), um par de verdade (a
# pública sai da privada) e diferente de qualquer outro; e o compose do treino entrega a pública à loja e o par ao worker.
pt="$(sed -n 's/^ERP_TREINO_WEB_PUSH_CHAVE_PUBLICA=//p' "$TEMP/treino/segredos/treino.env")"
vt="$(sed -n 's/^ERP_TREINO_WEB_PUSH_CHAVE_PRIVADA=//p' "$TEMP/treino/segredos/treino.env")"
[ "${#vt}" = 43 ] && [ "${#pt}" = 87 ] || falta "ERP_TREINO_WEB_PUSH_CHAVE_*: o treino.sh não criou o par (ou criou com outro tamanho) num treino.env antigo"
if [ "${#vt}" = 43 ]; then
  # "--" antes da chave: a privada é sorteada em base64url e pode começar com "-", que o node leria como opção ("bad
  # option"; CI do PR 381, 22/12/2026).
  derivada="$(node -e 'const e = require("node:crypto").createECDH("prime256v1"); e.setPrivateKey(Buffer.from(process.argv[1], "base64url")); console.log(e.getPublicKey("base64url"))' -- "$vt")"
  [ "$derivada" = "$pt" ] || falta "ERP_TREINO_WEB_PUSH_CHAVE_*: a pública do treino não é a da privada"
fi
[ "$(grep -c "^ERP_TREINO_WEB_PUSH_CHAVE_PRIVADA=" "$TEMP/treino/segredos/treino.env")" = 1 ] || falta "o treino.sh gravou o par do Web Push mais de uma vez"
PATH="$TEMP/bin:$PATH" ERP_RAIZ="$TEMP/treino" bash "$AQUI/treino/treino.sh" atualizar >/dev/null 2>&1 || true
[ "$(sed -n 's/^ERP_TREINO_WEB_PUSH_CHAVE_PRIVADA=//p' "$TEMP/treino/segredos/treino.env")" = "$vt" ] || falta "o treino.sh trocou o par do Web Push do treino num segundo atualizar"
grep -q 'ERP_WEB_PUSH_CHAVE_PUBLICA: ${ERP_TREINO_WEB_PUSH_CHAVE_PUBLICA:-}' "$AQUI/treino/compose.yml" || falta "o compose do treino não entrega a chave pública do Web Push à loja"
grep -q 'ERP_WEB_PUSH_CHAVE_PRIVADA: ${ERP_TREINO_WEB_PUSH_CHAVE_PRIVADA:-}' "$AQUI/treino/compose.yml" || falta "o compose do treino não entrega a chave privada do Web Push ao worker"

if [ "$erros" -gt 0 ]; then
  echo "CONFERÊNCIA DAS VARIÁVEIS FALHOU ($erros). Toda variável nova com \":?\" no compose precisa ser criada pelo"
  echo "atualizar.sh (servidor antigo) e pelo preparar-servidor.sh (servidor novo); no treino, pelo treino.sh"
  echo "(\"também num treino.env antigo\"). Decisão 0067."
  exit 1
fi
echo "ok: toda variável exigida pelos compose da homologação e do treino é criada num servidor antigo e num novo"
