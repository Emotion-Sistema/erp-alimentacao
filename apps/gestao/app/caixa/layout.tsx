import { metadadosDoApp } from "../manifesto-do-app";
import { BloqueioDoCaixa } from "./BloqueioDoCaixa";
import "../mesas/mesas.css";
import "../cadastros/ingredientes.css";
import "./caixa.css";

export const metadata = metadadosDoApp("caixa");

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <BloqueioDoCaixa />
    </>
  );
}
