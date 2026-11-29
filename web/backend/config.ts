// Settings from the environment (.env locally, the container's environment in Docker).

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Не задана переменная окружения ${name} (см. .env.example)`);
  return value;
}

export const config = {
  port: Number(required('PORT')),
  dataProviderUrl: required('DATA_PROVIDER_URL'),
  transcriptionUrl: required('TRANSCRIPTION_URL'),
  analysisUrl: required('ANALYSIS_URL'),
  // "true" where the site runs on https: the browser then sends the session cookie only over https.
  sessionCookieSecure: process.env.SESSION_COOKIE_SECURE === 'true',
};
