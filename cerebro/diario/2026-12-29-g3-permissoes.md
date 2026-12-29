# 29/12/2026: permissões, quatro pendências (grupo 3)

Branch `fix/g3-permissoes`, um PR só, migração 0176.

## O que foi feito
- **Item 5, contador sozinho no banco (migração 0176).** Gatilho `usuario_perfil_contador_sozinho` em `usuario_perfil`
  (INSERT e UPDATE de pessoa, cargo ou `removido_em`, quando a linha fica vigente): o cargo de contador não fica junto
  com outro cargo, nos dois sentidos, em qualquer unidade. Trava a linha da pessoa antes de contar (corrida). Não muda
  nenhuma linha: o dado antigo continua como está. Pendência do diário de 26/12 (funcionario-financeiro-contador) fechada.
  Testes em `funcionario-financeiro-contador.teste.ts` (INSERT dos dois lados, outra unidade, UPDATE, histórico, corrida)
  e `packages/banco/testes/migracao-0176.teste.ts` (ida, volta e ida).
- **Item 15, quarentena na tela Funcionários.** `quarentenaDeQuemVe` (domínio) diz à página se quem vê está em
  quarentena (sócio investidor ou Programador novo). A gaveta esconde Dar cargo, Tirar, Desligar, código e segundo fator
  de quem é sócio ou Programador (mostra a frase da quarentena), a senha nova de qualquer pessoa, e o cargo de
  Programador para o sócio investidor em quarentena (gaveta e cadastro). Decisão 0011 atualizada.
- **Item 4, matriz da API como `erp_app`.** `matriz-api.teste.ts` passa as rotas para uma conexão no papel `erp_app`
  (`bancoDoPapel`) e confere que é esse papel. Cobre login, sessão, auditoria, leituras e o que roda antes da validação;
  NÃO cobre as gravações (a matriz para na validação, antes do SQL: o revisor provou com um DELETE plantado). A pendência
  continua aberta na 0014 (próximo passo: rodar no `erp_app` os testes que gravam de verdade). O `bancoDoPapel` agora
  tira o TEMP do PUBLIC no banco, como a implantação.
- **Item 16, tempo do login.** Medido: diferença de 2 a 3 ms (porta pública; o login inexistente é o mais lento),
  menor que a variação da própria resposta (9 a 19 ms entre quartis), e de fora há no máximo 50 tentativas por dia por
  login. Risco baixo (somando muitos dias, em teoria daria para separar; no máximo revela que um login existe); nada
  mudou no código. Números (e a medição do revisor) na decisão 0011, "Limites conhecidos", que também corrige: pela porta
  pública o login que existe e o que não existe respondem igual (4 recusas e depois "bloqueado").

## O que deu errado ou surpreendeu
- Vários testes gravavam o "dado antigo" (contador com outro cargo) direto no banco. Agora passam por
  `cargoDeDadoAntigo` (apoio.ts), que desliga a trava só dentro da própria transação (dono da tabela). O teste de tela
  `desconto-funcionario-api.teste.ts` também usa o helper; o de tela `matricula.spec.ts` repete o mesmo num comando só
  do psql (não tem a conexão `Banco` que o helper recebe).

## Pendente
- O teste de tela novo (`funcionarios.spec.ts`, quarentena) só roda no CI (não rodei o Playwright aqui).

## Skills usadas
- `matriz-de-permissoes`, `migracao-segura`, `tela-da-gestao`, `checklist-pr`.
