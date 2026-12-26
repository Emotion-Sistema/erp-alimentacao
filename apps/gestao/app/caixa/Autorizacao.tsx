"use client";

import { Campo } from "../Campo";

/** O usuário e a senha de quem está ao lado e autoriza: desconto, cortesia, estorno, sangria e suprimento. */
export function Autorizacao({ login, senha, setLogin, setSenha }: { login: string; senha: string; setLogin: (v: string) => void; setSenha: (v: string) => void }) {
  return (
    <fieldset className="cx-autoriza">
      <legend>Ou quem está ao lado autoriza (supervisor ou gerente)</legend>
      <Campo
        rotulo="Usuário de quem autoriza"
        explicacao="A pessoa digita o próprio usuário e a senha aqui, na sua frente."
        exemplo="maria.supervisora"
        autoComplete="off"
        required
        value={login}
        onChange={(e) => setLogin(e.target.value)}
        data-testid="login-autoriza"
      />
      <Campo
        rotulo="Senha de quem autoriza"
        explicacao="A senha não fica guardada neste aparelho."
        exemplo="A senha de entrar no sistema."
        type="password"
        autoComplete="off"
        required
        value={senha}
        onChange={(e) => setSenha(e.target.value)}
        data-testid="senha-autoriza"
      />
    </fieldset>
  );
}
