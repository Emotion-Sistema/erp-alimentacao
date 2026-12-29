# 2026-12-29: teste da sequência da senha (acompanhe-avisos x senha-do-balcao)

- Assunto: falha de teste achada pelo revisor na `main` (3f4ff019). Branch `fix/teste-senha-sequencia`. Nada publicado.

## O que foi pedido
Achar a causa de `senha-do-balcao.teste.ts` (3 testes) cair quando `acompanhe-avisos.teste.ts` roda antes, no mesmo banco
(`--sequence.seed=1` com só os dois arquivos), e corrigir sem esconder.

## O que foi achado
- Defeito do TESTE, não do sistema. O `acompanhe-avisos` (link vencido) empurrava a senha de um pedido para ontem por fora dos
  gatilhos (`session_replication_role = replica`): ficava um buraco na sequência de hoje (o 13) e um número solto na de ontem
  sem contador. O `senha-do-balcao` confere o dia inteiro "de 1 até o contador, sem buraco" e caía (os 3 testes, inclusive o da
  meia-noite, que usa o dia de ontem: `[1, 13]`).
- Na loja isso não acontece: `pedido_senha` é imutável (gatilho `pedido_senha_imutavel`, migração 0123); o dia da senha nunca muda.
- O `painel-fila` faz algo parecido, mas num banco só dele (`abrirBancoSoDoTeste`): não atrapalha.

## O que foi feito
- O teste do link vencido não mexe mais na senha: a senha fica como o sistema a deu, e só no teste a unidade vai para um fuso
  em que agora é meio-dia do dia seguinte ao da senha (volta no `finally`). Uma conferência garante que o relógio da loja
  marcou o dia seguinte. Sabotagem: sem a troca do fuso, o teste fica vermelho (não chega a "venceu").
- Prova: seed=1 falhava antes e passa depois; seeds 2, 3, 7, 42 e 2026 passam; os 9 arquivos de senha/acompanhe juntos
  passam com seeds 1 e 5. PostgreSQL próprio na porta 5781 (parado e apagado no fim).

## Pendências
- Nenhuma.
