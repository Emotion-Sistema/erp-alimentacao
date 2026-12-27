/** O formato do "Simular pagamento (teste)" do Pix do totem (totem-pix-simulado.ts), para a tela da gestão. Só tipos. */
export type PixDoTotemParaSimular = { cobrancaId: number; totemNome: string; valorCentavos: number; criadaEm: string; venceEm: string | null };
/** `simulacao`: o botão aparece (simulador ligado num ambiente de teste; nunca a produção). Sem ela, a lista vem vazia. */
export type PixDosTotensParaSimular = { simulacao: boolean; cobrancas: PixDoTotemParaSimular[] };
/** A situação da cobrança depois da espera pelo worker: "pago" (confirmado) ou ainda "aguardando" (o worker não respondeu a tempo). */
export type SimulacaoDoPixDoTotem = { cobrancaId: number; estado: string };
