# Divulgador de Ofertas DJ

Aplicação Node.js/TypeScript para cadastrar links de afiliado do Mercado Livre, consultar dados de anúncios e publicar ofertas em grupos do WhatsApp selecionados por JID.

> **Estado do projeto:** painel e fluxos básicos implementados; importação JSON/CSV e testes automatizados disponíveis. Ainda não há homologação de ponta a ponta em uma conta real nem publicação em hospedagem. Não considere o sistema pronto para uso comercial antes dos testes descritos em “Segurança e limitações”.

## Executar gratuitamente no Windows

Esta é a opção recomendada para usar sem contratar hospedagem. O programa roda no seu próprio computador: ele precisa permanecer ligado e conectado à internet durante os horários de publicação. O painel fica disponível localmente em http://localhost:3000, não publicamente na internet.

1. Instale **Node.js 22 LTS** pelo site https://nodejs.org/.
2. Baixe o repositório pelo botão **Code → Download ZIP** no GitHub e extraia a pasta.
3. Dê dois cliques em `setup-windows.bat`. Ele cria o arquivo `.env` sem sobrescrever configurações existentes e abre o Bloco de Notas.
4. No `.env`, defina `WEB_PASSWORD` com uma senha exclusiva de pelo menos 8 caracteres. Configure também as credenciais OAuth do Mercado Livre quando for conectar sua conta.
5. Salve e feche o Bloco de Notas.
6. Dê dois cliques em `start-windows.bat`. Na primeira execução, ele instala as dependências, compila e inicia o painel.
7. Abra http://localhost:3000 se o navegador não abrir automaticamente. Entre com a senha configurada em `WEB_PASSWORD`.
8. No painel, conecte/pareie o WhatsApp pelo QR Code e cadastre um grupo privado de teste antes de habilitar publicações.

Nas próximas vezes, basta executar `start-windows.bat`. **Não feche a janela preta** enquanto quiser manter o serviço em execução.

### Encerrar e preservar seus dados

Para parar o programa, volte à janela do terminal e pressione `Ctrl+C`. O banco SQLite e a sessão do WhatsApp ficam dentro da pasta `data`; não apague essa pasta. Faça cópias de segurança regulares da pasta `data` e mantenha o arquivo `.env` protegido.

## Execução manual (Windows, macOS ou Linux)

Requer Node.js 20 ou superior (Node.js 22 LTS recomendado):

```bash
npm ci
cp .env.example .env
# edite .env e defina WEB_PASSWORD e credenciais necessárias
npm test
npm run build
npm start
```

No PowerShell, para criar o arquivo de configuração: `Copy-Item .env.example .env`.

## Configuração

Consulte [.env.example](.env.example). Variáveis principais:

- `WEB_PASSWORD`: senha obrigatória do painel (mínimo de 8 caracteres).
- `DB_PATH`: arquivo SQLite persistente.
- `AUTH_DIR`: diretório da sessão Baileys.
- `QUEUE_FILE`: arquivo JSON ou CSV importado ao iniciar.
- `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI`: credenciais OAuth.
- `ML_PKCE_ENABLED`: use `true` somente quando o fluxo PKCE estiver habilitado no DevCenter; o painel gera e valida automaticamente o verifier/challenge.
- `ML_REFRESH_TOKEN` ou `ML_ACCESS_TOKEN`: token para consultar anúncios.
- `TIMEZONE`, `INTERVAL_MINUTES`, `START_HOUR`, `END_HOUR`: frequência e janela de operação.

Para uso local gratuito, mantenha `DB_PATH=./data/bot.db`, `AUTH_DIR=./data/auth_info_baileys`, `QUEUE_FILE=./data/products.json`, `LLM_PROVIDER=none` e deixe as chaves de IA vazias. O sistema utiliza templates locais; não é necessário contratar API de IA.

**Nunca envie senhas, Client Secret, access token, refresh token ou a pasta de sessão do WhatsApp pelo chat ou publique esses dados no GitHub.** O arquivo `.env` não deve ser versionado.

## Autorização do Mercado Livre

Crie uma aplicação no portal de desenvolvedores do Mercado Livre e configure a URL de redirecionamento OAuth. Para execução somente local, use o fluxo de autorização disponibilizado pelo painel/CLI e confira que a URL de callback cadastrada corresponde exatamente à configuração usada. Se o PKCE estiver habilitado nas configurações da aplicação, defina `ML_PKCE_ENABLED=true`; caso contrário, mantenha `false`. Depois de autorizar, os tokens são armazenados no banco SQLite. O refresh token pode ser rotacionado; mantenha o banco persistente.

O link de afiliado `meli.la` deve ser gerado na sua conta do programa de afiliados e inserido no cadastro do produto. A API oficial não oferece, neste projeto, geração automática desses links.

## Fila de produtos

O modo suportado para alimentar produtos é `SOURCE_MODE=QUEUE`. Cada item precisa ter ID de anúncio MLB e link de afiliado.

Exemplo `data/products.json`:

```json
[
  {
    "item_id": "MLB1234567890",
    "affiliate_link": "https://meli.la/seu-link",
    "category": "tecnologia"
  }
]
```

CSV: cabeçalho `item_id,affiliate_link,category`.

Comandos:

```bash
npm run queue -- import ./data/products.json
npm run queue -- add https://meli.la/seu-link MLB1234567890 tecnologia
npm run queue -- list
npm run queue -- remove MLB1234567890
npm run list-groups
npm run ml:auth
```

## WhatsApp

A conexão usa Baileys, uma biblioteca não oficial baseada no WhatsApp Web. Pareie seu número em **Aparelhos conectados**. A sessão é armazenada em `AUTH_DIR` (por padrão, dentro de `data`). Teste inicialmente em grupo privado e com baixo volume.

Use apenas grupos nos quais você tenha autorização para publicar. O WhatsApp pode desconectar ou restringir contas que violem seus termos ou padrões de uso. Não existe garantia anti-ban.

## Custos e disponibilidade

- Código, painel local, SQLite, agendamento e templates locais: sem cobrança de hospedagem ou assinatura.
- A API do Mercado Livre depende das permissões e limites da própria plataforma.
- Não configure chaves OpenAI/Anthropic se quiser evitar custos de IA.
- O computador precisa ficar ligado, sem suspensão, com internet e o processo aberto para publicar.
- O painel local não fica acessível pela internet nem funciona quando o computador está desligado.
- A execução local não substitui hospedagem permanente. Serviços gratuitos de nuvem podem suspender processos, limitar recursos ou não oferecer disco persistente.

## Segurança e limitações conhecidas

- O painel usa senha, sessões persistidas em SQLite, cookies HttpOnly/SameSite e bloqueio temporário após tentativas inválidas. Não exponha a porta do painel diretamente à internet.
- A sessão do WhatsApp e o banco contêm dados sensíveis. Proteja a pasta `data` e faça backup seguro.
- Baileys não é uma API oficial do WhatsApp; não há garantia de continuidade ou ausência de restrições.
- A criação/validação automática de links afiliados não está disponível pela API oficial; gere o link no programa de afiliados e cole no cadastro.
- Ainda precisam de homologação: recuperação após reinício/falha de rede, anúncios indisponíveis, qualidade das mensagens, envio real, monitoramento, backup/restore e teste de segurança independente.
- A aprovação do CI confirma apenas build e testes automatizados disponíveis; não substitui a homologação com Mercado Livre e WhatsApp reais.

## CI

O GitHub Actions executa `npm test`, que compila o projeto e executa os testes automatizados do importador de fila.
