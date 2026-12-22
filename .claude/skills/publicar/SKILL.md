---
name: publicar
description: Colocar no ar (produção) o que está aprovado na main. Use SOMENTE quando a mensagem do responsável começar com "Publique tudo". Também use para explicar o que seria publicado quando ele perguntar "o que está pronto para publicar?" ou "posso publicar?", sem publicar nada.
---

# Publicar

"No ar" é tudo que o público ou a loja usa de verdade: site, delivery, sistema interno em
produção, servidor, DNS, domínio, painel da hospedagem.

## Se a mensagem NÃO começa com "Publique tudo"
Não publique. Mostre o que está pronto na `main` e ainda não está no ar, os riscos, e
termine com: `👉 Para publicar, envie: Publique tudo`.

## Se a mensagem começa com "Publique tudo"
1. **Conferir:** CI verde na `main`; nenhuma migração destrutiva; backup recente do banco
   de produção; itens 👉 que travam a publicação resolvidos. Se algo falhar, pare e explique.
   **Site (decisões 0040 e 0052):** `DATABASE_URL_SITE=<banco de produção, papel erp_site> pnpm --filter @erp/site conferir:producao`
   tem que passar (nenhum endereço, telefone ou texto de exemplo no ar, e nenhuma página do painel do site no ar com o selo
   "provisório"). Se falhar, não publique o site: peça ao responsável os dados reais ou que um sócio confirme os textos no painel.
   **Pix e nota fiscal (decisões 0043 e 0048):** `bash infra/conferir-sem-simulador.sh` tem que passar no repositório, e a implantação confere
   no SERVIDOR o arquivo de segredos (que não está no Git): `bash infra/conferir-sem-simulador.sh --exigir
   /opt/erp/segredos/erp.env` (ele precisa declarar `ERP_AMBIENTE=producao`; com isso o código recusa o simulador
   sempre). Se qualquer um falhar, não publique. **Na E23:** criar `infra/producao/` com `ERP_AMBIENTE=producao` nos
   serviços (sem essa pasta, a exigência não tem arquivo a conferir no repositório).
   **Clube E-MOTION (decisão 0072; revisão do PR 365): não publicar a migração 0090 / parte 1 do Clube sem a parte 2 (só sócios e programador mudam o Clube).** Até a parte 2, cinco cargos têm
   `clube.gerenciar` (sócio investidor, administrador, sócio gerente, gerente e programador), e com a parte 1 o percentual
   do Clube já mexe em dinheiro (desconto no pedido online). Se a `main` tiver a 0090 e não tiver a parte 2 (migração 0091,
   `clube.gerenciar` só de `dono`, `gerente_geral` e `programador`), não publique. Por isso o PR 365 (parte 1) só é
   juntado junto com a parte 2 (`feat/s12-clube-p2`).
   **Loja online (decisão 0057):** o serviço da loja no ar tem `CONFIAR_PROXY: "1"` (atrás do Caddy). Sem ele, a loja não
   sabe o IP de quem pede, o teto de pedidos por IP some e, em produção, o "Pagar" fica indisponível (o log diz "sem o IP de
   quem pede"). Confira no compose da produção e, depois de publicar, que um "Pagar" de teste não é recusado por isso.
2. **Listar** em linguagem simples o que vai entrar no ar (diferença entre `producao` e `main`).
3. **Publicar:** atualizar a branch `producao` com a `main` e enviar. O GitHub Actions
   faz a implantação no servidor com as credenciais guardadas no GitHub. Você nunca usa
   senha do servidor.
4. **Verificar:** acompanhar a implantação até o fim; conferir a página de saúde, o site,
   um pedido de teste em modo de teste e a fila da cozinha. Não diga "publicado" sem ver.
5. **Se der errado:** reverter para a versão anterior (procedimento em `infra/`), avisar o
   responsável e registrar no cérebro.
6. **Registrar:** versão publicada, data, o que entrou e o resultado em
   `cerebro/00-estado-atual.md` e no diário.

A autorização vale só para a mensagem em que a frase foi escrita. Ações que exigem
confirmação específica (apagar dados, fiscal real, cobrança real, serviço pago)
continuam exigindo, mesmo com "Publique tudo".

Termine com `👉 Para você fazer`: o que ele deve abrir e conferir no ar.
