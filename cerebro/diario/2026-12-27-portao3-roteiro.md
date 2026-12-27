# 27/12/2026: Portão 3, roteiro do ensaio atualizado

Branch `docs/portao3-roteiro-atualizado`. Só documento: `docs/portao3/roteiro-do-ensaio.md` (versão de 27/12) e a versão para
imprimir `docs/portao3/roteiro-do-ensaio.html` (gerada com pandoc a partir do .md; não há gerador de PDF em `scripts/`).

- Parte 4 reescrita: o totem com os dados de verdade (pareamento em `/parear`, Pix com o "Simular pagamento (teste)" da gestão,
  QR do Acompanhe, conta do app com desconto e pontos, "Combina com", repetir o último pedido, Chamar atendente) e casos de erro
  à mão (preço que muda, Recomeçar no Pix e logo depois de pagar, Wi-Fi desligado com e sem Pix aberto, totem sem sinal).
- Senha para todos e TV: balcão, totem e retirada da loja com senha; "Mesa" e o número só no Pronto; entrega fora da TV; revogar
  e parear a TV de novo.
- Cartão no totem NÃO entra no ensaio: o `infra/homologacao/compose.yml` não define `ERP_CARTAO_PRESENCIAL_PROVEDOR` (o botão
  aparece "Em breve"). Quando a homologação ligar o simulador, acrescentar os passos do cartão.
- Conferido no código: a TV não mostra nome (a fila não devolve); a tela do atendente e do caixa ainda não mostra a senha do
  balcão (só cozinha, TV e Histórico); o "Comer aqui" do totem real não pergunta a mesa (H94).
- Tempo estimado: de 4 a 5 horas (era de 3 a 4).
