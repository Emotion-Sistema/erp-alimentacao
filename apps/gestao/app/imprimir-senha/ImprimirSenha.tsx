"use client";

/**
 * O papel da senha do balcão (PR 9 do plano da senha para todos; decisão 0077): a senha bem grande, o tipo, a hora e o QR
 * do "Acompanhe" com uma frase curta. Nada de nome, itens ou valores. Abre e já chama a impressão do navegador uma vez;
 * "Imprimir de novo" chama outra vez (a MESMA senha e o MESMO QR: imprimir não envia nada à cozinha nem mexe no estoque).
 * Testado só pela impressão do Chrome em PDF de 80 mm; a impressora térmica da loja precisa ser conferida.
 */
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { chamar } from "../chamar";

type Papel = { senha: string; tipo: "balcao" | "retirada"; dia: string; hora: string; qrSvg: string | null };

export const NOME_DO_TIPO_NO_PAPEL: Record<Papel["tipo"], string> = { balcao: "Comer aqui (balcão)", retirada: "Para levar (retirada)" };

export function ImprimirSenha({ pedidoId }: { pedidoId: number | null }) {
  const [papel, setPapel] = useState<Papel | null>(null);
  const [erro, setErro] = useState(pedidoId === null ? "Pedido não encontrado." : "");
  const imprimiu = useRef(false);

  useEffect(() => {
    if (pedidoId === null) return;
    void chamar<Papel>(`/api/pedidos/senha?id=${pedidoId}`).then((r) => {
      if (r.ok && r.dados) setPapel(r.dados);
      else setErro(r.mensagem);
    });
  }, [pedidoId]);

  // A impressão do navegador abre sozinha uma vez, quando o papel está pronto (o QR já desenhado).
  useEffect(() => {
    if (!papel || imprimiu.current) return;
    imprimiu.current = true;
    const t = window.setTimeout(() => window.print(), 150);
    return () => window.clearTimeout(t);
  }, [papel]);

  return (
    <main className="papel-senha sem-casca">
      <h1 className="ajuda__so-leitor">Imprimir senha</h1>
      {erro && (
        <div className="papel-senha__acoes">
          <Aviso tipo="perigo">{erro}</Aviso>
        </div>
      )}
      {!papel && !erro && <p className="papel-senha__carregando">Preparando o papel...</p>}
      {papel && (
        <>
          <section className="papel-senha__folha" data-testid="papel-senha" aria-label={`Senha ${papel.senha}`}>
            <p className="ps-rotulo">SUA SENHA</p>
            <p className={`ps-numero${papel.senha.length > 3 ? " ps-numero--longa" : ""}`} data-testid="papel-senha-numero">
              {papel.senha}
            </p>
            <p className="ps-tipo">{NOME_DO_TIPO_NO_PAPEL[papel.tipo]}</p>
            <p className="ps-hora">
              {papel.dia} às {papel.hora}
            </p>
            {papel.qrSvg ? (
              <>
                {/* SVG feito no nosso servidor pela biblioteca qrcode, só com o link do Acompanhe deste pedido. */}
                <div className="ps-qr" role="img" aria-label="QR do Acompanhe" data-testid="papel-senha-qr" dangerouslySetInnerHTML={{ __html: papel.qrSvg }} />
                <p className="ps-frase">Aponte a câmera e acompanhe a sua senha pelo celular.</p>
              </>
            ) : (
              <p className="ps-frase">Acompanhe a sua senha na TV da loja.</p>
            )}
          </section>
          <div className="papel-senha__acoes">
            <Botao onClick={() => window.print()}>Imprimir de novo</Botao>
            <Botao variante="secundario" onClick={() => window.close()}>
              Fechar
            </Botao>
            <p className="papel-senha__ajuda">
              Imprimir de novo é a mesma senha: não manda nada à cozinha. No Chrome, escolha a impressora do caixa, Margens
              &quot;Nenhuma&quot; e desligue &quot;Cabeçalhos e rodapés&quot;.
            </p>
          </div>
        </>
      )}
    </main>
  );
}
