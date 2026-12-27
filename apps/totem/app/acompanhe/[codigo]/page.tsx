import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { acompanheDeExemploNoAr } from "../../../fonte/montagem";
import { Acompanhe } from "./Acompanhe";
import "./acompanhe.css";

export const metadata: Metadata = {
  title: "Sua senha: E-MOTION",
  description: "Acompanhe a sua senha: recebido, preparando e pronto.",
  robots: { index: false, follow: false },
  // O código do endereço vale como senha: não vai para outros sites.
  referrer: "no-referrer",
};

/** No celular do cliente pode aproximar (o totem trava o zoom; aqui não). */
export const viewport: Viewport = {
  maximumScale: 5,
  userScalable: true,
};

/** Tamanho máximo do código aceito no endereço (o resto nem chega à fonte). */
const TAMANHO_MAXIMO_DO_CODIGO = 128;

/**
 * "Acompanhe pelo celular", sem app (T4): a página do QR da tela final do totem. Mostra só a senha, a etapa e a previsão.
 * O código do endereço não tem significado (na fonte real, um segredo que não dá para adivinhar).
 */
export default async function PaginaAcompanhe({ params }: { params: Promise<{ codigo: string }> }) {
  // Na montagem real, esta página (só de exemplo) não existe: 404 (revisão do PR 639, L6; o Acompanhe real é o link da loja).
  if (!acompanheDeExemploNoAr()) notFound();
  const { codigo } = await params;
  const valido = codigo.length <= TAMANHO_MAXIMO_DO_CODIGO ? codigo : "";
  return <Acompanhe codigo={valido} />;
}
