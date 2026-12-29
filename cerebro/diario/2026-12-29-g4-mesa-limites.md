# 29/12/2026: G4, limites da mesa e origem do POST da loja

Branch `fix/g4-mesa-limites`. Migração 0196 (desde a 1ª revisão: a função dos chamados em aberto e o índice dos chamados). Detalhes na decisão 0034, "Atualização: G4".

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

## Revisão do PR 710 (reprovado: B1 no item 20; leves L1 a L4)
- **B1:** o chamado calado virava o "último motivo" e calava as repetições até o "Atendi": o "Pedir a conta" podia nunca
  avisar. Regra nova decidida pelo revisor (a, b, c na 0034, H-G4-2): cala só o motivo com aviso em aberto (sem "Li e
  entendi", sem "Atendi", não vencido); outro motivo até 2 min de um aviso em aberto é gravado sem aviso, e o toque depois
  dos 2 min avisa; aviso resolvido não segura. A loja não lê quem resolveu: migração **0196** (renumerada da 0183, que é do PR 715), função estreita
  `mesa_chamados_em_aberto(sessão)` (só o motivo e a hora), no `erp_loja` (papeis-regras e ensaio atualizados).
- **L1:** trava por celular no chamado (9 toques juntos davam 3 avisos; agora 1). Teste de concorrência; sem a trava, 5 avisos.
- **L2:** a guarda das rotas virou função testada: reconhece só duas formas de rota, cobre PUT, PATCH e DELETE, e ignora
  comentários (sem confundir o "//" de um endereço dentro de texto). Sabotagens reais (reexportação, PUT sem origem,
  conferirOrigem só em comentário): vermelhas.
- **L3:** anotado na 0034: o fusível do QR inválido não poupa o banco (a leitura e o contador vêm antes da recusa).
- **L4:** o PR 702 tem a mesma correção de `avisos.ts`; se ele entrar antes, fica a versão dele.
- Testes num PostgreSQL só meu (porta 5744), por causa das senhas dos papéis no servidor compartilhado.
- **Lição:** função nova da loja entra nas três listas exatas do `erp_loja`: `packages/banco/src/papeis-regras.ts`,
  `infra/homologacao/ensaio-local.sh` e `packages/dominio/testes/loja-papel.teste.ts` (o CI pegou a terceira).
- **Lição:** o número da migração se confere na main **e** nos PRs abertos e branches (a 0183 já era do PR 715).
- O PR 702 entrou na main com a mesma correção de `avisos.ts`: fica a versão dele (o teste reproduz a corrida com trava real);
  a minha duplicata saiu na junção.

## Revisão do PR 710, 2ª rodada (aprovado com um buraco: L1)
- **Regra (d):** ajustar, conta aos 30 s (calada), "Li e entendi" no ajustar: a conta nunca avisava se o cliente não tocasse
  de novo. Agora o worker, a cada 30 s, avisa o último chamado calado sem aviso em aberto que o segure (`avisarChamadosCalados`;
  trava do celular; o aviso guarda o `chamadoId`). Índice novo na 0196 (`mesa_sessao_evento_chamado_em`). A repetição do motivo
  com aviso em aberto deixou de ser gravada (senão ela tomava o lugar do chamado calado).
- **L2:** testes do "Desfazer" e do vencimento na função da 0196, com sabotagem de cada. **L3:** a função não é "só do
  erp_loja" (a gestão e o worker executam pela regra geral); frase corrigida.
- **Surpresa:** um teste ordenava `id::text` pelo apelido (texto): "100" vinha antes de "99" e o teste passava ou falhava ao
  acaso. Ordenar pela coluna da tabela (`ORDER BY a.id`).
- **Regra do responsável (29/12):** neste PR entraram a 2 ("Pedir a conta" sempre na hora) e a 3 (os motivos juntos num aviso
  só, `dados.motivos`; a função da 0196 devolve uma linha por motivo). A 4, a 5 e a 7 (reaviso aos 3 min com o supervisor ou o
  gerente do salão, urgente aos 6 min, o estado na tela do cliente) vão num PR próprio, migração reservada 0199.
- **Quase perdi trabalho:** numa sabotagem, ia restaurar a migração com `git checkout` (que apagaria as mudanças ainda sem
  commit); o modo automático barrou. Restaurar sabotagem sempre por cópia de segurança (`cp`), nunca por `git checkout`.

## Revisão do PR 710, 3ª rodada (aprovado; leves L1, L2, L3, L5)
- **L1:** o aviso de antes desta versão (sem `chamadoId`) cobre o chamado do mesmo motivo da mesma transação (até 10 s antes
  ou depois); sem isso, o chamado antigo já visto avisava de novo ao subir o worker novo. **L2:** a escolha da volta já tira os
  celulares mortos (comanda fechada ou paga, tirado, QR trocado), com o mesmo filtro de sob a trava; teste com 201 mortos na
  frente de um vivo. **L3:** testes de comanda fechada, conta paga e QR trocado (cada filtro com sabotagem vermelha).
- **L4:** a conta sempre na hora também para quem não entrou na comanda vai para o PR da 0199 (anotado na 0034).
