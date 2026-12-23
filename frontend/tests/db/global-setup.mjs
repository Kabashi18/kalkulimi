import { startServer } from './server.mjs';
export default async function setup({ provide }) {
  const server = await startServer();
  provide('pg', server.connection);
  return () => server.stop();
}
