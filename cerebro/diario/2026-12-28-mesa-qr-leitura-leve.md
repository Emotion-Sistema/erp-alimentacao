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
  próprio celular faz aparece na hora (esquece no toque). Lançar e enviar continuam conferindo no banco.
- A rota antiga sem parâmetro continua devolvendo tudo: página aberta antes da troca não quebra.

## O que deu errado ou surpreendeu
- A hipótese de 27/12 (as 10 conexões) não se confirmou.
- Na 1ª rodada depois da correção o teste andou tão rápido que 3 grupos de 12 entraram na mesma mesa no mesmo minuto e o
  limite de entradas por mesa (30/min) barrou: o limite funcionando, o ritmo do teste é que não era real (espera de 30 s
  entre grupos na mesma mesa).
- O CI do PR 678 ficou vermelho no caso 3 do `fila-do-envio.teste.ts` (sem relação com a mesa): no servidor de CI lento, o
  último dos 12 envios na fila da mesma linha do estoque esperou a trava mais que a espera máxima de 3 s (o aviso "trava do
  estoque ocupada além da espera máxima" no registro do job) e recusou com "Toque em Enviar de novo", e o caso só aceitava
  recusa por saldo. O caso mede concorrência, não a espera máxima: fixa a espera no teto (10 s), como o caso 4 já fazia.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
`pagina-publica`, `checklist-pr`.
