# Backup e recuperação do banco (E22)

Desenho e motivos: `docs/decisoes/0049-backup-e-recuperacao.md`. Tempos medidos: mesma decisão, "Resultado do ensaio".

## Em uma frase
O banco manda, a cada minuto com movimento, cada pedaço do seu registro para um **destino fora do servidor**
(armazenamento de objetos contratado pelo responsável). De madrugada há uma cópia inteira (domingo) ou só das mudanças
(outros dias). Tudo sai **criptografado** do servidor. Com isso dá para voltar o banco a **qualquer minuto** das
últimas ~4 semanas, num servidor novo, se este sumir.

O que entra no backup: o banco inteiro, ou seja, pedidos, estoque, caixa, financeiro, usuários, a fila de tarefas e a
outbox (que ficam no próprio banco) e as fotos dos produtos e os anexos de compra (que também ficam no banco).
O que NÃO entra: o arquivo de segredos do servidor (`/opt/erp/segredos/erp.env`). Ele vai no **kit de recuperação**.

## Kit de recuperação (o que guardar FORA do servidor)
Sem o kit, o backup não serve para nada: ninguém consegue ler os dados criptografados.

| O quê | Onde fica no servidor | Por que precisa |
|---|---|---|
| Configuração do backup, com a **chave de criptografia** | `/opt/erp/segredos/backup.env` | Ler o backup e saber onde ele está |
| Só a linha `ERP_CHAVE_SEGREDOS=...` | `/opt/erp/segredos/erp.env` | O sistema restaurado ler o segundo fator dos sócios, o Pix e os CPFs (cifrados com ela) |
| Só a linha `ERP_CHAVE_CLUBE=...` | `/opt/erp/segredos/erp.env` | Ler o CPF dos membros do Clube e reconhecer quem já é membro (sem ela, a mesma pessoa entraria de novo e ganharia a cortesia outra vez; decisão 0072) |
| Só a linha `ERP_CHAVE_ENTREGA=...` | `/opt/erp/segredos/erp.env` | O código das entregas que estão na rua continuar o mesmo na página do cliente e no app do motoboy (decisão 0073) |
| Só as linhas `ERP_WEB_PUSH_CHAVE_PRIVADA=...` e `ERP_WEB_PUSH_CHAVE_PUBLICA=...` | `/opt/erp/segredos/erp.env` | Os avisos no celular da loja online continuarem chegando aos aparelhos já inscritos (cada aparelho só aceita aviso assinado com este par; decisão 0071) |
| Login do painel do destino (do fornecedor) | gerenciador de senhas | Entrar no fornecedor se a chave de acesso mudar |

Como guardar (os dois, sempre):
1. No **gerenciador de senhas dos sócios** (o mesmo das outras senhas da empresa), num item "ERP: kit de recuperação".
2. **Impresso**, em envelope lacrado, assinado por cima do lacre, no **cofre da loja** (ou na casa de um sócio).

Nunca: no Git, no chat, em e-mail, em foto no celular, no próprio servidor como "cópia". Se a chave vazar, os dados
continuam protegidos pelo acesso ao destino, mas troque as duas coisas (peça ao Claude).

Para ver o kit no servidor: `erp backup kit` (mostra o `backup.env` inteiro e só as cinco linhas `ERP_CHAVE_SEGREDOS`,
`ERP_CHAVE_CLUBE`, `ERP_CHAVE_ENTREGA`, `ERP_WEB_PUSH_CHAVE_PRIVADA` e `ERP_WEB_PUSH_CHAVE_PUBLICA` do `erp.env`; as
senhas do banco e o endereço ficam as do servidor novo). Se o seu kit não tem as linhas `ERP_CHAVE_CLUBE` e
`ERP_CHAVE_ENTREGA`: rode `erp backup kit` de novo e troque o kit guardado pelo novo.
A chave do link do "Acompanhe" (`ERP_CHAVE_ACOMPANHE`, decisão 0076) não vai no kit, de propósito: o servidor novo cria
outra, e só os links do dia (QR do comprovante e do totem) deixam de abrir.

Se o servidor for restaurado SEM as duas linhas do Web Push, nada se perde do banco: o servidor novo cria um par novo, o
servidor de push recusa os avisos dos aparelhos já inscritos (o worker encerra essas inscrições, motivo "chave recusada",
sem insistir) e cada cliente, ao abrir o link do pedido, vê de novo "Avisar no celular".

Se o servidor for restaurado SEM a linha do Clube (`ERP_CHAVE_CLUBE`), o banco volta inteiro, mas o servidor novo usa
outra chave do Clube: os CPFs dos membros antigos aparecem mascarados (não dá para ler) e o "um CPF por conta" deixa de
reconhecer os antigos, então a mesma pessoa consegue se inscrever de novo e ganhar a cortesia outra vez. Se for restaurado
SEM a linha da entrega (`ERP_CHAVE_ENTREGA`), só os códigos das entregas que estavam na rua mudam: o motoboy pede o código
de novo ao cliente ou o caixa libera o Entregue. Nos dois casos o `erp backup colar-kit` aceita o kit, mas avisa na tela
qual linha faltou e o que acontece. Se ainda tiver a linha guardada em algum lugar, cole o kit de novo com ela antes de
liberar o sistema.

## Dia a dia (nada a fazer)
- Domingo 03h17: backup completo. Segunda a sábado 03h17: diferencial. Quarta 04h47: verificação de cada arquivo.
- A cada 5 min o **vigia** confere: backup em dia, registro chegando ao destino, disco, worker e outbox. Se algo der
  errado, os sócios e o administrador recebem um **alerta na gestão** (sino) dizendo o que é e o que fazer; quando
  normaliza, chega um "voltou ao normal". O mesmo alerta não se repete antes de 6 h.
- Se um backup falhar, a verificação semanal achar arquivo estragado ou faltar um pedaço do registro no destino, o alerta
  também chega (o resultado de cada execução fica em `/opt/erp/estado/backup-*.json`).
- `erp situacao` mostra a última volta do vigia. `erp backup situacao` mostra os backups que existem no destino.
- **Antes do `erp backup ligar`, nada disso existe**: a homologação de hoje não tem backup contínuo nem vigia.

## Num dia ruim: como restaurar
Escolha a situação. Em todas, **anote a hora** em que o problema começou e **não desligue nada às pressas**.

### A) O servidor sumiu ou quebrou (o mais comum: disco, fornecedor, invasão)
1. Contrate ou peça um servidor novo (mesmo tipo de antes: Ubuntu, Docker).
2. Prepare como na primeira vez (`infra/homologacao/LEIA-ME.md`, passos 1 a 5). **Quando ele perguntar o nome da
   empresa (primeiro acesso), aperte Ctrl+C**: os dados vêm do backup.
3. Copie o kit para o servidor novo:
   - `/opt/erp/segredos/backup.env`: o arquivo inteiro do kit (permissão: `chmod 600`);
   - `/opt/erp/segredos/erp.env`: **troque só as cinco linhas do kit** (`ERP_CHAVE_SEGREDOS=...`, `ERP_CHAVE_CLUBE=...`,
     `ERP_CHAVE_ENTREGA=...`, `ERP_WEB_PUSH_CHAVE_PRIVADA=...` e `ERP_WEB_PUSH_CHAVE_PUBLICA=...`) pelas do kit. O jeito
     mais seguro: rode `erp backup colar-kit`, cole as cinco linhas e aperte Enter numa linha vazia. O que você cola **não
     aparece na tela** (de propósito): aparece só "recebida: ERP_..." para cada linha. Ele troca só essas; qualquer outra linha
     (ou o par do Web Push pela metade) faz o comando parar com "a linha N não é uma linha do kit" sem trocar nada; no
     fim, "kit colado" lista o que foi gravado. Todo o resto (senhas do banco e o `ERP_DOMINIO`) fica como o servidor novo
     criou: a restauração acerta a senha do banco sozinha.
4. Rode: `erp backup restaurar --ultimo --substituir`
   - Ele mostra até onde vai restaurar e pede SIM. Depois lê o destino, escolhe o último backup, confere se o registro
     está inteiro, guarda uma cópia do banco vazio que o preparo criou, restaura, aplica o registro até o último pedaço
     que chegou e confere as migrações.
   - No fim ele mostra **o último dado recuperado** (horário da loja) e a lista do que conferir.
   - A partir daqui o servidor fica com uma **trava de restauração**: a atualização automática não mexe em nada, o
     backup diário não roda e os sócios recebem o alerta "restauração pendente" até o passo 7.
5. **Reconciliação ANTES de ligar** (com o sistema parado):
   - **notas fiscais**: no portal do emissor, confira as notas emitidas depois do último dado recuperado, a situação das
     pendentes e sem resposta que a restauração listou, e o último número de cada série. O worker (que envia as notas)
     só liga no passo 7;
   - avise a cozinha que tickets antigos podem reaparecer nas telas (não baixam estoque de novo);
   - junte as comandas de papel, os comprovantes da maquininha e o extrato do Pix do período que se perdeu.
6. **Garanta que o servidor ANTIGO não volta a mandar backup**: se ele ainda existe (ou pode voltar, ex.: o fornecedor
   religar), desligue-o de vez no painel; se não der, troque a chave de acesso do balde no painel do destino e ponha a
   nova no `backup.env` do servidor novo. Senão os dois mandam registro para o mesmo lugar.
7. Rode: `erp backup proteger`. Ele liga o sistema todo (inclusive o worker), volta a mandar o registro ao destino (com o
   histórico da restauração), faz um backup completo novo, **liga os timers do backup e do vigia** e tira a trava.
   Se a restauração tiver parado no meio, ele recusa (subiria um banco vazio): rode a restauração de novo até terminar.
   Pedaços do registro do tempo entre a restauração e o proteger não vão para o destino: o completo novo é o ponto de
   partida. A verificação mostra isso como aviso ("não dá para voltar a um minuto entre ... e ..."), sem bloquear.
8. **Reconciliação DEPOIS de ligar**:
   - pedidos feitos depois do último dado recuperado: relance pela comanda (a baixa de estoque acontece uma vez, ao enviar);
   - Pix e cartão recebidos depois: lance no caixa conferindo com o extrato e a maquininha;
   - notas fiscais (quando a E20 estiver no ar): confira no portal do provedor fiscal.
9. Se o endereço do servidor mudou: aponte o domínio para o servidor novo (painel do domínio; peça ao Claude).

### B) Alguém apagou ou estragou dados por engano (o servidor está bem)
1. Descubra **o minuto antes do erro** (ex.: 14h29 se o erro foi às 14h30). Na dúvida, um pouco antes.
2. Avise a equipe: o sistema vai parar por alguns minutos.
3. Rode: `erp backup restaurar --ate "2026-12-09 14:29" --substituir` (só neste formato, AAAA-MM-DD HH:MM, horário da
   loja). Ele repete a data por extenso e diz há quanto tempo foi: confira antes de digitar SIM.
   O banco atual NÃO é apagado: fica guardado num volume `erp_banco-antes-<data>` (o Claude tira de lá o que precisar).
4. Faça os passos 5, 7 e 8 da situação A (o 6 não se aplica: é o mesmo servidor).

### C) O disco do servidor encheu
O vigia avisa com antecedência (85%: atenção; 95%: urgente). Não apague arquivos à mão: peça ao Claude. Se o banco
parou, não é preciso restaurar: liberado o espaço, ele volta sozinho e manda o registro que ficou esperando.

### Ligar a gestão antes do proteger (`--ligar`)
**Não lance pedidos antes do `erp backup proteger`: a cozinha não recebe pedidos até lá.**
Só se precisar consultar o sistema enquanto confere. Ele pede SIM avisando que o envio do registro está desligado (o que for
lançado só fica protegido pelo completo do proteger) e **não liga o worker**: nenhuma nota fiscal, ticket ou consulta de
Pix sai antes do `erp backup proteger`.

## Se a restauração parar
Ela **nunca deixa um banco pela metade de pé**: se der errado, o volume é esvaziado e nada sobe. A trava de restauração
continua (a atualização automática não sobe um banco vazio): corrija e rode a restauração de novo. Mensagens e o que fazer:

| Mensagem | O que fazer |
|---|---|
| "não consegui ler o destino do backup" | Destino fora do ar (veja o status do fornecedor), credencial errada ou **chave errada**: confira o `backup.env` com o kit |
| "falta o pedaço ... do registro" | Um pedaço do registro sumiu do destino. Para restaurar até antes do buraco, sabendo que perde o resto: acrescente `--aceitar-lacuna` |
| "não chega até o ponto pedido" | O horário pedido é depois do último dado salvo ou depois de um buraco: escolha um horário anterior ou use `--ultimo`. Um horário menos de ~1 min antes do servidor sumir pode não ter chegado ao destino |
| "não há backup terminado antes de ..." | O horário pedido é mais antigo que o backup mais antigo guardado (~4 semanas) |
| "o pgBackRest não conseguiu restaurar" | Arquivo estragado no destino ou disco cheio. Mande a tela ao Claude |

## Ligar no servidor (uma vez, só com o "ok" do responsável)
Pré-requisito: o destino contratado (decisão 0049, opções) e uma chave de acesso **só do balde**.
1. No terminal do servidor (como no preparo da homologação): `erp backup ligar` (ou `bash /opt/erp/codigo/infra/backup/ligar.sh homologacao`).
2. Ele pergunta endereço, região, balde, ID da chave e segredo (o segredo não aparece na tela; espaço ou fim de linha
   colado a mais no começo ou no fim, e o `https://` e a `/` do fim do endereço, saem sozinhos), gera a chave de
   criptografia ali mesmo, reinicia **só o banco** (alguns segundos), faz o primeiro backup e liga os timers.
3. Rode `erp backup kit` e guarde o kit (veja acima). Depois feche o terminal.
4. Mande ao Claude a foto do fim da tela (sem o kit!).

## Ensaios (sem servidor, numa máquina com Docker)
- `bash infra/backup/ensaio-restauracao.sh`: servidor original com movimento, backup, um ponto no tempo, outro servidor
  restaurado até o ponto e conferido (dinheiro, estoque, outbox, fotos, migrações, login), reconciliação e perda medida.
- `bash infra/backup/ensaio-falhas.sh`: destino fora do ar, chave errada, backup corrompido, registro faltando, e o vigia
  com worker parado, backup atrasado, disco cheio, envio desligado, verificação com arquivo estragado e com pedaço
  faltando, e banco fora.
- `bash infra/backup/ensaio-servidor.sh`: o ciclo no servidor: `ligar.sh`, verificação boa, restauração no lugar
  (`--substituir`) esperando uma atualização em andamento, trava (atualização, backup diário e vigia), `proteger`
  (histórico da linha nova, timers) e verificação com pedaço faltando.
- `bash infra/backup/ensaio/medir-wal.sh`: quanto registro e quantos envios por dia o sistema parado gera.
- `bash infra/backup/ensaio/conferir-registro.teste.sh`: a conferência de buracos, sem Docker.
- `bash infra/backup/ensaio/ligar-respostas.teste.sh`: as respostas coladas no `ligar.sh` (espaço, `\r`, `https://`), sem servidor.
- Na sessão do Claude: `ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt ERP_ENSAIO_ESPELHO=mirror.gcr.io/library/`.
- Ensaiar de novo a cada 3 meses e depois de mudança grande (skill `ensaio-restauracao`).
- Velocidade: os arquivos pequenos do banco vão agrupados ao destino e até 2 de cada vez (`compose.yml`; medido na
  decisão 0049, "Backup lento"). Sem isso, cada arquivo era um envio pela internet e o 1º backup levou 22 min.
  **O valor do `compose.yml` vence o do `backup.env`**: pôr `PGBACKREST_REPO1_BUNDLE` ou `PGBACKREST_PROCESS_MAX` no
  `backup.env` não muda nada. O agrupamento fica sempre ligado. Quantos envios ao mesmo tempo vem da variável
  `ERP_BACKUP_PROCESSOS` (padrão 2), que o compose lê do `/opt/erp/segredos/erp.env` (o `--env-file` do comando `erp`, do
  `atualizar.sh` e dos scripts do backup); trocar exige recriar o banco (a próxima atualização faz isso sozinha).

## Arquivos desta pasta
| Arquivo | Para quê |
|---|---|
| `Dockerfile` | Imagem do banco: `postgres:16` + pgBackRest do repositório oficial do PostgreSQL |
| `compose.yml` | Peça que vai por cima do compose do ambiente (só com `backup.env`) |
| `backup.env.exemplo` | Exemplo fictício da configuração |
| `comum.sh` | Funções dos scripts |
| `backup.sh` | completo, diferencial, verificar, situacao, proteger |
| `restaurar.sh` | Restauração com todas as conferências |
| `vigia.sh`, `vigia.ts` | Vigia da operação e alertas na gestão |
| `ligar.sh` | Liga o backup num servidor (uma vez) |
| `systemd/` | Timers do backup e do vigia |
| `ensaio-*.sh`, `ensaio/` | Ensaios (só teste; o destino S3 de mentira nunca vai para servidor) |
