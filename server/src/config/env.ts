import path from 'path';
import dotenv from 'dotenv';

// Every time in the database is UTC, and most columns do not carry a zone. Reading them back correctly depends
// on this process being in UTC too, so it is set here and not left to the machine it runs on.
process.env.TZ = 'UTC';

export const projectRoot = process.env.VERCEL
  ? process.cwd()
  : path.resolve(__dirname, '../../..');

// One root env file is the supported setup. Loading the old server file second
// keeps existing local keys working while people move them at their own pace.
dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true });
dotenv.config({ path: path.join(projectRoot, 'server/.env'), quiet: true });

const configuredDatabasePath = process.env.DATABASE_PATH
  || (process.env.VERCEL ? 'memory://' : '.data/emotionflix');
const configuredSnapshotPath = process.env.DATABASE_SNAPSHOT_PATH
  || (process.env.VERCEL ? 'database/demo-seed.tgz' : '');

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3001),
  databaseDriver: process.env.DATABASE_DRIVER || 'embedded',
  databaseUrl: process.env.DATABASE_URL || '',
  databaseSslMode: process.env.DATABASE_SSL_MODE || 'verify-full',
  databaseCaPath: process.env.DATABASE_CA_PATH || '',
  databaseTlsServername: process.env.DATABASE_TLS_SERVERNAME || '',
  databasePoolSize: Number(process.env.DATABASE_POOL_SIZE || 5),
  databasePath: configuredDatabasePath === 'memory://'
    ? configuredDatabasePath
    : path.resolve(projectRoot, configuredDatabasePath),
  databaseSnapshotPath: configuredSnapshotPath
    ? path.resolve(projectRoot, configuredSnapshotPath)
    : undefined,
  tmdbApiKey: process.env.TMDB_API_KEY || '',
  // Where links in an email lead. Set to the public address of the web app when one exists.
  webUrl: (process.env.MOODIE_WEB_URL || 'http://localhost:5173').replace(/\/+$/, ''),
};
