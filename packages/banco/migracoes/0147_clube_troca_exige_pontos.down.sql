-- 0147 down: tira a conferência do fim da transação (a linha da troca volta a depender só das funções). Nenhum dado muda.
DROP TRIGGER clube_resgate_item_exige_pontos ON clube_resgate_item;
DROP FUNCTION clube_resgate_item_exige_pontos();
