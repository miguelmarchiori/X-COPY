# R

R é uma rede social inspirada no X, construída com Express, PostgreSQL e JavaScript sem framework no frontend.

## Requisitos

- Node.js 20 ou superior
- PostgreSQL (Neon recomendado)
- Uma variável de ambiente `DATABASE_URL`

## Desenvolvimento local

1. Entre nesta pasta.
2. Instale as dependências com `npm install`.
3. Configure `DATABASE_URL` com a URL do seu PostgreSQL.
4. Execute `npm run check` para validar a sintaxe.
5. Execute `npm start` e abra `http://localhost:3000`.

Exemplo de variável local (substitua pelos dados do seu banco):

```env
DATABASE_URL=postgresql://USUARIO:SENHA@HOST:5432/BANCO?sslmode=require
```

O schema e os índices são inicializados automaticamente. A inicialização usa uma transação e um advisory lock para evitar duas instâncias executando a migração ao mesmo tempo.

## Deploy na Vercel

- Root Directory: `R`
- Framework: Express / Other
- Environment Variable obrigatória: `DATABASE_URL` (Production, Preview e Development conforme necessário)
- Runtime: Node.js 20+

A Vercel publica automaticamente os commits da branch de produção. A rota `/api/health` verifica a conectividade com o banco e responde com JSON.

## Funcionalidades

- Login único por e-mail e senha, com hash scrypt.
- Até cinco perfis por login, com alternância de conta.
- Publicações de até 280 caracteres, curtidas e feed.
- Busca de perfis e publicações.
- Seguidores e seguindo.
- Mensagens diretas com atualização periódica.
- Edição de perfil, foto e banner com recorte, zoom e preview.
- Cookies de sessão HttpOnly, SameSite=Lax e Secure em produção.

## Estrutura

```
api/index.js       Adaptador serverless da Vercel
server.js          API Express, autenticação e PostgreSQL
public/index.html  Documento principal
public/app.js      SPA
public/style.css   Estilos responsivos
vercel.json        Roteamento da Vercel
```

## Verificações

```bash
npm install
npm run check
```

O comando de verificação valida a sintaxe dos pontos de entrada do servidor e do frontend. O endpoint `GET /api/health` valida a conexão com o PostgreSQL em execução.
