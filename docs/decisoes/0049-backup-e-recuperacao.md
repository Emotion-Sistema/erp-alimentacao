# 0049: backup contínuo, restauração ensaiada e monitoramento (E22)

- Data: 09/12/2026
- Status: proposta (construída na branch `feat/e22-backup`; as hipóteses H1 a H12 esperam o "ok" do responsável; nada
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
1. **Ferramenta: pgBackRest 2.60.1, versão fixa no Dockerfile** (`2.60.1-1.pgdg13+1`; repositório oficial do PostgreSQL, o mesmo de onde vem a imagem `postgres:16`;
   montagem conferida com PostgreSQL 16.16). Cópia base + registro contínuo (WAL) arquivado, recuperação até um ponto no
   tempo (PITR), criptografia AES-256 no servidor antes de sair, compressão zstd, retenção, verificação de cada arquivo
   e destinos S3 compatível, SFTP, GCS, Azure e disco. Toda a configuração por variáveis `PGBACKREST_*` de um arquivo
   fora do Git (`/opt/erp/segredos/backup.env`, só root lê). Exemplo fictício: `infra/backup/backup.env.exemplo`.
2. **Peça reutilizável em `infra/backup/`**: imagem `erp-banco:16` (postgres:16 + pgBackRest) e `compose.yml` que vai
   por cima do compose do ambiente (homologação hoje, produção na E23). Só muda o serviço `banco`. O `atualizar.sh` e o
   comando `erp` incluem a peça **apenas se existir `backup.env`**: sem ele, a homologação segue exatamente como hoje.
3. **Agenda** (timers do systemd, horário da loja): completo domingo 03h17; diferencial segunda a sábado 03h17;
   verificação de todos os arquivos no destino e dos buracos no registro quarta 04h47; WAL enviado pelo próprio
   PostgreSQL a cada pedaço fechado e, havendo qualquer escrita, a cada 60 s (`archive_timeout`). Na prática o sistema
   sempre escreve (o worker grava a cada minuto mesmo com a loja parada): **medido, 1440 envios por dia, mediana de 14 KB
   cada no destino (cerca de 20 MB/dia)**, com ou sem o batimento (ver "Batimento e registro" abaixo). Cada execução do
   backup grava o resultado em `estado/backup-<tarefa>.json`; o diário e a verificação conferem buracos no registro
   seguindo a linha do tempo (o `pgbackrest verify` 2.60.1 não acusa pedaço apagado).
4. **Restauração** (`restaurar.sh`, `erp backup restaurar`): `--ultimo` ou `--ate "AAAA-MM-DD HH:MM"`. Antes de restaurar,
   confere se o registro no destino está inteiro (lista os pedaços desde o backup escolhido); com buraco e `--ultimo`,
   para e explica (`--aceitar-lacuna` para seguir conscientemente). Restaura num volume vazio, sobe o banco **sem mandar
   registro ao destino** (não mistura com o backup do original), confere migrações e papéis, mostra a reconciliação e
   só liga os aplicativos com `--ligar` ou `erp backup proteger`. Qualquer falha esvazia o volume e nada sobe: nunca há
   banco restaurado pela metade de pé. O banco que estava no lugar é guardado num volume `..._banco-antes-<data>`.
   `--ate` só aceita `AAAA-MM-DD HH:MM` e pede SIM repetindo a data por extenso e há quanto tempo foi; horários no fuso
   da loja (`ERP_FUSO`, padrão America/Sao_Paulo). **Trava** (`estado/restauracao-pendente`): criada quando a restauração
   começa a mexer no banco (depois de esperar uma atualização automática em andamento, trava `estado/trava`); enquanto
   existir, o `atualizar.sh` sai na hora (não sobe banco vazio nem liga o worker antes da reconciliação), o backup diário
   não roda e o vigia alerta "restauração pendente". Só o `erp backup proteger` tira: ele liga o envio, manda ao destino
   o histórico da linha do tempo nova (a promoção com o envio desligado não o marca para envio; conferido no ensaio),
   faz um backup completo novo e **instala e liga os timers do backup e do vigia** (servidor restaurado não fica sem eles).
   A restauração acerta a senha do superusuário para a do servidor novo: o kit só precisa das chaves do aplicativo.
   Revisão (25/12/2026, revisão de segurança do Portão 3, M3): o kit leva `ERP_CHAVE_SEGREDOS`, `ERP_CHAVE_CLUBE` (CPF dos
   membros do Clube, decisão 0072), `ERP_CHAVE_ENTREGA` (código da entrega, decisão 0073) e o par do Web Push
   (`infra/backup/kit.sh`). Antes, sem a do Clube, o servidor restaurado sorteava outra e os CPFs ficavam ilegíveis. A CI
   (`conferir-variaveis.sh`) recusa chave nova no `erp.env` que não esteja no kit nem na lista do que fica de fora. Se o
   seu kit não tem as linhas `ERP_CHAVE_CLUBE` e `ERP_CHAVE_ENTREGA`, rode `erp backup kit` de novo e troque o guardado;
   o `colar-kit` aceita um kit sem elas, mas avisa qual faltou e o efeito (revisão do PR 465, M1).
   Pendências anotadas na revisão do PR 465: (B2) a trava da CI só confere as variáveis que o `atualizar.sh` e o
   `preparar-servidor.sh` criam; uma linha posta à mão no `erp.env` do servidor não é vista: fica para a E23 (produção).
   (B3) as ações do GitHub presas por SHA não têm atualizador automático (dependabot) e as versões v4 de hoje rodam em
   Node 20, que o GitHub está tirando: trocar para as versões novas, conferidas, antes da produção.
   A trava registra se a restauração **terminou** (depois das migrações); o `proteger` recusa a que parou no meio (subiria
   um banco vazio). O `--ligar` pede confirmação explícita (envio desligado até o proteger) e **não liga o worker**:
   com a trava, o worker não roda por nenhum caminho (o `atualizar.sh` sai, a restauração não o liga), então nenhuma
   nota fiscal (E20), ticket ou consulta de Pix sai antes do proteger. A reconciliação lista as notas pendentes, as sem
   resposta do emissor, os cancelamentos pedidos e o último número de cada série, e pede conferência no portal do emissor
   antes do proteger.
   Buraco no registro: para dizer se o backup falhou (e para o proteger), conta só a partir do **último backup completo**.
   Buraco antes dele (ex.: o tempo entre a restauração e o proteger, com o envio desligado; segunda revisão) vira um
   aviso separado de atenção, "Janela do backup" ("não dá para voltar a um minuto entre X e Y"), uma vez por buraco,
   sem bloquear nada. O batimento do worker que vem no backup é do servidor ORIGINAL: a restauração o apaga logo depois
   da recuperação, antes de ligar qualquer coisa, e a saúde e o vigia dizem "sem sinal" até o worker deste servidor
   bater (achado no CI do PR 291: restaurando em 15 s, o batimento herdado tinha menos de 2 min e a saúde dizia "worker
   ok" sem worker). O aviso diz os horários da loja em que a janela começa (chegada ao destino do último pedaço antes
   do buraco) e termina (fim do backup completo seguinte); a chave é só o buraco, então o mesmo buraco não volta a ser
   avisado a cada completo novo. O `--ligar` e o manual dizem: não lance pedidos antes do `erp backup proteger`; a
   cozinha não recebe pedidos até lá.
5. **Monitoramento sem serviço novo**: migração **0066** (`processo_batimento`): o worker grava a cada 15 s, dentro do
   laço da entrega. `/api/saude` (pública) mostra a todos só `ok` e `versao` (o que a implantação precisa); `worker` (ok,
   parado, sem_sinal) e `outbox` (ok, atrasada), só em palavras, aparecem apenas para quem entrou com sessão confirmada.
   A conta fica guardada 5 s e cada endereço pode pedir 60 vezes por minuto (chamada interna, 600). O `ok` continua sendo
   "aplicativo e banco respondem" (a implantação não volta uma versão boa por causa de uma fila atrasada). O **vigia**
   (`vigia.sh`, timer a cada 5 min) junta backup no destino, resultado de cada execução do backup, trava de restauração,
   registro esperando para sair, disco e contêiner do worker (parado só em duas leituras, 10 s entre elas); `vigia.ts`
   (dentro da imagem, papel `erp_app`) junta a saúde do banco (batida também confirmada em duas leituras) e grava
   **alertas na central da gestão para os sócios e o administrador**: um por pessoa (na primeira unidade em que ela tem
   o cargo, sem repetir para quem vê várias), um por problema, de novo só depois de 6 h, ou na hora se a prioridade subir
   (disco de atenção para urgente) ou se for um problema NOVO do mesmo tipo (ex.: depois de um arquivo estragado, um
   buraco no registro: achado no ensaio das falhas), e um "voltou ao normal" informativo. Envio do registro desligado com o backup ligado
   também alerta (urgente). Banco fora: escreve no registro do servidor e no `erp situacao`.
   **Antes do `erp backup ligar`, a homologação NÃO é vigiada** (nem backup contínuo, nem timers): o vigia nasce com o
   backup.
6. **CI**: trabalho "Ensaio do backup" (não obrigatório para a main): shellcheck e o teste da conferência de buracos
   sempre; ensaio de restauração curto quando o PR mexe em `infra/backup`, nas migrações ou na imagem/compose da
   homologação, com as imagens base pelo espelho `mirror.gcr.io` e 3 tentativas de montagem (rede ruim não o deixa
   vermelho; nunca é pulado nem marcado como "pode falhar").

### Batimento e registro (medido, `infra/backup/ensaio/medir-wal.sh`, 5 min cada, projetado para 24 h)
| Sistema parado | Envios ao destino por dia | Avanço do registro por dia* |
|---|---|---|
| Worker ligado, batimento como está (tabela normal) | 1440 | ~23 GB |
| Worker ligado, batimento sem gerar registro (UNLOGGED) | 1440 | ~23 GB |
| Sem worker | 576 | ~9 GB |

\* Avanço do ponteiro do registro: cada pedaço fechado pelo `archive_timeout` conta 16 MB, quase todo vazio. O que vai
ao destino é comprimido: mediana de 14 KB por envio (maior visto: 3,6 MB, durante a carga da semente). O batimento de
15 s não muda nada (as outras tarefas do worker já escrevem a cada minuto); por isso ficou como está. Quem controla os
envios é o `archive_timeout` (H4): 60 s = até ~1 min de perda e ~1440 envios/dia; 300 s = até ~5 min e ~288/dia.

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
pelo `ligar.sh` (nunca passa por chat). O **kit de recuperação** (`backup.env` inteiro + só a linha `ERP_CHAVE_SEGREDOS`
do `erp.env`, mostrado por `erp backup kit`; o servidor novo mantém o próprio `ERP_DOMINIO` e as próprias senhas)
fica no gerenciador de senhas dos sócios **e** impresso em envelope lacrado no cofre (`infra/backup/LEIA-ME.md`).

## O que fica com o responsável
👉 1. Escolher o destino (opção A, B ou C acima) e contratar; criar um balde e uma chave de acesso só dele.
👉 2. Dar o "ok" para ligar na homologação; no terminal do servidor, rodar `erp backup ligar` (passo a passo em
   `infra/backup/LEIA-ME.md`, "Ligar no servidor") e responder as perguntas do destino.
👉 3. Logo depois, rodar `erp backup kit` e guardar o kit no gerenciador de senhas dos sócios e impresso, lacrado, no cofre.
👉 4. Responder às hipóteses H1 a H12.
👉 5. Depois de ligado, autorizar um ensaio de restauração no servidor de verdade (num servidor de teste), para medir o
   tempo com o destino pela internet.

## Hipóteses para o "ok"
- **H1** Ferramenta pgBackRest (e não WAL-G nem `pg_dump`).
- **H2** Retenção: 4 backups completos semanais = voltar a qualquer minuto das últimas ~4 semanas.
- **H3** Agenda: completo domingo 03h17, diferencial nos outros dias 03h17, verificação quarta 04h47 (loja fechada).
- **H4** Envio do registro a cada 60 s (RPO medido ~45 s; ~1440 envios/dia de ~14 KB). Alternativa: 300 s (~288/dia,
  perda de até ~5 min, ainda dentro da meta de 15 min).
- **H5** Se o destino ficar fora muito tempo, até 4 GiB de registro esperam no disco; passando disso, o banco não para,
  mas a recuperação "até o minuto" fica com buraco até o próximo completo (o vigia avisa ao passar de 10 min).
- **H6** Limites do vigia: worker sem batida há 2 min; outbox esperando há 2 min; último backup há 26 h; último completo
  há 8 dias; registro esperando há 10 min; disco 85% (atenção) e 95% (urgente); repetir o alerta a cada 6 h.
- **H7** Alertas para sócio investidor, sócio gerente e administrador (não para o gerente nem o supervisor).
- **H8** `/api/saude` pública mostra só `ok` e a versão; o worker e a outbox, só a quem entrou; 60 pedidos por minuto por
  endereço e a conta guardada 5 s.
- **H11** Alerta da operação uma vez por pessoa, na primeira unidade em que ela tem o cargo de sócio ou administrador.
- **H9** Kit de recuperação: gerenciador de senhas dos sócios + cópia impressa lacrada no cofre.
- **H10** Ensaio de restauração a cada 3 meses e após mudança grande, com os tempos anotados nesta decisão.
- **H12** Versão do pgBackRest fixa (2.60.1); trocar = mudar o Dockerfile e rodar os ensaios. Se o repositório deixar de
  oferecer essa versão, a montagem para com erro claro e a atualização automática fica na versão anterior.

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
- Achado na revisão (conferido no ensaio do servidor): com o envio desligado durante a conferência, o histórico da linha
  do tempo nova (`00000002.history`) não chega ao destino; o `proteger` manda.
- Antes do "ligar", a homologação não tem backup contínuo nem vigia: um problema nela não gera alerta.
- Não testado aqui (sem acesso): o servidor de homologação de verdade, um fornecedor de verdade, SFTP, GCS e Azure.

## Critério de aceite e evidência
Ensaios `infra/backup/ensaio-restauracao.sh`, `ensaio-falhas.sh` e `ensaio-servidor.sh` (verdes na sessão, 09/12/2026)
e `ensaio/conferir-registro.teste.sh`.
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

**Rodada final, depois das correções do revisor (mesmo dia, mesmo código deste commit):** ensaio completo (25 MB) com
RTO de **19 s** até o login (restaurar até o ponto 18 s: trazer os arquivos 8 s, aplicar o registro 1 s, migrações e
senha 4 s, ligar 3 s) e RPO de **51,9 s** (49 de 144 pedidos depois do ponto); ensaio curto (o do CI) com RTO de 18 s e
RPO de 16,8 s; ponto no minuto cheio (`--ate` só `HH:MM`), saúde detalhada só com sessão, trava criada no restaurado.
Os números de 1,4 GB acima são da rodada anterior (as fases de trazer arquivos e aplicar o registro não mudaram).
Ensaio do servidor (`ensaio-servidor.sh`, verde): `ligar.sh` (chave gerada, 600, primeiro completo, 4 timers); verificação
boa; restaurar sem `--substituir` para antes de mexer e sem trava; `--substituir` esperou a atualização em andamento,
guardou o banco antigo, deixou o worker parado e criou a trava; com a trava o `atualizar.sh` e o backup diário não fazem
nada e o vigia alerta; antes do `proteger` o `00000002.history` NÃO estava no destino, depois sim; timers ligados; trava
fora; verificação com um pedaço da linha nova apagado falha e o alerta chega aos sócios.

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
Achados da revisão e dos ensaios seguintes, corrigidos: (4) o `pgbackrest verify` também não acusa pedaço do registro
apagado: a conferência de buracos roda no backup diário e na verificação; (5) a conferência de buracos precisa seguir a
linha do tempo MAIS NOVA em cada pedaço: a linha antiga fica no destino com pedaços além do ponto da troca e taparia o
buraco da nova (teste `ensaio/conferir-registro.teste.sh`); (6) um problema novo de backup (buraco) logo depois de outro
(arquivo estragado) ficava calado por 6 h: agora cada problema tem a sua chave.

## Backup lento (28/12/2026)
O 1º backup completo da homologação (destino Backblaze B2, US East) levou **22 min para 58 MB**. No ensaio do CI, com o
destino na mesma máquina, o mesmo backup leva **14 s**. A diferença não é tamanho nem compressão: é a **quantidade de
envios**. Medido nesta sessão (banco com as 170 migrações e a semente, 31 MB; pgBackRest 2.50 do Ubuntu; destino S3 de
mentira com um atraso fixo de 0,1 s por pedido, para fazer de conta a distância):
| Backup completo | Pedidos ao destino | Tempo |
|---|---|---|
| Como estava (cada arquivo um envio, 1 de cada vez) | ~3.200 | 339 s |
| Como estava, 4 ao mesmo tempo | ~3.200 | 90 s |
| **Agrupado (`repo1-bundle`), 1 de cada vez** | **~45** | **7 s** |
| Agrupado, 4 ao mesmo tempo | ~45 | 7 s |

O banco tem ~3.100 arquivos, quase todos pequenos (cada tabela e índice tem os seus). 22 min ÷ ~3.100 envios ≈ 0,4 s por
envio, o normal de um armazenamento pela internet: bate com a medida. A restauração tinha o mesmo problema (2.400
downloads: 91 s com 4 ao mesmo tempo e 0,1 s de atraso; agrupada, 6 downloads e 2 s), e a restauração conta no RTO.
**Correção:** `infra/backup/compose.yml` liga `PGBACKREST_REPO1_BUNDLE=y` e `PGBACKREST_PROCESS_MAX=2` no banco (no
compose, não no `backup.env`, para valer também na homologação já ligada, sem mexer no arquivo dela). Vale para os backups
novos; os antigos continuam legíveis. Conferido na sessão: diferencial agrupado em cima de um completo sem agrupar, e a
restauração dele com os dados iguais aos do original; a verificação (`pgbackrest verify`) acusa um arquivo agrupado
estragado ("checksum invalid"); restauração de backup agrupado. O `ensaio-falhas.sh` estraga agora o maior arquivo de
dados do backup (agrupado ou não). Estimativa (não medida no B2): ~45 pedidos × 0,4 s + o envio de ~6 MB, menos de 1 min.
👉 Conferir no próximo backup completo da homologação (domingo de madrugada; `erp backup situacao` ou o registro do
`erp-backup@completo`) quanto tempo levou.

