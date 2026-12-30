-- Volta da 0213 (Segurança S6): tira exatamente os gatilhos e as funções da ida e devolve a conta da 0211 letra por letra, sem
-- tocar em dado. Com a volta, o totem volta a reservar sem a conferência da ficha e o detalhamento do consumo da loja deixa de ser
-- conferido: só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER totem_reserva_pela_ficha ON estoque_reserva;
DROP TRIGGER loja_so_o_proprio_consumo_pela_ficha ON pedido_item_consumo;
DROP FUNCTION totem_reserva_pela_ficha();
DROP FUNCTION totem_ficha_divergente_avisar(text, integer[]);
DROP FUNCTION loja_so_o_proprio_consumo_pela_ficha();

-- A conta da rodada volta a ser a da 0211 (antes de apagar a função do item, que a nova usa).
CREATE OR REPLACE FUNCTION loja_consumo_da_rodada(p_rodada integer)
RETURNS TABLE (ingrediente_id integer, preparo_id integer, area text, quantidade numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  pr record;
  pt record;
  al record;
  c record;
  fid integer;
  fora boolean;
  chaves text[] := '{}';
  nums numeric[] := '{}';
  dens numeric[] := '{}';
  k text;
  pos integer;
  num numeric;
  den numeric;
  g numeric;
  ar text;
BEGIN
  FOR i IN SELECT x.id, x.produto_id, x.quantidade, x.escolha FROM pedido_item x WHERE x.rodada_id = p_rodada AND x.removido_em IS NULL ORDER BY x.id LOOP
    -- A escolha que o código recusaria não tem conta: a conferência recusa (o envio e a reserva do código também falham).
    IF loja_preco_do_item(i.produto_id, i.escolha) IS NULL THEN
      RAISE EXCEPTION 'A escolha do item % não tem preço no cardápio do delivery.', i.id USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT p.id, p.combo, t.area INTO pr FROM produto p LEFT JOIN tipo_producao t ON t.id = p.tipo_producao_id WHERE p.id = i.produto_id;
    -- Os alvos do item: as partes (no combo, as opções escolhidas) e os adicionais.
    FOR al IN
      SELECT a.tipo, a.alvo, a.produto_tamanho, a.vezes, a.area FROM (
        -- Parte do produto comum: o produto e o tamanho escolhido.
        SELECT 'parte'::text AS tipo, pr.id AS alvo, nullif(i.escolha ->> 'tamanhoId', '')::int AS produto_tamanho, i.quantidade::numeric AS vezes, pr.area AS area
        WHERE NOT pr.combo
        UNION ALL
        -- Partes do combo: o produto e o tamanho de cada opção escolhida.
        SELECT 'parte', o.produto_id, o.tamanho_id, i.quantidade::numeric, t.area
        FROM jsonb_array_elements(CASE WHEN pr.combo THEN i.escolha -> 'combo' ELSE '[]'::jsonb END) e
        JOIN combo_opcao o ON o.id = (e ->> 'opcaoId')::int
        JOIN produto op ON op.id = o.produto_id LEFT JOIN tipo_producao t ON t.id = op.tipo_producao_id
        UNION ALL
        -- Os adicionais: a quantidade dele vezes a do item; a área do item (no combo, nenhuma).
        SELECT 'adicional', (e ->> 'id')::int, NULL::int, (e ->> 'quantidade')::numeric * i.quantidade, CASE WHEN pr.combo THEN NULL ELSE pr.area END
        FROM jsonb_array_elements(coalesce(nullif(i.escolha -> 'adicionais', 'null'::jsonb), '[]'::jsonb)) e
      ) a
    LOOP
      -- A ficha ativa do alvo (a de menor número, como fichasAtivas): a do tamanho, se houver; senão, a do produto.
      fid := NULL;
      IF al.tipo = 'parte' AND al.produto_tamanho IS NOT NULL THEN
        SELECT min(f.id) INTO fid FROM ficha f WHERE f.ativo AND f.tipo = 'tamanho' AND f.tamanho_id = al.produto_tamanho;
        IF fid IS NOT NULL THEN
          SELECT NOT (z.ativo AND p.ativo) INTO fora FROM produto_tamanho z JOIN produto p ON p.id = z.produto_id WHERE z.id = al.produto_tamanho;
        END IF;
      END IF;
      IF fid IS NULL AND al.tipo = 'parte' THEN
        SELECT min(f.id) INTO fid FROM ficha f WHERE f.ativo AND f.tipo = 'produto' AND f.produto_id = al.alvo;
        IF fid IS NOT NULL THEN
          SELECT NOT p.ativo INTO fora FROM produto p WHERE p.id = al.alvo;
        END IF;
      ELSIF al.tipo = 'adicional' THEN
        SELECT min(f.id) INTO fid FROM ficha f WHERE f.ativo AND f.tipo = 'adicional' AND f.adicional_id = al.alvo;
        IF fid IS NOT NULL THEN
          SELECT NOT (a.ativo AND g.ativo) INTO fora FROM adicional a JOIN grupo_adicional g ON g.id = a.grupo_id WHERE a.id = al.alvo;
        END IF;
      END IF;
      -- Sem ficha, ou com pendência, ou fora do cardápio: sem baixa (o código grava "sem_ficha" ou "ficha_pendente").
      IF fid IS NULL OR fora IS DISTINCT FROM false OR NOT loja_ficha_completa(fid, 0, '{}') THEN
        CONTINUE;
      END IF;
      -- O consumo direto da versão atual: cada ingrediente ou preparo somado, dividido pelo rendimento, vezes as vezes do alvo.
      FOR c IN
        SELECT y.ingrediente_id, y.preparo_id, sum(y.quantidade) AS q, v.rende
        FROM ficha f JOIN ficha_versao v ON v.id = f.versao_atual_id JOIN ficha_item y ON y.versao_id = v.id
        WHERE f.id = fid GROUP BY y.ingrediente_id, y.preparo_id, v.rende
      LOOP
        ar := al.area;
        IF ar IS NULL THEN
          IF c.ingrediente_id IS NOT NULL THEN
            SELECT g.area_estoque INTO ar FROM ingrediente g WHERE g.id = c.ingrediente_id;
          ELSE
            ar := coalesce((SELECT e.area_preparo FROM estoque_item e WHERE e.preparo_id = c.preparo_id), 'cozinha');
          END IF;
        END IF;
        -- Fração exata: (soma x 10000 x vezes) / (rendimento x 10000).
        num := c.q * 10000 * al.vezes;
        den := c.rende * 10000;
        IF num = 0 THEN
          CONTINUE;
        END IF;
        k := coalesce('i' || c.ingrediente_id, 'p' || c.preparo_id) || ':' || ar;
        pos := array_position(chaves, k);
        IF pos IS NULL THEN
          chaves := chaves || k;
          nums := nums || num;
          dens := dens || den;
        ELSE
          num := nums[pos] * den + num * dens[pos];
          den := dens[pos] * den;
          g := gcd(num, den);
          nums[pos] := div(num, g);
          dens[pos] := div(den, g);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  -- Arredonda cada soma uma vez, em 4 casas, meio para cima (q4DaFracao); fica só o positivo.
  FOR pos IN 1 .. coalesce(array_length(chaves, 1), 0) LOOP
    num := loja_fracao_em_q4(nums[pos], dens[pos]);
    IF num > 0 THEN
      k := split_part(chaves[pos], ':', 1);
      ingrediente_id := CASE WHEN left(k, 1) = 'i' THEN substr(k, 2)::int END;
      preparo_id := CASE WHEN left(k, 1) = 'p' THEN substr(k, 2)::int END;
      area := split_part(chaves[pos], ':', 2);
      quantidade := num::numeric(16, 4);
      RETURN NEXT;
    END IF;
  END LOOP;
END $$;

DROP FUNCTION loja_consumo_do_item(integer);
