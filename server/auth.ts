import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getSetting } from './db.ts';

interface TokenPayload {
  role: 'admin';
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

export function signAdminToken(): string {
  const secret = getSetting('jwt_secret');
  const payload: TokenPayload = {
    role: 'admin',
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyAdminToken(token: string): boolean {
  try {
    const [body, sig] = token.split('.');
    if (!body || !sig) return false;
    const secret = getSetting('jwt_secret');
    const expected = base64UrlEncode(crypto.createHmac('sha256', secret).update(body).digest());
    if (sig.length !== expected.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    const payload = JSON.parse(base64UrlDecode(body)) as TokenPayload;
    return payload.role === 'admin' && payload.exp > Date.now();
  } catch {
    return false;
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token || !verifyAdminToken(token)) {
    res.status(401).json({ error: '未授权，请先登录管理后台' });
    return;
  }
  next();
}
