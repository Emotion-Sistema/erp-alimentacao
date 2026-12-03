# 2026-12-03: E12 disponibilidade

- Assunto da sessão: E12 (RC-09 seções 2 e 2a), pedida inteira ("Comece E12 e faça-a completamente").
- Branch / PR: `feat/e12-disponibilidade`, PR 186 (auto-merge ligado).

## O que foi pedido
Fazer a E12 completa: o estoque decide sozinho o que está à venda; critério "ingrediente zera e os produtos somem; entrada os devolve".

## O que foi feito
- Migração 0036: `produto_acabou` (+ `_fim`), `estoque_margem_online`; tabelas imutáveis; um "acabou" aberto por produto garantido no banco.
- `disponibilidade.ts`: `calcularDisponibilidade` (porções = livre ÷ ficha; tamanhos, adicionais obrigatórios, combo), `impedimentoDeVenda`, `marcarAcabou`/`marcarVoltou`, `painelDeVenda`, margem do delivery.
- Pedido: horário e "acabou" no lançamento; "acabou" no envio (mesmo com liberação) e na reserva; margem do delivery na reserva e no envio sem reserva; avisos de contagem (acabou e venda liberada sem saldo).
- Telas: selos no Novo pedido, "O que está à venda agora" com Acabou/Voltou na Produção, "Margem do delivery" na gaveta do Estoque. Rotas novas na matriz.
- Decisão 0033. Testes: 911 da suíte + 15 de tela (novos: `disponibilidade.teste.ts`, `disponibilidade.spec.ts`).

## O que foi decidido (e por quê)
Hipóteses na 0033: últimas unidades = até 3 porções; só a cozinheira marca acabou (matriz 0011); sem ficha completa não limita; horário barra no lançamento (o item já lançado vai); margem vale em cada área do item; porções só para quem vê saldo (contagem cega).

## O que ficou pendente
Botão Acabou no tablet da estação (E14); testes próprios de opção de combo com tamanho desativado e aviso de venda sem saldo com ingrediente em duas áreas; cache do cálculo se ficar lento.

## O que deu errado ou surpreendeu
- Revisor reprovou 2 rodadas (combo "acabou" passava no envio; margem só na tela; adicionais do combo; porções para quem conta às cegas); aprovou na 3ª.
- Falha única do `primeiro-acesso.teste.ts`: duas suítes ao mesmo tempo recriavam o mesmo banco auxiliar. Reproduzida e corrigida (banco por processo).
- Testes de tela do Novo pedido dependiam da hora (horário de venda): o cardápio do teste vem "à venda" por interceptação.

## 👉 Ficou para o responsável
Testar na homologação: Produção → Acabou/Voltou e o selo no Novo pedido.

## Skills usadas / skill que valeria criar
tela-da-gestao, matriz-de-permissoes, migracao-segura, teste-idempotencia-estoque, checklist-pr, encerrar-sessao.
