# 29/12/2026: a loja usa a função do banco para o lote vencido (item 6 do Clube)

- Pendência do PR 393 (`cerebro/para-voce-fazer.md`, "Itens técnicos"): a loja não executava `clube_pontos_algum_vencido`
  e o domínio tinha uma cópia do SQL (`algumLoteVencido`) em `saldoParaTrocar`.
- Migração **0178** (`0178_clube_vencido_na_loja`): `GRANT EXECUTE` da função ao `erp_loja`; a volta tira. Só permissão.
- A função **não é SECURITY DEFINER** e não precisa ser: é SECURITY INVOKER, STABLE, com `search_path` fixo
  (`pg_catalog, public, pg_temp`), devolve só `boolean` e só lê `clube_ponto_movimento`, que a loja já lê. Dar EXECUTE não abre
  dado novo. Torná-la DEFINER seria poder a mais.
- `algumLoteVencido` apagada; `saldoParaTrocar` chama a função do banco. A regra fica num lugar só.
- Atualizados: `FUNCOES_DA_LOJA` (papeis-regras.ts), a lista do `ensaio-local.sh` (conferida contra o banco de teste), o
  `loja-papel.teste.ts` e o `clube-pontos-vencido.teste.ts` (agora no papel da loja: 6 cenários com e sem vencido, e sem o
  EXECUTE a loja falha). Teste novo `migracao-0178.teste.ts` (antes, ida, volta, ida; a forma da função não muda).
- Sabotagens (vermelhas e desfeitas): tirar a função da lista da loja; migração sem o GRANT; cópia do SQL de volta no domínio.
- Pendente no cérebro (do coordenador): marcar como feito o item de `para-voce-fazer.md:216-217`.
