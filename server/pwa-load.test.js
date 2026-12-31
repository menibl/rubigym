import test from 'node:test';
import assert from 'node:assert/strict';
import {authBucket} from './load-metrics.js';
import {sendAnnouncementSms} from './announcement-sms.js';
import worker from './index.js';

test('installed app requests a code once without loading the club for an indexed coach', async () => {
  let challenges = 0;
  const response = await worker.fetch(new Request('https://club.test/api/auth/request-phone-code?display=installed', {
    method:'POST', body:JSON.stringify({phone:'0501234567',purpose:'LOGIN'})
  }), {SMS_TEST_MODE:'true', SMS_OTP_SIGNING_SECRET:'isolated-fixture-secret-at-least-32-characters', STATE_STORE:{
    getAccountByLogin:async()=>({role:'COACH', user_id:'coach'}),
    getClubState:async()=>assert.fail('unexpected full load'),
    getOtpRequestStats:async()=>({requestsLastHour:0,lastRequestedAt:null}),
    createOtpChallenge:async()=>{challenges++;}
  }});
  assert.equal(response.status, 202);
  assert.equal(challenges, 1);
});

test('auth metrics use fixed labels and discard query values', () => {
  assert.equal(authBucket('/api/auth/request-phone-code?display=installed&extra=private'), 'smsInstalled');
  assert.equal(authBucket('/api/auth/phone-login?display=private'), 'loginDefault');
  assert.equal(authBucket('/api/auth/session'), 'sessionDefault');
  assert.equal(authBucket('/api/private'), null);
});

test('removed recipient is not sent an SMS and only the cancellation loads full state', async () => {
  let reads = 0, status;
  const job = {id:'test', userId:'removed', announcementId:'news', status:'PENDING'};
  await sendAnnouncementSms({
    pendingSmsClubs: async () => [{club_id:'club', ids:['test']}],
    pendingSmsJobs: async () => [job],
    smsAudienceExists: async () => false,
    getClubState: async () => { reads++; return {revision:1, payload:{announcementSmsDeliveries:[job]}}; },
    putClubState: async (_, data) => { status = data.announcementSmsDeliveries[0].status; return {}; }
  }, {PULSEEM_API_KEY:'mock', PULSEEM_FROM_NUMBER:'mock'}, () => assert.fail());
  assert.equal(reads, 1);
  assert.equal(status, 'CANCELLED');
});
