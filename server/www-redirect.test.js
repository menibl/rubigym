import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const config=readFileSync(new URL('../deploy/Caddyfile',import.meta.url),'utf8');
const start=config.indexOf('www.{$APP_DOMAIN} {');
const end=config.indexOf('{$APP_DOMAIN}, {$LANDING_DOMAIN} {');
const redirect=config.slice(start,end);
test('www has managed HTTPS and a fixed canonical method/path-preserving redirect',()=>{
  assert.ok(start>0 && end>start);
  assert.match(redirect,/redir https:\/\/\{\$APP_DOMAIN\}\{uri\} 308/);
  assert.doesNotMatch(redirect,/reverse_proxy|tls internal|http:\/\/|\{host\}|\{query\./);
  assert.match(redirect,/Strict-Transport-Security/);
});
test('canonical application and landing retain original proxy and security policy',()=>{
  const original=config.slice(end);
  assert.match(original,/reverse_proxy app:8080/);assert.match(original,/connect-src 'self'/);
  assert.match(original,/health_uri \/healthz/);assert.match(original,/Strict-Transport-Security/);
  assert.doesNotMatch(config,/auto_https off|tls_insecure_skip_verify|https?:\/\/\{host\}/);
});
