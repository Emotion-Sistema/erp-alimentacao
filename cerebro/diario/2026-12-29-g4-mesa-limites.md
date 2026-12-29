# 29/12/2026: G4, limites da mesa e origem do POST da loja

Branch `fix/g4-mesa-limites`. Sem migração. Detalhes na decisão 0034, "Atualização: G4".

## O que mudou
- **Item 17:** o QR que não vale (inventado ou trocado) conta só em `mesa:invalido:ip` (600/min) e `mesa:invalido:todos`
  (30.000/min), e não gasta o entrar do salão nem o contador da mesa. Leitura nova no domínio: `situacaoNaMesa`
  (`qr_invalido`, `na_mesa`, `fora`), mais leve que o antigo `celularEstaNaMesa` (que continua exportado). Hipótese H-G4-1.
  O "teto geral para todas as rotas da mesa" já existia (fusível por grupo, 26/12); um teto somado não foi criado (abaixo
  da soma, 17 redes no ler barrariam o entrar de quem chega, que hoje exige 150).
- **Item 20:** trocar o motivo do chamado sem ser atendido avisa no máximo 1 vez por celular a cada 2 minutos
  (`CHAMADO_DO_CELULAR_MINUTOS`, H-G4-2). O chamado novo fica gravado e a comanda mostra o motivo mais novo; depois do
  "Atendi" avisa na hora. `chamarPelaMesa` ganhou um `agora` opcional, só para o teste (a tabela `aviso` é só inserção).
- **Item 18:** todo POST da loja exige a origem (`conferirOrigem(req, { exigir: true })`, agora também na mesa e no
  "revisar"). `Sec-Fetch-Site` diferente de `same-origin` é recusado com ou sem Origin; sem Origin mas com `same-origin`,
  passa. Nenhum cliente legítimo manda POST sem Origin (service worker já mandava; a loja não tem webhook).

## O que surpreendeu
- Os testes antigos dos limites usavam códigos inventados como alvo; com o item 17 eles iriam para o contador do QR
  inválido. Passaram a usar QRs de verdade, cada um numa loja nova (`qrNumaLojaNova`).
- O teste do totem `apps/totem/testes/rede-publica.teste.ts` documenta que a loja "só exige a origem quando pedido": por
  isso o padrão de `conferirOrigem` continua `exigir = false` e cada rota da loja passa `exigir: true` (o arquivo do totem
  estava fora do escopo). Quando o totem estiver livre, dá para trocar o padrão e tirar o parâmetro.
- O servidor da loja de verdade (`next dev`) num banco novo precisa das permissões do `erp_loja` (`permissoesDaLoja`),
  como faz o apoio dos testes.

## Pendente
- O "ok" do responsável para H-G4-1 e H-G4-2 (0034).

## CI do PR 710: corrida no "Li e entendi" (não era da mesa)
- O teste de tela `avisos.spec.ts` ("gerente envia, o caixa vê no sino, confirma") falhou com `aviso_destino_check2`
  (resolvido antes do visto). Causa: o sino marca o visto ao mesmo tempo que o "Li e entendi"; o visto gravado por uma
  transação que começou depois deixava o `now()` do resolver para trás, e o banco recusava. Correção em
  `packages/dominio/src/avisos.ts`: `resolvido_em = greatest(now(), visto_em)`. Teste novo em `avisos.teste.ts` (o visto à
  frente do now() do resolver); sabotagem (voltar ao `now()`) deu exatamente o erro do CI.
