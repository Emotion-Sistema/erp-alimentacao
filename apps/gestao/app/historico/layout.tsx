import { metadadosDoApp } from "../manifesto-do-app";
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "./historico.css";

export const metadata = metadadosDoApp("gestao");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
