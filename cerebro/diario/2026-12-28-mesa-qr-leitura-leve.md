# 2026-12-28: G2 no 5x, a leitura da mesa pelo QR

- Assunto da sessão: o G2 do teste de carga no 5x (leitura da mesa p95 2,3 s em 27/12), a pedido do coordenador.
- Branch / PR: `fix/mesa-qr-leitura-leve`. Sem migração, sem permissão nova, sem hipótese nova.

## O que foi pedido
Achar a causa medindo (só o cenário c a 5x), corrigir de preferência sem aumentar o pool, medir de novo e registrar.

## O que foi feito
- Medido: o pool não era o limite (média 1,6 de 10 conexões ativas); a CPU do PostgreSQL estava em ~300% de 400%. Cada
  leitura fazia ~38 consultas, 21 só para montar a comanda, que é a mesma para todos os celulares dela (12 por comanda no 5x).
- Corrigido: a comanda montada fica até 2 s na memória da loja, uma por comanda (o toque do celular a esquece); a leitura leve
  `?cardapio=0` a cada 2 s e o cardápio inteiro a cada 30 s na página. O script de carga lê igual e espaça os grupos na mesa.
- Resultado no 5x: leitura p95 2,3 a 3,7 s → 142 ms; CPU do PostgreSQL 298% → 159%. Seção 8 de
  `docs/portao3/carga-2026-12-27.md`.

## O que foi decidido (e por quê)
- Prazo da comanda 2 s (o mesmo ritmo da página): o que o atendente e a cozinha mudam aparece em até 2 s a mais; o que o
  próprio celular faz aparece na hora (esquece no toque). Marcar confere o que impede a venda (acabou, pausa, horário); o saldo, o envio do atendente.
- A rota antiga sem parâmetro continua devolvendo tudo: página aberta antes da troca não quebra.

## Riscos aceitos (revisão do PR 678)
- L2: preço novo do cardápio pode levar até ~35 s para aparecer na página (30 s do cardápio + 5 s da memória do servidor). Na
  comanda o preço novo já aparece antes do envio (a comanda calcula o preço do que ainda não foi), e o que vale é o do envio.
- Depois de um toque recusado (item que acabou), a página pede o cardápio de novo, mas ele vem da memória do servidor (até
  5 s): por esse tempo o item ainda pode aparecer como disponível (o toque continua recusado).
- Clube na mesa: por até 2 s depois de o atendente enviar, o item recém-enviado ainda aparece como "não foi" com o preço
  cheio, e o desconto do envio aparece na leitura seguinte. Nunca conta duas vezes; só a conta dividida somava (B1, corrigido).

## O que deu errado ou surpreendeu
- A hipótese de 27/12 (as 10 conexões) não se confirmou.
- Na 1ª rodada depois da correção o teste andou tão rápido que 3 grupos de 12 entraram na mesma mesa no mesmo minuto e o
  limite de entradas por mesa (30/min) barrou: o limite funcionando, o ritmo do teste é que não era real (espera de 30 s
  entre grupos na mesma mesa).
- O CI do PR 678 ficou vermelho no caso 3 do `fila-do-envio.teste.ts` (sem relação com a mesa). **Causa não encontrada.**
  Fatos do job 161923718179: quem esperou a trava do estoque os 3,0 s da espera máxima foi um envio da PRIMEIRA leva (a
  espera começou menos de 0,5 s depois do início do caso); o caso inteiro levou 3,77 s; 1 recusa só por isso
  ("Toque em Enviar de novo"); nenhum deadlock. O revisor não reproduziu em 230 rodadas (CPU cheia, VACUUM); eu também
  não. (A 1ª explicação, "CI lento, o último da fila esperou", não batia com o registro e foi retirada.) O caso mede
  concorrência, não a espera máxima: fica com a espera no teto (10 s), como o caso 4, mas agora mede a maior espera por
  trava e, acima de 2 s, escreve na saída quem segurava a trava (`pg_blocking_pids`, `pg_stat_activity`); se uma recusa não
  for por saldo, a falha traz esse retrato. Se aparecer de novo no CI, o retrato diz quem era.
- Revisão do PR 678 (B1): com a conta dividida, o "meu total" somava a parte da pessoa (lida na hora, com o item já
  enviado) ao "ainda não foi" da comanda guardada (o item ainda como não enviado): R$ 75 numa conta de R$ 50. Agora, com
  divisão, a comanda é montada na hora (o mesmo retrato da conta). Teste com a memória quente e sabotagem vermelha.
- Revisão (L4): testes com a memória quente para celular tirado, comanda paga e comanda cancelada (sabotagens vermelhas).

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
`pagina-publica`, `checklist-pr`.
