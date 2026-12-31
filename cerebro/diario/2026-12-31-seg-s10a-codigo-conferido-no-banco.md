# 2026-12-31: o banco confere o código de entrada da conta (Segurança S10a)

- Assunto: M1 da revisão do PR 470. A loja gravava e reabria `cliente_codigo` e entrava na conta de qualquer cliente pelo
  número da linha do código. Opção 1 aprovada pelo coordenador, em 2 PRs: S10a (o banco confere) e S10b (o worker sorteia e
  envia).
- Branch: `fix/seg-s10a-codigo-conferido-no-banco`. Migração 0233.

## O que foi feito
- `loja_conta_entrar` com o código em texto: resumo, as 2 vagas, os 5 erros no próprio código e o uso marcado, tudo no banco.
- A loja sem nenhuma permissão em `cliente_codigo`, só pelas funções estreitas (gravar, não saiu, do aparelho, da conta
  apagada).
- Adendo S10a na decisão 0059 e a ordem da 0233 na skill `publicar`.

## Testes
- `loja-codigo-conferido-no-banco.teste.ts` (6) e `migracao-0233.teste.ts`. 6 sabotagens vermelhas.
- Ajustados: `loja-dados-pessoais`, `loja-papel`, `migracao-0133`, `migracao-0203`.

## Limite e pendências
- Opção b: com um código válido, o "Entrar" ainda diz se o e-mail precisa de cadastro. Fecha na S10b, que traz o teste de que a
  loja não consegue mais perguntar. O e-mail real não pode ser ligado antes da S10b.
