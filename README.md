# Divulgador de Ofertas DJ

Aplicação Node.js/TypeScript para cadastrar links de afiliado do Mercado Livre, consultar os dados atuais dos anúncios e publicar ofertas em grupos do WhatsApp selecionados por JID.

> **Estado do projeto:** o painel e o fluxo básico de publicação existem, e a fila JSON/CSV e os utilitários de linha de comando estão sendo implementados/testados. Ainda não há homologação de ponta a ponta em uma conta real, nem deploy de produção. Não considere o sistema pronto para uso comercial até concluir os itens em “Limitações conhecidas”.

## Requisitos

- Node.js 22 (recomendado).
- Uma conta/aplicação de desenvolvedor do Mercado Livre e tokens OAuth válidos.
- Um número de WhatsApp que possa ser pareado por QR Code.
- Um volume persistente na hospedagem para o SQLite e a sessão do WhatsApp.
- Uma instância única do serviço. Não escale horizontalmente esta aplicação.

## Instalação local

```bash
npm ci
cp .env.example .env
# configure WEB_PASSWORD e os dados do Mercado Livre
npm test
npm run dev
```

Abra http://localhost:3000 e entre com a senha definida em `WEB_PASSWORD`.

## Variáveis principais

Consulte [.env.example](.env.example). As mais importantes:

- `WEB_PASSWORD`: senha obrigatória do painel (mínimo de 8 caracteres).
- `DB_PATH`: arquivo SQLite.
- `AUTH_DIR`: diretório persistente da sessão Baileys.
- `QUEUE_FILE`: caminho de arquivo JSON ou CSV importado ao iniciar.
- `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI`: credenciais OAuth.
- `ML_REFRESH_TOKEN` ou `ML_ACCESS_TOKEN`: token para consultar anúncios.
- `TIMEZONE`, `INTERVAL_MINUTES`, `START_HOUR`, `END_HOUR`: janela e frequência.
- `WHATSAPP_GROUP_ID`: existe como configuração legada; o envio principal usa os agentes cadastrados no banco.

Não coloque segredos no GitHub nem em arquivos versionados. Configure-os como variáveis secretas na hospedagem.

## Autorização do Mercado Livre

Crie uma aplicação no portal de desenvolvedores do Mercado Livre. Cadastre como URL de redirecionamento a URL pública do serviço terminada em `/oauth/callback` (por exemplo, `https://SEU-SERVICO.onrender.com/oauth/callback`). Configure `ML_CLIENT_ID`, `ML_CLIENT_SECRET` e `ML_REDIRECT_URI` como variáveis secretas do serviço. O valor de `ML_REDIRECT_URI` precisa ser idêntico ao cadastrado no Mercado Livre.

Depois de publicar o serviço e entrar no painel, clique em **Conectar conta Mercado Livre** e conclua a autorização. O callback troca o código OAuth e grava access/refresh tokens no SQLite persistente. Também existe uma alternativa de linha de comando:

```bash
npm run ml:auth
npm run ml:auth -- CODIGO_RECEBIDO
```

O utilitário imprime os tokens para configuração manual. Não compartilhe esses tokens. O refresh token pode ser rotacionado a cada renovação; o serviço grava o token atualizado no banco persistente.

## Fila de produtos

O modo atualmente suportado para alimentar produtos é `SOURCE_MODE=QUEUE`. Cada item precisa ter um ID de anúncio MLB e o link de afiliado que deve ser publicado.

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

A fila é importada na inicialização. Para importar ou administrar a mesma base SQLite pela linha de comando:

```bash
npm run queue -- import ./data/products.json
npm run queue -- add https://meli.la/seu-link MLB1234567890 tecnologia
npm run queue -- list
npm run queue -- remove MLB1234567890
```

O cadastro pelo painel também exige o ID do anúncio e um link HTTPS do Mercado Livre/meli.la. O serviço consulta `/items/{id}` para obter título, preço, preço original, desconto, disponibilidade, frete e imagem antes de preparar a mensagem.

## WhatsApp

```bash
npm run list-groups
```

O utilitário conecta usando `AUTH_DIR`, mostra um QR Code no terminal quando necessário e lista nome/JID dos grupos. Pareie o WhatsApp em **Aparelhos conectados**. A sessão deve ficar em armazenamento persistente.

No painel, cadastre o nome do agente e o JID do grupo no formato `1203...@g.us`. O ciclo automático envia para os agentes habilitados. Faça os testes iniciais em um grupo privado de teste e com baixo volume.

## Docker

O Dockerfile usa Node 22 e assume volume persistente em `/data` para SQLite e sessão. Exemplo:

```bash
docker build -t divulgador-ofertas-dj .
docker run --rm -p 3000:3000 \
  -v offers-data:/data \
  -e WEB_PASSWORD='defina-uma-senha-forte' \
  -e ML_CLIENT_ID='...' \
  -e ML_CLIENT_SECRET='...' \
  -e ML_REFRESH_TOKEN='...' \
  divulgador-ofertas-dj
```

Para nuvem, use um serviço de contêiner com processo contínuo e disco persistente (por exemplo, Render, Railway ou VPS com Docker). Configure `DB_PATH=/data/bot.db`, `AUTH_DIR=/data/auth_info_baileys`, `QUEUE_FILE=/data/products.json`, `WEB_PASSWORD` e os segredos do Mercado Livre. Mantenha **uma única instância**.

## Segurança e limitações conhecidas

- O painel usa senha, sessões persistidas em SQLite, cookies HttpOnly/SameSite e bloqueio temporário após tentativas inválidas. Exponha-o somente por HTTPS e use senha exclusiva e forte.
- A sessão do WhatsApp e o banco contêm dados sensíveis. Proteja o volume e faça backup seguro.
- Baileys é uma integração não oficial com WhatsApp Web. A Meta/WhatsApp pode desconectar ou restringir a conta. Não existe promessa de “anti-ban”. Use somente grupos nos quais você tenha autorização para publicar e respeite as regras e o volume aceito pelos participantes.
- A integração atual não deve ser anunciada como serviço comercial pronto. Ainda precisam de homologação: recuperação após reinício e falha de rede, comportamento com links curtos e anúncios indisponíveis, qualidade de imagem, envio real, monitoramento, backup/restore e teste de segurança independente.
- A pesquisa de anúncios pelo Mercado Livre está disponível no painel e preenche o ID MLB escolhido; a criação/validação automática de links afiliados não está disponível pela API oficial e o link meli.la precisa ser gerado na conta de afiliados e colado no cadastro. O copywriting por LLM (OpenAI ou Anthropic) é opcional e usa templates locais como fallback; a rotação de categorias está implementada por agente, mas ainda precisa de homologação em uso real.
- O painel exige cadastro manual do ID MLB e link de afiliado; já permite carregar os grupos conectados, selecionar o grupo por nome/JID e ativar/desativar agentes e produtos. Ainda faltam edição completa e pesquisa automática de anúncios.
- O deploy Render descrito em `render.yaml` é uma configuração declarativa, não prova que o serviço esteja publicado.

## CI

O GitHub Actions executa `npm test`, que compila o projeto e executa testes do importador de fila. A aprovação do CI confirma apenas build e testes automatizados disponíveis; não substitui a homologação com Mercado Livre e WhatsApp reais.
