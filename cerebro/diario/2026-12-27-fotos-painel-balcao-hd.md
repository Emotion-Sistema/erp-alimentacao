# 27/12/2026: fotos do painel, "balcão na TV hd-1280x720" (só com FOTOS_TOTEM)

- Falhava na main: a 052 nunca chegava ao "Pronto". Causa no TESTE, não na tela: o roteiro de exemplo da TV conta da hora em que a
  fonte nasce (no efeito, depois que a página monta), e o teste avançava o relógio 118 s logo depois do `goto`, antes de a fonte
  existir. O roteiro começava depois do salto (na foto do erro: 19:32, só 047 pronta e 048/049 preparando). O teste "balcão e som"
  não tinha o problema porque espera o botão "Ligar som" antes de avançar. Não conferi qual PR deixou a montagem mais lenta
  (suspeita: o 647, que aumentou o Painel); a corrida existia desde o 613.
- Correção: espera a 048 na fila antes do salto. A tela em 1280x720 está certa (foto olhada: nada cortado nem sobreposto). Não há
  foto de referência no repositório (o spec só grava as fotos na pasta pedida).
- Prova: spec inteiro com FOTOS_TOTEM, 16 de 16; os dois tamanhos de TV 3 vezes seguidas, 6 de 6.
