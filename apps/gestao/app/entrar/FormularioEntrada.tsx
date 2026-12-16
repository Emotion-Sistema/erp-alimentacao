"use client";

import { useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { BotaoExemplos, Campo } from "../Campo";
import { chamar } from "../chamar";
import { ConfirmarCodigoDoAplicativo } from "../CampoCodigo6";

type RespostaEntrada = { segundoFator?: string; segundoFatorConfigurado?: boolean };

export function FormularioEntrada() {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [pedirCodigo, setPedirCodigo] = useState(false);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    const dados = new FormData(e.currentTarget);
    const r = await chamar<RespostaEntrada>("/api/sessao", "POST", { login: dados.get("login"), senha: dados.get("senha") });
    setEnviando(false);
    if (!r.ok) {
      setErro(r.mensagem); // inclui o bloqueio por tentativas (429)
      return;
    }
    if (r.dados?.segundoFator === "pendente") {
      if (r.dados.segundoFatorConfigurado) setPedirCodigo(true);
      else window.location.assign("/segundo-fator");
      return;
    }
    window.location.assign("/");
  }

  if (pedirCodigo) {
    return (
      <>
        <p>Para sua segurança, digite o código que aparece no aplicativo autenticador do seu celular.</p>
        <BotaoExemplos />
        <ConfirmarCodigoDoAplicativo aoConfirmar={() => window.location.assign("/")} semJs="/entrar?sem-js=1" />
      </>
    );
  }

  // POST e um destino próprio: antes de a página carregar (ou sem JavaScript), o Enter mandaria o formulário pelo jeito
  // padrão do navegador, um GET com o usuário e a SENHA no endereço (que fica no histórico do aparelho). Assim vão no corpo,
  // e a página só avisa para tentar de novo; quem entra é sempre o `enviar` (a API de sessão, com o limite de tentativas).
  return (
    <form method="post" action="/entrar?sem-js=1" onSubmit={enviar} noValidate>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <BotaoExemplos />
      {/* Matrícula OU usuário (decisão 0063): só números é a matrícula. A senha continua obrigatória. */}
      <Campo
        rotulo="Matrícula ou usuário"
        explicacao="O número da sua matrícula (está em Minha conta e no alto da tela, ao lado do seu nome) ou o nome de usuário que o gestor criou. Não precisa de letra maiúscula nem dos zeros da frente."
        exemplo="0007 ou maria.silva"
        name="login"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <Campo
        rotulo="Senha"
        explicacao="A senha que o gestor deu a você. Ninguém mais deve saber."
        exemplo="Escreva com cuidado, letra por letra. Se esqueceu, peça ao gerente para criar outra."
        name="senha"
        type="password"
        autoComplete="current-password"
        required
      />
      <Botao type="submit" variante="primario" disabled={enviando}>
        {enviando ? "Entrando..." : "Entrar"}
      </Botao>
    </form>
  );
}
