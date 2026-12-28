# 2026-12-28: backup lento (22 min para 58 MB)

- Assunto: pendência de 23/12 ("1º backup completo da homologação levou 22 min para 58 MB"). Branch `fix/backup-lento`.
- Causa (medida): o banco tem ~3.100 arquivos pequenos e o pgBackRest mandava cada um num envio separado ao destino. Pela
  internet (B2, US East) cada envio leva ~0,4 s: 3.100 × 0,4 s ≈ 21 min. No CI, destino na mesma máquina: 14 s.
- Medida na sessão (pgBackRest 2.50 do Ubuntu, banco com a semente de 31 MB, S3 de mentira com 0,1 s por pedido, tudo em
  /var/tmp, apagado no fim): sem agrupar 339 s e ~3.200 pedidos; agrupado (`bundle`) 7 s e ~45 pedidos. Restauração:
  2.400 downloads (91 s com 4 de cada vez) contra 6 (2 s).
- Correção: `infra/backup/compose.yml` com `PGBACKREST_REPO1_BUNDLE=y` e `PGBACKREST_PROCESS_MAX=2` (no compose para valer
  na homologação já ligada sem mexer no backup.env). Conferido: diferencial agrupado sobre completo antigo e restauração
  com dados iguais; `verify` acusa arquivo agrupado estragado. `ensaio-falhas.sh` estraga o maior arquivo de dados
  (agrupado ou não).
- Não rodado aqui: os ensaios com Docker (`docker build` proibido nesta sessão); o CI roda o ensaio curto de restauração.
- Na implantação da main, a homologação reinicia o banco uma vez (alguns segundos), como numa troca de imagem.
- Conferir: o tempo do próximo backup completo da homologação (domingo de madrugada).
