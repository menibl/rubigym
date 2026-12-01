import {readFile} from 'node:fs/promises';

// Root-managed NON-SECRET controls only. Never read the production env file or
// expose merchant capabilities. The mount is read-only to the unprivileged app.
export async function cardUpdateRuntimeEnv(env, read = readFile) {
  const disabled = () => ({...env, RIVHIT_ENABLE_CARD_UPDATE: 'false', RIVHIT_CARD_UPDATE_ALLOW_ALL_WITH_RETRY_CONSENT: 'false'});
  let content;
  try { content = await read('/run/gymflow-controls/card-update.json', 'utf8'); }
  catch (error) { return error?.code === 'ENOENT' ? {...env} : disabled(); }
  try {
    if (typeof content !== 'string' || content.length > 512) return disabled();
    const config = JSON.parse(content);
    if (!config || Array.isArray(config) || Object.keys(config).sort().join(',') !== 'acceptProviderRetryRisk,enabled,version'
      || config.version !== 1 || typeof config.enabled !== 'boolean' || typeof config.acceptProviderRetryRisk !== 'boolean') return disabled();
    if (!config.enabled || !config.acceptProviderRetryRisk) return disabled();
    return {...env, RIVHIT_ENABLE_CARD_UPDATE: 'true', RIVHIT_CARD_UPDATE_ALLOW_ALL_WITH_RETRY_CONSENT: 'true',
      RIVHIT_CARD_UPDATE_NO_RETRY_CONFIRMED: 'false',
      // Reuse only the existing recurring merchant page, never a different
      // account or browser-supplied capability. GetUrl forces token-only mode.
      RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN: env.RIVHIT_CARD_UPDATE_GROUP_PRIVATE_TOKEN || env.RIVHIT_RECURRING_GROUP_PRIVATE_TOKEN};
  } catch { return disabled(); }
}
