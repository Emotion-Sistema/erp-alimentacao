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

## Em que condição foi medido (revisão do PR 794, L6)
- Mesma máquina da sessão na nuvem: 4 processadores e 16 GB, sem swap, dividida com outras obras ao mesmo tempo.
- PostgreSQL 16 só desta obra (porta própria, senha scram), sem outro teste nele. Um arquivo por vez (`fileParallelism: false`).
- Comando: `pnpm teste packages/banco/testes/migracao-` com `--reporter=json`. O número é a SOMA do tempo de cada arquivo
  (início ao fim do arquivo, com o preparo), não o relógio da rodada.
- Antes: 1.418 s (31/12, 07h56 às 08h31 UTC, carga média de 4,5 a 7,6). Depois: 160 s (08h40 às 08h48, carga de 4,1 a 6,4).
- Medida de novo depois dos leves da revisão (11h17 às 11h27, carga de 6,0 a 7,2): 208,5 s nos 106 arquivos. A diferença
  para os 160 s é a máquina mais cheia e o arquivo novo das permissões com todas as migrações.

## Sabotagens
- O `migrar` de produção cortando a lista (até a 0200): o teste novo `migrar-ate-de-teste.teste.ts` fica vermelho.
- A linha de comando usando o corte: o mesmo teste fica vermelho (ele procura o nome fora dos testes).

## O que ficou pendente
- O PR 789 (aberto) sobe para 180 s o limite da 0120 e da 0151; com esta mudança, os dois levam menos de 1 s.

## Revisão do PR 794 (aprovado, sem bloqueante; leves L1 a L6)
- **L1:** teste novo `permissoes-com-todas-as-migracoes.teste.ts`. Começa antes da 0097 com as permissões largas de antes e
  aplica todas as migrações (o `migrar` de produção), sem rodar `permissoesDaLoja()`. Confere que ninguém insere o membro
  nem o cadastro direto e que a loja não tem UPDATE em `clube_membro_dados` (o que o teste antigo da 0097 pegava, pela 0133).
  - Sabotagem (a 0133 sem tirar `clube_membro_dados` da loja): vermelho.
- **L2:** a 0151 confere de novo `clube_premios_do_dono` e `clube_dono_app_do_item`.
- **L3:** a skill `migracao-segura` diz que o teste de cada migração grava dados fictícios antes da ida.
- **L4:** corrigidos os comentários que falavam das migrações de depois:
  - os que o revisor listou (0081, 0084, 0085, 0090, 0102, 0105, 0110, 0111, 0113);
  - e os do mesmo tipo em outros 21 arquivos.
- **L5:** `migrarAteDeTeste` confere o NOME do banco (`nomeDoBancoNaUrl`), não a URL inteira.
  - Teste com `?application_name=x_teste` e `?options=...x_teste`.
  - Sabotagem (a guarda antiga, pela URL): vermelho.
  - Conferido: o `recriarBancoDeTeste` olha a URL inteira, mas o passo seguinte (`criarBancoSeFaltar`) confere o nome e
    recusa. Não mudei.
- **L6:** a condição da medida, acima.
- Pasta `packages/banco/testes` inteira mais o `funcionario-desconto`: 264 testes passaram.
