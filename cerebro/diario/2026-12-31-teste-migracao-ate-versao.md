# 31/12/2026: testes de migração só até a própria versão

- Assunto da sessão: os testes de migração ficavam mais lentos a cada PR (o PR 789 subiu o limite da 0120 e da 0151 para 180 s).
- Branch / PR: `fix/teste-migracao-ate-versao`.

## O que foi feito
- `migrarAteDeTeste(url, versao)` em `packages/banco/src/migrar.ts`, só para testes. É o executor de sempre com a lista cortada
  até a versão, e recusa banco que não termina em `_teste`. Não entra no índice do pacote, na linha de comando, no servidor nem
  no worker. O `migrar` de produção continua aplicando todas. `recriarBancoDeTeste(url, ate)` aceita o corte.
- `bancoDaMigracao` (`packages/banco/testes/apoio.ts`):
  - o banco começa em "antes da NNNN";
  - a ida aplica SÓ a NNNN, e a volta desfaz só ela;
  - a lista `depois` saiu.
- O preparo escolhe o caminho mais curto:
  - do zero, aplicando só as de antes (no máximo uns 2,5 s);
  - ou a cópia do molde, desfazendo as de depois (bom só para as mais novas).
  - Medido em 31/12: aplicar custa ~10 ms por migração; desfazer, ~100 ms.
- Ajustes nos testes:
  - os 11 testes de migração com preparo próprio passaram a ir só até antes da sua;
  - o teste da 0080 (`funcionario-desconto.teste.ts`) também;
  - 7 testes conferiam o efeito de migrações de depois (0096, 0097, 0100, 0110, 0112, 0113, e a 0098 pelo aceite). Agora conferem só o da própria.
- Ficam com todas as migrações, de propósito, só onde precisam: o teste do dono sem superusuário (0149) e as permissões da
  implantação (0123). Nos dois, `PERMISSOES_DAS_TABELAS` cita tabelas de migrações de depois.
- Os limites explícitos saíram dos testes que agora levam menos de 5 s. Ficaram só nos que esperam travas de propósito ou passam de 5 s.

## Medidas (mesma máquina, PostgreSQL só desta obra)
- Os 105 arquivos de migração: 1.418 s antes, 160 s depois (cerca de 9 vezes menos).
  - 0120: 10,8 s -> 0,7 s;
  - 0151: 15,8 s -> 0,7 s;
  - 0081: 26,8 s -> 0,7 s;
  - 0149: 59,9 s -> 14,5 s.
- O teste da 0080 (`funcionario-desconto.teste.ts`): 105 s -> 1,9 s.
- A pasta `packages/banco/testes` inteira: 257 testes passaram.

## Sabotagens
- O `migrar` de produção cortando a lista (até a 0200): o teste novo `migrar-ate-de-teste.teste.ts` fica vermelho.
- A linha de comando usando o corte: o mesmo teste fica vermelho (ele procura o nome fora dos testes).

## O que ficou pendente
- O PR 789 (aberto) sobe para 180 s o limite da 0120 e da 0151; com esta mudança, os dois levam menos de 1 s.
