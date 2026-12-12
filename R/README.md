# R

Uma versão simples do X/Twitter: início, busca, mensagens diretas, perfis, contas e múltiplos acessos.

## Rodar

```bash
npm install
npm start        # http://localhost:3000
```

Node 18+ (testado no 22). O banco é um arquivo SQLite (`r.db`), criado sozinho na primeira execução.

## Como funciona

- **Usuário** = login (e-mail + senha, com hash scrypt). **Conta** = perfil público (@usuário). Um usuário pode ter até 5 contas e trocar entre elas pelo menu no canto inferior esquerdo.
- **Múltiplos acessos**: cada login cria uma sessão própria (cookie HttpOnly), então dá para estar logado em vários navegadores/dispositivos ao mesmo tempo, cada um com uma conta ativa diferente.
- Páginas: Início (Para você / Seguindo), Buscar (pessoas e posts), Mensagens (DM com atualização a cada 4s), Perfil (seguir, editar bio).

## Estrutura

```
server.js        API Express + schema SQLite
public/          index.html, style.css, app.js (SPA sem framework)
```

## Enviar para o GitHub

```bash
git clone https://github.com/miguelmarchiori/X-COPY && cd X-COPY
# copie o conteúdo desta pasta (sem node_modules) para dentro do repositório
git add . && git commit -m "R: primeira versão" && git push
```
