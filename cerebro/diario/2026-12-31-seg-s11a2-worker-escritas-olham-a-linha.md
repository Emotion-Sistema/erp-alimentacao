# 2026-12-31: as escritas que sobraram ao worker olham a linha (Segurança S11a-2)

- Assunto: pontos da revisão do PR 796 (S11a). Branch `fix/seg-s11a2-worker-gatilhos`, migração 0235.

## O que foi feito
- Migração 0235: três gatilhos só para o `erp_worker`:
  - `cliente_codigo`: apaga só o código de mais de um dia;
  - `loja_codigo_funcionario`: só "vencido", do código que já venceu;
  - `mesa_sessao_evento`: só "enviado", do autor técnico, na rodada mandada nesta transação.
- `clube_entradas_vencer` e `pedido_item_para_quem_limpar` com o prazo mínimo de 30 dias dentro da função.
- L1: `PADRAO_DAS_FUNCOES_NOVAS` (papeis-regras.ts, usado pelo papeis.ts) sem o worker, e com o REVOKE para o servidor que já
  tinha a regra antiga.
- L2: a regra invertida das funções vale também para as procedures (`ON ROUTINE`).
- `loginDoWorker` em `packages/dominio/testes/apoio.ts`: o worker com o login de verdade nos testes (sem SET ROLE).
- Adendo S11a-2 na decisão 0011; o ensaio confere os gatilhos, o prazo (com o login do worker) e o padrão gravado.

## Testes
- `worker-escritas-exatas.teste.ts` (9) e `migracao-0235.teste.ts`. 9 sabotagens vermelhas.
- No caminho de verdade, o "enviado" do worker roda sem linha (o pedido online e o do totem não têm celular de mesa): o gatilho
  só é chamado num ataque.
