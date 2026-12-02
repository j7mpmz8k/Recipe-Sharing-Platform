// models/sessions.js
// Manages login session rows in PostgreSQL (24-hour lifetime matching the session cookie).

import crypto from "crypto";
import query from "../db/connection.js";

export async function createSession(userId) {
    // Opportunistically prune expired sessions older than 24 hours
    await query(`
        DELETE FROM sessions
        WHERE created_at <= NOW() - INTERVAL '24 hours';
    `);

    const sessionId = crypto.randomUUID();
    await query(`
        INSERT INTO sessions (session_id, user_id)
        VALUES ($1, $2);
    `, [sessionId, userId]);
    return sessionId;
}

export async function deleteSession(sessionId) {
    await query(`
        DELETE FROM sessions
        WHERE session_id = $1;
    `, [sessionId]);
}

export async function deleteAllUserSessions(userId) {
    await query(`
        DELETE FROM sessions
        WHERE user_id = $1;
    `, [userId]);
}

export async function deleteOtherUserSessions(userId, currentSessionId) {
    await query(`
        DELETE FROM sessions
        WHERE user_id = $1 AND session_id <> $2;
    `, [userId, currentSessionId]);
}
