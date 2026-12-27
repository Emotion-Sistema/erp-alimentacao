# 26/12/2026: Totem T5-2a, o cartão presencial no motor (branch feat/totem-cartao-motor, migração 0161)

- Maquininha = Mercado Pago Point (decisão do responsável). A porta `ProvedorCartaoPresencial` foi fixada para ela, com o estado "conferir"
  (action_required), o erro `TerminalOcupado`, o cancelamento que pode não valer e o prazo de 30 s a 3 h. Assinatura mandada ao coordenador
  para o agente do adaptador real (branch feat/cartao-mercado-pago-point, rota pública do aviso na gestão).
- Motor: `totem-cartao.ts` sobre o mesmo "Pagar" do Pix (`pagarNoTotemPelo`). O aviso só acorda e decide a consulta (H240). Worker
  `conferirCartoesDoTotem`, a cada 5 s. Devolução pelo caminho de sempre (`cartaoPresencial` em ProvedoresOnline).
- Banco 0161: totem_terminal, totem_cartao_cobranca, forma cartao_presencial, prazo do banco (3 min), simulador por funções (nota B4).
- Hipóteses H240 a H249 na 0066, para o "ok".
- Testes: totem-cartao.teste.ts (25), contrato e simulador (25), totem-pedido e papéis passando. Quatro sabotagens, todas vermelhas.
- Fica para depois: a tela e as rotas do totem (T5-2c), a tela e a rota da gestão para ligar a maquininha, e a configuração
  ERP_CARTAO_PRESENCIAL_PROVEDOR na homologação.
- Erro meu: uma execução de teste caiu no banco compartilhado erp_teste (faltou a variável). O coordenador foi avisado.
