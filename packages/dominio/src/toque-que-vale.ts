/** Qual toque da cozinha (`producao_item_evento`) vale: o que não foi desfeito por outro. Só o trecho; cada consulta segue a sua. */
import { sql } from "@erp/banco";

/** O toque deste apelido da consulta não foi desfeito (usa o índice por `desfaz`). */
export const naoDesfeito = (toque: "e" | "f" | "v" | "x") => sql`NOT EXISTS (SELECT 1 FROM producao_item_evento desfez WHERE desfez.desfaz = ${sql.ref(`${toque}.id`)})`;
