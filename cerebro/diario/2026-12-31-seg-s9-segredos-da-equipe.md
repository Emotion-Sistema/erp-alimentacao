# 2026-12-31: os segredos da equipe e dos resumos só para quem precisa (Segurança S9)

- Assunto: a revisão do PR 775 viu que o `erp_worker` lia `usuario` inteira (senha, código de entrada, segundo fator). Pedido:
  cada papel só com as colunas que o código dele lê; o mesmo em outras tabelas com segredo.
- Branch: `fix/seg-s9-colunas-de-usuario`. Sem migração (as permissões estão em `papeis-regras.ts`, reaplicadas a cada
  implantação); a 0225 ficou livre e não foi usada.

## O que foi feito
- Worker: de `usuario` só id, nome, login e ativo, sem gravar; fora do SELECT dele os segredos de outras 11 tabelas
  (`SEGREDOS_FORA_DO_WORKER`).
- Loja e totem já liam só id, nome e ativo; os papéis do site, nada (conferido).
- Adendo S9 na decisão 0011.

## Testes
- `papeis-segredos.teste.ts` (5), coluna por coluna; o ensaio da homologação confere o mesmo.
- 129 arquivos com o papel do worker: 1504 testes verdes. 4 sabotagens vermelhas.

## Pendências
- PR depois do S8d (fila: S8c, S8d, S9, S8e, S7b, S7c, S7d).
