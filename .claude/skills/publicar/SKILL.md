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
   **Clube E-MOTION (decisão 0072):** a antiga trava (não publicar a parte 1 sem a parte 2) já está cumprida: as duas
   entraram juntas na `main` no PR 365 (migrações 0090 e 0091). Só confira que a 0091 está na `main` junto da 0090.
   **Entregas (decisão 0073, H16): TRAVA, com critério objetivo.** A parte 1 da E29 (migração 0099) não vai para a produção
   sem a parte 2 (código de confirmação, migração 0104): sem o código, o Entregue do motoboy não tem prova. Confira na `main`:
   `test -f packages/banco/migracoes/0099_entregas.up.sql && ! { test -f packages/banco/migracoes/0104_entrega_codigo.up.sql && grep -q "export const ENTREGA_EXIGE_CODIGO = true" packages/dominio/src/entregas-comum.ts; } && echo TRAVADO`.
   Se aparecer TRAVADO, não publique a `main`: explique ao responsável. Com a parte 2 na `main` (a 0104 e a constante
   ligada), as duas vão juntas e a trava está cumprida. A produção precisa da chave própria das entregas `ERP_CHAVE_ENTREGA`
   (32 bytes em base64, no arquivo de segredos do servidor, gerada como na homologação pelo `atualizar.sh`); sem ela, as
   entregas saem sem código e só o caixa libera o Entregue. Se precisar publicar algo urgente enquanto a trava valer,
   pergunte ao responsável como fazer (não há caminho decidido para publicar sem a E29).
   **"Acompanhe" público (decisão 0076): segredo novo a criar ANTES do ar.** A produção precisa da chave própria do link do
   Acompanhe `ERP_CHAVE_ACOMPANHE` (32 bytes em base64, `openssl rand -base64 32`, no arquivo de segredos do servidor,
   gerada como na homologação pelo `atualizar.sh`), nos serviços da **gestão e do totem** (o QR da tela final, adendo do totem
   na 0076; a mesma chave nos dois, como na homologação); nunca no da loja (ela só confere o resumo). Sem ela, o compose recusa
   a gestão e o totem ("required variable ERP_CHAVE_ACOMPANHE"); fora do compose, sobem sem dar link e o registro diz
   "ERP_CHAVE_ACOMPANHE vazia" (o totem sai sem o QR na tela final). Torta (sem 32 bytes), a gestão e o totem não sobem. Confira:
   `grep -c '^ERP_CHAVE_ACOMPANHE=' /opt/erp/segredos/erp.env` dá 1, e no compose da produção a gestão e o totem têm a variável
   e a loja não.
   Não entra no kit de recuperação (de propósito: trocar só faz os links do dia pararem de abrir).
   **Loja online (decisão 0057):** o serviço da loja no ar tem `CONFIAR_PROXY: "1"` (atrás do Caddy). Sem ele, a loja não
   sabe o IP de quem pede, o teto de pedidos por IP some e, em produção, o "Pagar" fica indisponível (o log diz "sem o IP de
   quem pede"). Confira no compose da produção e, depois de publicar, que um "Pagar" de teste não é recusado por isso.
   A mesa pelo QR roda no mesmo serviço e também depende disso (decisão 0034, Portão 3, B5): sem o IP, o limite da mesa
   volta a contar os pedidos de quem não está nela, e alguém de fora consegue fechar a mesa.
   **Gestão (decisão 0014, "Limites da gestão na internet"):** o serviço da gestão no ar também tem `CONFIAR_PROXY: "1"`
   (atrás do Caddy). Sem ele, a gestão não sabe o endereço de quem acessa e os limites contra quem tenta senhas pela internet
   ficam desligados sem erro visível (só vale o bloqueio por pessoa; uma rajada não recebe 429). O servidor registra um erro
   no log e manda um aviso urgente aos sócios e ao programador, mas confira antes: no compose da produção, e depois de
   publicar, que a última sessão aberta tem o endereço preenchido (`SELECT ip FROM sessao ORDER BY criada_em DESC LIMIT 1`).
   **Site (revisão do PR 469, Portão 3):** o serviço do site no ar também tem `CONFIAR_PROXY: "1"` (atrás do Caddy). Sem
   ele, o site não lê o IP de quem visita e conta todo mundo como um endereço só: o site inteiro divide UM balde de 300
   pedidos por minuto (páginas lentas ou recusadas para todos com pouco movimento) e o formulário Para empresas trava com
   5 envios por hora NO TOTAL (o teto por endereço do banco vira o teto da cidade inteira). O log do site diz "sem
   CONFIAR_PROXY=1" uma vez. Confira no compose da produção e, depois de publicar, que dois pedidos de orçamento de teste
   de aparelhos diferentes chegam ao sino.
   **Aparelho liberado pelo QR do sócio (decisão 0075, resposta do responsável de 26/12):** a produção vai ao ar com
   "Exigir aparelho liberado" LIGADO. Só vale depois que as duas partes (banco e telas) estiverem na `main`. Antes de
   publicar, confira que pelo menos o celular de um sócio está liberado (senão ninguém entra; o caminho de socorro é
   `erp liberar-aparelho <login>` no servidor) e, depois de publicar, que a chave está ligada na produção. Se a chave
   estiver desligada, ligue só com o responsável por perto para liberar o celular dele, e confirme com ele.
2. **Listar** em linguagem simples o que vai entrar no ar (diferença entre `producao` e `main`).
3. **Publicar:** atualizar a branch `producao` com a `main` e enviar. O GitHub Actions
   faz a implantação no servidor com as credenciais guardadas no GitHub. Você nunca usa
   senha do servidor.
4. **Verificar:** acompanhar a implantação até o fim; conferir a página de saúde, o site,
   um pedido de teste em modo de teste e a fila da cozinha. Não diga "publicado" sem ver.
5. **Se der errado:** reverter para a versão anterior (procedimento em `infra/`), avisar o
   responsável e registrar no cérebro.
   **Ordem da mesa na TV (migrações 0162 e 0171; decisão 0077, adendo da 0171):** na ida, o banco entra ANTES do app (as
   migrações antes de trocar a versão, como o atualizador já faz): o app novo lê a `painel_fila` de sete colunas e, com o banco
   antigo, a fila da TV dá erro. Na volta, o app sai ANTES do banco. O app de antes do PR 665 NÃO convive com a 0162: lê a
   coluna da mesa no lugar da ordem e mostra no Pronto um cartão "null" por mesa pronta. A volta automática do atualizador
   não desfaz migração. **Nunca rode `pnpm banco:reverter` em produção:** ele recusa com `NODE_ENV=production` e sempre
   desfaz a ÚLTIMA migração aplicada (entre a 0171 e a 0162 há outras, como a 0167 e a 0169, que cairiam no caminho). Em
   produção, a volta da mesa é só da função `painel_fila`: (a) de preferência, conserte para a frente, com uma migração nova
   (o app de antes do PR 665 precisa da `painel_fila` de cinco colunas; o de depois, da de sete); (b) se não der, a volta é
   manual e só da função, pela skill `migracao-segura` (backup antes, confirmação do responsável, o corpo do `.down.sql` da
   0171 e depois o da 0162 numa transação, sem tocar em mais nada), registrada no cérebro.
   **Nunca reverter para uma versão de antes do PR 625** (nome na TV só por escolha, migração 0156; decisão 0066, adendo
   de 26/12/2026): o código de antes mostra na TV o primeiro nome de todos os pedidos com nome, mesmo de quem não marcou o
   sim (LGPD). Depois desse PR, o conserto é sempre para a frente.
   **Ordem da loja e a conta paga (migração 0175; decisão 0059, adendo de 29/12/2026):** na ida, a 0175 entra JUNTO com a
   loja nova (o atualizador aplica as migrações e logo troca a versão). Com a loja ANTIGA e o banco NOVO (a janela entre a
   migração e a troca, ou depois da volta automática do atualizador, que troca o código e NÃO desfaz o banco:
   `infra/homologacao/atualizar.sh`, função `voltar`), o "Pagar" do resto zero do convênio (a empresa paga tudo) falha
   inteiro, sem gravar nada (nem pedido, nem fatura, nem baixa): a loja antiga insere a conta paga direto e o banco recusa.
   Nenhum dinheiro é cobrado; o cliente vê o erro e pode pedir de novo depois. **Homologação:** risco aceito (o resto zero
   fica indisponível até o conserto para a frente). **Produção:** publique a loja e a 0175 na mesma implantação e confira
   um resto zero em modo de teste logo depois; se a versão nova voltar sozinha, conserte para a frente. A volta manual da
   0175 (só permissões e a função, sem apagar dado) reabre o furo da loja marcando "pago": só com a confirmação do
   responsável, pela skill `migracao-segura`, e registrada no cérebro.
   **Ordem dos pontos do Clube no pagar na entrega (migração 0190; decisão 0073, seção 2j):** o banco e a loja entram
   JUNTOS, o banco primeiro (o `infra/homologacao/atualizar.sh` aplica as migrações antes de trocar os apps). Na janela curta
   entre a migração e a troca, o membro do Clube com pontos que toca "Pagar" na entrega recebe "O total mudou agora. Confira o
   pedido e toque em Pagar de novo." (a loja antiga grava 0 pontos e o banco novo recusa; nada é gravado nem cobrado). Se a
   versão nova voltar sozinha (a volta do atualizador troca o código e NÃO desfaz o banco), o erro fica: **desligue a chave
   do pagar na entrega** (sócios, Configurações › Loja online) ou conserte para a frente. O contrário (a loja nova com o banco
   antigo) grava os pontos no pedido e o Pago do caixa não dá nada (sem erro; os pontos daquele pedido não entram).
   **Implantação que falha depois de migrar a 0203 (Segurança S3; decisão 0059, adendo S3, L2 da revisão do PR 750):** a
   volta automática do atualizador troca o código e NÃO roda o `migrar` da versão antiga. A loja antiga grava `atualizado_em`
   na avaliação da reposição (`estoque_reposicao_estado`), que a loja deixou de poder inserir, e o pagar na entrega e a
   fatura inteira pela loja falham inteiros (nada gravado nem cobrado). Conserto: rodar o `migrar` da versão ANTIGA
   (`compose <versão antiga> run --rm migrar`); ele reaplica as permissões dos papéis daquela versão e devolve o INSERT da
   coluna. Não reverta a 0203.
   **Ordem da 0208 (Segurança S4; decisão 0059, adendo S4):** só gatilhos novos, sem mudar permissão nem código. A loja
   antiga e a nova gravam o estoque do mesmo jeito: entram em qualquer ordem. A volta manual da 0208 reabre o furo da chave da
   baixa (a loja plantando a baixa de uma rodada que não é dela): só com a confirmação do responsável.
   **Ordem da 0211 e da 0213 (Segurança S5 e S6; decisão 0059, adendos S5 e S6):** só gatilhos e funções novos. A loja e o
   totem antigos gravam a baixa, a reserva e o detalhamento do consumo pela ficha, iguais à conta do banco: entram em qualquer
   ordem (o antigo só não tem a segunda tentativa nem o alerta da ficha divergente).
   **Ordem da 0215 (Segurança S7a; decisão 0059, adendo S7a; L1 da revisão do PR 773): a loja NOVA sobe JUNTO com a
   migração.** Com a 0215 no banco, a loja antiga para de gerar Pix e cartão (ela muda a cobrança sem o link do cliente na
   transação e o banco recusa; nada é cobrado), o "Pagar" repetido não cria o link e o "Acompanhar" da lista da conta falha. O
   `atualizar.sh` aplica as migrações antes de trocar os apps: a janela é curta. **Se a loja voltar para a versão antiga** (a
   volta do atualizador troca o código e NÃO desfaz o banco), desfaça só a 0215, à mão, no servidor (como root). O
   `pnpm banco:reverter` NÃO serve: ele recusa com `NODE_ENV=production` e desfaz sempre a migração de número mais alto (a 0219
   já vem depois). O `migrar` da versão antiga também não (ele não desfaz migração). A receita roda o `.down.sql` da 0215 como
   dono do banco (`erp_dono`) e apaga a linha `0215` de `migracao_aplicada`, numa transação só (com erro no meio, nada muda):
   ```bash
   git -C /opt/erp/codigo show 687e5a7f649167ad76ea2b8ee381d263d12c9d87:packages/banco/migracoes/0215_loja_cobranca_so_do_proprio_link.down.sql > /root/0215.down.sql
   banco="$(docker ps -q -f label=com.docker.compose.project=erp -f label=com.docker.compose.service=banco)"
   { echo 'BEGIN;'; echo 'SET LOCAL ROLE erp_dono;'; cat /root/0215.down.sql
     echo "DELETE FROM migracao_aplicada WHERE versao = '0215';"; echo 'COMMIT;'; } \
     | docker exec -i "$banco" psql -U postgres -d erp -v ON_ERROR_STOP=1
   ```
   (`687e5a7f` é o commit do PR 773 na `main`, onde está o arquivo da volta; a saída certa termina em `DELETE 1` e `COMMIT`.)
   Ensaiado em 30/12/2026 num PostgreSQL de sessão, com a `main` de então (0215 e 0219 aplicadas, como `erp_dono`): os 3
   gatilhos e as 3 funções saem, a linha `0215` sai e a `0219` fica; com um erro no meio, nada muda; o `migrar` seguinte
   aplica a 0215 de novo. **Atenção:** por isso a próxima implantação de qualquer versão nova devolve a 0215 sozinha; a loja
   tem de estar na versão nova antes dela. A volta reabre o furo (a loja encerrando a cobrança e o pedido de outro cliente):
   suba a loja nova de novo assim que der. A volta da 0211 e da 0213 não é preciso (a loja e o totem antigos funcionam com
   elas, acima); se um dia for, vale a mesma receita, com o arquivo e a versão delas.
   **Ordem da 0221 (Segurança S8a; decisão 0059, adendo S8a):** só gatilho novo, sem mudar permissão nem código. A loja
   antiga e a nova gravam a escolha "para quem" do mesmo jeito: entram em qualquer ordem. A volta reabre o furo (a loja marcando
   "para outra pessoa" no item de outro cliente, sem o alerta de alergia): só com a confirmação do responsável.
   **Ordem da 0222 (Segurança S8b; decisão 0059, adendo S8b): a loja NOVA sobe JUNTO com a migração.** Com a 0222 no banco,
   a loja antiga não desliga o funcionário nem o convênio, não sai do Clube e não apaga a conta (ela grava o fim sem a sessão
   na transação e o banco recusa; nada é gravado). Se a loja voltar para a versão antiga, desfaça só a 0222 à mão, com a
   mesma receita da 0215 (o `.down.sql` como `erp_dono` e a linha da versão apagada de `migracao_aplicada`, numa transação
   só), trocando o arquivo por `0222_loja_vinculo_so_do_proprio.down.sql` (do commit do PR da S8b) e a versão por `'0222'`. O
   `pnpm banco:reverter` e o `migrar` antigo não servem. A volta reabre o furo: suba a loja nova de novo assim que der.
   **Ordem da 0223 (Segurança S8c; decisão 0059, adendo S8c): a loja NOVA sobe JUNTO com a migração.** Com a 0223 no banco,
   a loja antiga não grava o "Confirmar com o atendente" nem o "Chamar o atendente" de quem está na mesa, nem lança, muda ou
   tira item pelo celular (sem o segredo do celular na transação, o banco recusa; nada é gravado). Se a loja voltar para a versão antiga, desfaça só a 0223 à mão, com a
   mesma receita da 0215 (o `.down.sql` como `erp_dono` e a linha da versão apagada de `migracao_aplicada`, numa transação só),
   trocando o arquivo por `0223_loja_mesa_so_com_o_segredo.down.sql` (do commit do PR da S8c) e a versão por `'0223'`. A volta
   reabre o furo: suba a loja nova de novo assim que der.
   **Ordem da 0226 (Segurança S8d; decisão 0059, adendo S8d): a loja NOVA sobe JUNTO com a migração.** Com a 0226 no banco,
   a loja antiga não sai da conta nem entra em outra conta no mesmo aparelho (ela encerra a sessão sem o segredo na transação
   e o banco recusa; nada é gravado). Se a loja voltar para a versão antiga, desfaça só a 0226 à mão, com a mesma receita da
   0215, trocando o arquivo por `0226_loja_sessao_so_com_o_segredo.down.sql` (do commit do PR da S8d) e a versão por `'0226'`.
   **Ordem da 0227 (Segurança S8e; decisão 0059, adendo S8e): a loja NOVA sobe JUNTO com a migração.** Com a 0227 no banco,
   a loja antiga não grava o aceite, os eventos da conta, o pedido de vínculo ao convênio, a entrada no Clube, a inscrição das
   ofertas nem o fim das inscrições de aviso e de ofertas (ela grava sem a sessão ou o link na transação, e o banco recusa; nada é gravado). Se a loja voltar para a versão
   antiga, desfaça só a 0227 à mão, com a mesma receita da 0215, trocando o arquivo por
   `0227_loja_em_nome_do_proprio_cliente.down.sql` (do commit do PR da S8e) e a versão por `'0227'`.
   **Ordem da 0237 (Segurança S8g; decisão 0059, adendo S8g): a loja NOVA sobe JUNTO com a migração.** Com a 0237 no banco,
   a loja antiga não grava o pedido da conta, não liga os avisos do pedido e não guarda o carrinho do Clube, não usa o código de
   funcionário nem pede a cortesia (ela não põe o segredo na transação; o banco recusa). Se a loja voltar para a versão antiga,
   desfaça só a 0237 à mão, com a mesma receita da 0215, trocando o arquivo por `0237_loja_pedido_da_propria_conta.down.sql`
   (do commit do PR da S8g) e a versão por `'0237'`. A 0237 vem depois da 0227 (usa a função dela).
   **Ordem da 0228 (Segurança S8f; decisão 0059, adendo S8f):** só gatilho novo, sem mudar permissão. A loja antiga e a nova
   gravam o celular da mesa do mesmo jeito (a nova só conta o minuto pelos celulares gravados): entram em qualquer ordem. A volta
   reabre o furo (a mesa cheia de celulares falsos): só com a confirmação do responsável.
   **Ordem da 0236 (os leves da revisão do PR 810):** só troca as duas funções do nome da mesa da 0228; em qualquer ordem. A volta
   traz de volta os nomes de aparência igual (o "junta" ao lado de marca ou de espaço largo e os seletores de variação).
   **Ordem da 0233 (Segurança S10a; decisão 0059, adendo S10a): a loja NOVA sobe JUNTO com a migração.** Com a 0233 no banco,
   a loja antiga não pede código nem entra na conta (ela grava `cliente_codigo` direto e chama o "Entrar" antigo; o banco recusa
   os dois). Se a loja voltar para a versão antiga, desfaça só a 0233 à mão, com a mesma receita da 0215, trocando o arquivo por
   `0233_loja_codigo_conferido_no_banco.down.sql` (do commit do PR da S10a) e a versão por `'0233'`. **O e-mail real do código
   não pode ser ligado antes da S10b (0234).**
6. **Registrar:** versão publicada, data, o que entrou e o resultado em
   `cerebro/00-estado-atual.md` e no diário.

A autorização vale só para a mensagem em que a frase foi escrita. Ações que exigem
confirmação específica (apagar dados, fiscal real, cobrança real, serviço pago)
continuam exigindo, mesmo com "Publique tudo".

Termine com `👉 Para você fazer`: o que ele deve abrir e conferir no ar.
