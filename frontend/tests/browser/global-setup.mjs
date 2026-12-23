import { start, PORTS } from './environment.mjs';

export default async () => {
  // `npm run test:browser:serve` e mban mjedisin hapur: testet e ripërdorin në vend që ta ndërtojnë çdo herë
  const running = await fetch(`http://127.0.0.1:${PORTS.control}/info`).then((r) => r.json(), () => null);
  const env = running ? { info: running, stop: () => {} } : await start();
  process.env.KALKULIMI_TEST_INFO = JSON.stringify(env.info);
  return env.stop;
};
