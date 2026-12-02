// middleware/rateLimiter.js
// Sliding-window in-memory IP rate limiters to protect login, uploads, and general routes.

import { getClientIp } from "./activity.js";

const MAX_TRACKED_IPS = 10000;
const RATE_LIMIT_STATUS = 429;

function createRateLimiter(options) {
    const windowMs = options.windowMs;
    const max = options.max;
    const message = options.message;

    // Map of clientIp -> array of recent request timestamps (in ms)
    const ipHits = new Map();

    // Clean up expired timestamp buckets every 5 minutes
    const interval = setInterval(() => {
        const now = Date.now();
        for (const [ip, timestamps] of ipHits.entries()) {
            const validTimestamps = timestamps.filter((ts) => (now - ts) < windowMs);
            if (validTimestamps.length === 0) {
                ipHits.delete(ip);
            } else {
                ipHits.set(ip, validTimestamps);
            }
        }
    }, 5 * 60 * 1000);

    if (interval.unref) {
        interval.unref();
    }

    function rateLimiter(req, res, next) {
        const clientIp = getClientIp(req);
        const now = Date.now();

        let timestamps = ipHits.get(clientIp);
        if (!timestamps) {
            timestamps = [];
        }

        // Keep only timestamps within the active sliding window
        timestamps = timestamps.filter((ts) => (now - ts) < windowMs);

        if (timestamps.length >= max) {
            const oldest = timestamps[0];
            const retryAfterSeconds = Math.ceil(((oldest + windowMs) - now) / 1000);
            res.setHeader("Retry-After", retryAfterSeconds);
            res.setHeader("X-RateLimit-Limit", max);
            res.setHeader("X-RateLimit-Remaining", 0);

            const acceptsJson = req.headers.accept && req.headers.accept.includes("application/json");
            if (acceptsJson) {
                return res.status(RATE_LIMIT_STATUS).json({ error: message });
            }

            res.setHeader("Content-Type", "text/plain");
            return res.status(RATE_LIMIT_STATUS).send(message);
        }

        if (!ipHits.has(clientIp) && ipHits.size >= MAX_TRACKED_IPS) {
            const oldestTrackedIp = ipHits.keys().next().value;
            ipHits.delete(oldestTrackedIp);
        }

        timestamps.push(now);
        ipHits.set(clientIp, timestamps);

        res.setHeader("X-RateLimit-Limit", max);
        res.setHeader("X-RateLimit-Remaining", max - timestamps.length);

        next();
    }

    // Counts how many IPs are currently throttled in this limiter's active window
    rateLimiter.getBlockedCount = function () {
        const now = Date.now();
        let blocked = 0;
        for (const timestamps of ipHits.values()) {
            const active = timestamps.filter((ts) => (now - ts) < windowMs);
            if (active.length >= max) {
                blocked = blocked + 1;
            }
        }
        return blocked;
    };

    return rateLimiter;
}

// Strict limiter for authentication routes (10 attempts per 15 minutes)
export const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: "Too many authentication attempts. Please wait 15 minutes before trying again."
});

// General limiter for site-wide requests (2000 requests per 15 minutes)
export const generalLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 2000,
    message: "Too many requests. Please slow down and try again in a few minutes."
});

// Upload limiter for recipe photo submissions (20 uploads per 15 minutes)
export const uploadLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: "Too many photo uploads. Please wait a few minutes before trying again."
});

export function getTotalRateLimitedCount() {
    return (
        authLimiter.getBlockedCount() +
        generalLimiter.getBlockedCount() +
        uploadLimiter.getBlockedCount()
    );
}
