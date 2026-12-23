# 23/12/2026: guia de testes e pessoas de teste

- PR 381 (Clube parte 3, pontos) juntado na main (28b517c) depois de 2 rodadas do revisor. Migração 0094; a 0093 não
  usar; a próxima livre é a 0095.
- H36 a H43 aprovadas pelo responsável ("todas OK", 22/12). O registro na 0072 e o texto novo do cancelamento (H40:
  "...e que ainda não venceram...") entram no PR do Clube parte 4.
- Clube parte 4 (prêmios, resgate e presentes automáticos) em construção na `feat/s12-clube-p4`, com a migração 0095.
- Guia de testes (HTML e PDF) para o responsável: 58 tarefas abertas, grupos A a E, com fotos das telas reais e dados
  fictícios. Página privada: https://claude.ai/artifact/Dc7znbeD2mLtwGRpcFDPGw. Os scripts do guia ficaram só na área
  temporária da sessão, fora do repositório: quem precisar do guia refaz os scripts ou os traz para `scripts/` se o
  responsável pedir.
- Decisão reafirmada: na homologação só CPFs de teste; o CPF real dos funcionários entra só depois do "Publique tudo".
- Pessoas de teste: uma por cargo na homologação ("Teste <cargo>", login "teste.<cargo>", senha combinada com ele, fora do cérebro). A sessão
  não alcança o servidor, então o comando `erp pessoas-de-teste` está sendo feito na `feat/pessoas-de-teste`: revisor,
  main e depois o responsável roda uma vez no terminal do servidor.
- PR 382 (skill `publicar` sem a trava do Clube) juntado na main (d9be5ed, 22/12).
