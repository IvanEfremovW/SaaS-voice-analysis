// Settings from the environment (.env locally, the container's environment in Docker).

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Не задана переменная окружения ${name} (см. .env.example)`);
  return value;
}

/** Both settings or neither: SYSTEM_ADMIN_EMAIL and SYSTEM_ADMIN_PASSWORD. */
function systemAdmin(): { email: string; password: string } | null {
  const email = process.env.SYSTEM_ADMIN_EMAIL;
  const password = process.env.SYSTEM_ADMIN_PASSWORD;
  if (!email && !password) return null;
  if (!email || !password) throw new Error('SYSTEM_ADMIN_EMAIL и SYSTEM_ADMIN_PASSWORD задаются вместе');
  return { email, password };
}

export const config = {
  port: Number(required('PORT')),
  databaseUrl: required('DATABASE_URL'),
  maxFileSizeBytes: Number(required('MAX_FILE_SIZE_MB')) * 1024 * 1024,
  s3: {
    endpoint: required('S3_ENDPOINT'),
    region: required('S3_REGION'),
    accessKey: required('S3_ACCESS_KEY'),
    secretKey: required('S3_SECRET_KEY'),
    bucket: required('S3_BUCKET'),
  },
  // The one system admin, made on the first start (userService.ensureSystemAdmin); optional afterwards.
  systemAdmin: systemAdmin(),
};
