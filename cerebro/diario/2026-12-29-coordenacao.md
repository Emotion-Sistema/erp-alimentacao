# 2026-12-27 (noite) a 29/12: coordenação

## Pedido
- 27/12 à noite: "Portão 3 primeiro". Depois: ensaio com a equipe não é possível, "execute como se tudo estivesse dado certo e finalize a parte".
- 28/12: "Sim!" às arrumações (leves da TV, G2 da mesa pelo QR, endereço do site, backup lento) e depois à senha para todos (PRs 9 e 10 do plano).
- 29/12: "a todo vapor", com o máximo de agentes viável.

## Feito (JUNTADOS na `main`, nada publicado)
- Portão 3: 672 (roteiro atualizado), 673 e 674 (carga depois do G3 e carga do totem; passa, G2 a vigiar), 675 (Portão 3 fechado;
  ensaio com a equipe registrado como DISPENSADO pelo responsável, não como "passou").
- Arrumações: 677 (leves da Mesa 12 na TV, migração 0171, H15 e H16), 680 (skill `publicar`: volta da mesa da TV é manual),
  676 (endereço único do site, migração 0172), 679 (backup agrupado, 339 s para 7 s medido), 681 (leves do 676 e 679),
  678 (mesa pelo QR leve: p95 no 5x de 2,3 s para 142 ms; CPU do PostgreSQL de 298% para 159%), 683 ("Mesa" e "Seu total"
  do QR iguais à conta do caixa, com Clube; defeito antigo achado pelo revisor no 678).
- Senha para todos: 682 (senha impressa no balcão, 80 mm, com QR do Acompanhe; 0077 H17-H20; sem migração).
- Triagem de PRs antigos: 318, 319 e 221 fechados (conteúdo já na `main` ou velho; reabríveis); 331 refeito como PR 685 (docs da 0061).

## Revisor
- 678 reprovado uma vez: conta dividida somava item 2 vezes (R$ 75 contra R$ 50) e a causa dada para uma falha lenta do
  `fila-do-envio` estava errada; corrigidos e aprovado.
- 682 reprovado só por falta de testes (outra unidade, delivery, rota vinda de outro site); testes feitos, aprovado.
- 683 aprovado com pedidos antes de juntar (foto única do banco, versão da comanda); leves foram para `fix/mesa-qr-servico-e-nomes`.

## Em andamento (29/12)
- PR 684: aviso "Senha pronta" no celular pelo Acompanhe (plano da senha, PR 10; migração 0173).
- L13/L14 do totem (texto da espera de 60 s depois de 5xx; marca de "sem confirmação" por número do pedido), antes do cartão real.
- Planos da E30 e das E31-E34.
- `fix/mesa-qr-servico-e-nomes`: "Seu total" sem serviço na conta não dividida; nomes iguais na divisão ("Ana 2", recusar "Mesa").
- Migrações: última na `main` 0172; 0173 no PR 684; livres a partir da 0174.

## Lições
- O construtor rodou só um arquivo de testes e deixou passar falhas em testes vizinhos: rodar a pasta do assunto inteira.
- O job "O que mudou" da CI do 678 foi cancelado porque o `git fetch` do checkout travou 5 min (rede do GitHub, não o código).
  Só com a causa achada esse job foi rodado de novo.
- Em 28/12 o limite semanal de uso parou um agente no meio; nada pela metade foi para a `main`.
