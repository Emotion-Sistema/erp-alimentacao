import { metadadosDoApp } from "../manifesto-do-app";
// A janela (gaveta), a base visual dos cadastros e o alto da gaveta (decisão 0042: uma página fora de `cadastros/` que usa a
// gaveta importa ingredientes.css e cadastros-lista.css).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./historico.css";

export const metadata = metadadosDoApp("gestao");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
