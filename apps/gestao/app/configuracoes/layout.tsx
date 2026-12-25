import { metadadosDoApp } from "../manifesto-do-app";
// As peças reaproveitadas dos cadastros (janela, aviso com Desfazer, horários) trazem o estilo delas.
import "../cadastros/embalagens/embalagens.css";
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
// A gaveta dos Totens (decisão 0066, PR T1a) usa o título da gaveta da lista padrão (olho, nome e linha de baixo).
import "../cadastros/cadastros-lista.css";
import "./configuracoes.css";

export const metadata = metadadosDoApp("cadastros");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
