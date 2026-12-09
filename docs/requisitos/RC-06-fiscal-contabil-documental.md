# RC-06: fiscal, contábil e documental

Princípio: o sistema coleta, preserva, vincula, confere e distribui informação. O
contador valida enquadramento e obrigações. Documento importado não prova recebimento;
arquivo gerado não prova declaração transmitida; pagamento confirmado não prova nota
autorizada. O sistema não substitui os portais oficiais.

## Primeira versão: emissão pelo provedor
- Um provedor fiscal especializado, escolhido com o contador.
- Documento adequado à operação (NFC-e ou NF-e conforme regra vigente; NFS-e só quando
  houver serviço de fato). Não presumir documento por haver salão, delivery ou taxa de serviço.
- Estados reais: enviado, autorizado, rejeitado (com motivo), pendente por timeout,
  cancelado, em contingência quando permitida.
- Guardar identificadores, XML, protocolo e eventos. Reenvio idempotente.
- Pedido, pagamento e documento fiscal são registros distintos e vinculados.
- Cadastro fiscal mínimo por produto, validado pelo contador, com vigência e histórico.
  Caixa não altera tributação.
- Certificado e credenciais tratados como segredos; homologação separada de produção.

Critério de aceite: venda paga com nota rejeitada, timeout com resposta desconhecida,
reenvio e cancelamento. Estados reais preservados, nenhum documento duplicado.

### O que já existe (E20 parte 1, decisão 0048, 09/12/2026)
- Núcleo independente do provedor: a porta `EmissorFiscal` (emitir, consultar, cancelar) e um emissor de
  **simulação**, que nunca liga em produção. O provedor real entra na parte 2, escolhido com o contador.
- O Pago (conta quitada) pede a nota pela outbox, na mesma transação, uma vez por Pago (se a emissão estiver ligada).
- Estados: pendente, enviando, autorizada, rejeitada (com código e motivo), em contingência, cancelamento pedido,
  cancelada e cancelamento recusado; histórico com autor e horário, XML, protocolo e cada conversa com o emissor.
- Reenvio idempotente pela referência; depois de timeout, o sistema consulta antes de reenviar; nunca duas notas vivas
  por pedido. A nota vale para um Pago: estorno ou novo Pago descartam a nota nunca autorizada, e a certa nasce do Pago
  de agora (nota autorizada é cancelada por quem cuida do fiscal). Nota já enviada ao emissor sem resposta definitiva
  nunca é descartada (pode estar autorizada lá): vai de novo com a mesma referência até o emissor responder.
- Cadastro fiscal do produto (NCM, CFOP, CST/CSOSN, origem) com histórico, só formato conferido; faltando, a nota é
  rejeitada no sistema sem ir ao emissor. O caixa não altera tributação (só sócios e administrador mudam).
- Ambiente travado em homologação (o banco recusa outro). Série, numeração, regime e prazo de cancelamento são
  configuráveis e ficam "a definir com o contador". O que falta do dono e do contador está na decisão 0048.

## Evolução (ordem recomendada)
1. **Compras documentadas:** importação manual de XML, deduplicação, vínculo entre pedido
   de compra, documento, recebimento físico, estoque e conta a pagar. Exemplo de
   divergência: nota de 10 caixas x 12 = 120 unidades; recebidas 9 x 12 = 108; diferença
   de 12 registrada, sem alterar o XML e sem duplicar entrada ao reimportar.
2. **Área do contador:** pacote por competência (vendas, compras, despesas, devoluções,
   estoque, recebimentos), pendências, retorno de guias e protocolos, exportação no
   formato do escritório.
3. **Captura automática** por fonte autorizada e agenda de obrigações. Guia recebida,
   paga e declaração transmitida são estados diferentes. Manifestação do destinatário
   exige regra e autorização: nunca confirmar operação só para obter o arquivo.
4. **Cadastro tributário versionado:** classificações e regras por operação, com vigência,
   aprovador e preservação da regra aplicada em vendas anteriores; preparado para mudança
   normativa sem alíquota genérica fixa.
5. **Pessoal, sanitário e licenças:** repositório com permissões restritas, vigências e
   responsáveis. Envio de arquivo não comprova autenticidade nem regularidade.

## Quem vê o quê
| Destinatário | Informação |
|---|---|
| Caixa | Situação da emissão, motivo da rejeição, ação permitida |
| Compras/estoque | Itens, quantidades, lotes, divergências |
| Financeiro | Obrigações, vencimentos, guias, comprovantes |
| Contador | Documentos e relatórios da competência autorizada |
| Gestão/dono | Consolidados, exceções, decisões pendentes |
| Funcionário | Só os próprios dados |

## Confirmar antes de especificar
CNPJ e inscrições, município e UF, atividades reais, regime, contador e sistema do
escritório, documentos emitidos hoje, canais e tipos de cliente, volume de documentos.
