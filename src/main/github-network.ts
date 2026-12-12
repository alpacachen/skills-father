import { net, session } from 'electron';
import { githubProxy } from './services/github-public.cjs';

// Use Chromium's system proxy support without sharing cookies with the renderer.
export function createGitHubNetwork() {
  const network = session.fromPartition('github-backup', { cache: false });
  const proxy = process.env.SKILLS_FATHER_GITHUB_PROXY?.trim();
  let ready: Promise<void> | undefined;

  async function configure() {
    if (proxy) {
      ready ??= network.setProxy({ mode: 'fixed_servers', proxyRules: githubProxy(proxy) });
      await ready;
    }
  }

  const request: typeof fetch = async (input, options) => {
    await configure();
    return network.fetch(input instanceof URL ? input.href : input, { ...options, credentials: 'omit' });
  };

  // Chromium fetch hides the redirect target. Only inspect the first hop, without following it.
  async function firstRedirect(url: string) {
    await configure();
    return new Promise<string>((resolve, reject) => {
      const head = net.request({ session: network, method: 'HEAD', url, redirect: 'manual', credentials: 'omit' });
      const timer = setTimeout(() => {
        reject(new Error('The GitHub release check timed out.'));
        head.abort();
      }, 10_000);
      head.once('close', () => clearTimeout(timer));
      head.once('error', reject);
      head.once('response', (response) => {
        reject(new Error(`GitHub update check failed (HTTP ${response.statusCode}).`));
        head.abort();
      });
      head.once('redirect', (_status, _method, target) => {
        resolve(target);
        head.abort();
      });
      head.end();
    });
  }

  return { request, firstRedirect };
}
