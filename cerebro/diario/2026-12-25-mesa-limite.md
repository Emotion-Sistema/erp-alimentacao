# 2026-12-25: mesa pelo QR, limite por grupo de rota (G1) e cardápio na memória (G2)

- Assunto da sessão: corrigir os gargalos G1 e G2 do teste de carga do Portão 3 (`docs/portao3/carga-2026-12-25.md`),
  só na página da mesa pelo QR. G3 (trava do estoque) e G4 (painel do caixa) ficam para outros PRs.
- Branch / PR: `fix/mesa-limite-por-rota`.

## O que foi pedido
- G1 (defeito): as rotas da mesa usavam o mesmo contador de limite para ler, entrar, marcar e chamar. A página lê a cada
  2 s, então o celular não chamava o atendente depois de ~20 s e a segunda pessoa não entrava depois de 1 minuto.
- G2: cada leitura recalculava o cardápio inteiro com a disponibilidade (p95 12,6 s no 5x).

## O que foi feito
- `apps/loja/src/servidor/mesa.ts`: um contador por grupo de rota (`mesa:ler|entrar|marcar|chamar:cel|ip|mesa`), na
  ordem celular, IP, mesa (quem passou do próprio limite não gasta o da mesa inteira). Limites em `LIMITES_DA_MESA`.
- O cardápio da unidade guardado na memória do servidor da loja pelo `LOJA_CACHE_SEGUNDOS` (padrão 5 s, o mesmo da loja
  online; 0 desliga). Leituras juntas esperam o mesmo cálculo; cálculo que falhou não fica guardado.
- `packages/dominio/src/mesa-qr.ts`: `verMesaPublica` ganhou um parâmetro opcional com a fonte do cardápio (padrão:
  calcula na hora). O domínio continua sem memória; lançar e enviar conferem a venda no banco como antes.
- Testes novos em `apps/loja/testes/mesa-api.teste.ts` (PostgreSQL real): 2 celulares no mesmo IP lendo 60 vezes cada
  (2 minutos de leitura na mesma janela do limite) e depois chamar, marcar e entrar passam; rajada em cada grupo e em cada
  contador dá 429; grupo barrado não barra os outros; celular barrado não gasta a mesa; 1 cálculo para leituras seguidas
  (até de mesas diferentes da unidade), recalcula no prazo, sem memória com 0; cálculo com erro não fica guardado; item
  que "acabou" com o cardápio antigo na memória: lançar pelo celular é recusado (409) e nada entra na comanda.
- Sabotagens (todas ficaram vermelhas): contador único (4 testes; chamar, marcar e entrar deram 429, o G1); ordem antiga
  dos contadores (1); sem memória (2); memória que não vence (2); erro guardado (1).

## O que foi decidido (e por quê)
- Números e hipóteses na decisão 0034 ("Atualização: Portão 3"). Mudaram: ler por IP 1800 para 3600 e entrar por IP 5
  para 20, porque com o Wi-Fi da loja o salão inteiro pode chegar num IP só (26 celulares no 1x; ~4 comandas novas no
  pior minuto). Os outros ficaram como estavam.
- Reusar `LOJA_CACHE_SEGUNDOS` (mesmo app, mesmo significado), em vez de criar outra variável; os testes de tela já
  usam 0. O código da loja online não foi tocado (outro agente está nele): a leitura da variável foi repetida no mesa.ts.

## Rodada 2 (revisão do PR 464: reprovado sem achado alto; M1, M2, M3 corrigidos)
- **M1:** os testes do limite esperavam a virada do minuto (`naMesmaJanela`, margem de 20 a 30 s) e podiam estourar o
  limite de 20 s do teste. Agora o limitador aceita um relógio (`limitarRequisicoes(db, chaves, agora)`) e o servidor da
  mesa tem `usarRelogioDoLimite` para os testes: cada teste conta num minuto do futuro só dele. Rodado começando nos
  segundos :00, :35, :41 e :55: 20 de 20 nas quatro; o teste mais longo leva ~3 s.
- **M2:** o contador da mesa só conta quem tem sessão valendo nela (`celularEstaNaMesa`, no domínio). Exceções: entrar
  (a mesa conta todos; o IP 20 fica abaixo da mesa 30) e sem IP conhecido (fora do proxy: a mesa conta todos, para nunca
  ficar sem limite). Prova do revisor como teste: um IP de fora, sem cookie, com cookies inventados e com o de outra mesa,
  faz 20 chamados e 50 leituras; o cliente da mesa, de outro IP, recebe 200 nos dois e o contador da mesa não sobe.
- **M3:** teste com uma 2ª unidade: o prato "acabou" só na loja 1; com o cache ligado, a mesa da loja 1 vê "acabou" e a
  da loja 2 vê "disponível", 2 cálculos (um por loja).
- Baixos B1 a B3 anotados na decisão 0034 e no PR.
- Sabotagens da rodada 2 (todas vermelhas): mesa conta todos (1 teste), entrar só com sessão (1), sem IP sem limite (2),
  chave fixa do cache (2), contador único (6), mesa antes do celular (4).
- Ambiente: uma execução de sabotagem parou no preparo do banco (53200 "out of shared memory" no DROP SCHEMA, as outras
  sessões recriando os bancos delas ao mesmo tempo; o preparo tenta 6 vezes). Rodada de novo, deu o esperado.

## Rodada 3 (2ª revisão do PR 464: reprovado só por N1; B4, B5 e B6 pedidos junto)
- **N1:** os testes novos usavam a mesa m6 da loja de teste, que o `mesa-qr.teste.ts` deixa com 30 celulares (o máximo).
  Conforme a ordem dos arquivos, o entrar recebia 409 (reproduzido com a semente 1798235787718: 4 falhas). Causa
  corrigida: o `mesa-api.teste.ts` cria uma loja (unidade) só dele, aberta o dia todo, e todas as mesas dele são dessa loja
  (a do M3 é outra loja própria). Os avisos contados pelo nome da mesa também filtram pela loja. Sabotagem (voltar à loja
  compartilhada): 5 falhas com 409.
- **B4:** a mesa ficou acima do IP em todo grupo (ler 7200, marcar 600, chamar 40; entrar continua 30 com IP 20): o IP
  conta antes, então um IP sozinho, por mais vezes que entre, não fecha a mesa. Teste: o mesmo IP entra 3 vezes e chama
  até ser barrado; a mesa contou 20 e o cliente de outro IP ainda chama. Sabotagem (chamar 20 por mesa): vermelho, também
  sem a conferência "IP abaixo da mesa".
- **B6:** testes de `celularEstaNaMesa` para celular tirado ("Tirar da mesa") e comanda paga pelo caixa (Pix no caixa
  aberto), além de código ou segredo inválido e celular de outra mesa. Sabotagem (olhar só a sessão, sem tirado nem
  paga): vermelho.
- **B5:** anotado na 0034 e no `publicar` (a mesa também depende de `CONFIAR_PROXY: "1"`).
- Sementes: a do revisor no conjunto dele (`apps/loja/testes` + `mesa-qr`); e 1798235787718, 20261225, 314159 e 7 nos 4
  arquivos com mesas (mesa-qr, caixa-dividir, clube-mesa, mesa-api). Todas verdes; na 7 o mesa-api roda antes do mesa-qr.

## Pendências
- Medir de novo o cenário (c) da carga depois que este PR entrar.
- A carga pôs cada celular num IP; se a loja tiver Wi-Fi aberto aos clientes, vale um cenário com todos num IP só.
- Wi-Fi aberto aos clientes: confirmado pelo responsável em 25/12/2026 (o salão pode chegar por um IP só). Números
  mantidos; B1 segue como risco aceito; sugestão para depois: códigos inválidos num contador separado (anotado na 0034).
- PR 464 aprovado na 3ª revisão; só o texto do B7 corrigido depois: 2 IPs no máximo já fecham a mesa no chamar e no
  marcar (exige 2 redes e várias entradas visíveis ao atendente como "Cliente N"; risco aceito, na 0034).
- Sugestão para depois: um teto geral para todas as rotas da mesa, como o "todos" da loja online.
