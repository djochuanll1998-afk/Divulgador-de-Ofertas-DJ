import 'dotenv/config';
import axios from 'axios';

async function main() {
  const clientId = process.env.ML_CLIENT_ID || '';
  const clientSecret = process.env.ML_CLIENT_SECRET || '';
  const redirectUri = process.env.ML_REDIRECT_URI || '';
  if (!clientId || !redirectUri) throw new Error('Configure ML_CLIENT_ID e ML_REDIRECT_URI no .env.');
  const code = process.argv[2];
  if (!code) {
    const url = new URL('https://auth.mercadolivre.com.br/authorization');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    console.log('Abra esta URL e autorize o aplicativo:\n\n' + url.toString());
    console.log('\nDepois execute: npm run ml:auth -- CODIGO_RECEBIDO');
    return;
  }
  if (!clientSecret) throw new Error('Configure ML_CLIENT_SECRET para trocar o código.');
  const response = await axios.post('https://api.mercadolibre.com/oauth/token', new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri
  }), { headers: { 'content-type': 'application/x-www-form-urlencoded' }, timeout: 20000 });
  console.log('Autorização concluída. Configure os seguintes segredos no ambiente de hospedagem:');
  console.log('ML_ACCESS_TOKEN=' + response.data.access_token);
  console.log('ML_REFRESH_TOKEN=' + response.data.refresh_token);
  console.log('ML_TOKEN_EXPIRES_IN=' + response.data.expires_in);
  console.log('\nNão compartilhe esses tokens. O refresh token pode ser rotacionado a cada renovação.');
}
main().catch(error => {
  const message = axios.isAxiosError(error) ? JSON.stringify(error.response?.data || error.message) : String(error);
  console.error('Falha na autorização do Mercado Livre:', message);
  process.exit(1);
});
