#!/usr/bin/env node
/**
 * One-time local Google OAuth2 Desktop/Loopback helper for Gmail REST API (`gmail.send` scope).
 * Generates a long-lived GMAIL_REFRESH_TOKEN without hardcoding any credentials.
 *
 * Usage:
 *   node scripts/setup-gmail-oauth.mjs
 *
 * Prerequisites:
 *   1. In Google Cloud Console -> APIs & Services -> Credentials, create an OAuth 2.0 Client ID
 *      ("Web application" or "Desktop app") with Authorized redirect URI:
 *      http://127.0.0.1:4289/oauth2callback
 *   2. Enable the Gmail API on that project.
 *   3. Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in your local root .env file.
 */
import 'dotenv/config';
import http from 'node:http';
import crypto from 'node:crypto';
import { URL } from 'node:url';

const PORT = 4289;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/oauth2callback`;
const CLIENT_ID = (process.env.GMAIL_CLIENT_ID || '').trim();
const CLIENT_SECRET = (process.env.GMAIL_CLIENT_SECRET || '').trim();

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('Error: GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET must be set in your local .env file first.');
  process.exit(1);
}

const state = crypto.randomBytes(16).toString('hex');
const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
authUrl.searchParams.set('client_id', CLIENT_ID);
authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
authUrl.searchParams.set('response_type', 'code');
authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/gmail.send');
authUrl.searchParams.set('access_type', 'offline');
authUrl.searchParams.set('prompt', 'consent');
authUrl.searchParams.set('state', state);

console.log('\n=== Gmail REST API OAuth2 Setup (Scope: gmail.send) ===\n');
console.log('1. Ensure redirect URI is registered in Google Cloud Console:');
console.log(`   ${REDIRECT_URI}\n`);
console.log('2. Open this URL in your browser and authorize with amirfastfood0001@gmail.com:\n');
console.log(authUrl.toString());
console.log('\nWaiting for Google OAuth2 callback on 127.0.0.1:' + PORT + '...\n');

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    if (reqUrl.pathname !== '/oauth2callback') {
      res.writeHead(404).end('Not Found');
      return;
    }
    if (reqUrl.searchParams.get('state') !== state) {
      res.writeHead(400).end('Invalid OAuth state parameter.');
      return;
    }
    const err = reqUrl.searchParams.get('error');
    if (err) {
      res.writeHead(400).end(`Google OAuth error: ${err}`);
      console.error('OAuth authorization error:', err);
      server.close();
      return;
    }
    const code = reqUrl.searchParams.get('code');
    if (!code) {
      res.writeHead(400).end('Missing authorization code.');
      return;
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }).toString(),
    });

    const tokenJson = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.refresh_token) {
      res.writeHead(500).end('Failed to obtain refresh_token. Check terminal output.');
      console.error('Token exchange failed:', tokenJson);
      server.close();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h2>Gmail OAuth2 Connected!</h2><p>You may close this tab and copy the refresh token from your terminal.</p>');

    console.log('\nSUCCESS! Copy this GMAIL_REFRESH_TOKEN into your local .env and Railway Variables (never commit to Git):\n');
    console.log(`GMAIL_REFRESH_TOKEN=${tokenJson.refresh_token}\n`);
    server.close();
  } catch (e) {
    res.writeHead(500).end('Unexpected error.');
    console.error(e);
    server.close();
  }
});

server.listen(PORT, '127.0.0.1');
