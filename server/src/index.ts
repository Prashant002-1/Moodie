import './config/env';
import app from './app';
import database, { initializeDatabase } from './config/database';
import { env } from './config/env';
import { startJobs } from './jobs/runner';
import { settled } from './services/background';

const startServer = async () => {
  try {
    console.log('Starting Moodie...');
    await initializeDatabase();

    const server = app.listen(env.port, () => {
      const address = server.address();
      console.log(`Moodie is ready at http://localhost:${typeof address === 'object' && address ? address.port : env.port}`);
    });

    const stopJobs = startJobs();
    const shutdown = () => {
      server.close(() => {
        // Let writes that no request waited for finish before the connections close.
        void stopJobs().then(settled).then(() => database.end()).finally(() => process.exit(0));
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (error) {
    console.error('Failed to start Moodie:', error);
    process.exit(1);
  }
};

void startServer();
