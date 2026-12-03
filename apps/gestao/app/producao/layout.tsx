import { metadadosDoApp } from "../manifesto-do-app";
import "../cadastros/horarios/horarios.css";
import "./producao.css";

export const metadata = metadadosDoApp("producao");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
