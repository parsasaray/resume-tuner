/**
 * Anonymous sessions. The browser holds a random 32-byte token in the
 * httpOnly cookie `rt_session`; only its SHA-256 is stored, so a database
 * leak does not reveal usable cookies.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import type { Session } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { errors } from '../errors';
import { RETENTION_HOURS } from '../types';
import { deleteSessionFiles } from './storage';

export type SessionRow = Session;

const COOKIE_MAX_AGE_SECONDS = RETENTION_HOURS * 60 * 60 * 2;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function readToken(request: NextRequest): string | null {
  const token = request.cookies.get(config.sessionCookieName)?.value;
  // A real token is 64 hex characters; anything else cannot match.
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}

/**
 * The session named by the request cookie, or null. Does not touch it.
 * FR-42: a session idle past the retention limit is deleted here, even if no
 * sweep has run yet, so a late request can never revive it.
 */
export async function getSession(request: NextRequest, now: Date = new Date()): Promise<SessionRow | null> {
  const token = readToken(request);
  if (!token) return null;
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session) return null;
  if (session.lastActivityAt.getTime() < now.getTime() - config.retentionMs) {
    await deleteSessionData(session.id);
    return null;
  }
  return session;
}

export async function touch(sessionId: string, now: Date = new Date()): Promise<void> {
  await prisma.session.update({ where: { id: sessionId }, data: { lastActivityAt: now } });
}

/** Every authenticated request: the session or 401 NO_SESSION, and lastActivityAt is updated. */
export async function requireSession(request: NextRequest): Promise<SessionRow> {
  const session = await getSession(request);
  if (!session) throw errors.noSession();
  await touch(session.id);
  return session;
}

export async function createSession(): Promise<{ session: SessionRow; token: string }> {
  const token = randomBytes(32).toString('hex');
  const session = await prisma.session.create({ data: { tokenHash: hashToken(token) } });
  return { session, token };
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(config.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    // The server deletes idle sessions after 24 hours; the cookie just needs to outlive that.
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(config.sessionCookieName, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 });
}

/** FR-42: removes every row of the session (cascade) and its stored files. The route clears the cookie. */
export async function deleteSessionData(sessionId: string): Promise<void> {
  await deleteSessionFiles(sessionId);
  await prisma.session.deleteMany({ where: { id: sessionId } });
  // A file saved by an upload that was still running is caught by this second pass.
  await deleteSessionFiles(sessionId);
}
