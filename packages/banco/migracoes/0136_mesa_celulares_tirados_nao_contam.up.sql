-- Portão 3, parte A, B2 (decisão 0034): os celulares tirados pelo atendente não contam mais no teto da comanda.
-- Antes, a comanda aceitava "Cliente" 1 a 50 contando os tirados: quem tinha a foto do QR fazia 50 entradas e ninguém mais
-- entrava naquela comanda pelo QR, mesmo com o atendente tirando os falsos. Agora o domínio limita os celulares ativos
-- (30, como antes) e as entradas por minuto na comanda (12, hipótese H-B2 da 0034); o número "Cliente N" continua na ordem
-- de chegada e passa a ir até 9999 (no ritmo máximo de 12 por minuto, mais de 13 horas seguidas de entradas).
-- Só alarga a faixa: toda linha que já existe continua valendo.
ALTER TABLE mesa_sessao
  DROP CONSTRAINT mesa_sessao_numero_check,
  ADD CONSTRAINT mesa_sessao_numero_check CHECK (numero BETWEEN 1 AND 9999);
