#!/usr/bin/env bash
# Par de chaves do Web Push (VAPID, RFC 8292) dos avisos no celular da loja online (E28 parte 3, decisão 0071), só com o
# openssl, sem ninguém digitar nada. Escreve DUAS linhas para o arquivo de segredos (nunca para a tela nem para o log):
#   ERP_WEB_PUSH_CHAVE_PRIVADA=<32 bytes em base64url>   (só o worker recebe)
#   ERP_WEB_PUSH_CHAVE_PUBLICA=<65 bytes em base64url>   (a loja recebe e mostra ao navegador)
# A chave sai do formato SEC1 do openssl (121 bytes para a curva P-256): cabeçalho fixo, a privada, o nome da curva e a
# pública. Se o formato não for exatamente esse, não escreve nada e devolve erro (quem chama tenta de novo depois).
# O atualizar.sh tem uma cópia desta função (ele roda copiado para /opt/erp/bin, sem o resto do repositório).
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
