#!/usr/bin/env bash
# Atualiza a homologação sozinho (decisão 0014). Roda no servidor a cada minuto (systemd).
# 1. Busca a branch `homologacao` (o GitHub só a avança quando o CI da main passa).
# 2. Se houver versão nova: monta a imagem, copia o banco, aplica as migrações, troca a
#    versão e confere a saúde. 3. Se algo falhar, volta para a versão anterior.
# Migração não é desfeita (são só de adicionar, skill migracao-segura); a cópia do banco
# feita antes fica em /opt/erp/copias para o caso de precisar.
set -euo pipefail
RAIZ="${ERP_RAIZ:-/opt/erp}"
CODIGO="$RAIZ/codigo"
ESTADO="$RAIZ/estado"
SEGREDOS="$RAIZ/segredos/erp.env"
# Cópias do banco têm hash de senha e sessões: só root lê.
umask 077
mkdir -p "$ESTADO"
install -d -m 700 "$RAIZ/copias"

log() { echo "[erp-atualizar] $*"; }

# Trava: uma atualização por vez. Quando o atualizador passa a vez para o da versão nova (processo filho, mais abaixo;
# decisão 0067), o novo herda o descritor 9 já travado e NÃO o reabre: quem passou a vez continua segurando a trava até
# o novo terminar. ERP_ATUALIZADOR_TROCADO sem o descritor 9 aberto (alguém exportou à mão) não vale: é uma execução
# comum. Com o descritor 9 aberto, ele tem de ser o próprio arquivo da trava; se for outro, recusa.
if [ -n "${ERP_ATUALIZADOR_TROCADO:-}" ] && { true >&9; } 2>/dev/null; then
  fd9="$(stat -L -c '%d:%i' "/proc/$$/fd/9" 2>/dev/null || true)"
  trava="$(stat -c '%d:%i' "$ESTADO/trava" 2>/dev/null || true)"
  if [ -z "$fd9" ] || [ "$fd9" != "$trava" ]; then
    log "RECUSADO: ERP_ATUALIZADOR_TROCADO com o descritor 9 fora da trava ($ESTADO/trava)"
    exit 1
  fi
  flock -n 9 || { log "outra atualização em andamento"; exit 0; }
else
  unset ERP_ATUALIZADOR_TROCADO
  exec 9>"$ESTADO/trava"
  flock -n 9 || { log "outra atualização em andamento"; exit 0; }
fi
# Restauração do banco em andamento ou esperando conferência (E22, decisão 0049, B1): não sobe banco (que podia nascer
# vazio), não liga o worker antes da reconciliação, não troca versão. Só o "erp backup proteger" tira a trava.
if [ -f "$ESTADO/restauracao-pendente" ]; then
  log "restauração pendente ($(cat "$ESTADO/restauracao-pendente")): nada a fazer até 'erp backup proteger'"
  exit 0
fi

# Senhas dos papéis do site (E25.2, migração 0052: leitura; E25.3, migração 0053: formulário Para
# empresas): geradas aqui uma vez, se o servidor ainda não tem. Ficam só no arquivo de segredos do
# servidor (só root lê).
senha_do_site_nova=0
for variavel in ERP_SENHA_SITE ERP_SENHA_SITE_ORCAMENTO; do
  if [ -f "$SEGREDOS" ] && ! grep -q "^$variavel=" "$SEGREDOS"; then
    echo "$variavel=$(openssl rand -hex 24)" >> "$SEGREDOS"
    senha_do_site_nova=1
    log "senha $variavel criada"
  fi
done

# Papel da loja pública (E27 parte 3, decisão 0059): só o que a loja online e a mesa usam. Gerada uma vez se o servidor
# ainda não tem; a versão nova cria o papel (papeis.ts, no "migrar") e a loja passa a usá-lo. A versão já no ar continua
# como estava até a troca.
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_SENHA_LOJA=" "$SEGREDOS"; then
  echo "ERP_SENHA_LOJA=$(openssl rand -hex 24)" >> "$SEGREDOS"
  log "senha ERP_SENHA_LOJA criada"
fi
# Papel do totem de autoatendimento (decisão 0066, migrações 0118 e 0120): o aparelho e o próprio pedido (papeis-regras.ts). O mesmo: gerada
# uma vez; a versão nova liga o login do papel (papeis.ts, no "migrar") e sobe o totem com ela.
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_SENHA_TOTEM=" "$SEGREDOS"; then
  echo "ERP_SENHA_TOTEM=$(openssl rand -hex 24)" >> "$SEGREDOS"
  log "senha ERP_SENHA_TOTEM criada"
fi

# Simulador do Pix da loja online (E27, decisão 0057): o segredo só do simulador e o código de teste da homologação,
# gerados uma vez se o servidor ainda não tem.
for variavel in ERP_PIX_SIMULADOR_SEGREDO ERP_PIX_SIMULADOR_CODIGO; do
  if [ -f "$SEGREDOS" ] && ! grep -q "^$variavel=" "$SEGREDOS"; then
    if [ "$variavel" = ERP_PIX_SIMULADOR_SEGREDO ]; then valor=$(openssl rand -hex 32); else valor=$(openssl rand -hex 8); fi
    echo "$variavel=$valor" >> "$SEGREDOS"
    log "$variavel criado"
  fi
done

# Avisos no celular da loja online (E28 parte 3, decisão 0071): o par de chaves do Web Push (VAPID), gerado uma vez se o
# servidor ainda não tem. A privada só vai para o worker; a pública, para a loja (e o navegador). Ficam só no arquivo de
# segredos (só root lê); nada vai para o log. Cópia de infra/homologacao/chaves-web-push.sh (este arquivo roda sozinho).
chaves_web_push() {
  local der
  der="$(mktemp)"
  if ! openssl ecparam -name prime256v1 -genkey -noout -outform DER -out "$der" 2>/dev/null \
     || [ "$(wc -c < "$der")" -ne 121 ] \
     || [ "$(head -c 7 "$der" | od -An -tx1 | tr -d ' \n')" != 30770201010420 ] \
     || [ "$(tail -c +40 "$der" | head -c 18 | od -An -tx1 | tr -d ' \n')" != a00a06082a8648ce3d030107a14403420004 ]; then
    rm -f "$der"
    return 1
  fi
  echo "ERP_WEB_PUSH_CHAVE_PRIVADA=$(tail -c +8 "$der" | head -c 32 | base64 -w0 | tr '+/' '-_' | tr -d '=')"
  echo "ERP_WEB_PUSH_CHAVE_PUBLICA=$(tail -c 65 "$der" | base64 -w0 | tr '+/' '-_' | tr -d '=')"
  rm -f "$der"
}
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_WEB_PUSH_CHAVE_PRIVADA=" "$SEGREDOS"; then
  if par="$(chaves_web_push)"; then
    # Uma pública sozinha (sem a privada) não serve: sai antes de gravar o par novo.
    sed -i '/^ERP_WEB_PUSH_CHAVE_PUBLICA=/d' "$SEGREDOS"
    echo "$par" >> "$SEGREDOS"
    log "chaves do Web Push criadas"
  else
    log "não consegui gerar as chaves do Web Push agora (avisos no celular desligados); tento de novo no próximo minuto"
  fi
  unset par
fi
# Chave própria do Clube E-MOTION (decisão 0072): o CPF do membro, cifrado e resumido só com ela. Gerada uma vez; nunca
# trocar à toa (os CPFs gravados ficariam ilegíveis e o "um CPF por conta" deixaria de reconhecer os antigos).
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_CHAVE_CLUBE=" "$SEGREDOS"; then
  echo "ERP_CHAVE_CLUBE=$(openssl rand -base64 32)" >> "$SEGREDOS"
  log "chave ERP_CHAVE_CLUBE criada"
fi
# Chave própria do código da entrega (E29 parte 2, decisão 0073): na gestão e na loja. Gerada uma vez; trocar só faz os
# códigos das entregas que estão na rua mudarem na página do cliente (o motoboy pede de novo ou o caixa libera).
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_CHAVE_ENTREGA=" "$SEGREDOS"; then
  echo "ERP_CHAVE_ENTREGA=$(openssl rand -base64 32)" >> "$SEGREDOS"
  log "chave ERP_CHAVE_ENTREGA criada"
fi
# Chave própria do link do "Acompanhe" (decisão 0076): na gestão e no totem (o QR da tela final, adendo do totem; o compose
# exige nos dois), nunca na loja. Gerada uma vez;
# trocar só faz os links do dia (QR do comprovante e do totem) deixarem de abrir.
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_CHAVE_ACOMPANHE=" "$SEGREDOS"; then
  echo "ERP_CHAVE_ACOMPANHE=$(openssl rand -base64 32)" >> "$SEGREDOS"
  log "chave ERP_CHAVE_ACOMPANHE criada"
fi
# Chave própria do resumo do IP do "Pagar" da loja online (decisão 0053, B4): só na loja. Gerada uma vez; trocar só faz os
# pedidos de antes, ainda esperando o pagamento, deixarem de contar no teto de pedidos por IP (o de telefone continua).
if [ -f "$SEGREDOS" ] && ! grep -q "^ERP_CHAVE_IP_LOJA=" "$SEGREDOS"; then
  echo "ERP_CHAVE_IP_LOJA=$(openssl rand -base64 32)" >> "$SEGREDOS"
  log "chave ERP_CHAVE_IP_LOJA criada"
fi

# Backup contínuo ligado (E22, decisão 0049): o banco vem com a peça infra/backup/compose.yml. Sem o arquivo, nada muda.
BACKUP_ENV="$RAIZ/segredos/backup.env"
compose() { # compose <versao> <args...>
  local v="$1"; shift
  local arquivos=(-f "$CODIGO/infra/homologacao/compose.yml")
  [ -f "$BACKUP_ENV" ] && arquivos+=(-f "$CODIGO/infra/backup/compose.yml")
  ERP_VERSAO="$v" ERP_BACKUP_ENV="$BACKUP_ENV" docker compose -p erp --env-file "$SEGREDOS" "${arquivos[@]}" "$@"
}

# Sobe os aplicativos (com o Caddy) da versão: subir <versao> <serviços...>. Na troca do Caddy, o compose tira o antigo e
# sobe o novo nas mesmas portas; às vezes a porta ainda está presa por um instante (o Docker recusa com "port is already
# allocated" ou "address already in use"; CI do PR 814, 31/12/2026), e a implantação, ou a volta, parava no meio, com o
# site fora do ar. Só nesse erro: espera 2 s e sobe de novo, até ERP_TENTATIVAS_DA_PORTA vezes (padrão 10, uns 20 s), com
# registro. Qualquer outro erro falha na hora, como antes.
subir() {
  local v="$1" erros n=1 maximo="${ERP_TENTATIVAS_DA_PORTA:-10}"
  shift
  erros="$(mktemp)"
  while :; do
    if compose "$v" up -d --remove-orphans "$@" 2> "$erros"; then
      cat "$erros" >&2
      rm -f "$erros"
      return 0
    fi
    cat "$erros" >&2
    if ! grep -qE 'port is already allocated|address already in use' "$erros"; then
      rm -f "$erros"
      return 1
    fi
    if [ "$n" -ge "$maximo" ]; then
      log "a porta do Caddy continuou presa depois de $maximo tentativas"
      rm -f "$erros"
      return 1
    fi
    log "a porta do Caddy ainda está presa (tentativa $n de $maximo); espero 2 s e subo de novo"
    sleep 2
    n=$((n + 1))
  done
}

# SSH só por chave (ssh-so-chave.sh); um problema nele não para a atualização.
# Fora do servidor (ensaio com ERP_RAIZ) não mexe no SSH da máquina.
if [ -z "${ERP_RAIZ:-}" ]; then
  bash "$CODIGO/infra/homologacao/ssh-so-chave.sh" || log "ajuste do SSH falhou (mensagem acima)"
fi

git -C "$CODIGO" fetch --quiet origin \
  +refs/heads/main:refs/remotes/origin/main +refs/heads/homologacao:refs/remotes/origin/homologacao
novo="$(git -C "$CODIGO" rev-parse refs/remotes/origin/homologacao)"
atual="$(cat "$ESTADO/atual" 2>/dev/null || true)"
# Senha nova com uma versão já no ar: aplica a senha (papeis.ts, no "migrar") e reinicia o site dessa
# versão, para o cardápio não ficar fora do ar até a próxima versão. Falhar aqui não para a atualização.
if [ "$senha_do_site_nova" = 1 ] && [ -n "$atual" ]; then
  if compose "$atual" run --rm migrar && compose "$atual" up -d site; then
    log "site reiniciado com a senha nova"
  else
    log "não consegui aplicar a senha do site agora; a próxima versão aplica"
  fi
fi
[ "$novo" = "$atual" ] && exit 0
if grep -qx "$novo" "$ESTADO/recusadas" 2>/dev/null; then exit 0; fi
# Só implanta o que está na main e só anda para a frente (nunca uma versão mais antiga
# nem um commit empurrado de fora da main).
if ! git -C "$CODIGO" merge-base --is-ancestor "$novo" refs/remotes/origin/main; then
  log "RECUSADA: $novo não está na main"; echo "$novo" >> "$ESTADO/recusadas"; exit 1
fi
if [ -n "$atual" ] && ! git -C "$CODIGO" merge-base --is-ancestor "$atual" "$novo"; then
  log "RECUSADA: $novo não vem depois da versão no ar ($atual)"; echo "$novo" >> "$ESTADO/recusadas"; exit 1
fi

if [ -n "${ERP_ATUALIZADOR_TROCADO:-}" ]; then
  # Este é o atualizador da versão nova, que recebeu a vez (abaixo). A tentativa já foi contada por quem passou a vez.
  if [ "$ERP_ATUALIZADOR_TROCADO" != "$novo" ]; then
    log "a versão da homologação mudou durante a troca do atualizador ($ERP_ATUALIZADOR_TROCADO -> $novo); sigo no próximo minuto"
    exit 0
  fi
  tentativas=$(( $(cat "$ESTADO/tentativas-$novo" 2>/dev/null || echo 1) - 1 ))
else
  tentativas="$(cat "$ESTADO/tentativas-$novo" 2>/dev/null || echo 0)"
  if [ "$tentativas" -ge 3 ]; then
    log "versão $novo falhou 3 vezes; não tento mais (erp atualizar --de-novo para tentar)"
    echo "$novo" >> "$ESTADO/recusadas"
    exit 1
  fi
  echo $((tentativas + 1)) > "$ESTADO/tentativas-$novo"

  # O ATUALIZADOR DA VERSÃO NOVA FAZ A IMPLANTAÇÃO (decisão 0067). Antes, só se trocava DEPOIS de uma implantação dar
  # certo: se a versão nova exigisse algo que só o atualizador novo cria (uma senha no erp.env, por exemplo), a
  # implantação falhava e o atualizador nunca era trocado (homologação presa em 93bf440 de 10/12 a 16/12).
  # Só chega aqui um commit que já passou por "está na main" e "vem depois da versão no ar" (acima).
  # O de /opt/erp/bin continua o mesmo até a versão nova subir (troca no fim do arquivo): se o novo tiver defeito, o
  # instalado, que funciona, segue no comando e passa a vez ao da versão seguinte quando ela chegar.
  candidato="$ESTADO/atualizar-da-versao-nova.sh"
  rm -f "$candidato.tmp"
  if ! git -C "$CODIGO" show "$novo:infra/homologacao/atualizar.sh" > "$candidato.tmp" 2>/dev/null; then
    log "a versão $novo não tem infra/homologacao/atualizar.sh; sigo com o atualizador atual"
  elif cmp -s "$candidato.tmp" "${BASH_SOURCE[0]}"; then
    : # o mesmo que está rodando: nada a trocar
  elif ! bash -n "$candidato.tmp"; then
    log "o atualizar.sh da versão $novo tem erro de sintaxe; sigo com o atualizador atual"
  else
    chmod 700 "$candidato.tmp"
    mv -f "$candidato.tmp" "$candidato"
    log "o atualizador da versão $novo é diferente do atual: passo a vez para ele antes de implantar"
    # Uma vez só: o novo vê ERP_ATUALIZADOR_TROCADO e não passa a vez de novo (e se compara com ele mesmo, igual).
    # Roda como processo filho, não com exec: este espera, segurando a trava (o descritor 9 vai junto para o filho), e
    # confere o resultado. Se o novo sair com erro e a versão no ar continuar a anterior, ele pode ter parado no meio
    # (por exemplo, um erro de lógica depois de subir os aplicativos novos, sem a conferência de saúde): este volta a
    # versão anterior, como o voltar() faz. A tentativa já foi contada acima; aqui não conta de novo.
    resultado=0
    ERP_ATUALIZADOR_TROCADO="$novo" bash "$candidato" || resultado=$?
    if [ "$resultado" != 0 ] && [ -n "$atual" ] && [ "$(cat "$ESTADO/atual" 2>/dev/null || true)" = "$atual" ]; then
      log "o atualizador da versão $novo saiu com erro ($resultado) e a versão no ar continua $atual: confiro a volta"
      git -C "$CODIGO" checkout --quiet --force --detach "$atual" || log "não consegui voltar o código para $atual"
      subir "$atual" gestao loja site worker caddy || log "não consegui voltar; veja erp registros"
    fi
    exit "$resultado"
  fi
  rm -f "$candidato.tmp"
fi

log "versão nova $novo (no ar: ${atual:-nenhuma}; tentativa $((tentativas + 1)) de 3)"
git -C "$CODIGO" checkout --quiet --force --detach "$novo"

voltar() {
  local motivo="$1"
  log "FALHOU: $motivo"
  echo "$novo" >> "$ESTADO/recusadas"
  if [ -n "$atual" ]; then
    log "voltando para $atual"
    git -C "$CODIGO" checkout --quiet --force --detach "$atual"
    subir "$atual" gestao loja site worker caddy || log "não consegui voltar; veja erp registros"
  fi
  exit 1
}

# Montar a imagem pode falhar por rede: aí tenta de novo no próximo minuto (até 3 vezes).
# ERP_CA_EXTRA: só em rede com proxy de certificado próprio (ensaio na sessão do Claude).
extra=()
if [ -n "${ERP_CA_EXTRA:-}" ]; then
  extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
fi
if ! docker build --quiet "${extra[@]}" -t "erp-app:$novo" -f "$CODIGO/infra/homologacao/Dockerfile" "$CODIGO" >/dev/null; then
  log "a montagem da imagem falhou (tentativa $((tentativas + 1)) de 3)"
  [ -n "$atual" ] && git -C "$CODIGO" checkout --quiet --force --detach "$atual"
  exit 1
fi
# Banco com o pgBackRest (só com o backup ligado). Em cache, leva segundos; muda só se o Dockerfile mudar.
if [ -f "$BACKUP_ENV" ] && ! docker build --quiet "${extra[@]}" -t erp-banco:16 -f "$CODIGO/infra/backup/Dockerfile" "$CODIGO/infra/backup" >/dev/null; then
  log "a montagem da imagem do banco falhou (tentativa $((tentativas + 1)) de 3)"
  [ -n "$atual" ] && git -C "$CODIGO" checkout --quiet --force --detach "$atual"
  exit 1
fi

compose "$novo" up -d --wait banco || voltar "o banco não subiu"
if [ -n "$atual" ]; then
  copia="$RAIZ/copias/antes-$(date +%Y%m%d-%H%M%S)-${novo:0:12}.dump"
  compose "$novo" exec -T banco pg_dump -U postgres -Fc erp > "$copia" || voltar "cópia do banco antes de migrar"
  ls -1t "$RAIZ"/copias/*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f
fi

compose "$novo" run --rm migrar || voltar "migrações"
# A unidade do servidor do totem (decisão 0066; 3ª revisão do PR T2a, BAIXO 7): a do erp.env, se o responsável a pôs lá; senão,
# a única unidade da casa. Nenhuma ainda (antes do primeiro acesso): vazia, e o totem atende pela unidade do próprio aparelho.
# Mais de uma: para aqui (não dá para adivinhar), e a mensagem diz o que pôr no erp.env. O totem confere na partida que ela
# existe (instrumentation.ts): se não existe, ele não sobe e a saúde, abaixo, pede a volta.
if ! grep -q "^ERP_TOTEM_UNIDADE=" "$SEGREDOS" 2>/dev/null; then
  unidades="$(compose "$novo" exec -T banco psql -U postgres -d erp -Atc "SELECT count(*) || ' ' || coalesce(min(id), 0) FROM unidade")" || voltar "contar as unidades (a do totem)"
  read -r quantas primeira <<< "$unidades"
  case "$quantas" in
    0) export ERP_TOTEM_UNIDADE="" ;;
    1) export ERP_TOTEM_UNIDADE="$primeira" ;;
    *) voltar "há $quantas unidades: ponha ERP_TOTEM_UNIDADE=<número da unidade do totem> em $SEGREDOS" ;;
  esac
fi
# O totem (decisão 0066) só aqui, na versão nova (o compose dela é o deste atualizador). Na volta (acima), a lista fica sem
# ele: o Caddy o traz junto (depends_on) quando a versão anterior o tem.
subir "$novo" gestao loja site totem worker caddy || voltar "subir os aplicativos"

# Saúde: a gestão responde com a versão nova e conversa com o banco; loja, site e totem respondem.
ok=0
for _ in $(seq 1 60); do
  if compose "$novo" exec -T gestao node -e '
      fetch("http://127.0.0.1:3000/api/saude").then(r => r.json())
        .then(j => process.exit(j.ok && j.versao === process.env.ERP_VERSAO ? 0 : 1))
        .catch(() => process.exit(1))' 2>/dev/null \
    && compose "$novo" exec -T loja node -e 'fetch("http://127.0.0.1:3001/").then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null \
    && compose "$novo" exec -T site node -e 'fetch("http://127.0.0.1:3002/").then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null \
    && compose "$novo" exec -T totem node -e 'fetch("http://127.0.0.1:3003/").then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null; then
    ok=1; break
  fi
  sleep 2
done
[ "$ok" = 1 ] || voltar "saúde dos aplicativos"
# Worker conferido duas vezes: um worker que reinicia em laço pode parecer de pé num instante.
compose "$novo" ps --status running --services | grep -qx worker || voltar "worker não ficou de pé"
sleep 10
compose "$novo" ps --status running --services | grep -qx worker || voltar "worker não ficou de pé"
reinicios="$(docker inspect -f '{{.RestartCount}}' "$(compose "$novo" ps -q worker)" 2>/dev/null || echo 0)"
[ "$reinicios" = 0 ] || voltar "worker reiniciou $reinicios vezes"

[ -n "$atual" ] && echo "$atual" > "$ESTADO/anterior"
echo "$novo" > "$ESTADO/atual"
# A contagem desta e as que sobraram de versões que não subiram (a homologação só anda para a frente: não voltam).
rm -f "$ESTADO"/tentativas-*
# A versão nova subiu: o atualizador dela passa a ser o instalado (troca atômica: a execução de agora não é afetada).
# Só troca se o script novo for bash válido; o anterior fica guardado. O comando erp também só troca aqui, com a
# versão já no ar: ele usa o compose da versão no ar, e um erp novo com a versão velha poderia não combinar.
rm -f "$ESTADO/atualizar-da-versao-nova.sh"
if bash -n "$CODIGO/infra/homologacao/atualizar.sh"; then
  cp -f "$RAIZ/bin/atualizar.sh" "$RAIZ/bin/atualizar.sh.anterior" 2>/dev/null || true
  install -m 755 "$CODIGO/infra/homologacao/atualizar.sh" "$RAIZ/bin/atualizar.sh.novo" && mv -f "$RAIZ/bin/atualizar.sh.novo" "$RAIZ/bin/atualizar.sh"
else
  log "atualizar.sh novo com erro de sintaxe; mantive o anterior"
fi
install -m 755 "$CODIGO/infra/homologacao/erp" "${ERP_BIN:-/usr/local/bin}/erp.novo" && mv -f "${ERP_BIN:-/usr/local/bin}/erp.novo" "${ERP_BIN:-/usr/local/bin}/erp"
# Guarda as 3 imagens mais recentes (para voltar rápido) e limpa o resto.
docker image ls erp-app --format '{{.Tag}}' | grep -vx -e "$novo" -e "${atual:-x}" | tail -n +2 | sed 's/^/erp-app:/' | xargs -r docker image rm >/dev/null 2>&1 || true
docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
log "no ar: $novo"
