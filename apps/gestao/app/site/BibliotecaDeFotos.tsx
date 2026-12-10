"use client";

/**
 * Biblioteca de fotos do site (E25.4, decisão 0052): as fotos que vieram com o site e as enviadas pela equipe, com busca.
 * Enviar foto: a tela reduz a foto no aparelho (reduzirFoto, como a foto do produto) e o servidor confere de novo
 * (JPEG, PNG ou WebP pelos bytes, até 8 MB, lado menor de 300 px), refaz em WebP sem EXIF nem GPS e guarda no banco.
 * A descrição é o texto alternativo sugerido (o que aparece na foto, para quem não vê).
 * Com `aoEscolher`, cada foto vira um botão "Usar esta foto" (escolher a foto de um campo da página).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import type { FotoDaBiblioteca } from "@erp/dominio";
import { chamar } from "../chamar";
import { AjudaRecolhida, Campo } from "../Campo";
import { ErroDaFoto, reduzirFoto } from "../cadastros/produtos/reduzirFoto";
import { formatarDataHora } from "../formatar";
import { achaNaBusca, BuscaDaLista, EstadoDaLista } from "../lista-padrao";

export const enderecoDaFoto = (codigo: string) => `/api/site/foto?codigo=${codigo}`;

export function BibliotecaDeFotos({ aoEscolher }: { aoEscolher?: (f: FotoDaBiblioteca) => void }) {
  const [fotos, setFotos] = useState<FotoDaBiblioteca[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [mostrarEnvio, setMostrarEnvio] = useState(false);
  const [descricao, setDescricao] = useState("");
  const [erroDoEnvio, setErroDoEnvio] = useState("");
  const [ok, setOk] = useState("");
  const arquivo = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<FotoDaBiblioteca[]>("/api/site/fotos");
    if (!vivo()) return;
    if (r.ok && r.dados) setFotos(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErroDoEnvio("");
    setOk("");
    const f = arquivo.current?.files?.[0];
    if (!f) return setErroDoEnvio("Escolha a foto no aparelho.");
    if (descricao.trim().length < 3) return setErroDoEnvio("Descreva a foto em poucas palavras (pelo menos 3 letras).");
    setEnviando(true);
    try {
      const reduzida = await reduzirFoto(f);
      const r = await chamar<FotoDaBiblioteca>("/api/site/fotos", "POST", { descricao, arquivo: reduzida.base64 });
      if (!r.ok || !r.dados) return setErroDoEnvio(r.mensagem);
      setOk(`Foto "${r.dados.descricao}" na biblioteca.`);
      setDescricao("");
      if (arquivo.current) arquivo.current.value = "";
      setMostrarEnvio(false);
      await carregar();
      if (aoEscolher) aoEscolher(r.dados);
    } catch (x) {
      setErroDoEnvio(x instanceof ErroDaFoto ? x.message : "Não foi possível abrir a foto. Tente outro arquivo.");
    } finally {
      setEnviando(false);
    }
  }

  const lista = (fotos ?? []).filter((f) => achaNaBusca(busca, f.descricao));
  const vazio = !fotos ? null : lista.length === 0 ? (busca.trim() ? `Nenhuma foto com "${busca.trim()}".` : "Nenhuma foto ainda. Envie a primeira.") : null;

  return (
    <div className="cms-fotos" data-testid="biblioteca-de-fotos">
      <div className="cms-fotos__barra">
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar foto" exemplo="Buscar, ex.: hambúrguer" />
        <Botao variante="secundario" aria-expanded={mostrarEnvio} onClick={() => setMostrarEnvio(!mostrarEnvio)}>
          <Icone nome={mostrarEnvio ? "fechar" : "mais"} />
          {mostrarEnvio ? "Fechar o envio" : "Enviar foto"}
        </Botao>
      </div>
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {mostrarEnvio && (
        <form className="cms-fotos__envio" onSubmit={(e) => void enviar(e)} data-testid="enviar-foto-do-site">
          <p className="cms-nota">JPG, PNG ou WebP, até 8 MB, com o lado menor de pelo menos 300 pixels. A foto é refeita sem os dados escondidos da câmera (localização, modelo do aparelho).</p>
          <label className="cms-arquivo">
            <span className="erp-campo__rotulo">Foto</span>
            <input ref={arquivo} type="file" accept="image/jpeg,image/png,image/webp,image/heic" data-testid="arquivo-da-foto" />
          </label>
          <AjudaRecolhida>
            <Campo
              rotulo="Descrição da foto"
              value={descricao}
              maxLength={160}
              onChange={(e) => setDescricao(e.target.value)}
              explicacao="O que aparece na foto, em poucas palavras. Vira o texto alternativo (o leitor de tela lê para quem não vê)."
              exemplo="Hambúrguer com cheddar e bacon, com batatas fritas"
            />
          </AjudaRecolhida>
          {erroDoEnvio && <Aviso tipo="perigo">{erroDoEnvio}</Aviso>}
          <p>
            <Botao type="submit" variante="secundario" disabled={enviando}>
              {enviando ? "Enviando..." : "Enviar para a biblioteca"}
            </Botao>
          </p>
        </form>
      )}
      <EstadoDaLista carregando={!fotos && !erro} erro={erro} vazio={vazio} textoCarregando="Carregando as fotos..." aoTentarDeNovo={() => void carregar()}>
        <ul className="cms-fotos__grade" aria-label="Fotos da biblioteca">
          {lista.map((f) => (
            <li key={f.codigo} className="cms-foto" data-testid={`foto-${f.codigo}`}>
              <img src={enderecoDaFoto(f.codigo)} alt={f.descricao} width={f.largura} height={f.altura} loading="lazy" />
              <span className="cms-foto__texto">
                <strong>{f.descricao}</strong>
                <span className="lp-suave">{f.doSite ? "Veio com o site" : `Enviada${f.por ? ` por ${f.por}` : ""} em ${formatarDataHora(f.em)}`}</span>
              </span>
              {aoEscolher && (
                <Botao variante="secundario" onClick={() => aoEscolher(f)} aria-label={`Usar a foto ${f.descricao}`}>
                  Usar esta foto
                </Botao>
              )}
            </li>
          ))}
        </ul>
      </EstadoDaLista>
    </div>
  );
}
