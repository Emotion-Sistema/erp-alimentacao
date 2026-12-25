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

## Pendências
- Medir de novo o cenário (c) da carga depois que este PR entrar.
- A carga pôs cada celular num IP; se a loja tiver Wi-Fi aberto aos clientes, vale um cenário com todos num IP só.
