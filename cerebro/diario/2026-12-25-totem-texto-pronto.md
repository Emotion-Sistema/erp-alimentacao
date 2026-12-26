# 2026-12-25: totem, texto do pronto por modo e número da mesa

- Assunto da sessão: tirar o "retire no balcão" das telas do cliente (TV, acompanhe, totem) e, no mesmo PR, o número da mesa no
  Comer aqui (só telas e fonte fictícia).
- Branch / PR: `fix/totem-texto-pronto-por-modo` (construtor, a pedido da sessão principal).

## O que foi pedido
1. Responsável (25/12): "tem atendente que leva o pedido até a mesa. Logo, não deve ficar escrito vá até o balcão retirar e sim
   que já está pronto o atendente levará. Quando for para alguém somente levar para casa [...] pode ser retirado no caixa."
2. Complemento (25/12): "o cliente seleciona no totem o número da mesa em que está ou ficará, fará isso quando confirmar que é
   para comer no local e também ao fechar o pedido como uma forma de confirmar." Neste PR, só telas e fonte fictícia; banco e
   servidor depois do PR 443 (T2a).

## O que foi feito
- TV (`app/painel`): coluna "Pronto" e, em cada senha pronta, a etiqueta "O atendente leva até a mesa 12" (Comer aqui) ou
  "Retire no caixa" (Levar). Nada pisca; cabe na TV cheia (inclusive mesa de 3 algarismos e sem mesa).
- Acompanhe: "Pronto! O atendente já vai levar até a mesa 12." / "Pronto! Retire no caixa."; no fim "Pedido entregue" /
  "Pedido retirado".
- Totem, "Pedido confirmado": "Quando ficar pronto, o atendente leva até a mesa 12" / "Quando ficar pronto, retire no caixa".
- Telas novas: "Em qual mesa você está?" (depois de "Comer aqui") e "Sua mesa: 12. Está certo?" (Sim / Trocar mesa, antes de
  pagar). Levar não pergunta.
- Fonte: `mesasDaUnidade()`; `mesa` no pedido, no pagamento confirmado, na senha da TV e no acompanhamento; `modo` na senha e
  no acompanhamento. Fictícia com mesas 1 a 11 e `?simular=semmesas`; painel fictício misturando os dois modos.
- Outros textos ao cliente que falavam em balcão: sem conexão na TV ("se precisar, pergunte no caixa"), "e mais N prontas:
  pergunte no caixa", não encontrado ("fale com a nossa equipe"), nome ("aparece junto com a senha na TV e para a nossa
  equipe"), devolução ("a equipe do caixa"), início ("O atendente leva até a sua mesa").
- Testes de unidade e de tela (novo `testes-tela/mesa.spec.ts`), fotos, adendos na 0066 (texto por modo; H90 a H95) e README.

- Depois, no mesmo PR, a TV com todas as senhas expostas ("sempre faça todos os prontos e os em preparo ficarem expostos"):
  acabou o "e mais N"; os cartões se ajustam sozinhos por coluna (máximo = o ideal de hoje; mínimo = número com 60 px); no
  mínimo, cartão enxuto (número e "M12"/"Caixa"); páginas a cada 8 s só no caso extremo (H98/H99).
- Depois, no mesmo PR: o símbolo do app (ícone da loja instalável) nas senhas da TV que vieram do app (`origem`, H96) e o
  botão "Bancada" no fim da grade ("Seu lugar: Bancada. Está certo?"; "O atendente leva até a bancada", H97).

## O que foi decidido (e por quê)
- H90 a H95 ficam como HIPÓTESES para o "ok" (lista do cadastro de mesas; número na entrega e na TV; mesa com comanda aberta é
  permitida porque o pedido do totem é separado; troca depois de pago com o atendente; coluna e validação no PR do banco).
- "Trocar mesa" segue direto para o pagamento depois da nova escolha (escolher já é confirmar).

## O que ficou pendente
- PR do banco (depois da T2a): coluna da mesa do totem no pedido e validação no servidor.
- Respondidas pelo responsável no mesmo dia: "Não tem taxa de serviço na empresa" (H92 atualizada) e "Bancada" (a bancada
  entra na grade, H97).

## O que deu errado ou surpreendeu
- A coluna `pedido.mesa` de hoje só vale para `tipo='mesa'` (regra `pedido_mesa_no_tipo`): a mesa do totem vai precisar de
  outra forma no banco.

## 👉 Ficou para o responsável
- Dar o "ok" (ou ajustar) as H90 a H97.

## Skills usadas / skill que valeria criar
- `checklist-pr`.
