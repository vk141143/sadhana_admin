import express from 'express';
import serverless from 'serverless-http';
import { createSadhanaXpRouter } from '../../server/sadhanaXp/router';
export function createNetlifySadhanaXpHandler(env: NodeJS.ProcessEnv = process.env) {
  const app = express();
  app.use('/', createSadhanaXpRouter(env));
  return serverless(app, { basePath: '/.netlify/functions/sadhana-xp' });
}
export const handler = createNetlifySadhanaXpHandler();
