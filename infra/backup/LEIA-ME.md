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
| Segredos do sistema (senhas do banco, chave dos segredos do aplicativo) | `/opt/erp/segredos/erp.env` | O sistema restaurado ler o segundo fator dos sócios e o Pix |
| Login do painel do destino (do fornecedor) | gerenciador de senhas | Entrar no fornecedor se a chave de acesso mudar |

Como guardar (os dois, sempre):
1. No **gerenciador de senhas dos sócios** (o mesmo das outras senhas da empresa), num item "ERP: kit de recuperação".
2. **Impresso**, em envelope lacrado, assinado por cima do lacre, no **cofre da loja** (ou na casa de um sócio).

Nunca: no Git, no chat, em e-mail, em foto no celular, no próprio servidor como "cópia". Se a chave vazar, os dados
continuam protegidos pelo acesso ao destino, mas troque as duas coisas (peça ao Claude).

Para ver o kit no servidor: `erp backup kit`.

## Dia a dia (nada a fazer)
- Domingo 03h17: backup completo. Segunda a sábado 03h17: diferencial. Quarta 04h47: verificação de cada arquivo.
- A cada 5 min o **vigia** confere: backup em dia, registro chegando ao destino, disco, worker e outbox. Se algo der
  errado, os sócios e o administrador recebem um **alerta na gestão** (sino) dizendo o que é e o que fazer; quando
  normaliza, chega um "voltou ao normal". O mesmo alerta não se repete antes de 6 h.
- `erp situacao` mostra a última volta do vigia. `erp backup situacao` mostra os backups que existem no destino.

## Num dia ruim: como restaurar
Escolha a situação. Em todas, **anote a hora** em que o problema começou e **não desligue nada às pressas**.

### A) O servidor sumiu ou quebrou (o mais comum: disco, fornecedor, invasão)
1. Contrate ou peça um servidor novo (mesmo tipo de antes: Ubuntu, Docker).
2. Prepare como na primeira vez (`infra/homologacao/LEIA-ME.md`, passos 1 a 5). **Quando ele perguntar o nome da
   empresa (primeiro acesso), aperte Ctrl+C**: os dados vêm do backup.
3. Copie os dois arquivos do kit para o servidor novo, no lugar dos que o preparo criou:
   `/opt/erp/segredos/backup.env` e `/opt/erp/segredos/erp.env` (permissão: `chmod 600`).
4. Rode: `erp backup restaurar --ultimo --substituir`
   - Ele lê o destino, escolhe o último backup, confere se o registro está inteiro, guarda uma cópia do banco vazio que
     o preparo criou, restaura, aplica o registro até o último pedaço que chegou e confere as migrações.
   - No fim ele mostra **o último dado recuperado** e a lista do que conferir (passo 5).
5. **Reconcilie antes de ligar** (o que aconteceu depois do último dado recuperado não está no banco):
   - pedidos feitos depois: relance pela comanda de papel. A baixa de estoque acontece de novo, uma vez, ao enviar;
   - Pix e cartão recebidos depois: confira no extrato do banco e da maquininha e lance no caixa;
   - notas fiscais (quando a E20 estiver no ar): confira no portal do provedor fiscal;
   - tickets que o worker vai reoferecer: avise a cozinha que podem reaparecer nas telas (não baixam estoque de novo).
6. Rode: `erp backup proteger`. Ele liga o sistema todo, volta a mandar o registro ao destino e faz um backup completo
   novo.
7. Se o endereço do servidor mudou: aponte o domínio para o servidor novo (painel do domínio; peça ao Claude).

### B) Alguém apagou ou estragou dados por engano (o servidor está bem)
1. Descubra **o minuto antes do erro** (ex.: 14h29 se o erro foi às 14h30). Na dúvida, um pouco antes.
2. Avise a equipe: o sistema vai parar por alguns minutos.
3. Rode: `erp backup restaurar --ate "2026-12-09 14:29" --substituir` (horário da loja).
   O banco atual NÃO é apagado: fica guardado num volume `erp_banco-antes-<data>` (o Claude tira de lá o que precisar).
4. Faça os passos 5 e 6 da situação A.

### C) O disco do servidor encheu
O vigia avisa com antecedência (85%: atenção; 95%: urgente). Não apague arquivos à mão: peça ao Claude. Se o banco
parou, não é preciso restaurar: liberado o espaço, ele volta sozinho e manda o registro que ficou esperando.

## Se a restauração parar
Ela **nunca deixa um banco pela metade de pé**: se der errado, o volume é esvaziado e nada sobe. Mensagens e o que fazer:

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
2. Ele pergunta endereço, região, balde, ID da chave e segredo (o segredo não aparece na tela), gera a chave de
   criptografia ali mesmo, reinicia **só o banco** (alguns segundos), faz o primeiro backup e liga os timers.
3. Rode `erp backup kit` e guarde o kit (veja acima). Depois feche o terminal.
4. Mande ao Claude a foto do fim da tela (sem o kit!).

## Ensaios (sem servidor, numa máquina com Docker)
- `bash infra/backup/ensaio-restauracao.sh`: servidor original com movimento, backup, um ponto no tempo, outro servidor
  restaurado até o ponto e conferido (dinheiro, estoque, outbox, fotos, migrações, login), reconciliação e perda medida.
- `bash infra/backup/ensaio-falhas.sh`: destino fora do ar, chave errada, backup corrompido, registro faltando, e o vigia
  com worker parado, backup atrasado, disco cheio e banco fora.
- Na sessão do Claude: `ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt ERP_ENSAIO_ESPELHO=mirror.gcr.io/library/`.
- Ensaiar de novo a cada 3 meses e depois de mudança grande (skill `ensaio-restauracao`).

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
