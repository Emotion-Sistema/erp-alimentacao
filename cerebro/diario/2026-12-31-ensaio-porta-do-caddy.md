# 31/12/2026: a porta do Caddy presa na troca (`fix/ensaio-porta-do-caddy`)

Pedido do coordenador, depois da falha do "Ensaio da homologação (Docker)" no CI do PR 814 (head 25388335).

- **A falha no CI:** a versão nova subiu os aplicativos, mas, ao trocar o Caddy, o Docker recusou com `Bind for :::43505
  failed: port is already allocated`. O atualizador voltou e a volta também parou ("não consegui voltar"). Na main, o mesmo
  ensaio vinha passando.
- **Causa:**
  - o ensaio sorteava as portas do Caddy com `bind` na porta 0, que dá uma porta da faixa de saída do sistema
    (`ip_local_port_range`, 32768 a 60999 no CI). É a mesma faixa das conexões de saída e das portas que o Docker sorteia,
    então entre o sorteio e a troca do Caddy outra coisa podia pegar a porta;
  - o atualizador também não tinha folga nenhuma: uma porta presa por um instante na troca parava a implantação. No
    servidor de verdade, a mesma corrida pode travar uma atualização.
- **Reproduzida:** o ensaio ganhou o passo 5. O "docker" de mentira tira o Caddy antigo e prende a porta HTTPS por 6 s com um
  contêiner à parte, antes de o compose subir o novo. Com o atualizador de antes, caiu com o mesmo erro do CI
  (`port is already allocated`) e "FALHOU: subir os aplicativos".
- **Correções:**
  - **ensaio:** `porta_livre` sorteia abaixo do início da faixa de saída (lida em `/proc/sys/net/ipv4/ip_local_port_range`).
    A porta tem de estar livre em TCP e UDP, e a HTTPS nunca repete a HTTP;
  - **atualizador** (`atualizar.sh`): a função `subir` é usada na implantação e nas duas voltas. Só no erro de porta presa,
    ela espera 2 s e sobe de novo, até 10 vezes (uns 20 s), registrando "a porta do Caddy ainda está presa (tentativa N de
    10)". Qualquer outro erro falha na hora, como antes.
- **Verificação:**
  - com a correção, o ensaio inteiro passou; no passo 5, a porta presa custou 2 tentativas e a versão subiu com o Caddy de pé;
  - sabotagem: com `subir` sem reconhecer o erro, o passo 5 caiu de novo;
  - a conferência rápida do atualizador (`conferir-atualizador.sh`) e o shellcheck do CI também passaram.
- **Fora do PR:** o `ensaio-local.sh` e o ensaio do backup (`infra/backup/ensaio/comum-ensaio.sh`) têm o mesmo `porta_livre`
  antigo, mas não trocam o Caddy. Ficaram como estavam.
