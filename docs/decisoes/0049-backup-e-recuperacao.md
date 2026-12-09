# 0049: backup contínuo, restauração ensaiada e monitoramento (E22)

- Data: 09/12/2026
- Status: proposta (construída na branch `feat/e22-backup`; as hipóteses H1 a H10 esperam o "ok" do responsável; nada
  foi ligado em servidor nenhum)
- Assunto da sessão: E22, segurança e recuperação ("ok" do responsável em 09/12/2026). Roteiro: "Backup contínuo,
  restauração ensaiada e cronometrada, monitoramento"; pronto quando "Restauração feita em outro servidor, com tempo
  medido".

## Contexto
Fatos:
- Arquitetura (decisões 0003 e 0014; `docs/02-arquitetura.md`): PostgreSQL é a única dependência de dados; a fila
  (pg-boss, esquema `fila`) e a outbox (`outbox_evento`, `outbox_tratado`, `outbox_falha`) ficam no próprio banco.
  Metas a validar, não garantias: **RPO de até 15 min e RTO de até 2 h**. Backup diário isolado não atende o RPO.
- Homologação: Docker num servidor (`infra/homologacao`), banco na imagem oficial `postgres:16`, volume `banco-dados`.
  Hoje só há o `pg_dump` local antes de cada atualização (10 últimas, no mesmo disco): não protege de perder o servidor.
- **Arquivos enviados pelos usuários ficam no banco**: foto do produto (`produto_foto.conteudo`, bytea, decisão 0022) e
  anexo da compra (`bytea`, migração 0022). Conferido no código: nenhum aplicativo grava arquivo em disco. Então o backup
  do banco já leva os arquivos; não há pasta de mídia para copiar à parte.
- **Fila e outbox vão junto** (estão no banco). Conferido no ensaio: as 13 tabelas do esquema `fila` e todos os eventos
  da outbox voltam iguais (impressão digital do ensaio).
- Fora do banco e necessários para o sistema restaurado: `/opt/erp/segredos/erp.env`. Sem a `ERP_CHAVE_SEGREDOS`, o
  restaurado não lê o segundo fator dos sócios nem as credenciais do Pix (cifrados com ela, `segredos.ts`).
- Saúde: `/api/saude` existia (só "ok" e a versão), usada pela implantação. Alertas: a central de alertas da gestão já
  entrega alerta por cargo (`criarAlerta`, natureza "alerta", 7 dias).

## Decisão
1. **Ferramenta: pgBackRest 2.60.1** (repositório oficial do PostgreSQL, o mesmo de onde vem a imagem `postgres:16`;
   montagem conferida com PostgreSQL 16.16). Cópia base + registro contínuo (WAL) arquivado, recuperação até um ponto no
   tempo (PITR), criptografia AES-256 no servidor antes de sair, compressão zstd, retenção, verificação de cada arquivo
   e destinos S3 compatível, SFTP, GCS, Azure e disco. Toda a configuração por variáveis `PGBACKREST_*` de um arquivo
   fora do Git (`/opt/erp/segredos/backup.env`, só root lê). Exemplo fictício: `infra/backup/backup.env.exemplo`.
2. **Peça reutilizável em `infra/backup/`**: imagem `erp-banco:16` (postgres:16 + pgBackRest) e `compose.yml` que vai
   por cima do compose do ambiente (homologação hoje, produção na E23). Só muda o serviço `banco`. O `atualizar.sh` e o
   comando `erp` incluem a peça **apenas se existir `backup.env`**: sem ele, a homologação segue exatamente como hoje.
3. **Agenda** (timers do systemd, horário da loja): completo domingo 03h17; diferencial segunda a sábado 03h17;
   verificação de todos os arquivos no destino quarta 04h47; WAL enviado pelo próprio PostgreSQL a cada pedaço fechado e,
   com movimento, pelo menos a cada 60 s (`archive_timeout`).
4. **Restauração** (`restaurar.sh`, `erp backup restaurar`): `--ultimo` ou `--ate "AAAA-MM-DD HH:MM"`. Antes de restaurar,
   confere se o registro no destino está inteiro (lista os pedaços desde o backup escolhido); com buraco e `--ultimo`,
   para e explica (`--aceitar-lacuna` para seguir conscientemente). Restaura num volume vazio, sobe o banco **sem mandar
   registro ao destino** (não mistura com o backup do original), confere migrações e papéis, mostra a reconciliação e
   só liga os aplicativos com `--ligar` ou `erp backup proteger`. Qualquer falha esvazia o volume e nada sobe: nunca há
   banco restaurado pela metade de pé. O banco que estava no lugar é guardado num volume `..._banco-antes-<data>`.
5. **Monitoramento sem serviço novo**: migração **0066** (`processo_batimento`): o worker grava a cada 15 s, dentro do
   laço da entrega. `/api/saude` passa a dizer `worker` (ok, parado, sem_sinal) e `outbox` (ok, atrasada), só a
   palavra, sem números; o `ok` continua sendo "aplicativo e banco respondem" (a implantação não volta uma versão boa
   por causa de uma fila atrasada). O **vigia** (`vigia.sh`, timer a cada 5 min) junta backup no destino, registro
   esperando para sair, disco e contêiner do worker; `vigia.ts` (dentro da imagem, papel `erp_app`) junta a saúde do
   banco e grava **alertas na central da gestão para os sócios e o administrador**, um por problema, repetindo só depois
   de 6 h, e um "voltou ao normal" informativo. Banco fora: escreve no registro do servidor e no `erp situacao`.
6. **CI**: trabalho "Ensaio do backup" (não obrigatório para a main): shellcheck sempre; ensaio de restauração curto
   quando o PR mexe em `infra/backup`, nas migrações ou na imagem/compose da homologação.

### Destino dos backups (decisão do responsável; serviço pago, sem preço aqui)
| Opção | O que exige | Observação |
|---|---|---|
| **A. Armazenamento de objetos compatível com S3** (AWS S3, Backblaze B2, Cloudflare R2, Wasabi e outros) | Conta no fornecedor; um balde; uma chave de acesso **só desse balde**; endereço e região | É a que o `ligar.sh` configura e a que o ensaio testou (protocolo S3, HTTPS) |
| B. Outro servidor por SFTP | Um segundo servidor com disco, usuário só para o backup, chave SSH e a impressão digital do servidor | O pgBackRest 2.60.1 da imagem tem SFTP; **não ensaiado nesta sessão**: ensaiar antes de ligar |
| C. Google Cloud Storage ou Azure Blob (nativos do pgBackRest) | Conta, balde/contêiner e credencial de serviço | Não ensaiado nesta sessão |

Em todas: em outro fornecedor ou, no mínimo, em outra região que não a do servidor (sumir o servidor não pode levar o
backup junto); homologação e produção em pastas separadas (`/erp-homologacao`, `/erp-producao`).

### Guarda da chave
Perder a frase de criptografia (`PGBACKREST_REPO1_CIPHER_PASS`) = perder todos os backups. Ela é **gerada no servidor**
pelo `ligar.sh` (nunca passa por chat). O **kit de recuperação** (`backup.env` + `erp.env`, mostrado por `erp backup kit`)
fica no gerenciador de senhas dos sócios **e** impresso em envelope lacrado no cofre (`infra/backup/LEIA-ME.md`).

## O que fica com o responsável
👉 1. Escolher o destino (opção A, B ou C acima) e contratar; criar um balde e uma chave de acesso só dele.
👉 2. Dar o "ok" para ligar na homologação; no terminal do servidor, rodar `erp backup ligar` (passo a passo em
   `infra/backup/LEIA-ME.md`, "Ligar no servidor") e responder as perguntas do destino.
👉 3. Logo depois, rodar `erp backup kit` e guardar o kit no gerenciador de senhas dos sócios e impresso, lacrado, no cofre.
👉 4. Responder às hipóteses H1 a H10.
👉 5. Depois de ligado, autorizar um ensaio de restauração no servidor de verdade (num servidor de teste), para medir o
   tempo com o destino pela internet.

## Hipóteses para o "ok"
- **H1** Ferramenta pgBackRest (e não WAL-G nem `pg_dump`).
- **H2** Retenção: 4 backups completos semanais = voltar a qualquer minuto das últimas ~4 semanas.
- **H3** Agenda: completo domingo 03h17, diferencial nos outros dias 03h17, verificação quarta 04h47 (loja fechada).
- **H4** Envio do registro pelo menos a cada 60 s com movimento (RPO esperado de até ~1 min + envio).
- **H5** Se o destino ficar fora muito tempo, até 4 GiB de registro esperam no disco; passando disso, o banco não para,
  mas a recuperação "até o minuto" fica com buraco até o próximo completo (o vigia avisa ao passar de 10 min).
- **H6** Limites do vigia: worker sem batida há 2 min; outbox esperando há 2 min; último backup há 26 h; último completo
  há 8 dias; registro esperando há 10 min; disco 85% (atenção) e 95% (urgente); repetir o alerta a cada 6 h.
- **H7** Alertas para sócio investidor, sócio gerente e administrador (não para o gerente nem o supervisor).
- **H8** `/api/saude` pública mostra só as palavras do worker e da outbox, sem números.
- **H9** Kit de recuperação: gerenciador de senhas dos sócios + cópia impressa lacrada no cofre.
- **H10** Ensaio de restauração a cada 3 meses e após mudança grande, com os tempos anotados nesta decisão.

## Alternativas descartadas
- **WAL-G**: bom, mas é um binário baixado do GitHub fora do gerenciador de pacotes (atualização à mão), sem a
  verificação de cada arquivo do repositório (`verify`) nem a leitura de situação em JSON que o vigia usa.
- **`pg_dump` diário para fora**: simples, mas o RPO vira até 24 h (a meta é 15 min) e o tempo de restaurar cresce com o
  tamanho (refaz índices).
- **Barman**: precisa de um servidor próprio para ele.
- **Backup do volume inteiro pelo painel do fornecedor (snapshot)**: depende do fornecedor, não volta a um minuto
  escolhido e fica no mesmo fornecedor do servidor.
- **Serviço pago de monitoramento**: fora do escopo; o vigia usa o que o sistema já tem (alertas da gestão).

## Consequências
- O banco passa a usar a imagem `erp-banco:16` (postgres:16 + pgBackRest) quando o backup é ligado; o servidor monta essa
  imagem a cada atualização (em cache, segundos). Ligar o backup reinicia o banco uma vez (alguns segundos).
- O destino guarda dados criptografados; quem tem só o destino não lê nada.
- Depende do fornecedor do destino estar no ar: fora do ar, o banco continua; o vigia avisa.
- Um banco restaurado até um ponto anterior cria uma nova "linha do tempo" no registro; o `erp backup proteger` faz um
  backup completo novo logo depois.
- Achado no ensaio: o `pgbackrest verify` (2.60.1) sai com código 0 mesmo encontrando arquivo estragado; o `backup.sh`
  lê o resultado escrito para não deixar passar.
- Achado no ensaio: o banco restaurado precisa da mesma `ERP_CHAVE_SEGREDOS` (kit).
- Não testado aqui (sem acesso): o servidor de homologação de verdade, um fornecedor de verdade, SFTP, GCS e Azure.

## Critério de aceite e evidência
Ensaio `infra/backup/ensaio-restauracao.sh` (verde na sessão, 09/12/2026) e `infra/backup/ensaio-falhas.sh` (verde).
Resultados em "Resultado do ensaio" abaixo. Testes: `packages/dominio/testes/operacao.teste.ts` e
`apps/gestao/testes/api.teste.ts` (PostgreSQL real).

## Resultado do ensaio
Sessão do Claude, 09/12/2026, máquina de 4 núcleos, Docker local. "Outro servidor" = projeto Docker com rede, volume e
contêineres próprios; em comum com o original, só o destino S3 de teste (moto atrás de HTTPS, só no ensaio).
pgBackRest 2.60.1, PostgreSQL 16.16. Falha simulada com `docker kill` (sem desligar direito, como falta de energia).

| Medida | Banco de 25 MB (semente + 5 semanas de vendas fictícias) | Banco de 1,4 GB (mesmo + 1,4 GB fictícios) |
|---|---|---|
| Backup completo (inclui conferir o envio contínuo) | 15 s; 5,1 MB no destino | 58 s; 686 MB no destino |
| Restaurar até o ponto (ler destino, conferir registro, trazer arquivos, aplicar registro, migrações) | 20 s | 29 s |
| Trazer os arquivos do backup | 9 s | 17 s |
| Aplicar o registro até o ponto | 1 s | 4 s |
| **RTO medido**: do início da restauração ao login pelo HTTPS do outro servidor | **21 s** | **30 s** |
| Restaurar até o último dado salvo | 25 s | 21 s |
| **RPO medido**: movimento perdido na falha (último confirmado − último recuperado) | **44,2 s** (42 de 141 pedidos depois do ponto) | **46,4 s** (44 de 144) |

Conferido em cada restauração: impressão digital igual à do original no ponto (pedidos, itens, soma do dinheiro, rodadas,
tickets, movimentos e saldo do estoque no total e por item/área/local, eventos da outbox, conteúdo das fotos, usuários e
as 13 tabelas da fila); nenhum pedido depois do ponto; migrações em dia (64); banco restaurado sem mandar registro ao
destino; gestão no ar com `worker` "ok" na saúde; login do usuário de teste. Até o último dado salvo: idêntico ao
original até o último pedido recuperado (contagem e soma). Reconciliação mostrada: pedidos, baixas e eventos da outbox
entre o ponto e a falha (ex.: 144 pedidos, R$ 14.404,80, 144 baixas, 288 eventos), que só o original tinha.

Leitura honesta dos números:
- RPO medido ~45 s, dentro da meta de 15 min, com o envio a cada 60 s (H4). Um ponto escolhido menos de ~1 min antes da
  falha pode não ter chegado ao destino: o `restaurar.sh` recusa com mensagem clara (visto no ensaio curto com 40 s) e
  o caminho é `--ultimo`.
- RTO medido ~30 s para a parte técnica, com o destino na mesma máquina. Com destino pela internet, soma o tempo de
  baixar o backup (686 MB a 100 Mbit/s ≈ 1 min). **Não medido** (não há como aqui): contratar ou preparar o servidor
  novo, copiar o kit e apontar o domínio; o preparo da homologação levou de 5 a 15 min (decisão 0014). A meta de 2 h
  parece folgada, mas só um ensaio no servidor de verdade (com o "ok") confirma.

Ensaio das falhas (`ensaio-falhas.sh`, verde): destino fora do ar (backup falha com "FALHOU", registro esperando, alerta
do backup e do registro "falhando", restauração para em "não consegui ler o destino", ao voltar o destino o registro sai
sozinho e chega o "voltou ao normal"); chave errada (para em "resposta ilegível... chave de criptografia"); backup
corrompido (64 bytes estragados num arquivo: a verificação semanal acusa e a restauração para); pedaço do registro
apagado (`--ultimo` para em "falta o pedaço"; `--ate` depois do buraco para em "não chega até o ponto pedido";
`--aceitar-lacuna` restaura até antes, conscientemente); vigia com worker parado, backup atrasado (relógio simulado 27 h
à frente), disco cheio (disco de 4 MB em memória a 100%) e banco fora (código 2, registro no servidor). Em toda falha de
restauração: nenhum banco de pé e o volume vazio.

Achados corrigidos durante os ensaios: (1) `pgbackrest verify` sai com 0 mesmo com arquivo estragado; (2) com a chave
errada a resposta vem ilegível; (3) as linhas "FATAL: the database system is starting up" (conexões durante a
recuperação) não são falha: com 1,4 GB a primeira versão do `restaurar.sh` confundia e parava uma restauração boa.
