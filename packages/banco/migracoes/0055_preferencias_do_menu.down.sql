-- Reversão da 0055 (só desenvolvimento). Tira as preferências do menu: todos voltam ao menu completo,
-- sem favoritos nem visitados. Reverta junto o código que as usa (packages/dominio/src/menu-preferencias.ts).
DROP TABLE IF EXISTS menu_preferencia;
